import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const registry = 'https://registry.npmjs.org'
const packages = [
  { name: 'pythia-plugin', dir: '.', files: ['dist', 'README.md', 'LICENSE'],
    required: ['dist/index.system.js', 'dist/style.css'] },
  { name: 'pythia-agent', dir: 'agent/plugin', nested: true, files: ['agent', 'evals'],
    required: ['agent/instructions.md', 'agent/dynamic-tools.ts', 'agent/tools/_build/tools.js',
      'agent/subagents/reviewer/instructions.md', 'agent/resources/phenotype-library/cohorts-index.edn'] },
]

export function release(tag) {
  const n = '(?:0|[1-9][0-9]*)'
  if (!new RegExp('^v' + [n,n,n].join('\\.') + '(?:-(?:alpha|beta|rc)\\.' + n + ')?$').test(tag))
    throw Error('Expected vX.Y.Z with optional -alpha.N, -beta.N or -rc.N')
  return { version: tag.slice(1), channel: tag.includes('-') ? 'next' : 'latest' }
}

const manifest = (dir, pkg) => writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8' })
const filename = (name, version) => name + '-' + version + '.tgz'

// A tag checkout has a detached HEAD. Either branch may be absent during a rename.
export function verifyAncestry(cwd = process.cwd()) {
  const branches = run('git', ['for-each-ref', '--contains=HEAD', '--format=%(refname)',
    'refs/remotes/origin/develop', 'refs/remotes/origin/main'], cwd).split('\n')
  if (!branches.some(ref => ref === 'refs/remotes/origin/develop' || ref === 'refs/remotes/origin/main'))
    throw Error('Tag must point to a commit on develop or main.')
}

// Only stage distributable files. Never rewrite the checkout or its lockfiles.
export function pack(config, output, root = process.cwd()) {
  mkdirSync(output, { recursive: true })
  for (const { name, dir, files, nested } of packages) {
    const src = join(root, dir)
    const pkg = JSON.parse(readFileSync(join(src, 'package.json')))
    if (pkg.name !== '@ohdsi/' + name) throw Error('Unexpected source package in ' + src)
    const stage = mkdtempSync(join(tmpdir(), 'pythia-pack-'))
    try {
      manifest(stage, { name, version: config.version, license: 'Apache-2.0',
        description: pkg.description, repository: pkg.repository })
      const dest = nested ? join(stage, 'plugin') : stage
      if (nested) {
        // Trex derives authentication and routing from the deployed plugin scope.
        mkdirSync(dest)
        cpSync(join(root, 'LICENSE'), join(stage, 'LICENSE'))
        manifest(dest, { name: pkg.name, version: config.version, trex: pkg.trex, engines: pkg.engines })
      }
      for (const file of files) cpSync(join(src, file), join(dest, file), { recursive: true })
      run('npm', ['pack', '--ignore-scripts', '--silent', '--pack-destination', resolve(output)], stage)
    } finally {
      rmSync(stage, { recursive: true, force: true })
    }
  }
  const archives = inspect(config, output)
  const consumer = mkdtempSync(join(tmpdir(), 'pythia-consumer-'))
  try {
    manifest(consumer, { private: true })
    run('npm', ['install', '--offline', '--no-audit', '--no-fund', '--ignore-scripts',
      ...archives.map(a => resolve(a.path))], consumer)
    for (const { name, nested, required } of packages) {
      const dir = join(consumer, 'node_modules', name)
      if (JSON.parse(readFileSync(join(dir, 'package.json'))).version !== config.version)
        throw Error('Unexpected installed version of ' + name)
      for (const file of required)
        if (!existsSync(join(dir, nested ? 'plugin' : '.', file))) throw Error('Missing installed ' + file)
    }
  } finally {
    rmSync(consumer, { recursive: true, force: true })
  }
  return archives
}

export function inspect({ version }, output) {
  const archives = readdirSync(output).filter(f => f.endsWith('.tgz'))
  if (archives.length !== packages.length) throw Error('Expected exactly two release archives')
  return packages.map(({ name, required, nested }) => {
    const path = join(output, filename(name, version))
    if (!existsSync(path)) throw Error('Missing ' + path)
    const pkg = JSON.parse(run('tar', ['-xOzf', path, 'package/package.json']))
    if (pkg.name !== name || pkg.version !== version || pkg.scripts || pkg.private ||
        pkg.publishConfig || pkg.trex) throw Error('Invalid release manifest for ' + name)
    const entries = new Set(run('tar', ['-tzf', path]).trim().split('\n'))
    if (nested) {
      const plugin = JSON.parse(run('tar', ['-xOzf', path, 'package/plugin/package.json']))
      const agents = plugin.trex?.agents
      if (plugin.name !== '@ohdsi/' + name || plugin.version !== version || plugin.publishConfig ||
          plugin.scripts || agents?.length !== 1 || agents[0].name !== 'pythia' || agents[0].dir !== 'agent')
        throw Error('Invalid Trex plugin identity')
    }
    for (const file of required) {
      if (!entries.has((nested ? 'package/plugin/' : 'package/') + file)) throw Error('Missing ' + file)
    }
    const bytes = readFileSync(path)
    return { name, path, integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
      checksum: createHash('sha256').update(bytes).digest('hex') + '  ' + filename(name, version) }
  })
}

// A missing version alone does not mean the unscoped name is available.
export async function lookup(name, publisher, request = fetch, config, published = false) {
  const response = await request(registry + '/' + name, { redirect: 'error', cache: 'no-store' })
  if (response.status === 404) return {}
  if (!response.ok) throw Error('Cannot read ' + name + ' metadata (HTTP ' + response.status + ')')
  const pkg = await response.json()
  if (pkg.name !== name || !pkg.maintainers?.some(m => m.name === publisher))
    throw Error('Publishing account is not a maintainer of ' + name)
  if (config) {
    const current = pkg['dist-tags']?.[config.channel]
    if (current && newer(current, config.version)) throw Error('Refusing rollback of ' + name + ' ' + config.channel)
    if (published && current !== config.version) throw Error('Unexpected channel for ' + name)
  }
  return pkg.versions
}

export async function pending(archives, version, readVersions) {
  const todo = []
  for (const pkg of archives) {
    const versions = await readVersions(pkg.name)
    if (!Object.hasOwn(versions, version)) todo.push(pkg)
    else if (versions[version]?.dist?.integrity !== pkg.integrity)
      throw Error('Cannot verify matching published bytes for ' + pkg.name)
  }
  return todo
}

function newer(a, b) {
  function parts(version) {
    release('v' + version)
    const [major, minor, patch, phase, build] = version.split(/[.-]/)
    return [major, minor, patch, ['alpha', 'beta', 'rc', undefined].indexOf(phase), build ?? 0].map(BigInt)
  }
  const left = parts(a)
  const right = parts(b)
  const i = left.findIndex((n, i) => n !== right[i])
  return i >= 0 && left[i] > right[i]
}

export async function verifyPublished(archives, config, publisher, request = fetch, delay = 3000) {
  for (let attempt = 1; ; attempt++) {
    try {
      const missing = await pending(archives, config.version,
        name => lookup(name, publisher, request, config, true))
      if (missing.length) throw Error('Missing published ' + missing[0].name)
      return
    } catch (error) {
      if (attempt === 6) throw error
      await new Promise(resolve => setTimeout(resolve, delay))
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , command, output] = process.argv
  const config = release(process.env.GITHUB_REF_NAME)
  if (command === 'config') {
    verifyAncestry()
    console.log('version=' + config.version)
    console.log('channel=' + config.channel)
  } else if (command === 'pack') {
    const archives = pack(config, output)
    writeFileSync(join(output, 'SHA256SUMS'), archives.map(a => a.checksum).join('\n') + '\n')
  } else if (command === 'publish') {
    if (!process.env.NODE_AUTH_TOKEN) throw Error('Missing NPMJS token')
    const archives = inspect(config, output)
    const checksums = archives.map(a => a.checksum).join('\n') + '\n'
    if (readFileSync(join(output, 'SHA256SUMS'), 'utf8') !== checksums) throw Error('Checksum mismatch')
    const publisher = run('npm', ['whoami', '--registry', registry]).trim()
    if (!publisher) throw Error('Cannot identify npm publisher')
    for (const pkg of await pending(archives, config.version, name => lookup(name, publisher, fetch, config))) {
      console.log('Publishing', pkg.name, config.version, config.channel)
      execFileSync('npm', ['publish', resolve(pkg.path), '--ignore-scripts', '--registry', registry,
        '--access', 'public', '--tag', config.channel], { stdio: 'inherit' })
    }
    await verifyPublished(archives, config, publisher)
  } else throw Error('Expected config, pack or publish')
}
