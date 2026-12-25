import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST_DIR = path.join(ROOT_DIR, 'dist')
const RELEASE_DIR = path.join(ROOT_DIR, 'release')
const RELEASE_FILES = ['main.js', 'manifest.json', 'styles.css'] as const

function readVersion(): string {
  const parsed: unknown = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'manifest.json'), 'utf8'))
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'version' in parsed &&
    typeof parsed.version === 'string' &&
    parsed.version.trim().length > 0
  ) {
    return parsed.version.trim()
  }
  throw new Error('Missing valid version string in manifest.json.')
}

function main(): void {
  const distEntries = fs.readdirSync(DIST_DIR).toSorted()
  const expectedSorted = [...RELEASE_FILES].toSorted()
  if (
    distEntries.length !== expectedSorted.length ||
    distEntries.some((entry, idx) => entry !== expectedSorted[idx])
  ) {
    throw new Error(
      `Expected dist/ to contain exactly [${expectedSorted.join(', ')}], found [${distEntries.join(', ')}].`
    )
  }

  const version = readVersion()
  fs.mkdirSync(RELEASE_DIR, { recursive: true })
  const zipPath = path.join(RELEASE_DIR, `cabinet-${version}.zip`)
  if (fs.existsSync(zipPath)) {
    fs.rmSync(zipPath)
  }

  const sourcePaths = RELEASE_FILES.map((file) => path.join(DIST_DIR, file))
  execFileSync('zip', ['-j', '-X', zipPath, ...sourcePaths], { stdio: 'inherit' })

  const zipBuf = fs.readFileSync(zipPath)
  const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex')
  const listing = execFileSync('unzip', ['-l', zipPath], { encoding: 'utf8' })

  console.info(`[cabinet] packaged ${path.relative(ROOT_DIR, zipPath)}`)
  console.info(`  size: ${zipBuf.byteLength} B (${(zipBuf.byteLength / 1024).toFixed(1)} KB)`)
  console.info(`  sha256: ${sha256}`)
  console.info(listing.trim())
}

main()
