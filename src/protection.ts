import { Document, isMap, isScalar, parseDocument } from 'yaml'

import { CIPHER_PREFIX, DATA_FORMAT, headerMismatch, RECOVERY_PREFIX } from './data-format'
import { FieldKindSchema, FieldValidationError, validateFieldValue } from './records'
import type { FieldKind, FieldValue } from './records'
import type { SystemAuthCapability, SystemAuthProvider, SystemAuthReasonKey } from './system-auth'

export function isExplicitlyUnsupportedSystemAuth(capability: SystemAuthCapability): boolean {
  return (
    !capability.supported &&
    (capability.reason === 'unsupported-platform' || capability.reason === 'unimplemented')
  )
}

export { CIPHER_PREFIX }
export const VAULT_KEY_FORMAT = DATA_FORMAT.vaultKey.format
export const VAULT_KEY_VERSION = DATA_FORMAT.vaultKey.version
export const VAULT_KEY_KDF = 'pbkdf2-sha256' as const
export const DEFAULT_KDF_ITERATIONS = 600_000
export const MIN_KDF_ITERATIONS = 100_000

const KEY_ID_BYTES = 16
const SALT_BYTES = 16
const RECOVERY_BYTES = 32
const DEK_BYTES = 32
const GCM_IV_BYTES = 12
const GCM_TAG_BYTES = 16
const WRAPPED_DEK_BYTES = DEK_BYTES + GCM_TAG_BYTES

const KEY_ID_RE = /^[0-9a-f]{16,64}$/
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/
const HEX_RECOVERY_RE = /^[0-9A-F]{64}$/
const FRONTMATTER_RE = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

const EXPECTED_VAULT_KEY_FIELDS: ReadonlySet<string> = new Set([
  'format',
  'version',
  'keyId',
  'kdf',
  'kdfIterations',
  'salt',
  'wrappedDekIv',
  'wrappedDek'
])

const TEXT_ENCODER = new TextEncoder()
const TEXT_DECODER = new TextDecoder('utf-8', { fatal: true })

export class ProtectionError extends Error {
  readonly code?: string

  constructor(message: string, code?: string) {
    super(message)
    this.name = 'ProtectionError'
    if (code !== undefined) {
      this.code = code
    }
  }
}

export interface VaultKeyConfig {
  readonly format: typeof VAULT_KEY_FORMAT
  readonly version: typeof VAULT_KEY_VERSION
  readonly keyId: string
  readonly kdf: 'pbkdf2-sha256'
  readonly kdfIterations: number
  readonly salt: string
  readonly wrappedDekIv: string
  readonly wrappedDek: string
}

export interface VaultKeyBundle {
  readonly config: VaultKeyConfig
  readonly markdown: string
  readonly recoveryCredential: string
  readonly dekBytes: Uint8Array
}

export interface FieldCipherContext {
  readonly recordId: string
  readonly scope: 'field' | 'local'
  readonly targetId: string
}

export interface FieldDecryptContext extends FieldCipherContext {
  readonly expectedKind: FieldKind
}

export interface EncryptFieldBinding {
  readonly directoryPath: string
  readonly keyId: string
  readonly directoryEpoch?: number
}

export interface DeviceAuthStorage {
  getSecret(id: string): string | null
  setSecret(id: string, value: string): void
}

export interface ProtectionSessionState {
  readonly directoryEpoch: number
  readonly sessionEpoch: number
  readonly directoryPath: string | null
  readonly vaultKey: VaultKeyConfig | null
  readonly keyId: string | null
  readonly deviceAuthorized: boolean
  readonly viewVerified: boolean
  readonly requireSystemAuth: boolean
  readonly needsRecoveryPrompt: boolean
  readonly unsupportedOsRecoveryEligible: boolean
}

export type ProtectionFailureReason =
  | 'unauthorized'
  | 'stale'
  | 'unimplemented'
  | 'unsupported'
  | 'unavailable'
  | 'cancelled'
  | 'failed'

export type ProtectionAccessResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: ProtectionFailureReason; readonly message?: string }

export type ConfigureDirectoryResult = {
  readonly deviceAuthorized: boolean
  readonly needsRecoveryPrompt: boolean
  readonly stale: boolean
}

export type RecoverCredentialResult =
  | { readonly ok: true; readonly unsupportedOsRecoveryEligible: boolean }
  | {
      readonly ok: false
      readonly reason: 'no-directory' | 'invalid-credential' | 'storage-failed' | 'stale'
    }

export type ToggleAuthResult =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly reason: ProtectionFailureReason | 'no-directory' | 'persist-failed'
      readonly message?: string
    }

export type DisableAuthAfterRecoveryResult =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly reason: 'not-eligible' | 'persist-failed' | 'stale'
      readonly message?: string
    }

export type RecoveryCredentialDisplayResult =
  | { readonly ok: true; readonly credential: string }
  | { readonly ok: false; readonly reason: ProtectionFailureReason; readonly message?: string }

export type DecryptFieldResult =
  | { readonly ok: true; readonly value: FieldValue }
  | {
      readonly ok: false
      readonly reason: ProtectionFailureReason | 'decrypt-failed' | 'field-kind-mismatch'
      readonly message?: string
    }

export interface ConfigureDirectoryInput {
  readonly directoryPath: string
  readonly vaultKey: VaultKeyConfig
  readonly requireSystemAuth: boolean
  readonly deviceAuth: DeviceAuthStorage
}

export interface ProtectionSession {
  readonly getState: () => ProtectionSessionState
  readonly subscribe: (listener: (state: ProtectionSessionState) => void) => () => void
  readonly configureDirectory: (input: ConfigureDirectoryInput) => Promise<ConfigureDirectoryResult>
  readonly clearDirectory: () => void
  readonly handleExternalVaultKeyChange: () => void
  readonly invalidateViewVerification: () => void
  readonly syncRequireSystemAuth: (nextEnabled: boolean) => void
  readonly recoverWithCredential: (
    recoveryCredential: string,
    deviceAuth: DeviceAuthStorage,
    systemAuth: SystemAuthProvider
  ) => Promise<RecoverCredentialResult>
  readonly reverifyCredentialForUnsupportedOsDisable: (
    recoveryCredential: string,
    deviceAuth: DeviceAuthStorage,
    systemAuth: SystemAuthProvider
  ) => Promise<RecoverCredentialResult>
  readonly ensureViewAccess: (
    systemAuth: SystemAuthProvider,
    reasonKey: SystemAuthReasonKey,
    isRequestStillValid?: () => boolean,
    options?: { readonly persistWorkbenchSession?: boolean }
  ) => Promise<ProtectionAccessResult>
  readonly toggleRequireSystemAuth: (
    nextEnabled: boolean,
    systemAuth: SystemAuthProvider,
    persistSettings: (nextEnabled: boolean) => Promise<void>
  ) => Promise<ToggleAuthResult>
  readonly disableRequireSystemAuthAfterRecovery: (
    persistSettings: (nextEnabled: boolean) => Promise<void>,
    systemAuth?: SystemAuthProvider
  ) => Promise<DisableAuthAfterRecoveryResult>
  readonly keepRequireSystemAuthAfterRecovery: () => void
  readonly getRecoveryCredentialForAuthorizedDisplay: (
    deviceAuth: DeviceAuthStorage,
    systemAuth: SystemAuthProvider,
    isRequestStillValid?: () => boolean
  ) => Promise<RecoveryCredentialDisplayResult>
  readonly encryptField: (
    value: FieldValue,
    ctx: FieldCipherContext,
    kind: FieldKind,
    binding?: EncryptFieldBinding
  ) => Promise<string>
  readonly decryptField: (
    envelope: string,
    ctx: FieldDecryptContext,
    systemAuth: SystemAuthProvider,
    isRequestStillValid?: () => boolean
  ) => Promise<DecryptFieldResult>
}

function getCrypto(): Crypto {
  const cryptoApi = globalThis.crypto
  if (
    !cryptoApi ||
    typeof cryptoApi.getRandomValues !== 'function' ||
    typeof cryptoApi.subtle === 'undefined'
  ) {
    throw new ProtectionError('Web Crypto API is unavailable in this environment.', 'crypto-absent')
  }
  return cryptoApi
}

function toOwnedBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length)
  getCrypto().getRandomValues(out)
  return out
}

function utf8Encode(text: string): Uint8Array<ArrayBuffer> {
  return toOwnedBytes(TEXT_ENCODER.encode(text))
}

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0')
  }
  return out
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null
  }
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function base64UrlToBytes(encoded: string): Uint8Array<ArrayBuffer> | null {
  if (encoded.length === 0 || encoded.length % 4 === 1 || !BASE64URL_RE.test(encoded)) {
    return null
  }
  const padLength = (4 - (encoded.length % 4)) % 4
  const standard = encoded.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat(padLength)
  let binary: string
  try {
    binary = atob(standard)
  } catch {
    return null
  }
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  if (bytesToBase64Url(out) !== encoded) {
    return null
  }
  return out
}

export function wipeBytes(...buffers: (Uint8Array | null | undefined)[]): void {
  for (const buffer of buffers) {
    if (buffer) {
      buffer.fill(0)
    }
  }
}

export function persistAndVerifyDeviceSecret(
  deviceAuth: DeviceAuthStorage,
  keyId: string,
  canonicalCredential: string
): boolean {
  const secretId = secretStorageIdForKey(keyId)
  try {
    deviceAuth.setSecret(secretId, canonicalCredential)
    return deviceAuth.getSecret(secretId) === canonicalCredential
  } catch {
    return false
  }
}

export function secretStorageIdForKey(keyId: string): string {
  if (!KEY_ID_RE.test(keyId)) {
    throw new ProtectionError('Invalid vault key ID format.', 'invalid-key-id')
  }
  return `cabinet-key-${keyId}`
}

function isValidVaultKeyConfig(
  value: Record<string, unknown>,
  minIterations: number
): value is Record<string, unknown> & VaultKeyConfig {
  const keys = Object.keys(value)
  if (keys.length !== EXPECTED_VAULT_KEY_FIELDS.size) {
    return false
  }
  for (const key of keys) {
    if (!EXPECTED_VAULT_KEY_FIELDS.has(key)) {
      return false
    }
  }

  const format = value['format']
  const version = value['version']
  const keyId = value['keyId']
  const kdf = value['kdf']
  const kdfIterations = value['kdfIterations']
  const salt = value['salt']
  const wrappedDekIv = value['wrappedDekIv']
  const wrappedDek = value['wrappedDek']

  if (format !== VAULT_KEY_FORMAT || version !== VAULT_KEY_VERSION || kdf !== VAULT_KEY_KDF) {
    return false
  }
  if (typeof keyId !== 'string' || !KEY_ID_RE.test(keyId)) {
    return false
  }
  if (
    typeof kdfIterations !== 'number' ||
    !Number.isSafeInteger(kdfIterations) ||
    kdfIterations < minIterations
  ) {
    return false
  }
  if (
    typeof salt !== 'string' ||
    typeof wrappedDekIv !== 'string' ||
    typeof wrappedDek !== 'string'
  ) {
    return false
  }

  const saltBytes = base64UrlToBytes(salt)
  const ivBytes = base64UrlToBytes(wrappedDekIv)
  const wrappedBytes = base64UrlToBytes(wrappedDek)
  if (
    saltBytes?.byteLength !== SALT_BYTES ||
    ivBytes?.byteLength !== GCM_IV_BYTES ||
    wrappedBytes?.byteLength !== WRAPPED_DEK_BYTES
  ) {
    return false
  }
  return true
}

export function parseVaultKeyMarkdown(
  raw: string,
  options?: { readonly minIterations?: number }
): VaultKeyConfig | null {
  const result = inspectVaultKeyMarkdown(raw, options)
  return result.ok ? result.key : null
}

export function inspectVaultKeyMarkdown(
  raw: string,
  options?: { readonly minIterations?: number }
):
  | { readonly ok: true; readonly key: VaultKeyConfig }
  | { readonly ok: false; readonly mismatch?: string } {
  const minIterations = options?.minIterations ?? MIN_KDF_ITERATIONS
  const match = FRONTMATTER_RE.exec(raw)
  if (!match) {
    return { ok: false }
  }
  const yamlText = match[1]
  if (yamlText === undefined) {
    return { ok: false }
  }
  const doc = parseDocument(yamlText, { uniqueKeys: true })
  if (doc.errors.length > 0 || !isMap(doc.contents)) {
    return { ok: false }
  }

  const versionNode = doc.get('version', true)
  const version =
    isScalar(versionNode) && versionNode.source === String(versionNode.value)
      ? versionNode.value
      : undefined
  const mismatch = headerMismatch({ format: doc.get('format'), version }, DATA_FORMAT.vaultKey)
  if (mismatch) return { ok: false, mismatch }
  const record: Record<string, unknown> = {}
  for (const pair of doc.contents.items) {
    if (!isScalar(pair.key) || typeof pair.key.value !== 'string' || !isScalar(pair.value)) {
      return { ok: false }
    }
    if (!EXPECTED_VAULT_KEY_FIELDS.has(pair.key.value)) {
      return { ok: false }
    }
    record[pair.key.value] = pair.value.value
  }
  if (!isValidVaultKeyConfig(record, minIterations)) {
    return { ok: false }
  }
  return { ok: true, key: record }
}

export function serializeVaultKeyMarkdown(config: VaultKeyConfig): string {
  const doc = new Document({
    format: config.format,
    version: config.version,
    keyId: config.keyId,
    kdf: config.kdf,
    kdfIterations: config.kdfIterations,
    salt: config.salt,
    wrappedDekIv: config.wrappedDekIv,
    wrappedDek: config.wrappedDek
  })
  const frontmatter = doc.toString({ lineWidth: 0 }).trimEnd()
  return [
    '---',
    frontmatter,
    '---',
    '',
    '# Cabinet Vault Key',
    '',
    '此文件仅保存由恢复凭证包裹的目录密钥元数据。',
    '恢复凭证本身不会保存在此目录中，请在此目录之外单独安全备份。',
    ''
  ].join('\n')
}

export function formatRecoveryCredential(bytes: Uint8Array): string {
  if (bytes.byteLength !== RECOVERY_BYTES) {
    throw new ProtectionError(
      `Recovery credential must be exactly ${RECOVERY_BYTES} bytes.`,
      'invalid-recovery-length'
    )
  }
  const upperHex = bytesToHex(bytes).toUpperCase()
  const groups: string[] = [RECOVERY_PREFIX]
  for (let i = 0; i < upperHex.length; i += 4) {
    groups.push(upperHex.slice(i, i + 4))
  }
  return groups.join('-')
}

export function normalizeRecoveryCredential(input: string): Uint8Array<ArrayBuffer> | null {
  const compact = input
    .trim()
    .replaceAll(/[\s-]+/g, '')
    .toUpperCase()
  if (!compact.startsWith(RECOVERY_PREFIX)) {
    return null
  }
  const hex = compact.slice(RECOVERY_PREFIX.length)
  if (!HEX_RECOVERY_RE.test(hex)) {
    return null
  }
  return hexToBytes(hex)
}

export function maskRecoveryCredential(cred: string): string {
  const bytes = normalizeRecoveryCredential(cred)
  if (!bytes) {
    return `${RECOVERY_PREFIX}-••••-••••-…-••••`
  }
  const hex = bytesToHex(bytes).toUpperCase()
  wipeBytes(bytes)
  return `${RECOVERY_PREFIX}-••••-••••-…-${hex.slice(-4)}`
}

function wrapAad(keyId: string): Uint8Array<ArrayBuffer> {
  return utf8Encode(`${VAULT_KEY_FORMAT}:v${VAULT_KEY_VERSION}:${keyId}`)
}

function fieldAad(keyId: string, ctx: FieldCipherContext): Uint8Array<ArrayBuffer> {
  if (!KEY_ID_RE.test(keyId)) {
    throw new ProtectionError('Invalid vault key ID format.', 'invalid-key-id')
  }
  if (ctx.recordId.length === 0 || ctx.targetId.length === 0) {
    throw new ProtectionError(
      'Field cipher context requires non-empty recordId and targetId.',
      'invalid-context'
    )
  }
  return utf8Encode(
    `cabinet:v${DATA_FORMAT.cipher.version}:${keyId}:${ctx.recordId}:${ctx.scope}:${ctx.targetId}`
  )
}

async function deriveWrappingKey(
  credentialBytes: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  usage: 'encrypt' | 'decrypt'
): Promise<CryptoKey> {
  const subtle = getCrypto().subtle
  const ownedCredential = toOwnedBytes(credentialBytes)
  const ownedSalt = toOwnedBytes(salt)
  try {
    const baseKey = await subtle.importKey('raw', ownedCredential, 'PBKDF2', false, ['deriveKey'])
    return await subtle.deriveKey(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: ownedSalt,
        iterations
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      [usage]
    )
  } finally {
    wipeBytes(ownedCredential)
  }
}

export async function createVaultKeyBundle(options?: {
  readonly kdfIterations?: number
}): Promise<VaultKeyBundle> {
  const kdfIterations = options?.kdfIterations ?? DEFAULT_KDF_ITERATIONS
  if (!Number.isSafeInteger(kdfIterations) || kdfIterations < MIN_KDF_ITERATIONS) {
    throw new ProtectionError(
      `kdfIterations must be a safe integer >= ${MIN_KDF_ITERATIONS}.`,
      'invalid-kdf-iterations'
    )
  }

  const keyIdBytes = randomBytes(KEY_ID_BYTES)
  const salt = randomBytes(SALT_BYTES)
  const recoveryBytes = randomBytes(RECOVERY_BYTES)
  const dekBytes = randomBytes(DEK_BYTES)
  const iv = randomBytes(GCM_IV_BYTES)
  const keyId = bytesToHex(keyIdBytes)
  const recoveryCredential = formatRecoveryCredential(recoveryBytes)

  try {
    const kek = await deriveWrappingKey(recoveryBytes, salt, kdfIterations, 'encrypt')
    const wrappedBuffer = await getCrypto().subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: wrapAad(keyId) },
      kek,
      dekBytes
    )
    const config: VaultKeyConfig = {
      format: VAULT_KEY_FORMAT,
      version: VAULT_KEY_VERSION,
      keyId,
      kdf: VAULT_KEY_KDF,
      kdfIterations,
      salt: bytesToBase64Url(salt),
      wrappedDekIv: bytesToBase64Url(iv),
      wrappedDek: bytesToBase64Url(new Uint8Array(wrappedBuffer))
    }
    return {
      config,
      markdown: serializeVaultKeyMarkdown(config),
      recoveryCredential,
      dekBytes
    }
  } finally {
    wipeBytes(recoveryBytes)
  }
}

export async function unwrapVaultKey(
  config: VaultKeyConfig,
  recoveryCredential: string,
  options?: { readonly minIterations?: number }
): Promise<Uint8Array<ArrayBuffer> | null> {
  const minIterations = options?.minIterations ?? MIN_KDF_ITERATIONS
  if (
    config.format !== VAULT_KEY_FORMAT ||
    config.version !== VAULT_KEY_VERSION ||
    config.kdf !== VAULT_KEY_KDF ||
    !KEY_ID_RE.test(config.keyId) ||
    !Number.isSafeInteger(config.kdfIterations) ||
    config.kdfIterations < minIterations
  ) {
    return null
  }

  const salt = base64UrlToBytes(config.salt)
  const iv = base64UrlToBytes(config.wrappedDekIv)
  const wrappedDek = base64UrlToBytes(config.wrappedDek)
  if (
    salt?.byteLength !== SALT_BYTES ||
    iv?.byteLength !== GCM_IV_BYTES ||
    wrappedDek?.byteLength !== WRAPPED_DEK_BYTES
  ) {
    return null
  }

  const credentialBytes = normalizeRecoveryCredential(recoveryCredential)
  if (!credentialBytes) {
    return null
  }

  try {
    const kek = await deriveWrappingKey(credentialBytes, salt, config.kdfIterations, 'decrypt')
    const unwrapped = await getCrypto().subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: wrapAad(config.keyId) },
      kek,
      wrappedDek
    )
    const dekBytes = new Uint8Array(unwrapped)
    if (dekBytes.byteLength !== DEK_BYTES) {
      wipeBytes(dekBytes)
      return null
    }
    return dekBytes
  } catch {
    return null
  } finally {
    wipeBytes(credentialBytes)
  }
}

export async function importFieldCryptoKey(dekBytes: Uint8Array): Promise<CryptoKey> {
  if (dekBytes.byteLength !== DEK_BYTES) {
    throw new ProtectionError(`DEK must be exactly ${DEK_BYTES} bytes.`, 'invalid-dek-length')
  }
  const ownedDek = toOwnedBytes(dekBytes)
  try {
    return await getCrypto().subtle.importKey(
      'raw',
      ownedDek,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    )
  } finally {
    wipeBytes(ownedDek)
  }
}

export function parseCipherEnvelopeHeader(envelope: string): { readonly keyId: string } | null {
  if (!envelope.startsWith(CIPHER_PREFIX)) {
    return null
  }
  const parts = envelope.split(':')
  if (parts.length !== 4) {
    return null
  }
  const keyId = parts[1]
  const iv = parts[2]
  const ct = parts[3]
  if (
    keyId === undefined ||
    iv === undefined ||
    ct === undefined ||
    !KEY_ID_RE.test(keyId) ||
    !BASE64URL_RE.test(iv) ||
    !BASE64URL_RE.test(ct)
  ) {
    return null
  }
  return { keyId }
}

export async function encryptFieldValue(
  key: CryptoKey,
  keyId: string,
  value: FieldValue,
  ctx: FieldCipherContext,
  kind: FieldKind
): Promise<string> {
  if (typeof (value as unknown) === 'bigint') {
    throw new ProtectionError('BigInt values are not allowed in field encryption.', 'invalid-value')
  }
  const checked = validateFieldValue(kind, value)
  if (!checked.ok) {
    const path = ctx.scope === 'local' ? `local.${ctx.targetId}` : `fields.${ctx.targetId}`
    throw new FieldValidationError(ctx.targetId, path, checked.detail)
  }
  const aad = fieldAad(keyId, ctx)
  const iv = randomBytes(GCM_IV_BYTES)
  const plaintextBytes = utf8Encode(JSON.stringify({ v: checked.value, kind }))
  try {
    const cipherBuffer = await getCrypto().subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      key,
      plaintextBytes
    )
    return `${CIPHER_PREFIX}${keyId}:${bytesToBase64Url(iv)}:${bytesToBase64Url(new Uint8Array(cipherBuffer))}`
  } finally {
    wipeBytes(plaintextBytes)
  }
}

export async function decryptFieldValue(
  key: CryptoKey,
  expectedKeyId: string,
  envelope: string,
  ctx: FieldDecryptContext
): Promise<FieldValue> {
  if (!envelope.startsWith(CIPHER_PREFIX)) {
    throw new ProtectionError('Malformed cipher envelope prefix.', 'invalid-envelope')
  }
  const parts = envelope.split(':')
  if (parts.length !== 4) {
    throw new ProtectionError('Malformed cipher envelope structure.', 'invalid-envelope')
  }
  const keyId = parts[1]
  const ivB64u = parts[2]
  const ctB64u = parts[3]
  if (keyId === undefined || ivB64u === undefined || ctB64u === undefined) {
    throw new ProtectionError('Malformed cipher envelope segments.', 'invalid-envelope')
  }
  if (!KEY_ID_RE.test(keyId) || keyId !== expectedKeyId) {
    throw new ProtectionError('Cipher envelope keyId mismatch.', 'key-mismatch')
  }
  const iv = base64UrlToBytes(ivB64u)
  const ciphertext = base64UrlToBytes(ctB64u)
  if (iv?.byteLength !== GCM_IV_BYTES || !ciphertext || ciphertext.byteLength < GCM_TAG_BYTES) {
    throw new ProtectionError('Malformed cipher envelope payload.', 'invalid-envelope')
  }
  const aad = fieldAad(expectedKeyId, ctx)
  let plaintextBytes: Uint8Array<ArrayBuffer> | null = null
  try {
    const decryptedBuffer = await getCrypto().subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      key,
      ciphertext
    )
    plaintextBytes = new Uint8Array(decryptedBuffer)
    const parsed: unknown = JSON.parse(TEXT_DECODER.decode(plaintextBytes))
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed) ||
      !Object.hasOwn(parsed, 'v') ||
      !('v' in parsed) ||
      Object.keys(parsed).some((prop) => prop !== 'v' && prop !== 'kind')
    ) {
      throw new ProtectionError('Decrypted field envelope is invalid.', 'invalid-payload')
    }
    if (
      !Object.hasOwn(parsed, 'kind') ||
      !('kind' in parsed) ||
      !FieldKindSchema.safeParse(parsed.kind).success ||
      parsed.kind !== ctx.expectedKind
    ) {
      throw new ProtectionError(
        'Encrypted field type cannot be verified. Check the original field definition.',
        'field-kind-mismatch'
      )
    }
    const checked = validateFieldValue(ctx.expectedKind, parsed.v)
    if (!checked.ok) {
      throw new ProtectionError('Decrypted field value is invalid.', 'invalid-payload')
    }
    return checked.value
  } catch (err) {
    if (err instanceof ProtectionError) {
      throw err
    }
    throw new ProtectionError('Failed to decrypt field value.', 'decrypt-failed')
  } finally {
    wipeBytes(plaintextBytes)
  }
}

export function createProtectionSession(options?: {
  readonly canAccessSecrets?: () => boolean
  readonly minIterations?: number
}): ProtectionSession {
  const minIterations = options?.minIterations ?? MIN_KDF_ITERATIONS
  let directoryEpoch = 0
  let sessionEpoch = 0
  let directoryPath: string | null = null
  let vaultKey: VaultKeyConfig | null = null
  let cryptoKey: CryptoKey | null = null
  let deviceAuthorized = false
  let viewVerified = false
  let requireSystemAuth = false
  let needsRecoveryPrompt = false
  let unsupportedOsRecoveryEligible = false
  const listeners = new Set<(state: ProtectionSessionState) => void>()

  function getState(): ProtectionSessionState {
    return {
      directoryEpoch,
      sessionEpoch,
      directoryPath,
      vaultKey,
      keyId: vaultKey?.keyId ?? null,
      deviceAuthorized,
      viewVerified,
      requireSystemAuth,
      needsRecoveryPrompt,
      unsupportedOsRecoveryEligible
    }
  }

  function emit(): void {
    const snapshot = getState()
    for (const listener of listeners) {
      listener(snapshot)
    }
  }

  function clearFieldsAndBumpEpoch(): void {
    directoryEpoch += 1
    sessionEpoch += 1
    directoryPath = null
    vaultKey = null
    cryptoKey = null
    deviceAuthorized = false
    viewVerified = false
    requireSystemAuth = false
    needsRecoveryPrompt = false
    unsupportedOsRecoveryEligible = false
  }

  async function ensureViewAccess(
    systemAuth: SystemAuthProvider,
    reasonKey: SystemAuthReasonKey,
    isRequestStillValid?: () => boolean,
    accessOptions?: { readonly persistWorkbenchSession?: boolean }
  ): Promise<ProtectionAccessResult> {
    const persistWorkbenchSession = accessOptions?.persistWorkbenchSession ?? true
    if (!deviceAuthorized || !cryptoKey || options?.canAccessSecrets?.() === false) {
      return { ok: false, reason: 'unauthorized' }
    }
    if (!requireSystemAuth) {
      if (isRequestStillValid && !isRequestStillValid()) {
        return { ok: false, reason: 'stale' }
      }
      return { ok: true }
    }
    if (persistWorkbenchSession && viewVerified) {
      if (isRequestStillValid && !isRequestStillValid()) {
        return { ok: false, reason: 'stale' }
      }
      return { ok: true }
    }

    const capturedDirEpoch = directoryEpoch
    const capturedSessionEpoch = sessionEpoch
    const outcome = await systemAuth.authenticate(reasonKey)
    if (
      directoryEpoch !== capturedDirEpoch ||
      sessionEpoch !== capturedSessionEpoch ||
      !deviceAuthorized ||
      !cryptoKey ||
      options?.canAccessSecrets?.() === false ||
      (isRequestStillValid && !isRequestStillValid())
    ) {
      return { ok: false, reason: 'stale' }
    }
    if (!outcome.ok) {
      return outcome
    }
    if (persistWorkbenchSession) {
      viewVerified = true
      emit()
    }
    return { ok: true }
  }

  return {
    getState,

    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    configureDirectory: async (input) => {
      directoryEpoch += 1
      sessionEpoch += 1
      const capturedDirEpoch = directoryEpoch
      directoryPath = input.directoryPath
      vaultKey = input.vaultKey
      cryptoKey = null
      deviceAuthorized = false
      viewVerified = false
      requireSystemAuth = input.requireSystemAuth
      needsRecoveryPrompt = false
      unsupportedOsRecoveryEligible = false
      emit()

      let stored: string | null = null
      try {
        stored = input.deviceAuth.getSecret(secretStorageIdForKey(input.vaultKey.keyId))
      } catch {
        stored = null
      }

      if (!stored) {
        if (directoryEpoch !== capturedDirEpoch) {
          return { deviceAuthorized: false, needsRecoveryPrompt: false, stale: true }
        }
        needsRecoveryPrompt = true
        emit()
        return { deviceAuthorized: false, needsRecoveryPrompt: true, stale: false }
      }

      const dekBytes = await unwrapVaultKey(input.vaultKey, stored, { minIterations })
      if (directoryEpoch !== capturedDirEpoch) {
        wipeBytes(dekBytes)
        return { deviceAuthorized: false, needsRecoveryPrompt: false, stale: true }
      }
      if (!dekBytes) {
        needsRecoveryPrompt = true
        emit()
        return { deviceAuthorized: false, needsRecoveryPrompt: true, stale: false }
      }

      let imported: CryptoKey
      try {
        imported = await importFieldCryptoKey(dekBytes)
      } finally {
        wipeBytes(dekBytes)
      }
      if (directoryEpoch !== capturedDirEpoch) {
        return { deviceAuthorized: false, needsRecoveryPrompt: false, stale: true }
      }
      cryptoKey = imported
      deviceAuthorized = true
      needsRecoveryPrompt = false
      emit()
      return { deviceAuthorized: true, needsRecoveryPrompt: false, stale: false }
    },

    clearDirectory: () => {
      clearFieldsAndBumpEpoch()
      emit()
    },

    handleExternalVaultKeyChange: () => {
      directoryEpoch += 1
      sessionEpoch += 1
      cryptoKey = null
      deviceAuthorized = false
      viewVerified = false
      needsRecoveryPrompt = vaultKey !== null
      unsupportedOsRecoveryEligible = false
      emit()
    },

    invalidateViewVerification: () => {
      sessionEpoch += 1
      viewVerified = false
      emit()
    },

    syncRequireSystemAuth: (nextEnabled) => {
      if (nextEnabled === requireSystemAuth) {
        return
      }
      requireSystemAuth = nextEnabled
      if (nextEnabled) {
        sessionEpoch += 1
        viewVerified = false
      } else {
        unsupportedOsRecoveryEligible = false
      }
      emit()
    },

    recoverWithCredential: async (recoveryCredential, deviceAuth, systemAuth) => {
      const capturedDirEpoch = directoryEpoch
      const activeKey = vaultKey
      if (!activeKey) {
        return { ok: false, reason: 'no-directory' }
      }

      const dekBytes = await unwrapVaultKey(activeKey, recoveryCredential, { minIterations })
      if (directoryEpoch !== capturedDirEpoch) {
        wipeBytes(dekBytes)
        return { ok: false, reason: 'stale' }
      }
      if (!dekBytes) {
        return { ok: false, reason: 'invalid-credential' }
      }

      const normalizedBytes = normalizeRecoveryCredential(recoveryCredential)
      if (!normalizedBytes) {
        wipeBytes(dekBytes)
        return { ok: false, reason: 'invalid-credential' }
      }
      const canonicalCredential = formatRecoveryCredential(normalizedBytes)
      wipeBytes(normalizedBytes)

      let imported: CryptoKey
      try {
        imported = await importFieldCryptoKey(dekBytes)
      } finally {
        wipeBytes(dekBytes)
      }
      if (directoryEpoch !== capturedDirEpoch) {
        return { ok: false, reason: 'stale' }
      }

      const capability = await systemAuth.getCapability()
      if (directoryEpoch !== capturedDirEpoch) {
        return { ok: false, reason: 'stale' }
      }

      if (!persistAndVerifyDeviceSecret(deviceAuth, activeKey.keyId, canonicalCredential)) {
        return { ok: false, reason: 'storage-failed' }
      }
      if (directoryEpoch !== capturedDirEpoch || vaultKey?.keyId !== activeKey.keyId) {
        return { ok: false, reason: 'stale' }
      }

      cryptoKey = imported
      deviceAuthorized = true
      needsRecoveryPrompt = false
      unsupportedOsRecoveryEligible =
        requireSystemAuth && isExplicitlyUnsupportedSystemAuth(capability)
      emit()
      return { ok: true, unsupportedOsRecoveryEligible }
    },

    reverifyCredentialForUnsupportedOsDisable: async (
      recoveryCredential,
      _deviceAuth,
      systemAuth
    ) => {
      const capturedDirEpoch = directoryEpoch
      const activeKey = vaultKey
      if (!deviceAuthorized || !activeKey || !requireSystemAuth) {
        return { ok: false, reason: 'no-directory' }
      }

      const capability = await systemAuth.getCapability()
      if (directoryEpoch !== capturedDirEpoch || !deviceAuthorized || !requireSystemAuth) {
        return { ok: false, reason: 'stale' }
      }
      if (!isExplicitlyUnsupportedSystemAuth(capability)) {
        return { ok: false, reason: 'stale' }
      }

      const dekBytes = await unwrapVaultKey(activeKey, recoveryCredential, { minIterations })
      wipeBytes(dekBytes)
      if (directoryEpoch !== capturedDirEpoch || !deviceAuthorized || !requireSystemAuth) {
        return { ok: false, reason: 'stale' }
      }
      if (!dekBytes) {
        return { ok: false, reason: 'invalid-credential' }
      }

      unsupportedOsRecoveryEligible = true
      emit()
      return { ok: true, unsupportedOsRecoveryEligible: true }
    },

    ensureViewAccess,

    toggleRequireSystemAuth: async (nextEnabled, systemAuth, persistSettings) => {
      if (!directoryPath || !vaultKey) {
        return { ok: false, reason: 'no-directory' }
      }
      if (nextEnabled === requireSystemAuth) {
        return { ok: true }
      }

      const capturedDirEpoch = directoryEpoch
      const capturedSessionEpoch = sessionEpoch
      if (nextEnabled) {
        const capability = await systemAuth.getCapability()
        if (directoryEpoch !== capturedDirEpoch || sessionEpoch !== capturedSessionEpoch) {
          return { ok: false, reason: 'stale' }
        }
        if (!capability.supported) {
          return {
            ok: false,
            reason: capability.reason === 'unimplemented' ? 'unimplemented' : 'unavailable'
          }
        }
      }

      const outcome = await systemAuth.authenticate(nextEnabled ? 'enable-auth' : 'disable-auth')
      if (directoryEpoch !== capturedDirEpoch || sessionEpoch !== capturedSessionEpoch) {
        return { ok: false, reason: 'stale' }
      }
      if (!outcome.ok) {
        return outcome
      }

      try {
        await persistSettings(nextEnabled)
      } catch (err) {
        return {
          ok: false,
          reason: 'persist-failed',
          message: err instanceof Error ? err.message : String(err)
        }
      }
      if (directoryEpoch !== capturedDirEpoch) return { ok: false, reason: 'stale' }
      if (requireSystemAuth === nextEnabled) return { ok: true }
      if (sessionEpoch !== capturedSessionEpoch) {
        return { ok: false, reason: 'stale' }
      }

      requireSystemAuth = nextEnabled
      if (nextEnabled) {
        sessionEpoch += 1
        viewVerified = false
      } else {
        unsupportedOsRecoveryEligible = false
      }
      emit()
      return { ok: true }
    },

    disableRequireSystemAuthAfterRecovery: async (persistSettings, systemAuth) => {
      if (!deviceAuthorized || !requireSystemAuth || !unsupportedOsRecoveryEligible) {
        return { ok: false, reason: 'not-eligible' }
      }
      const capturedDirEpoch = directoryEpoch
      const capturedSessionEpoch = sessionEpoch
      if (systemAuth) {
        const capability = await systemAuth.getCapability()
        if (
          directoryEpoch !== capturedDirEpoch ||
          sessionEpoch !== capturedSessionEpoch ||
          !deviceAuthorized ||
          !requireSystemAuth ||
          !unsupportedOsRecoveryEligible
        ) {
          return { ok: false, reason: 'stale' }
        }
        if (!isExplicitlyUnsupportedSystemAuth(capability)) {
          return { ok: false, reason: 'not-eligible' }
        }
      }
      try {
        await persistSettings(false)
      } catch (err) {
        return {
          ok: false,
          reason: 'persist-failed',
          message: err instanceof Error ? err.message : String(err)
        }
      }
      if (directoryEpoch !== capturedDirEpoch || sessionEpoch !== capturedSessionEpoch) {
        return { ok: false, reason: 'stale' }
      }
      requireSystemAuth = false
      unsupportedOsRecoveryEligible = false
      emit()
      return { ok: true }
    },

    keepRequireSystemAuthAfterRecovery: () => {
      if (!unsupportedOsRecoveryEligible) {
        return
      }
      unsupportedOsRecoveryEligible = false
      emit()
    },

    getRecoveryCredentialForAuthorizedDisplay: async (
      deviceAuth,
      systemAuth,
      isRequestStillValid
    ) => {
      if (!deviceAuthorized || !vaultKey) {
        return { ok: false, reason: 'unauthorized' }
      }
      const capturedDirEpoch = directoryEpoch
      const capturedSessionEpoch = sessionEpoch
      const activeKeyId = vaultKey.keyId

      const access = await ensureViewAccess(systemAuth, 'view-recovery', isRequestStillValid, {
        persistWorkbenchSession: false
      })
      if (!access.ok) {
        return access
      }
      if (
        directoryEpoch !== capturedDirEpoch ||
        sessionEpoch !== capturedSessionEpoch ||
        !deviceAuthorized ||
        vaultKey?.keyId !== activeKeyId ||
        options?.canAccessSecrets?.() === false ||
        (isRequestStillValid && !isRequestStillValid())
      ) {
        return { ok: false, reason: 'stale' }
      }

      let stored: string | null = null
      try {
        stored = deviceAuth.getSecret(secretStorageIdForKey(activeKeyId))
      } catch {
        return { ok: false, reason: 'unavailable' }
      }
      if (!stored) {
        return { ok: false, reason: 'unavailable' }
      }
      const normalized = normalizeRecoveryCredential(stored)
      if (!normalized) {
        return { ok: false, reason: 'failed' }
      }
      wipeBytes(normalized)
      return { ok: true, credential: stored }
    },

    encryptField: async (value, ctx, kind, binding) => {
      if (!deviceAuthorized || !cryptoKey || !vaultKey) {
        throw new ProtectionError('Directory key is not authorized on this device.', 'unauthorized')
      }
      if (
        binding &&
        (directoryPath !== binding.directoryPath ||
          vaultKey.keyId !== binding.keyId ||
          (binding.directoryEpoch !== undefined && directoryEpoch !== binding.directoryEpoch))
      ) {
        throw new ProtectionError('Directory or encryption key changed before encryption.', 'stale')
      }
      const activeDirEpoch = directoryEpoch
      const activeDirPath = directoryPath
      const activeKey = cryptoKey
      const activeKeyId = vaultKey.keyId
      const ciphertext = await encryptFieldValue(activeKey, activeKeyId, value, ctx, kind)
      if (
        directoryEpoch !== activeDirEpoch ||
        (binding !== undefined &&
          (!deviceAuthorized || directoryPath !== activeDirPath || vaultKey?.keyId !== activeKeyId))
      ) {
        throw new ProtectionError('Directory or encryption key changed during encryption.', 'stale')
      }
      return ciphertext
    },

    decryptField: async (envelope, ctx, systemAuth, isRequestStillValid) => {
      if (!deviceAuthorized || !cryptoKey || !vaultKey) {
        return { ok: false, reason: 'unauthorized' }
      }
      const capturedDirEpoch = directoryEpoch
      const capturedSessionEpoch = sessionEpoch
      const activeKey = cryptoKey
      const activeKeyId = vaultKey.keyId

      const access = await ensureViewAccess(systemAuth, 'view-secret', isRequestStillValid, {
        persistWorkbenchSession: true
      })
      if (!access.ok) {
        return access
      }
      if (
        directoryEpoch !== capturedDirEpoch ||
        sessionEpoch !== capturedSessionEpoch ||
        (isRequestStillValid && !isRequestStillValid())
      ) {
        return { ok: false, reason: 'stale' }
      }

      try {
        const value = await decryptFieldValue(activeKey, activeKeyId, envelope, ctx)
        if (
          directoryEpoch !== capturedDirEpoch ||
          sessionEpoch !== capturedSessionEpoch ||
          options?.canAccessSecrets?.() === false ||
          (isRequestStillValid && !isRequestStillValid())
        ) {
          return { ok: false, reason: 'stale' }
        }
        return { ok: true, value }
      } catch (err) {
        if (err instanceof ProtectionError && err.code === 'field-kind-mismatch') {
          return { ok: false, reason: 'field-kind-mismatch' }
        }
        return {
          ok: false,
          reason: 'decrypt-failed',
          message: err instanceof Error ? err.message : String(err)
        }
      }
    }
  }
}
