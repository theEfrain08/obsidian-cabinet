import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { Plugin, ResolvedConfig } from 'vite'

const DEPLOY_FILES = ['manifest.json', 'main.js', 'styles.css'] as const

export interface ObsidianPluginOptions {
  rootDir: string
  outDir: string
  mode: string
}

function readEnvLocal(rootDir: string, key: string): string {
  const envFile = path.join(rootDir, '.env.local')
  if (!fs.existsSync(envFile)) return ''

  const lines = fs.readFileSync(envFile, 'utf8').split(/\r?\n/)
  for (const raw of lines) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    if (line.slice(0, eq).trim() !== key) continue

    let value = line.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    return value
  }

  return ''
}

function readManifestId(manifestPath: string): string | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'id' in parsed &&
      typeof parsed.id === 'string' &&
      parsed.id.trim().length > 0
    ) {
      return parsed.id.trim()
    }
    return null
  } catch {
    return null
  }
}

function resolveDeployDir(rootDir: string, outDir: string, mode: string): string {
  if (mode !== 'development' || process.env.NO_DEPLOY === '1') return ''

  const raw = (
    process.env.OBSIDIAN_PLUGIN_DIR || readEnvLocal(rootDir, 'OBSIDIAN_PLUGIN_DIR')
  ).trim()
  if (!raw) return ''

  const expanded =
    raw === '~'
      ? os.homedir()
      : raw.startsWith('~/') || raw.startsWith('~\\')
        ? path.join(os.homedir(), raw.slice(2))
        : raw

  const resolved = path.resolve(rootDir, expanded)
  if (resolved === path.resolve(rootDir) || resolved === path.resolve(outDir)) return ''
  return resolved
}

export function obsidianPlugin(options: ObsidianPluginOptions): Plugin {
  const { rootDir, outDir, mode } = options
  const rootManifestPath = path.join(rootDir, 'manifest.json')
  let resolvedOutDir = path.resolve(rootDir, outDir)

  return {
    name: 'cabinet-obsidian-deploy',
    apply: 'build',
    configResolved(config: ResolvedConfig) {
      resolvedOutDir = path.resolve(config.root, config.build.outDir)
    },
    buildStart() {
      this.addWatchFile(rootManifestPath)
    },
    writeBundle(_output, bundle) {
      const outManifestPath = path.join(resolvedOutDir, 'manifest.json')
      const expectedId = readManifestId(rootManifestPath)
      if (!expectedId) {
        throw new Error(`Invalid root manifest.json: missing string "id" at ${rootManifestPath}`)
      }
      // A watch rebuild can leave files from an earlier build on disk.
      const sizes = ['main.js', 'styles.css'].map((file) => {
        const stat = fs.statSync(path.join(resolvedOutDir, file), { throwIfNoEntry: false })
        if (!Object.hasOwn(bundle, file) || !stat?.isFile() || stat.size === 0) {
          throw new Error(`Incomplete Cabinet build: missing or empty ${file}.`)
        }
        return `${file} ${(stat.size / 1024).toFixed(1)} KB`
      })
      if (path.resolve(rootManifestPath) !== path.resolve(outManifestPath)) {
        fs.copyFileSync(rootManifestPath, outManifestPath)
      }
      const relativeOutDir = path.relative(rootDir, resolvedOutDir) || '.'

      console.info(`[cabinet] bundle ready (${relativeOutDir}) | ${sizes.join(' | ')}`)

      const deployDir = resolveDeployDir(rootDir, resolvedOutDir, mode)
      if (!deployDir) return

      const targetManifestPath = path.join(deployDir, 'manifest.json')
      const installed = fs.existsSync(targetManifestPath)
      if (installed) {
        const existingId = readManifestId(targetManifestPath)
        if (existingId !== expectedId) {
          throw new Error(
            `Refusing to deploy "${expectedId}" into ${deployDir}: existing manifest.json has id "${existingId ?? 'invalid'}"`
          )
        }
      }

      for (const file of [...DEPLOY_FILES, '.hotreload']) {
        const target = path.join(deployDir, file)
        const existing = fs.lstatSync(target, { throwIfNoEntry: false })
        if (existing && (!existing.isFile() || !installed)) {
          throw new Error(`Refusing to overwrite ${target} without a matching plugin installation.`)
        }
      }

      fs.mkdirSync(deployDir, { recursive: true })
      for (const file of DEPLOY_FILES) {
        fs.copyFileSync(path.join(resolvedOutDir, file), path.join(deployDir, file))
      }
      fs.writeFileSync(path.join(deployDir, '.hotreload'), '', 'utf8')

      console.info(`[cabinet] synced ${DEPLOY_FILES.join(', ')}, .hotreload -> ${deployDir}`)
    }
  }
}
