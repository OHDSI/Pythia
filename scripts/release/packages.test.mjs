import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { verifyPublished, inspect, lookup, pack, pending, release, verifyAncestry } from './packages.mjs'

test('stable and prerelease tags follow the Sibyl channels', () => {
  assert.deepEqual(release('v1.2.0'), { version: '1.2.0', channel: 'latest' })
  for (const suffix of ['alpha.0', 'beta.1', 'rc.11']) {
    assert.deepEqual(release('v0.2.0-' + suffix), { version: '0.2.0-' + suffix, channel: 'next' })
  }
  for (const tag of ['develop', 'main', 'v1', '1.2.3', 'v1.2.03', 'v1.2.3-beta',
    'v1.2.3-rc.01', 'v1.2.3-dev.2', 'v1.2.3+build', 'v1.2.3/foo', 'v1.2.3\nlatest']) {
    assert.throws(() => release(tag), /Expected/)
  }
})

test('both archives carry the same tag version and require built entry points', t => {
  const root = mkdtempSync(join(tmpdir(), 'pythia-release-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const agent = join(root, 'agent/plugin')
  const output = join(root, 'out')
  for (const dir of ['dist', 'agent/plugin/agent/tools/_build', 'agent/plugin/evals',
    'agent/plugin/agent/subagents/reviewer', 'agent/plugin/agent/resources/phenotype-library']) {
    mkdirSync(join(root, dir), { recursive: true })
  }
  for (const file of ['package.json', 'agent/plugin/package.json']) {
    writeFileSync(join(root, file), readFileSync(file))
  }
  for (const file of ['LICENSE', 'README.md', 'dist/index.system.js', 'dist/style.css']) {
    writeFileSync(join(root, file), 'fixture')
  }
  for (const file of ['instructions.md', 'dynamic-tools.ts', 'subagents/reviewer/instructions.md',
    'resources/phenotype-library/cohorts-index.edn']) {
    writeFileSync(join(agent, 'agent', file), 'fixture')
  }
  const config = release('v4.3.2-beta.1')
  assert.throws(() => pack(config, output, root), /Missing agent\/tools/)
  writeFileSync(join(agent, 'agent/tools/_build/tools.js'), 'fixture')
  const archives = pack(config, output, root)
  assert.deepEqual(archives.map(p => p.name), ['pythia-plugin', 'pythia-agent'])
  assert.deepEqual(readFileSync(join(root, 'package.json')), readFileSync('package.json'))
  assert.throws(() => inspect(release('v4.3.2'), output), /Missing/)
  writeFileSync(join(output, 'unexpected.tgz'), 'fixture')
  assert.throws(() => inspect(config, output), /exactly two/)
})

test('a retry skips only matching bytes and checks both packages before publishing', async () => {
  const packages = [{ name: 'plugin', integrity: 'sha512-a' }, { name: 'agent', integrity: 'sha512-b' }]
  const read = name => name === 'plugin' ? { '1.2.3': { dist: { integrity: 'sha512-a' } } } : {}
  assert.deepEqual(await pending(packages, '1.2.3', read), [packages[1]])
  assert.deepEqual(await pending(packages, '1.2.4', read), packages)
  await assert.rejects(pending(packages, '1.2.3', () => read('plugin')), /matching published bytes for agent/)
  await assert.rejects(pending(packages, '1.2.3', () => ({ '1.2.3': {} })), /matching published bytes/)
})

test('public npm preflight accepts free names and verifies existing maintainers', async () => {
  const name = 'pythia-agent'
  const free = await lookup(name, 'publisher', url => {
    assert.equal(url, 'https://registry.npmjs.org/pythia-agent')
    return new Response(null, { status: 404 })
  })
  assert.deepEqual(free, {})
  const owned = () => Response.json({ name, maintainers: [{ name: 'publisher' }], versions: { '1.0.0': {} } })
  assert.deepEqual(await lookup(name, 'publisher', owned), { '1.0.0': {} })
  await assert.rejects(lookup(name, 'another-user', owned), /not a maintainer/)
  await assert.rejects(lookup(name, 'publisher', () => new Response(null, { status: 503 })), /503/)
})

test('a detached release commit remains eligible when develop is renamed to main', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'pythia-branches-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const commit = message => git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com',
    'commit', '--allow-empty', '-qm', message)
  git('init', '-q', '-b', 'develop')
  commit('release')
  const releaseCommit = git('rev-parse', 'HEAD')
  commit('later change')
  git('update-ref', 'refs/remotes/origin/develop', 'HEAD')
  git('switch', '-q', '--detach', releaseCommit)
  verifyAncestry(cwd)
  git('update-ref', 'refs/remotes/origin/main', 'develop')
  git('update-ref', '-d', 'refs/remotes/origin/develop')
  verifyAncestry(cwd)
  commit('unmerged feature')
  git('update-ref', 'refs/remotes/origin/develop/feature', 'HEAD')
  assert.throws(() => verifyAncestry(cwd), /develop or main/)
})

test('channel order uses numeric components and prerelease precedence', async () => {
  const read = (current, target) => lookup('pkg', 'owner', () => Response.json({
    name: 'pkg', maintainers: [{ name: 'owner' }], versions: {},
    'dist-tags': { [release(target).channel]: current },
  }), release(target))
  await read('1.2.9', 'v1.2.10')
  await read('1.2.9-alpha.10', 'v1.2.9-beta.1')
  await assert.rejects(read('1.2.10', 'v1.2.9'), /rollback/)
  await assert.rejects(read('1.2.9-beta.11', 'v1.2.9-beta.2'), /rollback/)
  await assert.rejects(read('1.2.9', 'v1.2.9-rc.1'), /rollback/)
})

test('postflight waits for both registry entries and verifies bytes and channel', async () => {
  let reads = 0
  const archives = ['a', 'b'].map(name => ({ name, integrity: name }))
  const verify = (tag, integrity) => verifyPublished(archives, release('v1.0.0'), 'owner', url => {
    if (++reads === 1) return new Response(null, { status: 404 })
    const name = url.at(-1)
    return Response.json({ name, maintainers: [{ name: 'owner' }], 'dist-tags': { latest: tag },
      versions: { '1.0.0': { dist: { integrity: name === 'b' ? integrity : name } } } })
  }, 0)
  await verify('1.0.0', 'b')
  assert.ok(reads > 2)
  await assert.rejects(verify('1.0.0', 'bad'), /matching published bytes/)
  await assert.rejects(verify('0.9.0', 'b'), /Unexpected channel/)
})
