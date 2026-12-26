import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const registry = 'https://npm.pkg.github.com'
const packages = [
  { name: '@ohdsi/pythia-plugin', dir: '.', files: ['dist', 'README.md', 'LICENSE'],
    required: ['dist/index.system.js', 'dist/style.css'] },
  { name: '@ohdsi/pythia-agent', dir: 'agent/plugin', files: ['agent', 'evals'],
    required: ['agent/instructions.md', 'agent/dynamic-tools.ts', 'agent/tools/_build/tools.js',
      'agent/subagents/reviewer/instructions.md', 'agent/resources/phenotype-library/cohorts-index.edn'] },
]

export function release(tag) {
  const n = '(?:0|[1-9][0-9]*)'
  if (!new RegExp('^v' + [n,n,n].join('\\.') + '(?:-(?:alpha|beta|rc)\\.' + n + ')?$').test(tag))
    throw Error('Expected vX.Y.Z with optional -alpha.N, -beta.N or -rc.N')
  return { version: tag.slice(1), channel: tag.includes('-') ? 'next' : 'latest' }
}

const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8' })
const filename = (name, version) => name.slice(1).replace('/', '-') + '-' + version + '.tgz'

// Only stage distributable files. Never rewrite the checkout or its lockfiles.
export function pack(config, output, root = process.cwd()) {
  mkdirSync(output, { recursive: true })
  for (const { name, dir, files } of packages) {
    const src = join(root, dir)
    const pkg = JSON.parse(readFileSync(join(src, 'package.json')))
    if (pkg.name !== name || pkg.private || pkg.publishConfig?.registry !== registry)
      throw Error('Unexpected package or registry in ' + src)
    const stage = mkdtempSync(join(tmpdir(), 'pythia-pack-'))
    try {
      for (const file of files) cpSync(join(src, file), join(stage, file), { recursive: true })
      pkg.version = config.version
      delete pkg.scripts
      writeFileSync(join(stage, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
      run('npm', ['pack', '--ignore-scripts', '--silent', '--pack-destination', resolve(output)], stage)
    } finally {
      rmSync(stage, { recursive: true, force: true })
    }
  }
  return inspect(config, output)
}

export function inspect({ version }, output) {
  const archives = readdirSync(output).filter(f => f.endsWith('.tgz'))
  if (archives.length !== packages.length) throw Error('Expected exactly two release archives')
  return packages.map(({ name, required }) => {
    const path = join(output, filename(name, version))
    if (!existsSync(path)) throw Error('Missing ' + path)
    const pkg = JSON.parse(run('tar', ['-xOzf', path, 'package/package.json']))
    if (pkg.name !== name || pkg.version !== version || pkg.scripts || pkg.private ||
        pkg.publishConfig?.registry !== registry) throw Error('Invalid release manifest for ' + name)
    const entries = new Set(run('tar', ['-tzf', path]).trim().split('\n'))
    for (const file of required) {
      if (!entries.has('package/' + file)) throw Error('Missing ' + file)
    }
    const bytes = readFileSync(path)
    return { name, path, integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
      checksum: createHash('sha256').update(bytes).digest('hex') + '  ' + filename(name, version) }
  })
}

async function lookup(name) {
  const response = await fetch(registry + '/' + name.replace('/', '%2f'), {
    headers: { authorization: 'Bearer ' + process.env.NODE_AUTH_TOKEN },
    redirect: 'error',
  })
  // Both packages already exist. A 404 may mean this token cannot read them.
  if (!response.ok) throw Error('Cannot read ' + name + ' metadata (HTTP ' + response.status + ')')
  return (await response.json()).versions
}

export async function pending(archives, version, readVersions = lookup) {
  const todo = []
  for (const pkg of archives) {
    const versions = await readVersions(pkg.name)
    if (!Object.hasOwn(versions, version)) todo.push(pkg)
    else if (versions[version]?.dist?.integrity !== pkg.integrity)
      throw Error('Cannot verify matching published bytes for ' + pkg.name)
  }
  return todo
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , command, output] = process.argv
  const config = release(process.env.GITHUB_REF_NAME)
  if (command === 'config') {
    console.log('version=' + config.version)
    console.log('channel=' + config.channel)
  } else if (command === 'pack') {
    const archives = pack(config, output)
    writeFileSync(join(output, 'SHA256SUMS'), archives.map(a => a.checksum).join('\n') + '\n')
  } else if (command === 'publish') {
    if (!process.env.NODE_AUTH_TOKEN) throw Error('Missing GitHub Packages token')
    const archives = inspect(config, output)
    const checksums = archives.map(a => a.checksum).join('\n') + '\n'
    if (readFileSync(join(output, 'SHA256SUMS'), 'utf8') !== checksums) throw Error('Checksum mismatch')
    for (const pkg of await pending(archives, config.version)) {
      console.log('Publishing', pkg.name, config.version, config.channel)
      execFileSync('npm', ['publish', resolve(pkg.path), '--ignore-scripts', '--registry', registry,
        '--tag', config.channel], { stdio: 'inherit' })
    }
  } else throw Error('Expected config, pack or publish')
}
