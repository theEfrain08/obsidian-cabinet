import { TFile } from 'obsidian'
import type { Vault } from 'obsidian'

import { DATA_FORMAT } from './data-format'
import {
  getAstObjectField,
  JsonFidelityError,
  jsValueToJsonAst,
  mergeManagedIdArray,
  mergeManagedObject,
  mergeManagedRecordMap,
  parseJsonAst,
  stringifyJsonAst
} from './json-fidelity.ts'
import type { JsonAstNode, JsonAstObject } from './json-fidelity.ts'
import {
  applyRecordPatch,
  createRecordMarkdown,
  parseRecordMarkdown,
  recordVersionError,
  RecordConflictError,
  RecordCorruptError,
  RecordWriteError,
  StaleNoteError
} from './markdown.ts'
import type { ApplyRecordPatchResult, CreateRecordInput, CreateRecordResult } from './markdown.ts'
import { buildStarterPresetConfigs } from './presets.ts'
import type { PresetLanguage } from './presets.ts'
import {
  createVaultKeyBundle,
  parseCipherEnvelopeHeader,
  inspectVaultKeyMarkdown,
  persistAndVerifyDeviceSecret,
  wipeBytes
} from './protection.ts'
import type { DeviceAuthStorage, VaultKeyConfig } from './protection.ts'
import {
  assertImmutableFieldLocks,
  countFieldReferences,
  countTemplateReferences,
  FIELD_KIND_SPECS,
  generateRecordId,
  isRecordWritable,
  mergeTemplateEditIntoSchema,
  resolveTemplateFields,
  SCHEMA_FORMAT,
  SCHEMA_VERSION,
  parseDirectorySettings,
  parseJsonConfig,
  parseSchemaConfig,
  parseViewsConfig,
  validateIconAssetBytes,
  validateRecordIdentity
} from './records.ts'
import type {
  ConfigParseResult,
  DirectoryLanguage,
  DirectorySettings,
  FieldKind,
  FieldProtection,
  LocalFieldEntry,
  ParsedRecord,
  RecordIssue,
  RecordPatch,
  RecordSnapshot,
  SchemaConfig,
  ViewsConfig
} from './records.ts'
import { addTemplateToViewInConfig, applyViewLayoutPatch } from './views.ts'
import type { TableLayoutPatch, ViewLayoutTarget } from './views.ts'

export type { DirectoryLanguage, DirectorySettings } from './records.ts'

const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/

export interface VaultIO {
  exists(path: string): Promise<boolean>
  list(
    dir: string
  ): Promise<{ readonly files: readonly string[]; readonly folders: readonly string[] }>
  read(path: string): Promise<string>
  readBinary(path: string): Promise<ArrayBuffer>
  stat(path: string): Promise<{ readonly mtime: number } | null>
  mkdir(path: string): Promise<void>
  create(path: string, content: string): Promise<void>
  writeBinary(path: string, data: ArrayBuffer): Promise<void>
  process(path: string, fn: (current: string) => string): Promise<string>
  remove(path: string): Promise<void>
}

export interface DirectoryPaths {
  readonly rootDir: string
  readonly configDir: string
  readonly schemaPath: string
  readonly viewsPath: string
  readonly settingsPath: string
  readonly vaultKeyPath: string
  readonly iconsDir: string
  readonly recordsDir: string
}

export class DirectoryInitError extends Error {
  readonly reason?: string

  constructor(message: string, reason?: string) {
    super(message)
    this.name = 'DirectoryInitError'
    if (reason !== undefined) {
      this.reason = reason
    }
  }
}

export class DirectorySettingsConflictError extends Error {
  constructor(message = 'Directory settings changed externally before saving.') {
    super(message)
    this.name = 'DirectorySettingsConflictError'
  }
}

export class DirectorySchemaConflictError extends Error {
  constructor(message = 'Directory schema changed externally before saving.') {
    super(message)
    this.name = 'DirectorySchemaConflictError'
  }
}

export class DirectoryViewsConflictError extends Error {
  constructor(message = 'Directory views changed externally before saving.') {
    super(message)
    this.name = 'DirectoryViewsConflictError'
  }
}

export class DirectorySchemaLockError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DirectorySchemaLockError'
  }
}

export class DirectoryReferenceInUseError extends Error {
  readonly entityKind: 'field' | 'template'
  readonly entityId: string
  readonly templateRefs: number
  readonly recordRefs: number
  readonly recordRefPaths: readonly string[]
  readonly scanComplete: boolean
  readonly unverifiablePaths: readonly string[]

  constructor(
    entityKind: 'field' | 'template',
    entityId: string,
    templateRefs: number,
    recordRefs: number,
    scanComplete = true,
    unverifiablePaths: readonly string[] = [],
    recordRefPaths: readonly string[] = []
  ) {
    const unverifiableList =
      unverifiablePaths.length > 0 ? ` [${unverifiablePaths.slice(0, 5).join(', ')}]` : ''
    const refList = recordRefPaths.length > 0 ? ` [${recordRefPaths.slice(0, 5).join(', ')}]` : ''
    super(
      !scanComplete || unverifiablePaths.length > 0
        ? `Cannot delete ${entityKind} "${entityId}" because record references could not be verified (scanComplete: ${scanComplete}, unverifiable: ${unverifiablePaths.length})${unverifiableList}.`
        : `Cannot delete ${entityKind} "${entityId}" while referenced (templates: ${templateRefs}, records: ${recordRefs})${refList}.`
    )
    this.name = 'DirectoryReferenceInUseError'
    this.entityKind = entityKind
    this.entityId = entityId
    this.templateRefs = templateRefs
    this.recordRefs = recordRefs
    this.recordRefPaths = recordRefPaths
    this.scanComplete = scanComplete
    this.unverifiablePaths = unverifiablePaths
  }
}

export class InvalidIconAssetError extends Error {
  readonly reason: 'empty' | 'too-large' | 'unsupported-format'

  constructor(reason: 'empty' | 'too-large' | 'unsupported-format') {
    super(`Invalid icon asset (${reason}).`)
    this.name = 'InvalidIconAssetError'
    this.reason = reason
  }
}

export class WriteQueueCancelledError extends Error {
  readonly expectedEpoch: number
  readonly currentEpoch: number

  constructor(expectedEpoch: number, currentEpoch: number) {
    super(
      `Queued write cancelled (expected epoch ${expectedEpoch}, current epoch ${currentEpoch}).`
    )
    this.name = 'WriteQueueCancelledError'
    this.expectedEpoch = expectedEpoch
    this.currentEpoch = currentEpoch
  }
}

export type DirectoryInspectionFailureReason =
  | 'invalid-path'
  | 'unreadable-directory'
  | 'missing-vault-key'
  | 'missing-config-file'
  | 'unreadable-config'
  | 'unsupported-version'
  | 'invalid-schema'
  | 'invalid-views'
  | 'invalid-settings'
  | 'invalid-vault-key'

export type DirectoryInspectionResult =
  | { readonly kind: 'empty'; readonly rootDir: string }
  | {
      readonly kind: 'cabinet-valid'
      readonly rootDir: string
      readonly schema: SchemaConfig
      readonly schemaRaw: string
      readonly views: ViewsConfig
      readonly viewsRaw: string | null
      readonly viewsCorruptDetail?: string
      readonly settings: DirectorySettings
      readonly settingsRaw: string
      readonly vaultKey: VaultKeyConfig
      readonly vaultKeyMtime: number
    }
  | {
      readonly kind: 'corrupt-or-partial'
      readonly rootDir: string
      readonly reason: DirectoryInspectionFailureReason
      readonly detail?: string
    }

export interface InspectDirectoryOptions {
  readonly knownKeyId?: string | null
  readonly minIterations?: number
  readonly allowCorruptViewsFallback?: boolean
}

export interface InitializeDirectoryOptions {
  readonly language?: DirectoryLanguage
  readonly displayLanguage?: PresetLanguage
  readonly includeStarterPresets?: boolean
  readonly kdfIterations?: number
  readonly minIterations?: number
  readonly knownKeyId?: string | null
}

export interface InitializeDirectoryResult {
  readonly inspection: Extract<DirectoryInspectionResult, { readonly kind: 'cabinet-valid' }> & {
    readonly viewsRaw: string
  }
  readonly recoveryCredential: string
}

interface UnreadableRecordEntry {
  readonly path: string
  readonly error: string
}

export interface FinalizedRecordsSummary {
  readonly recordsByPath: Record<string, ParsedRecord>
  readonly hasEncryptedData: boolean
  readonly mismatchedKeyPaths: readonly string[]
  readonly versionError?: string
}

export function finalizeLoadedRecords(
  rawRecordsByPath: Readonly<Record<string, ParsedRecord>>,
  expectedKeyId: string
): FinalizedRecordsSummary {
  const recordsByPath: Record<string, ParsedRecord> = {}
  const pathsByRecordId = new Map<string, string[]>()
  const mismatchedKeyPathSet = new Set<string>()
  let hasEncryptedData = false
  let versionError: string | undefined

  const sortedPaths = Object.keys(rawRecordsByPath).toSorted()
  for (const path of sortedPaths) {
    const rawRecord = rawRecordsByPath[path]
    if (!rawRecord) continue
    versionError ??= recordVersionError(rawRecord)
    const cleanIssues = rawRecord.issues.some((issue) => issue.kind === 'duplicate-record-id')
      ? rawRecord.issues.filter((issue) => issue.kind !== 'duplicate-record-id')
      : rawRecord.issues
    const record: ParsedRecord =
      cleanIssues === rawRecord.issues ? rawRecord : { ...rawRecord, issues: cleanIssues }
    recordsByPath[path] = record

    if (record.recordId.length > 0) {
      const existing = pathsByRecordId.get(record.recordId)
      if (existing) {
        existing.push(path)
      } else {
        pathsByRecordId.set(record.recordId, [path])
      }
    }

    if (
      Object.values(record.fields).some((entry) => entry.encrypted !== undefined) ||
      record.localFields.some((local) => local.encrypted !== undefined)
    ) {
      hasEncryptedData = true
    }
    if (findRecordKeyMismatches(record, expectedKeyId).length > 0) {
      mismatchedKeyPathSet.add(path)
    }
  }

  for (const [recordId, collidingPaths] of pathsByRecordId) {
    if (collidingPaths.length <= 1) {
      continue
    }
    const issue: RecordIssue = {
      kind: 'duplicate-record-id',
      message: `Duplicate recordId "${recordId}" found in: ${collidingPaths.join(', ')}`
    }
    for (const path of collidingPaths) {
      const record = recordsByPath[path]
      if (!record) {
        continue
      }
      recordsByPath[path] = {
        ...record,
        issues: [...record.issues, issue]
      }
    }
  }

  return {
    recordsByPath,
    hasEncryptedData,
    ...(versionError ? { versionError } : {}),
    mismatchedKeyPaths: [...mismatchedKeyPathSet].toSorted()
  }
}

export function assertQueueEpoch(queue: WriteQueue, expectedEpoch: number): void {
  const currentEpoch = queue.getEpoch()
  if (currentEpoch !== expectedEpoch) {
    throw new WriteQueueCancelledError(expectedEpoch, currentEpoch)
  }
}

function assertCiphertextHeadersMatchKey(
  expectedKeyId: string,
  encryptedValues: Readonly<Record<string, string>> | undefined,
  localFields: readonly LocalFieldEntry[] | undefined
): void {
  if (encryptedValues) {
    for (const [fieldId, ciphertext] of Object.entries(encryptedValues)) {
      if (parseCipherEnvelopeHeader(ciphertext)?.keyId !== expectedKeyId) {
        throw new RecordWriteError(
          `Ciphertext for field "${fieldId}" does not match expected vault key.`
        )
      }
    }
  }
  if (localFields) {
    for (const local of localFields) {
      if (
        local.encrypted !== undefined &&
        parseCipherEnvelopeHeader(local.encrypted)?.keyId !== expectedKeyId
      ) {
        throw new RecordWriteError(
          `Ciphertext for local field "${local.id}" does not match expected vault key.`
        )
      }
    }
  }
}

export interface DirectoryRecordsLoadResult {
  readonly recordsByPath: Readonly<Record<string, ParsedRecord>>
  readonly snapshotsByPath: Readonly<Record<string, RecordSnapshot>>
  readonly hasEncryptedData: boolean
  readonly mismatchedKeyPaths: readonly string[]
  readonly versionError?: string
  readonly unreadablePaths: readonly UnreadableRecordEntry[]
}

export function findRecordKeyMismatches(
  record: ParsedRecord,
  expectedKeyId: string
): readonly string[] {
  const mismatches: string[] = []
  for (const [fieldId, entry] of Object.entries(record.fields)) {
    if (entry.encrypted !== undefined) {
      const header = parseCipherEnvelopeHeader(entry.encrypted)
      if (header?.keyId !== expectedKeyId) {
        mismatches.push(`field:${fieldId}`)
      }
    }
  }
  for (const local of record.localFields) {
    if (local.encrypted !== undefined) {
      const header = parseCipherEnvelopeHeader(local.encrypted)
      if (header?.keyId !== expectedKeyId) {
        mismatches.push(`local:${local.id}`)
      }
    }
  }
  return mismatches
}

export interface WriteQueue {
  getEpoch(): number
  advanceEpoch(): number
  enqueue<T>(expectedEpoch: number, task: () => Promise<T>): Promise<T>
}

export function normalizeDirectoryPath(raw: string): string | null {
  const trimmed = raw.trim().replaceAll('\\', '/')
  if (trimmed.length === 0 || trimmed.includes('\0')) {
    return null
  }
  if (trimmed.startsWith('/') || WINDOWS_DRIVE_RE.test(trimmed)) {
    return null
  }
  const withoutTrailing = trimmed.replace(/\/+$/, '')
  if (withoutTrailing.length === 0) {
    return null
  }

  const segments: string[] = []
  for (const part of withoutTrailing.split('/')) {
    if (part === '' || part === '.') {
      continue
    }
    if (part === '..') {
      return null
    }
    segments.push(part)
  }
  if (segments.length === 0) {
    return null
  }
  return segments.join('/')
}

function assertVaultPath(raw: string): string {
  const normalized = normalizeDirectoryPath(raw)
  if (normalized === null) {
    throw new Error(`Invalid vault-relative path: "${raw}"`)
  }
  return normalized
}

export function directoryPaths(rootDir: string): DirectoryPaths {
  const root = assertVaultPath(rootDir)
  const configDir = `${root}/_config`
  return {
    rootDir: root,
    configDir,
    schemaPath: `${configDir}/schema.json`,
    viewsPath: `${configDir}/views.json`,
    settingsPath: `${configDir}/settings.json`,
    vaultKeyPath: `${configDir}/vault-key.md`,
    iconsDir: `${configDir}/icons`,
    recordsDir: `${root}/records`
  }
}

export function createObsidianVaultIO(vault: Vault): VaultIO {
  return {
    async exists(path: string): Promise<boolean> {
      return vault.adapter.exists(assertVaultPath(path))
    },
    async list(
      dir: string
    ): Promise<{ readonly files: readonly string[]; readonly folders: readonly string[] }> {
      const listed = await vault.adapter.list(assertVaultPath(dir))
      return {
        files: [...listed.files],
        folders: [...listed.folders]
      }
    },
    async read(path: string): Promise<string> {
      return vault.adapter.read(assertVaultPath(path))
    },
    async readBinary(path: string): Promise<ArrayBuffer> {
      return vault.adapter.readBinary(assertVaultPath(path))
    },
    async stat(path: string): Promise<{ readonly mtime: number } | null> {
      const result = await vault.adapter.stat(assertVaultPath(path))
      return result === null ? null : { mtime: result.mtime }
    },
    async mkdir(path: string): Promise<void> {
      await vault.adapter.mkdir(assertVaultPath(path))
    },
    async create(path: string, content: string): Promise<void> {
      await vault.create(assertVaultPath(path), content)
    },
    async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
      await vault.adapter.writeBinary(assertVaultPath(path), data)
    },
    async process(path: string, fn: (current: string) => string): Promise<string> {
      const normalized = assertVaultPath(path)
      const entry = vault.getAbstractFileByPath(normalized)
      if (entry instanceof TFile) {
        return vault.process(entry, fn)
      }
      return vault.adapter.process(normalized, fn)
    },
    async remove(path: string): Promise<void> {
      const normalized = assertVaultPath(path)
      const entry = vault.getAbstractFileByPath(normalized)
      if (entry instanceof TFile) {
        await vault.delete(entry)
        return
      }
      await vault.adapter.remove(normalized)
    }
  }
}

function baseName(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx === -1 ? path : path.slice(idx + 1)
}

function isDirectChildPath(parentDir: string, entryPath: string): boolean {
  const normalized = normalizeDirectoryPath(entryPath)
  if (normalized === null) {
    return false
  }
  const prefix = `${parentDir}/`
  if (!normalized.startsWith(prefix)) {
    return false
  }
  return !normalized.slice(prefix.length).includes('/')
}

function isMarkdownPath(path: string): boolean {
  return path.toLowerCase().endsWith('.md')
}

export function formatConfigFailure(
  result: Extract<ConfigParseResult<unknown>, { readonly ok: false }>
): string {
  const prefix = result.file !== undefined ? `${result.file}: ` : ''
  const body = result.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path} — ${issue.message}` : issue.message))
    .join('; ')
  return `${prefix}${body}`
}

export async function inspectDataDirectory(
  io: VaultIO,
  rootDir: string,
  options?: InspectDirectoryOptions
): Promise<DirectoryInspectionResult> {
  const normalizedRoot = normalizeDirectoryPath(rootDir)
  if (normalizedRoot === null) {
    return {
      kind: 'corrupt-or-partial',
      rootDir,
      reason: 'invalid-path',
      detail: 'Storage directory path must be a non-empty vault-relative path without "..".'
    }
  }
  const paths = directoryPaths(normalizedRoot)

  if (!(await io.exists(paths.rootDir))) {
    return { kind: 'empty', rootDir: paths.rootDir }
  }

  let rootListing: { readonly files: readonly string[]; readonly folders: readonly string[] }
  try {
    rootListing = await io.list(paths.rootDir)
  } catch (err) {
    return {
      kind: 'corrupt-or-partial',
      rootDir: paths.rootDir,
      reason: 'unreadable-directory',
      detail: err instanceof Error ? err.message : String(err)
    }
  }

  if (rootListing.files.length === 0 && rootListing.folders.length === 0) {
    return { kind: 'empty', rootDir: paths.rootDir }
  }

  const [hasSchema, hasViews, hasSettings, hasVaultKey] = await Promise.all([
    io.exists(paths.schemaPath),
    io.exists(paths.viewsPath),
    io.exists(paths.settingsPath),
    io.exists(paths.vaultKeyPath)
  ])

  if (!hasVaultKey && !hasSchema && !hasViews && !hasSettings && !options?.knownKeyId) {
    return { kind: 'corrupt-or-partial', rootDir: paths.rootDir, reason: 'missing-config-file' }
  }

  if (!hasVaultKey) {
    let hasRecords = false
    if (await io.exists(paths.recordsDir)) {
      try {
        const recListing = await io.list(paths.recordsDir)
        hasRecords = recListing.files.length > 0
      } catch {
        hasRecords = false
      }
    }
    const detail = options?.knownKeyId
      ? `Missing "_config/vault-key.md" while known key "${options.knownKeyId}" is recorded.`
      : hasRecords
        ? 'Missing "_config/vault-key.md" while records/ contains files.'
        : 'Missing "_config/vault-key.md".'
    return {
      kind: 'corrupt-or-partial',
      rootDir: paths.rootDir,
      reason: 'missing-vault-key',
      detail
    }
  }

  const missingFiles: string[] = []
  if (!hasSchema) missingFiles.push('_config/schema.json')
  if (!hasViews) missingFiles.push('_config/views.json')
  if (!hasSettings) missingFiles.push('_config/settings.json')
  if (missingFiles.length > 0) {
    return {
      kind: 'corrupt-or-partial',
      rootDir: paths.rootDir,
      reason: 'missing-config-file',
      detail: `Missing required files: ${missingFiles.join(', ')}`
    }
  }

  return inspectDirectoryConfigs(io, paths, options)
}

// Recheck only the four config files before a queued write, even if a sync
// client changed them without delivering a vault event. Never rescan records.
export async function inspectDirectoryConfigs(
  io: VaultIO,
  paths: DirectoryPaths,
  options?: InspectDirectoryOptions
): Promise<Extract<DirectoryInspectionResult, { kind: 'cabinet-valid' | 'corrupt-or-partial' }>> {
  let schemaRaw: string
  let viewsRaw: string
  let settingsRaw: string
  let vaultKeyRaw: string
  try {
    ;[schemaRaw, viewsRaw, settingsRaw, vaultKeyRaw] = await Promise.all([
      io.read(paths.schemaPath),
      io.read(paths.viewsPath),
      io.read(paths.settingsPath),
      io.read(paths.vaultKeyPath)
    ])
  } catch (err) {
    return {
      kind: 'corrupt-or-partial',
      rootDir: paths.rootDir,
      reason: 'unreadable-config',
      detail: err instanceof Error ? err.message : String(err)
    }
  }

  const parsedSchema = parseJsonConfig(schemaRaw, parseSchemaConfig, '_config/schema.json')
  if (!parsedSchema.ok) {
    return {
      kind: 'corrupt-or-partial',
      rootDir: paths.rootDir,
      reason: parsedSchema.stage === 'version' ? 'unsupported-version' : 'invalid-schema',
      detail: formatConfigFailure(parsedSchema)
    }
  }

  const parsedViews = parseJsonConfig(viewsRaw, parseViewsConfig, '_config/views.json')
  let viewsCorruptDetail: string | undefined
  if (!parsedViews.ok) {
    if (parsedViews.stage === 'version' || !options?.allowCorruptViewsFallback) {
      return {
        kind: 'corrupt-or-partial',
        rootDir: paths.rootDir,
        reason: parsedViews.stage === 'version' ? 'unsupported-version' : 'invalid-views',
        detail: formatConfigFailure(parsedViews)
      }
    }
    viewsCorruptDetail = formatConfigFailure(parsedViews)
  }

  const parsedSettings = parseJsonConfig(
    settingsRaw,
    parseDirectorySettings,
    '_config/settings.json'
  )
  if (!parsedSettings.ok) {
    return {
      kind: 'corrupt-or-partial',
      rootDir: paths.rootDir,
      reason: parsedSettings.stage === 'version' ? 'unsupported-version' : 'invalid-settings',
      detail: formatConfigFailure(parsedSettings)
    }
  }

  const vaultKey = inspectVaultKeyMarkdown(
    vaultKeyRaw,
    options?.minIterations !== undefined ? { minIterations: options.minIterations } : undefined
  )
  if (!vaultKey.ok) {
    return {
      kind: 'corrupt-or-partial',
      rootDir: paths.rootDir,
      reason: vaultKey.mismatch ? 'unsupported-version' : 'invalid-vault-key',
      detail: vaultKey.mismatch
        ? `_config/vault-key.md — ${vaultKey.mismatch}`
        : '_config/vault-key.md is malformed or does not meet minimum KDF requirements.'
    }
  }

  const vaultKeyStat = await io.stat(paths.vaultKeyPath)
  return {
    kind: 'cabinet-valid',
    rootDir: paths.rootDir,
    schema: parsedSchema.data,
    schemaRaw,
    views: parsedViews.ok
      ? parsedViews.data
      : { version: DATA_FORMAT.views.version, defaultView: 'all', views: [] },
    viewsRaw: parsedViews.ok ? viewsRaw : null,
    ...(viewsCorruptDetail !== undefined ? { viewsCorruptDetail } : {}),
    settings: parsedSettings.data,
    settingsRaw,
    vaultKey: vaultKey.key,
    vaultKeyMtime: vaultKeyStat?.mtime ?? 0
  }
}

async function ensureDir(io: VaultIO, dir: string): Promise<void> {
  if (!(await io.exists(dir))) {
    await io.mkdir(dir)
  }
}

function serializeJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}

export async function initializeDataDirectory(
  io: VaultIO,
  rootDir: string,
  deviceAuth: DeviceAuthStorage,
  options?: InitializeDirectoryOptions
): Promise<InitializeDirectoryResult> {
  const precheck = await inspectDataDirectory(io, rootDir, {
    ...(options?.knownKeyId !== undefined ? { knownKeyId: options.knownKeyId } : {}),
    ...(options?.minIterations !== undefined ? { minIterations: options.minIterations } : {})
  })
  if (precheck.kind !== 'empty') {
    throw new DirectoryInitError(
      `Cannot initialize non-empty or invalid directory "${rootDir}" (${precheck.kind}).`,
      precheck.kind
    )
  }

  const paths = directoryPaths(precheck.rootDir)
  const language: DirectoryLanguage = options?.language ?? 'auto'
  const starter = options?.includeStarterPresets
    ? buildStarterPresetConfigs(options.displayLanguage ?? 'en')
    : null
  const schema: SchemaConfig = starter?.schema ?? {
    format: SCHEMA_FORMAT,
    version: SCHEMA_VERSION,
    options: {},
    lists: {},
    fields: {},
    templates: {}
  }
  const views: ViewsConfig = starter?.views ?? {
    version: DATA_FORMAT.views.version,
    defaultView: 'all',
    views: []
  }
  const settings: DirectorySettings = {
    version: DATA_FORMAT.settings.version,
    language,
    requireSystemAuth: false
  }
  const schemaRaw = serializeJson(schema)
  const viewsRaw = serializeJson(views)
  const settingsRaw = serializeJson(settings)

  const bundle = await createVaultKeyBundle(
    options?.kdfIterations !== undefined ? { kdfIterations: options.kdfIterations } : undefined
  )
  try {
    await ensureDir(io, paths.rootDir)
    await ensureDir(io, paths.configDir)
    await ensureDir(io, paths.iconsDir)
    await ensureDir(io, paths.recordsDir)

    // A sync can populate an initially empty directory during key generation.
    // Check all targets before creating files and never overwrite a late arrival.
    const targets = [paths.schemaPath, paths.viewsPath, paths.settingsPath, paths.vaultKeyPath]
    if ((await Promise.all(targets.map((path) => io.exists(path)))).some(Boolean)) {
      throw new DirectoryInitError('Configuration appeared during initialization.')
    }
    await io.create(paths.schemaPath, schemaRaw)
    await io.create(paths.viewsPath, viewsRaw)
    await io.create(paths.settingsPath, settingsRaw)
    await io.create(paths.vaultKeyPath, bundle.markdown)

    if (!persistAndVerifyDeviceSecret(deviceAuth, bundle.config.keyId, bundle.recoveryCredential)) {
      throw new DirectoryInitError(
        'Device authorization could not be verified in SecretStorage.',
        'device-auth-failed'
      )
    }

    const vaultKeyStat = await io.stat(paths.vaultKeyPath)
    return {
      inspection: {
        kind: 'cabinet-valid',
        rootDir: paths.rootDir,
        schema,
        schemaRaw,
        views,
        viewsRaw,
        settings,
        settingsRaw,
        vaultKey: bundle.config,
        vaultKeyMtime: vaultKeyStat?.mtime ?? 0
      },
      recoveryCredential: bundle.recoveryCredential
    }
  } finally {
    wipeBytes(bundle.dekBytes)
  }
}

export async function loadDirectoryRecords(
  io: VaultIO,
  rootDir: string,
  schema: SchemaConfig,
  expectedKeyId: string
): Promise<DirectoryRecordsLoadResult> {
  const paths = directoryPaths(rootDir)
  if (!(await io.exists(paths.recordsDir))) {
    return {
      recordsByPath: {},
      snapshotsByPath: {},
      hasEncryptedData: false,
      mismatchedKeyPaths: [],
      unreadablePaths: []
    }
  }

  const listing = await io.list(paths.recordsDir)
  const recordPaths = listing.files
    .map((file) => normalizeDirectoryPath(file))
    .filter(
      (file): file is string =>
        file !== null && isDirectChildPath(paths.recordsDir, file) && isMarkdownPath(file)
    )
    .toSorted()

  const rawRecordsByPath: Record<string, ParsedRecord> = {}
  const snapshotsByPath: Record<string, RecordSnapshot> = {}
  const unreadablePaths: UnreadableRecordEntry[] = []

  const loadedEntries = await Promise.all(
    recordPaths.map(async (path) => {
      try {
        const [content, stat] = await Promise.all([io.read(path), io.stat(path)])
        return { ok: true as const, path, content, stat }
      } catch (err) {
        return {
          ok: false as const,
          path,
          error: err instanceof Error ? err.message : String(err)
        }
      }
    })
  )

  for (const loaded of loadedEntries) {
    if (!loaded.ok) {
      unreadablePaths.push({ path: loaded.path, error: loaded.error })
      continue
    }
    const { path, content, stat } = loaded
    const parsed = parseRecordMarkdown(content, schema, {
      path,
      ...(stat !== null ? { mtime: stat.mtime } : {})
    })
    rawRecordsByPath[path] = parsed.record
    snapshotsByPath[path] = parsed.snapshot
  }

  const finalized = finalizeLoadedRecords(rawRecordsByPath, expectedKeyId)
  return {
    recordsByPath: finalized.recordsByPath,
    snapshotsByPath,
    hasEncryptedData: finalized.hasEncryptedData,
    mismatchedKeyPaths: finalized.mismatchedKeyPaths,
    ...(finalized.versionError ? { versionError: finalized.versionError } : {}),
    unreadablePaths
  }
}

export function createWriteQueue(beforeWrite?: (epoch: number) => Promise<void>): WriteQueue {
  let currentEpoch = 0
  let tail: Promise<void> = Promise.resolve()

  return {
    getEpoch(): number {
      return currentEpoch
    },
    advanceEpoch(): number {
      currentEpoch += 1
      return currentEpoch
    },
    enqueue<T>(expectedEpoch: number, task: () => Promise<T>): Promise<T> {
      if (expectedEpoch !== currentEpoch) {
        return Promise.reject(new WriteQueueCancelledError(expectedEpoch, currentEpoch))
      }
      const run = tail.then(async () => {
        if (expectedEpoch !== currentEpoch) {
          throw new WriteQueueCancelledError(expectedEpoch, currentEpoch)
        }
        if (beforeWrite) {
          await beforeWrite(expectedEpoch)
          if (expectedEpoch !== currentEpoch) {
            throw new WriteQueueCancelledError(expectedEpoch, currentEpoch)
          }
        }
        return task()
      })
      tail = run.then(
        () => undefined,
        () => undefined
      )
      return run
    }
  }
}

function optAst(value: unknown): JsonAstNode | undefined {
  return value === undefined ? undefined : jsValueToJsonAst(value)
}

function parseExistingJsonObjectAst(raw: string): JsonAstObject {
  const ast = parseJsonAst(raw)
  if (ast.kind !== 'object') {
    throw new JsonFidelityError('Expected JSON root object.')
  }
  return ast
}

function serializeAstFile(root: JsonAstObject): string {
  return `${stringifyJsonAst(root, 2)}\n`
}

function mergeSettingsJsonRaw(currentRaw: string, nextSettings: DirectorySettings): string {
  const existing = parseExistingJsonObjectAst(currentRaw)
  return serializeAstFile(
    mergeManagedObject(existing, [
      ['version', jsValueToJsonAst(nextSettings.version)],
      ['language', jsValueToJsonAst(nextSettings.language)],
      ['requireSystemAuth', jsValueToJsonAst(nextSettings.requireSystemAuth)]
    ])
  )
}

function mergeOptionAst(
  existing: JsonAstNode | undefined,
  option: SchemaConfig['options'][string]
): JsonAstObject {
  return mergeManagedObject(existing, [
    ['value', jsValueToJsonAst(option.value)],
    ['icon', optAst(option.icon)],
    ['color', optAst(option.color)],
    ['aliases', optAst(option.aliases)],
    ['description', optAst(option.description)]
  ])
}

function mergeListAst(
  existing: JsonAstNode | undefined,
  list: SchemaConfig['lists'][string]
): JsonAstObject {
  const existingObj = existing?.kind === 'object' ? existing : undefined
  const mergedItems = mergeManagedIdArray(
    getAstObjectField(existingObj, 'items'),
    list.items,
    (existingItem, item) =>
      mergeManagedObject(existingItem, [
        ['id', jsValueToJsonAst(item.id)],
        ['label', optAst(item.label)],
        ['enabled', optAst(item.enabled)]
      ])
  )
  return mergeManagedObject(existing, [
    ['name', jsValueToJsonAst(list.name)],
    ['kind', jsValueToJsonAst(list.kind)],
    ['items', mergedItems]
  ])
}

function mergeSharedFieldAst(
  existing: JsonAstNode | undefined,
  field: SchemaConfig['fields'][string]
): JsonAstObject {
  return mergeManagedObject(existing, [
    ['name', jsValueToJsonAst(field.name)],
    ['kind', jsValueToJsonAst(field.kind)],
    ['property', optAst(field.property)],
    ['description', optAst(field.description)],
    ['list', optAst(field.list)],
    ['multiple', optAst(field.multiple)],
    ['allowCustom', optAst(field.allowCustom)],
    ['multiline', optAst(field.multiline)],
    ['ui', optAst(field.ui)],
    ['enabled', optAst(field.enabled)],
    ['includeTime', optAst(field.includeTime)],
    ['includeTimezone', optAst(field.includeTimezone)]
  ])
}

function mergeTemplateUsageAst(
  existing: JsonAstObject | undefined,
  usage: SchemaConfig['templates'][string]['fields'][number]
): JsonAstObject {
  return mergeManagedObject(existing, [
    ['id', jsValueToJsonAst(usage.id)],
    ['label', optAst(usage.label)],
    ['description', optAst(usage.description)],
    ['list', optAst(usage.list)],
    ['required', optAst(usage.required)],
    ['protection', optAst(usage.protection)],
    ['ui', optAst(usage.ui)],
    ['multiline', optAst(usage.multiline)],
    ['multiple', optAst(usage.multiple)],
    ['allowCustom', optAst(usage.allowCustom)],
    ['includeTime', optAst(usage.includeTime)],
    ['includeTimezone', optAst(usage.includeTimezone)]
  ])
}

function mergeTemplateAst(
  existing: JsonAstNode | undefined,
  template: SchemaConfig['templates'][string]
): JsonAstObject {
  const existingObj = existing?.kind === 'object' ? existing : undefined
  const mergedFields = mergeManagedIdArray(
    getAstObjectField(existingObj, 'fields'),
    template.fields,
    mergeTemplateUsageAst
  )
  return mergeManagedObject(existing, [
    ['name', jsValueToJsonAst(template.name)],
    ['enabled', jsValueToJsonAst(template.enabled)],
    ['description', optAst(template.description)],
    ['fields', mergedFields]
  ])
}

function mergeSchemaJsonRaw(currentRaw: string, nextSchema: SchemaConfig): string {
  const existing = parseExistingJsonObjectAst(currentRaw)
  return serializeAstFile(
    mergeManagedObject(existing, [
      ['format', jsValueToJsonAst(nextSchema.format)],
      ['version', jsValueToJsonAst(nextSchema.version)],
      [
        'options',
        mergeManagedRecordMap(
          getAstObjectField(existing, 'options'),
          nextSchema.options,
          mergeOptionAst
        )
      ],
      [
        'lists',
        mergeManagedRecordMap(getAstObjectField(existing, 'lists'), nextSchema.lists, mergeListAst)
      ],
      [
        'fields',
        mergeManagedRecordMap(
          getAstObjectField(existing, 'fields'),
          nextSchema.fields,
          mergeSharedFieldAst
        )
      ],
      [
        'templates',
        mergeManagedRecordMap(
          getAstObjectField(existing, 'templates'),
          nextSchema.templates,
          mergeTemplateAst
        )
      ]
    ])
  )
}

function mergeSortArrayAst(
  existing: JsonAstNode | undefined,
  sort: NonNullable<ViewsConfig['views'][number]['tables'][string]['sort']>
): JsonAstNode {
  const byField = new Map<string, JsonAstObject>()
  if (existing?.kind === 'array') {
    for (const item of existing.items) {
      if (item.kind !== 'object') continue
      const field = getAstObjectField(item, 'field')
      if (field?.kind !== 'string') continue
      if (byField.has(field.value))
        throw new DirectoryViewsConflictError('Ambiguous duplicate sort field.')
      byField.set(field.value, item)
    }
  }
  if (new Set(sort.map((spec) => spec.field)).size !== sort.length) {
    throw new DirectoryViewsConflictError('Duplicate sort field.')
  }
  return {
    kind: 'array',
    items: sort.map((spec) => {
      return mergeManagedObject(byField.get(spec.field), [
        ['field', jsValueToJsonAst(spec.field)],
        ['direction', jsValueToJsonAst(spec.direction)]
      ])
    })
  }
}

function mergeTableLayoutAst(
  existing: JsonAstNode | undefined,
  layout: ViewsConfig['views'][number]['tables'][string]
): JsonAstObject {
  const existingObj = existing?.kind === 'object' ? existing : undefined
  const widthsNode =
    layout.widths !== undefined
      ? mergeManagedRecordMap(
          getAstObjectField(existingObj, 'widths'),
          layout.widths,
          (_prev, width) => jsValueToJsonAst(width)
        )
      : undefined
  const sortNode =
    layout.sort !== undefined
      ? mergeSortArrayAst(getAstObjectField(existingObj, 'sort'), layout.sort)
      : undefined
  return mergeManagedObject(existing, [
    ['columns', jsValueToJsonAst(layout.columns)],
    ['widths', widthsNode],
    ['sort', sortNode]
  ])
}

function mergeViewAst(
  existing: JsonAstObject | undefined,
  view: ViewsConfig['views'][number]
): JsonAstObject {
  const tablesNode = mergeManagedRecordMap(
    getAstObjectField(existing, 'tables'),
    view.tables,
    mergeTableLayoutAst
  )
  const mergedNode =
    view.merged !== undefined
      ? mergeTableLayoutAst(getAstObjectField(existing, 'merged'), view.merged)
      : undefined
  return mergeManagedObject(existing, [
    ['id', jsValueToJsonAst(view.id)],
    ['name', jsValueToJsonAst(view.name)],
    ['description', optAst(view.description)],
    ['templates', jsValueToJsonAst(view.templates)],
    ['tables', tablesNode],
    ['merged', mergedNode]
  ])
}

function mergeViewsJsonRaw(currentRaw: string, nextViews: ViewsConfig): string {
  const existing = parseExistingJsonObjectAst(currentRaw)
  return serializeAstFile(
    mergeManagedObject(existing, [
      ['version', jsValueToJsonAst(nextViews.version)],
      ['defaultView', optAst(nextViews.defaultView)],
      [
        'views',
        mergeManagedIdArray(getAstObjectField(existing, 'views'), nextViews.views, mergeViewAst)
      ]
    ])
  )
}

export async function saveDirectorySettings(
  io: VaultIO,
  rootDir: string,
  nextSettings: DirectorySettings,
  expectedRaw?: string,
  assertStillValid?: () => void
): Promise<string> {
  const checked = parseDirectorySettings(nextSettings, '_config/settings.json')
  if (!checked.ok) {
    throw new Error(`Invalid directory settings payload: ${formatConfigFailure(checked)}`)
  }
  const paths = directoryPaths(rootDir)

  return io.process(paths.settingsPath, (current) => {
    assertStillValid?.()
    if (expectedRaw !== undefined && current !== expectedRaw) {
      throw new DirectorySettingsConflictError()
    }
    if (!parseJsonConfig(current, parseDirectorySettings, '_config/settings.json').ok) {
      throw new DirectorySettingsConflictError()
    }
    return mergeSettingsJsonRaw(current, checked.data)
  })
}

export async function saveDirectorySchema(
  io: VaultIO,
  rootDir: string,
  nextSchema: SchemaConfig,
  expectedRaw?: string,
  assertStillValid?: () => void
): Promise<string> {
  const checked = parseSchemaConfig(nextSchema, '_config/schema.json')
  if (!checked.ok) {
    throw new Error(`Invalid directory schema payload: ${formatConfigFailure(checked)}`)
  }
  const paths = directoryPaths(rootDir)

  return io.process(paths.schemaPath, (current) => {
    assertStillValid?.()
    if (expectedRaw !== undefined && current !== expectedRaw) {
      throw new DirectorySchemaConflictError()
    }
    const prevParsed = parseJsonConfig(current, parseSchemaConfig, '_config/schema.json')
    if (!prevParsed.ok) throw new DirectorySchemaConflictError()
    const lockViolations = assertImmutableFieldLocks(prevParsed.data, checked.data)
    if (lockViolations.length > 0) {
      throw new DirectorySchemaLockError(lockViolations.join(' '))
    }
    return mergeSchemaJsonRaw(current, checked.data)
  })
}

export interface SaveSchemaOptions {
  readonly baseSchema?: SchemaConfig
  readonly baseSchemaRaw?: string
  readonly templateEditId?: string
}

export async function saveDirectorySchemaWithMerge(
  io: VaultIO,
  rootDir: string,
  draftSchema: SchemaConfig,
  options?: SaveSchemaOptions,
  assertStillValid?: () => void
): Promise<{ readonly schema: SchemaConfig; readonly schemaRaw: string }> {
  const checked = parseSchemaConfig(draftSchema, '_config/schema.json')
  if (!checked.ok) {
    throw new Error(`Invalid directory schema payload: ${formatConfigFailure(checked)}`)
  }
  const paths = directoryPaths(rootDir)
  let savedSchema: SchemaConfig = checked.data

  const schemaRaw = await io.process(paths.schemaPath, (current) => {
    assertStillValid?.()
    const prevParsed = parseJsonConfig(current, parseSchemaConfig, '_config/schema.json')
    if (!prevParsed.ok) throw new DirectorySchemaConflictError()
    let targetSchema: SchemaConfig = checked.data
    if (options?.baseSchemaRaw !== undefined && current !== options.baseSchemaRaw) {
      if (!options.baseSchema || !options.templateEditId) {
        throw new DirectorySchemaConflictError()
      }
      const merged = mergeTemplateEditIntoSchema(
        options.baseSchema,
        prevParsed.data,
        checked.data,
        options.templateEditId
      )
      if (!merged.ok) {
        throw new DirectorySchemaConflictError(merged.detail)
      }
      targetSchema = merged.schema
    }
    const lockViolations = assertImmutableFieldLocks(prevParsed.data, targetSchema)
    if (lockViolations.length > 0) {
      throw new DirectorySchemaLockError(lockViolations.join(' '))
    }
    savedSchema = targetSchema
    return mergeSchemaJsonRaw(current, targetSchema)
  })

  return { schema: savedSchema, schemaRaw }
}

export function patchDirectoryViewLayout(
  io: VaultIO,
  rootDir: string,
  viewId: string,
  target: ViewLayoutTarget,
  patch: TableLayoutPatch,
  assertStillValid?: () => void
): Promise<{ readonly views: ViewsConfig; readonly viewsRaw: string }> {
  return patchDirectoryViews(
    io,
    rootDir,
    (latest) => {
      const applied = applyViewLayoutPatch(latest, viewId, target, patch)
      if (!applied.ok) throw new DirectoryViewsConflictError(applied.detail)
      return applied.views
    },
    assertStillValid
  )
}

export function appendDirectoryViewTemplate(
  io: VaultIO,
  rootDir: string,
  viewId: string,
  templateId: string,
  assertStillValid?: () => void
): Promise<{ readonly views: ViewsConfig; readonly viewsRaw: string }> {
  return patchDirectoryViews(
    io,
    rootDir,
    (latest) => {
      if (!latest.views.some((view) => view.id === viewId)) {
        throw new DirectoryViewsConflictError(`View "${viewId}" no longer exists.`)
      }
      return addTemplateToViewInConfig(latest, viewId, templateId)
    },
    assertStillValid
  )
}

async function patchDirectoryViews(
  io: VaultIO,
  rootDir: string,
  update: (views: ViewsConfig) => ViewsConfig,
  assertStillValid?: () => void
): Promise<{ readonly views: ViewsConfig; readonly viewsRaw: string }> {
  const paths = directoryPaths(rootDir)
  let savedViews: ViewsConfig | null = null
  const viewsRaw = await io.process(paths.viewsPath, (current) => {
    assertStillValid?.()
    const parsedCurrent = parseJsonConfig(current, parseViewsConfig, '_config/views.json')
    if (!parsedCurrent.ok) {
      throw new DirectoryViewsConflictError('Current views.json is invalid.')
    }
    const checkedNext = parseViewsConfig(update(parsedCurrent.data), '_config/views.json')
    if (!checkedNext.ok) {
      throw new DirectoryViewsConflictError(formatConfigFailure(checkedNext))
    }
    savedViews = checkedNext.data
    return mergeViewsJsonRaw(current, checkedNext.data)
  })
  if (savedViews === null) {
    throw new DirectoryViewsConflictError()
  }
  return { views: savedViews, viewsRaw }
}

export async function saveDirectoryViews(
  io: VaultIO,
  rootDir: string,
  nextViews: ViewsConfig,
  expectedRaw?: string,
  assertStillValid?: () => void
): Promise<string> {
  const checked = parseViewsConfig(nextViews, '_config/views.json')
  if (!checked.ok) {
    throw new Error(`Invalid directory views payload: ${formatConfigFailure(checked)}`)
  }
  const paths = directoryPaths(rootDir)
  return io.process(paths.viewsPath, (current) => {
    assertStillValid?.()
    if (expectedRaw !== undefined && current !== expectedRaw) {
      throw new DirectoryViewsConflictError()
    }
    if (!parseJsonConfig(current, parseViewsConfig, '_config/views.json').ok) {
      throw new DirectoryViewsConflictError()
    }
    return mergeViewsJsonRaw(current, checked.data)
  })
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

function toArrayBufferCopy(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

function bytesToShortHex(buffer: ArrayBuffer, byteCount = 8): string {
  const view = new Uint8Array(buffer)
  let hex = ''
  for (let i = 0; i < Math.min(byteCount, view.length); i += 1) {
    hex += (view[i] ?? 0).toString(16).padStart(2, '0')
  }
  return hex
}

export async function importIconAssetInDirectory(
  io: VaultIO,
  queue: WriteQueue,
  epoch: number,
  rootDir: string,
  bytes: Uint8Array
): Promise<{ readonly assetId: string; readonly mime: string; readonly dataUrl: string }> {
  const validated = validateIconAssetBytes(bytes)
  if (!validated.ok) {
    throw new InvalidIconAssetError(validated.reason)
  }
  const copy = toArrayBufferCopy(bytes)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy)
  const assetId = `${bytesToShortHex(digest, 8)}.${validated.ext}`
  const dataUrl = `data:${validated.mime};base64,${bytesToBase64(bytes)}`

  await queue.enqueue(epoch, async () => {
    const paths = directoryPaths(rootDir)
    await ensureDir(io, paths.configDir)
    assertQueueEpoch(queue, epoch)
    await ensureDir(io, paths.iconsDir)
    assertQueueEpoch(queue, epoch)
    const assetPath = `${paths.iconsDir}/${assetId}`
    if (!(await io.exists(assetPath))) {
      assertQueueEpoch(queue, epoch)
      await io.writeBinary(assetPath, copy)
    }
  })

  return { assetId, mime: validated.mime, dataUrl }
}

export async function loadDirectoryIconAssets(
  io: VaultIO,
  rootDir: string
): Promise<Readonly<Record<string, string>>> {
  const paths = directoryPaths(rootDir)
  if (!(await io.exists(paths.iconsDir))) {
    return {}
  }
  let listing: { readonly files: readonly string[]; readonly folders: readonly string[] }
  try {
    listing = await io.list(paths.iconsDir)
  } catch {
    return {}
  }

  const filePaths = listing.files
    .map((file) => normalizeDirectoryPath(file))
    .filter((file): file is string => file !== null && isDirectChildPath(paths.iconsDir, file))

  const loaded = await Promise.all(
    filePaths.map(async (filePath) => {
      try {
        const buffer = await io.readBinary(filePath)
        const bytes = new Uint8Array(buffer)
        const validated = validateIconAssetBytes(bytes)
        if (!validated.ok) return null
        return [
          baseName(filePath),
          `data:${validated.mime};base64,${bytesToBase64(bytes)}`
        ] as const
      } catch {
        return null
      }
    })
  )

  const assets: Record<string, string> = {}
  for (const entry of loaded) {
    if (entry) {
      assets[entry[0]] = entry[1]
    }
  }
  return assets
}

export async function deleteSharedFieldInDirectory(
  io: VaultIO,
  queue: WriteQueue,
  epoch: number,
  rootDir: string,
  fieldId: string,
  expectedSchemaRaw: string,
  expectedKeyId: string,
  captureScanGuard?: () => () => void
): Promise<{ readonly schema: SchemaConfig; readonly schemaRaw: string }> {
  return queue.enqueue(epoch, async () => {
    const paths = directoryPaths(rootDir)
    const currentRaw = await io.read(paths.schemaPath)
    assertQueueEpoch(queue, epoch)
    if (currentRaw !== expectedSchemaRaw) {
      throw new DirectorySchemaConflictError()
    }
    const parsedSchema = parseJsonConfig(currentRaw, parseSchemaConfig, '_config/schema.json')
    if (!parsedSchema.ok) {
      throw new Error(`Invalid directory schema payload: ${formatConfigFailure(parsedSchema)}`)
    }
    const assertScanCurrent = captureScanGuard?.()
    const loaded = await loadDirectoryRecords(io, rootDir, parsedSchema.data, expectedKeyId)
    assertQueueEpoch(queue, epoch)
    const refs = countFieldReferences(
      parsedSchema.data,
      Object.values(loaded.recordsByPath),
      fieldId,
      {
        scanComplete: loaded.unreadablePaths.length === 0,
        extraUnverifiablePaths: loaded.unreadablePaths.map((u) => u.path)
      }
    )
    if (!refs.canDelete) {
      throw new DirectoryReferenceInUseError(
        'field',
        fieldId,
        refs.templateRefs,
        refs.recordRefs,
        refs.scanComplete,
        refs.unverifiablePaths,
        refs.recordRefPaths
      )
    }

    const nextFields = { ...parsedSchema.data.fields }
    delete nextFields[fieldId]
    const nextSchema: SchemaConfig = {
      ...parsedSchema.data,
      fields: nextFields
    }
    const schemaRaw = await saveDirectorySchema(io, rootDir, nextSchema, currentRaw, () => {
      assertQueueEpoch(queue, epoch)
      assertScanCurrent?.()
    })
    return { schema: nextSchema, schemaRaw }
  })
}

export async function deleteTemplateInDirectory(
  io: VaultIO,
  queue: WriteQueue,
  epoch: number,
  rootDir: string,
  templateId: string,
  expectedSchemaRaw: string,
  expectedKeyId: string,
  captureScanGuard?: () => () => void
): Promise<{ readonly schema: SchemaConfig; readonly schemaRaw: string }> {
  return queue.enqueue(epoch, async () => {
    const paths = directoryPaths(rootDir)
    const currentRaw = await io.read(paths.schemaPath)
    assertQueueEpoch(queue, epoch)
    if (currentRaw !== expectedSchemaRaw) {
      throw new DirectorySchemaConflictError()
    }
    const parsedSchema = parseJsonConfig(currentRaw, parseSchemaConfig, '_config/schema.json')
    if (!parsedSchema.ok) {
      throw new Error(`Invalid directory schema payload: ${formatConfigFailure(parsedSchema)}`)
    }
    const assertScanCurrent = captureScanGuard?.()
    const loaded = await loadDirectoryRecords(io, rootDir, parsedSchema.data, expectedKeyId)
    assertQueueEpoch(queue, epoch)
    const refs = countTemplateReferences(Object.values(loaded.recordsByPath), templateId, {
      scanComplete: loaded.unreadablePaths.length === 0,
      extraUnverifiablePaths: loaded.unreadablePaths.map((u) => u.path)
    })
    if (!refs.canDelete) {
      throw new DirectoryReferenceInUseError(
        'template',
        templateId,
        0,
        refs.recordRefs,
        refs.scanComplete,
        refs.unverifiablePaths,
        refs.recordRefPaths
      )
    }

    const nextTemplates = { ...parsedSchema.data.templates }
    delete nextTemplates[templateId]
    const nextSchema: SchemaConfig = {
      ...parsedSchema.data,
      templates: nextTemplates
    }
    const schemaRaw = await saveDirectorySchema(io, rootDir, nextSchema, currentRaw, () => {
      assertQueueEpoch(queue, epoch)
      assertScanCurrent?.()
    })
    return { schema: nextSchema, schemaRaw }
  })
}

export interface ExpectedFieldPolicy {
  readonly kind: FieldKind
  readonly protection: FieldProtection
  readonly inTemplate: boolean
  readonly property?: string
}

export interface SchemaPolicyCheck {
  readonly rootDir: string
  readonly expectedTemplateId: string
  readonly fieldPolicies: Readonly<Record<string, ExpectedFieldPolicy>>
}

async function verifySchemaPolicyOnDisk(io: VaultIO, check: SchemaPolicyCheck): Promise<void> {
  const schemaPath = directoryPaths(check.rootDir).schemaPath
  let schemaRaw: string
  try {
    schemaRaw = await io.read(schemaPath)
  } catch {
    throw new RecordConflictError(
      'Unable to read directory schema to verify field protection policy.'
    )
  }
  const parsed = parseJsonConfig(schemaRaw, parseSchemaConfig, '_config/schema.json')
  if (!parsed.ok) {
    throw new RecordConflictError(
      'Directory schema is invalid; aborting record write until schema is repaired.'
    )
  }
  if (!Object.hasOwn(parsed.data.templates, check.expectedTemplateId)) {
    throw new RecordConflictError(
      `Template "${check.expectedTemplateId}" no longer exists in directory schema.`
    )
  }
  const tplFieldById = new Map(
    resolveTemplateFields(parsed.data, check.expectedTemplateId).map((field) => [
      field.fieldId,
      field
    ])
  )
  for (const [fieldId, expected] of Object.entries(check.fieldPolicies)) {
    const fieldDef = Object.hasOwn(parsed.data.fields, fieldId)
      ? parsed.data.fields[fieldId]
      : undefined
    if (!fieldDef) {
      throw new RecordConflictError(
        `Field "${fieldId}" definition was removed from directory schema.`,
        fieldId
      )
    }
    if (fieldDef.kind !== expected.kind) {
      throw new RecordConflictError(
        `Field "${fieldId}" kind changed from "${expected.kind}" to "${fieldDef.kind}".`,
        fieldId
      )
    }
    const tplField = tplFieldById.get(fieldId)
    const actualInTemplate = tplField !== undefined
    if (actualInTemplate !== expected.inTemplate) {
      throw new RecordConflictError(`Field "${fieldId}" template membership changed.`, fieldId)
    }
    const actualProtection: FieldProtection =
      tplField?.protection === 'encrypted' || FIELD_KIND_SPECS[fieldDef.kind].alwaysEncrypted
        ? 'encrypted'
        : 'public'
    if (actualProtection !== expected.protection) {
      throw new RecordConflictError(
        `Field "${fieldId}" protection changed from "${expected.protection}" to "${actualProtection}".`,
        fieldId
      )
    }
    if (
      expected.protection === 'public' &&
      expected.property !== undefined &&
      fieldDef.property !== expected.property
    ) {
      throw new RecordConflictError(
        `Field "${fieldId}" property changed from "${expected.property}" to "${fieldDef.property ?? ''}".`,
        fieldId
      )
    }
  }
}

export interface CreateRecordInDirectoryInput extends CreateRecordInput {
  readonly assertStillValid?: () => void
  readonly schemaPolicyCheck?: SchemaPolicyCheck
  readonly expectedKeyId?: string
  readonly prepareEncrypted?: (recordId: string) => Promise<{
    readonly encryptedValues?: Readonly<Record<string, string>>
    readonly localFields?: readonly LocalFieldEntry[]
  }>
}

export async function createRecordInDirectory(
  io: VaultIO,
  queue: WriteQueue,
  epoch: number,
  rootDir: string,
  input: CreateRecordInDirectoryInput
): Promise<CreateRecordResult> {
  return queue.enqueue(epoch, async () => {
    if (input.schemaPolicyCheck) {
      await verifySchemaPolicyOnDisk(io, input.schemaPolicyCheck)
      assertQueueEpoch(queue, epoch)
    }
    const paths = directoryPaths(rootDir)
    await ensureDir(io, paths.recordsDir)
    assertQueueEpoch(queue, epoch)

    const existingShortIds = new Set<string>(input.existingShortIds)
    const listing = await io.list(paths.recordsDir)
    assertQueueEpoch(queue, epoch)
    for (const filePath of listing.files) {
      const fileNorm = normalizeDirectoryPath(filePath)
      if (
        fileNorm !== null &&
        isDirectChildPath(paths.recordsDir, fileNorm) &&
        isMarkdownPath(fileNorm)
      ) {
        existingShortIds.add(baseName(fileNorm).slice(0, -3))
      }
    }

    const { prepareEncrypted, schemaPolicyCheck, expectedKeyId, assertStillValid, ...recordInput } =
      input
    let nextInput: CreateRecordInput = {
      ...recordInput,
      existingShortIds,
      pathForShortId:
        recordInput.pathForShortId ?? ((shortId) => `${paths.recordsDir}/${shortId}.md`)
    }

    if (prepareEncrypted) {
      const { recordId, shortId } = generateRecordId(existingShortIds, recordInput.randomBytes)
      const prepared = await prepareEncrypted(recordId)
      assertQueueEpoch(queue, epoch)
      assertStillValid?.()
      const mergedEncrypted = {
        ...recordInput.encryptedValues,
        ...prepared.encryptedValues
      }
      nextInput = {
        ...nextInput,
        recordId,
        shortId,
        ...(Object.keys(mergedEncrypted).length > 0 ? { encryptedValues: mergedEncrypted } : {}),
        ...(prepared.localFields !== undefined
          ? { localFields: prepared.localFields }
          : recordInput.localFields !== undefined
            ? { localFields: recordInput.localFields }
            : {})
      }
    }

    if (expectedKeyId !== undefined) {
      assertCiphertextHeadersMatchKey(
        expectedKeyId,
        nextInput.encryptedValues,
        nextInput.localFields
      )
    }

    const created = createRecordMarkdown(nextInput)
    if (await io.exists(created.record.path)) {
      throw new RecordWriteError(`Record file already exists at "${created.record.path}".`)
    }
    assertQueueEpoch(queue, epoch)
    if (schemaPolicyCheck) {
      await verifySchemaPolicyOnDisk(io, schemaPolicyCheck)
      assertQueueEpoch(queue, epoch)
    }
    assertStillValid?.()
    await io.create(created.record.path, created.content)
    const stat = await io.stat(created.record.path)
    return stat === null
      ? created
      : {
          ...created,
          snapshot: {
            ...created.snapshot,
            mtime: stat.mtime
          }
        }
  })
}

export async function deleteRecordInDirectory(
  io: VaultIO,
  queue: WriteQueue,
  epoch: number,
  snapshot: RecordSnapshot,
  schema: SchemaConfig,
  schemaPolicyRootDir?: string,
  assertStillValid?: () => void
): Promise<void> {
  await queue.enqueue(epoch, async () => {
    if (schemaPolicyRootDir !== undefined) {
      await verifySchemaPolicyOnDisk(io, {
        rootDir: schemaPolicyRootDir,
        expectedTemplateId: snapshot.templateId,
        fieldPolicies: {}
      })
      assertQueueEpoch(queue, epoch)
    }
    if (!(await io.exists(snapshot.path))) {
      throw new StaleNoteError(
        'content-changed',
        `Record file "${snapshot.path}" no longer exists.`
      )
    }
    assertQueueEpoch(queue, epoch)
    const [currentContent, preStat] = await Promise.all([
      io.read(snapshot.path),
      io.stat(snapshot.path)
    ])
    assertQueueEpoch(queue, epoch)
    if (snapshot.mtime !== undefined && preStat !== null && preStat.mtime !== snapshot.mtime) {
      throw new StaleNoteError('mtime-changed')
    }
    const currentParsed = parseRecordMarkdown(currentContent, schema, {
      path: snapshot.path,
      ...(preStat !== null ? { mtime: preStat.mtime } : {})
    })
    const identityCheck = validateRecordIdentity(currentParsed.record)
    if (!isRecordWritable(currentParsed.record)) {
      throw new RecordCorruptError(
        !identityCheck.ok
          ? `Cannot delete record with invalid identity: ${identityCheck.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`
          : 'Cannot delete record with invalid frontmatter or missing template.'
      )
    }
    if (
      currentParsed.record.recordId !== snapshot.recordId ||
      currentParsed.record.recordType !== snapshot.recordType ||
      currentParsed.record.recordVersion !== snapshot.recordVersion
    ) {
      throw new StaleNoteError('identity-changed')
    }
    if (currentParsed.record.templateId !== snapshot.templateId) {
      throw new StaleNoteError('template-changed')
    }
    if (currentContent !== snapshot.rawContent) {
      throw new StaleNoteError('content-changed')
    }
    assertQueueEpoch(queue, epoch)
    assertStillValid?.()
    await io.remove(snapshot.path)
  })
}

export async function applyRecordPatchInDirectory(
  io: VaultIO,
  queue: WriteQueue,
  epoch: number,
  snapshot: RecordSnapshot,
  schema: SchemaConfig,
  patch: RecordPatch,
  schemaPolicyCheck?: SchemaPolicyCheck,
  assertStillValid?: () => void
): Promise<ApplyRecordPatchResult> {
  return queue.enqueue(epoch, async () => {
    if (schemaPolicyCheck) {
      await verifySchemaPolicyOnDisk(io, schemaPolicyCheck)
      assertQueueEpoch(queue, epoch)
    }
    const preStat = await io.stat(snapshot.path)
    assertQueueEpoch(queue, epoch)
    if (schemaPolicyCheck) {
      await verifySchemaPolicyOnDisk(io, schemaPolicyCheck)
      assertQueueEpoch(queue, epoch)
    }
    let patchResult: ApplyRecordPatchResult | undefined

    await io.process(snapshot.path, (currentContent) => {
      assertQueueEpoch(queue, epoch)
      assertStillValid?.()
      const next = applyRecordPatch({
        currentContent,
        ...(preStat !== null ? { currentMtime: preStat.mtime } : {}),
        snapshot,
        schema,
        patch
      })
      patchResult = next
      return next.content
    })

    if (!patchResult) {
      throw new RecordWriteError(`Failed to patch record "${snapshot.path}".`)
    }
    const postStat = await io.stat(snapshot.path)
    return postStat === null
      ? patchResult
      : {
          ...patchResult,
          snapshot: {
            ...patchResult.snapshot,
            mtime: postStat.mtime
          }
        }
  })
}
