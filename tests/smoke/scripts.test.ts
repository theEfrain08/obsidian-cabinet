import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { build } from 'vite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { obsidianPlugin } from '../../scripts/vite-plugin-obsidian.ts'

let root: string
let target: string
const manifest = {
  id: 'cabinet',
  version: '1.0.0',
  minAppVersion: '1.16.0',
  isDesktopOnly: true,
  name: 'Cabinet'
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cabinet-build-'))
  target = path.join(root, 'plugin')
  vi.stubEnv('OBSIDIAN_PLUGIN_DIR', target)
  vi.stubEnv('NO_DEPLOY', '0')
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ type: 'module', version: manifest.version })
  )
  fs.writeFileSync(
    path.join(root, 'versions.json'),
    JSON.stringify({ [manifest.version]: manifest.minAppVersion })
  )
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(manifest))
  fs.writeFileSync(path.join(root, 'entry.js'), "import './style.css'; export const value = 1")
  fs.writeFileSync(path.join(root, 'style.css'), '.cb-root,.cb-view-content{color:red}')
})

afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

function buildPlugin(mode: string, watch = false) {
  return build({
    root,
    mode,
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    plugins: [obsidianPlugin({ rootDir: root, outDir: 'dist', mode })],
    build: {
      watch: watch ? {} : null,
      emptyOutDir: false,
      lib: {
        entry: path.join(root, 'entry.js'),
        formats: ['cjs'],
        fileName: () => 'main.js',
        cssFileName: 'styles'
      }
    }
  })
}

it.each(['production', 'release'])('only writes dist in %s mode', async (mode) => {
  await buildPlugin(mode)
  expect(fs.readdirSync(path.join(root, 'dist')).toSorted()).toEqual([
    'main.js',
    'manifest.json',
    'styles.css'
  ])
  expect(fs.existsSync(target)).toBe(false)
})

it('rebuilds and syncs when only the root manifest changes', async () => {
  const watcher = await buildPlugin('development', true)
  if (!('close' in watcher)) throw new Error('Expected a Vite watcher')
  try {
    const marker = path.join(target, '.hotreload')
    await new Promise<void>((resolve, reject) => {
      watcher.on('event', (event) => {
        if (event.code === 'END') resolve()
        if (event.code === 'ERROR') reject(event.error)
      })
    })
    fs.unlinkSync(marker)
    const updated = JSON.stringify({ ...manifest, name: 'Renamed Cabinet' })
    fs.writeFileSync(path.join(root, 'manifest.json'), updated)
    await vi.waitFor(
      () => {
        expect(fs.readFileSync(path.join(target, 'manifest.json'), 'utf8')).toBe(updated)
        expect(fs.existsSync(marker)).toBe(true)
      },
      { timeout: 3000 }
    )
    expect(fs.readFileSync(path.join(root, 'dist/manifest.json'), 'utf8')).toBe(updated)
  } finally {
    await watcher.close()
  }
})

it('keeps the last deployment intact after a failed or incomplete rebuild', async () => {
  await buildPlugin('development')
  expect(fs.readdirSync(target).toSorted()).toEqual([
    '.hotreload',
    'main.js',
    'manifest.json',
    'styles.css'
  ])
  fs.unlinkSync(path.join(target, '.hotreload'))
  const deployed = () =>
    ['main.js', 'manifest.json', 'styles.css'].map((file) =>
      fs.readFileSync(path.join(target, file), 'utf8')
    )
  const previous = deployed()
  fs.writeFileSync(
    path.join(root, 'manifest.json'),
    JSON.stringify({ ...manifest, version: '1.0.1' })
  )
  fs.writeFileSync(path.join(root, 'entry.js'), 'export const value = ;')
  await expect(buildPlugin('development')).rejects.toThrow(/entry\.js/)
  expect(deployed()).toEqual(previous)
  expect(fs.existsSync(path.join(target, '.hotreload'))).toBe(false)

  // The previous styles.css still exists in dist but is absent from the new bundle.
  fs.writeFileSync(path.join(root, 'entry.js'), 'export const value = 2')
  await expect(buildPlugin('development')).rejects.toThrow(/styles\.css/)
  expect(deployed()).toEqual(previous)
  expect(fs.existsSync(path.join(target, '.hotreload'))).toBe(false)
})

it.each(['main.js', 'styles.css', 'manifest.json'])(
  'protects an unrelated %s in the target',
  async (file) => {
    fs.mkdirSync(target)
    const original = JSON.stringify({ id: 'other' })
    fs.writeFileSync(path.join(target, file), original)
    await expect(buildPlugin('development')).rejects.toThrow(/Refusing/)
    expect(fs.readdirSync(target)).toEqual([file])
    expect(fs.readFileSync(path.join(target, file), 'utf8')).toBe(original)
  }
)

function runReleaseScript(name: string, env = process.env) {
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true })
  const script = path.join('scripts', name)
  fs.copyFileSync(path.resolve(import.meta.dirname, '../..', script), path.join(root, script))
  return spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env })
}

it('rejects a stale manifest even when versions match', async () => {
  await buildPlugin('release')
  expect(runReleaseScript('verify-release.ts').status).toBe(0)
  fs.writeFileSync(
    path.join(root, 'dist/manifest.json'),
    JSON.stringify({ ...manifest, name: 'Stale' })
  )
  const result = runReleaseScript('verify-release.ts')
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('dist/manifest.json')
})

it.each([
  ['main.js', '//# sourceMappingURL=data:application/json;base64,e30='],
  ['styles.css', '/*# sourceMappingURL=data:application/json;base64,e30= */']
])('rejects inline source maps in %s', async (file, comment) => {
  await buildPlugin('release')
  fs.appendFileSync(path.join(root, 'dist', file), '\n' + comment)
  const result = runReleaseScript('verify-release.ts')
  expect(result.status).toBe(1)
  expect(result.stderr).toContain(`Inline source map found in dist/${file}`)
})

it('preserves the previous ZIP and removes staging files when zip is unavailable', async () => {
  await buildPlugin('release')
  const release = path.join(root, 'release')
  fs.mkdirSync(release)
  const file = 'cabinet-1.0.0.zip'
  fs.writeFileSync(path.join(release, file), 'previous archive')
  const result = runReleaseScript('package-release.ts', { ...process.env, PATH: root })
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('ENOENT')
  expect(fs.readdirSync(release)).toEqual([file])
  expect(fs.readFileSync(path.join(release, file), 'utf8')).toBe('previous archive')
})
