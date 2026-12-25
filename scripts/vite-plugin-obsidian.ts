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
  if (mode === 'release' || process.env.NO_DEPLOY === '1') return ''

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

function formatKb(filePath: string): string {
  if (!fs.existsSync(filePath)) return 'missing'
  const bytes = fs.statSync(filePath).size
  return `${(bytes / 1024).toFixed(1)} KB`
}

export function obsidianPlugin(options: ObsidianPluginOptions): Plugin {
  const { rootDir, outDir, mode } = options
  let isWatch = false
  let resolvedOutDir = path.resolve(rootDir, outDir)

  return {
    name: 'cabinet-obsidian-deploy',
    apply: 'build',
    configResolved(config: ResolvedConfig) {
      isWatch = config.build.watch !== null
      resolvedOutDir = path.resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      fs.mkdirSync(resolvedOutDir, { recursive: true })

      const rootManifestPath = path.join(rootDir, 'manifest.json')
      const outManifestPath = path.join(resolvedOutDir, 'manifest.json')
      if (
        fs.existsSync(rootManifestPath) &&
        path.resolve(rootManifestPath) !== path.resolve(outManifestPath)
      ) {
        fs.copyFileSync(rootManifestPath, outManifestPath)
      }

      const mainJsPath = path.join(resolvedOutDir, 'main.js')
      const stylesCssPath = path.join(resolvedOutDir, 'styles.css')
      const relativeOutDir = path.relative(rootDir, resolvedOutDir) || '.'

      console.info(
        `[cabinet] bundle ready (${relativeOutDir}) | main.js ${formatKb(mainJsPath)} | styles.css ${formatKb(stylesCssPath)}`
      )

      const deployDir = resolveDeployDir(rootDir, resolvedOutDir, mode)
      if (!deployDir) return

      const expectedId = readManifestId(rootManifestPath)
      if (!expectedId) {
        throw new Error(`Invalid root manifest.json: missing string "id" at ${rootManifestPath}`)
      }

      const targetManifestPath = path.join(deployDir, 'manifest.json')
      if (fs.existsSync(targetManifestPath)) {
        const existingId = readManifestId(targetManifestPath)
        if (existingId !== expectedId) {
          throw new Error(
            `Refusing to deploy "${expectedId}" into ${deployDir}: existing manifest.json has id "${existingId ?? 'invalid'}"`
          )
        }
      }

      fs.mkdirSync(deployDir, { recursive: true })
      const copied: string[] = []
      for (const file of DEPLOY_FILES) {
        const src = path.join(resolvedOutDir, file)
        if (!fs.existsSync(src)) continue
        fs.copyFileSync(src, path.join(deployDir, file))
        copied.push(file)
      }

      const writeHotreload = isWatch || mode === 'development'
      if (writeHotreload) {
        fs.writeFileSync(path.join(deployDir, '.hotreload'), '', 'utf8')
        copied.push('.hotreload')
      }

      console.info(`[cabinet] synced ${copied.join(', ')} -> ${deployDir}`)
    }
  }
}
