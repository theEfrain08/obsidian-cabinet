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
  // Keep the last good archive until the replacement passes both checks.
  const staging = fs.mkdtempSync(path.join(RELEASE_DIR, '.cabinet-'))
  try {
    const candidate = path.join(staging, 'cabinet.zip')
    execFileSync('zip', ['-j', '-X', candidate, ...RELEASE_FILES], {
      cwd: DIST_DIR,
      stdio: 'inherit'
    })
    execFileSync('unzip', ['-tqq', candidate])
    const listing = execFileSync('unzip', ['-Z1', candidate], { encoding: 'utf8' })
    const entries = listing.trimEnd().split(/\r?\n/).toSorted()
    if (
      entries.length !== expectedSorted.length ||
      entries.some((file, i) => file !== expectedSorted[i])
    ) {
      throw new Error(`Unexpected release archive contents: ${entries.join(', ')}.`)
    }
    const zipBuf = fs.readFileSync(candidate)
    const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex')
    fs.renameSync(candidate, zipPath)
    console.info(`[cabinet] packaged ${path.relative(ROOT_DIR, zipPath)}`)
    console.info(`  size: ${zipBuf.byteLength} B (${(zipBuf.byteLength / 1024).toFixed(1)} KB)`)
    console.info(`  sha256: ${sha256}`)
    console.info(listing.trim())
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

main()
