import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST_DIR = path.join(ROOT_DIR, 'dist')
const EXPECTED_FILES = ['main.js', 'manifest.json', 'styles.css'] as const
const FORBIDDEN_MAIN_PATTERNS = [
  'Cabinet-JXA-',
  '--check-denial',
  'interactionNotAllowed',
  'animate-ui.com/r/',
  'https://cdn',
  'unpkg.com',
  'jsdelivr',
  'i18next-http-backend',
  'i18next-browser-languagedetector',
  'locize'
] as const
const REQUIRED_CSS_SELECTORS = ['.cb-root', '.cb-view-content'] as const

export function verifyRuntimeSource(source: string): void {
  for (const pattern of FORBIDDEN_MAIN_PATTERNS) {
    if (source.includes(pattern)) {
      throw new Error(`Forbidden string "${pattern}" found in dist/main.js.`)
    }
  }
  if (
    /\bCabinet-[\w-]+\.mjs\b|(?:^|["'\s])(?:\.\.?\/)*(?:docs|tests|\.agents|\.codex)\//.test(source)
  ) {
    throw new Error('Local development file referenced in dist/main.js.')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readJsonRecord(filePath: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  if (!isRecord(parsed)) {
    throw new Error(`Expected JSON object in ${filePath}`)
  }
  return parsed
}

function readString(record: Record<string, unknown>, key: string, label: string): string {
  const val = record[key]
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new Error(`Expected non-empty string "${key}" in ${label}`)
  }
  return val
}

function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

function main(): void {
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error(`Missing dist directory at ${DIST_DIR}. Run "pnpm build:release" first.`)
  }

  const distEntries = fs.readdirSync(DIST_DIR).toSorted()
  const expectedSorted = [...EXPECTED_FILES].toSorted()
  if (
    distEntries.length !== expectedSorted.length ||
    distEntries.some((entry, idx) => entry !== expectedSorted[idx])
  ) {
    throw new Error(
      `Expected dist/ to contain exactly [${expectedSorted.join(', ')}], found [${distEntries.join(', ')}].`
    )
  }

  const pkg = readJsonRecord(path.join(ROOT_DIR, 'package.json'))
  const rootManifest = readJsonRecord(path.join(ROOT_DIR, 'manifest.json'))
  const distManifest = readJsonRecord(path.join(DIST_DIR, 'manifest.json'))
  const versions = readJsonRecord(path.join(ROOT_DIR, 'versions.json'))

  const pkgVersion = readString(pkg, 'version', 'package.json')
  const manifestId = readString(rootManifest, 'id', 'manifest.json')
  const manifestVersion = readString(rootManifest, 'version', 'manifest.json')
  const minAppVersion = readString(rootManifest, 'minAppVersion', 'manifest.json')
  const distManifestId = readString(distManifest, 'id', 'dist/manifest.json')
  const distManifestVersion = readString(distManifest, 'version', 'dist/manifest.json')
  const distMinAppVersion = readString(distManifest, 'minAppVersion', 'dist/manifest.json')

  if (manifestId !== 'cabinet' || distManifestId !== 'cabinet') {
    throw new Error(`Expected manifest id "cabinet", got "${manifestId}" / "${distManifestId}".`)
  }
  if (rootManifest.isDesktopOnly !== true || distManifest.isDesktopOnly !== true) {
    throw new Error('Expected isDesktopOnly: true in manifest.json and dist/manifest.json.')
  }
  if (pkgVersion !== manifestVersion || manifestVersion !== distManifestVersion) {
    throw new Error(
      `Version mismatch: package.json=${pkgVersion}, manifest.json=${manifestVersion}, dist/manifest.json=${distManifestVersion}.`
    )
  }
  if (minAppVersion !== distMinAppVersion) {
    throw new Error(
      `minAppVersion mismatch: manifest.json=${minAppVersion}, dist/manifest.json=${distMinAppVersion}.`
    )
  }
  if (versions[manifestVersion] !== minAppVersion) {
    throw new Error(
      `versions.json["${manifestVersion}"] must equal "${minAppVersion}", got "${String(versions[manifestVersion])}".`
    )
  }

  const mainJsBuffer = fs.readFileSync(path.join(DIST_DIR, 'main.js'))
  const stylesCssBuffer = fs.readFileSync(path.join(DIST_DIR, 'styles.css'))
  if (mainJsBuffer.byteLength === 0 || stylesCssBuffer.byteLength === 0) {
    throw new Error('dist/main.js and dist/styles.css must be non-empty.')
  }

  verifyRuntimeSource(mainJsBuffer.toString('utf8'))

  const stylesText = stylesCssBuffer.toString('utf8')
  for (const selector of REQUIRED_CSS_SELECTORS) {
    if (!stylesText.includes(selector)) {
      throw new Error(`Missing Cabinet selector "${selector}" in dist/styles.css.`)
    }
  }

  console.info(
    `[cabinet] release verification passed (v${manifestVersion}, minApp ${minAppVersion})`
  )
  for (const file of EXPECTED_FILES) {
    const buf = fs.readFileSync(path.join(DIST_DIR, file))
    console.info(`  ${file}: ${buf.byteLength} B | sha256=${sha256Hex(buf)}`)
  }
}

if (import.meta.main) main()
