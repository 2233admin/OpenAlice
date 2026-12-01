import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const BOOTSTRAP = resolve(__dirname, 'templates', 'auto-quant-v2', 'bootstrap.mjs')

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

function commit(repo: string, file: string): string {
  writeFileSync(join(repo, file), file)
  git(repo, 'add', file)
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', file)
  return git(repo, 'rev-parse', 'HEAD')
}

describe('auto-quant-v2 bootstrap mirror', () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })

  it('follows a changed approved repository even when the old mirror has the same tag names', () => {
    const root = mkdtempSync(join(tmpdir(), 'aq-bootstrap-'))
    roots.push(root)
    const oldRepo = join(root, 'old')
    git(root, 'init', '-q', oldRepo)
    const first = commit(oldRepo, 'a')
    git(oldRepo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'tag', '-a', '-m', 'old', 'v1', first)

    const newRepo = join(root, 'new')
    git(root, 'clone', '-q', '--no-tags', oldRepo, newRepo)
    git(newRepo, 'tag', 'v1', first)
    const second = commit(newRepo, 'b')
    git(newRepo, 'tag', 'v2', second)

    const launcherRoot = join(root, 'launcher')
    git(root, 'clone', '-q', oldRepo, join(launcherRoot, 'auto-quant-v2-mirror'))

    const newUrl = `file://${newRepo.replace(/\\/g, '/')}`
    const outDir = join(launcherRoot, 'desk')
    const run = spawnSync(process.execPath, [BOOTSTRAP, 'desk', outDir], {
      encoding: 'utf8',
      env: {
        ...process.env,
        AQ_LAUNCHER_ROOT: launcherRoot,
        AQ_TEMPLATE_DIR: '',
        OPENALICE_TEMPLATE_SOURCE_REPOSITORY: newUrl,
        OPENALICE_TEMPLATE_SOURCE_VERSION: 'v2',
        OPENALICE_TEMPLATE_SOURCE_COMMIT: second,
      },
    })

    expect(run.stderr).not.toMatch(/Error/)
    expect(run.status).toBe(0)
    expect(git(join(launcherRoot, 'auto-quant-v2-mirror'), 'remote', 'get-url', 'origin')).toBe(newUrl)
    expect(git(outDir, 'rev-parse', 'HEAD')).toBe(second)
    const receipt = JSON.parse(readFileSync(join(outDir, '.alice', 'harness-source.json'), 'utf8'))
    expect(receipt).toMatchObject({ repository: newUrl, version: 'v2', commit: second })
    expect(existsSync(join(outDir, 'b'))).toBe(true)
  }, 60_000)
})
