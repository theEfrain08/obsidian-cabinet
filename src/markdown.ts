import {
  Document,
  Scalar,
  isAlias,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseDocument,
  visit
} from 'yaml'
import type { Pair, ScalarTag } from 'yaml'

import { cipherVersionMismatch, versionMismatch } from './data-format'
import {
  getAstObjectField,
  JsonFidelityError,
  jsonAstEqual,
  jsValueToJsonAst,
  mergeManagedIdArray,
  mergeManagedObject,
  parseJsonAst,
  stringifyJsonAst
} from './json-fidelity'
import type { JsonAstObject } from './json-fidelity'
import {
  compareNumericValues,
  EXACT_NUMBER_RAW_RE,
  FIELD_KIND_SPECS,
  FieldValidationError,
  LocalFieldEntrySchema,
  RECORD_DATA_FENCE,
  RECORD_TYPE,
  RECORD_VERSION,
  RecordDataBlockSchema,
  SYSTEM_RESERVED_PROPERTIES,
  computeFieldProtectionStatus,
  encryptedPropertyName,
  formatZodPath,
  generateRecordId,
  isExactNumberValue,
  isRecordWritable,
  parseEncryptedPropertyFieldId,
  resolveTemplateFields,
  validateFieldValue,
  validateRecordIdentity,
  validateRequiredFields
} from './records'
import type {
  ExactNumberValue,
  FieldValue,
  JsonSafeValue,
  LocalFieldEntry,
  ParsedRecord,
  RecordIssue,
  RecordPatch,
  RecordSnapshot,
  SchemaConfig,
  StoredFieldEntry
} from './records'

export type StaleNoteReason =
  | 'mtime-changed'
  | 'content-changed'
  | 'identity-changed'
  | 'template-changed'
  | 'ciphertext-changed'

export class StaleNoteError extends Error {
  readonly reason: StaleNoteReason

  constructor(reason: StaleNoteReason, message?: string) {
    super(message ?? `Note is stale: ${reason}`)
    this.name = 'StaleNoteError'
    this.reason = reason
  }
}

export class RecordConflictError extends Error {
  readonly fieldId?: string

  constructor(message: string, fieldId?: string) {
    super(message)
    this.name = 'RecordConflictError'
    if (fieldId !== undefined) {
      this.fieldId = fieldId
    }
  }
}

export class RecordCorruptError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RecordCorruptError'
  }
}

export class RecordWriteError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RecordWriteError'
  }
}

const RAW_YAML_KEY = Symbol('rawYamlNumber')

interface RawYamlNumber {
  readonly [RAW_YAML_KEY]: string
  readonly tagPrefix?: '!!float ' | '!!int '
}

const QUOTED_DOUBLE_NUMBER_RE =
  /^"([+-]?(?:0[xX][0-9a-fA-F]+|0[oO][0-7]+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?))"$/
const QUOTED_SINGLE_NUMBER_RE =
  /^'([+-]?(?:0[xX][0-9a-fA-F]+|0[oO][0-7]+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?))'$/
const RADIX_PREFIX_RE = /^[+-]?0[xXoO]/

function isSafeRawYamlNumericToken(raw: string): boolean {
  return (
    EXACT_NUMBER_RAW_RE.test(raw) ||
    QUOTED_DOUBLE_NUMBER_RE.test(raw) ||
    QUOTED_SINGLE_NUMBER_RE.test(raw)
  )
}

function unquoteNumericToken(raw: string): string | null {
  const dbl = QUOTED_DOUBLE_NUMBER_RE.exec(raw)
  if (dbl && dbl[1] !== undefined) return dbl[1]
  const sgl = QUOTED_SINGLE_NUMBER_RE.exec(raw)
  if (sgl && sgl[1] !== undefined) return sgl[1]
  return EXACT_NUMBER_RAW_RE.test(raw) ? raw : null
}

function extractRawNumericSource(node: Scalar): {
  readonly rawToken: string
  readonly unquoted: string
  readonly tagPrefix?: '!!float ' | '!!int '
} | null {
  const tagPrefix = resolveNumericTagPrefix(node.tag)
  if (node.tag && !tagPrefix) return null
  const token = node.srcToken
  const src =
    token && 'source' in token && typeof token.source === 'string'
      ? token.source.trim()
      : typeof node.source === 'string'
        ? node.source.trim()
        : null
  if (src === null || src.length === 0) return null
  const isQuoted = node.type === Scalar.QUOTE_DOUBLE || node.type === Scalar.QUOTE_SINGLE
  if (isQuoted) {
    if (!tagPrefix) return null
    const unquoted = unquoteNumericToken(src)
    if (unquoted === null) return null
    return { rawToken: src, unquoted, tagPrefix }
  }
  if (!EXACT_NUMBER_RAW_RE.test(src)) return null
  return tagPrefix ? { rawToken: src, unquoted: src, tagPrefix } : { rawToken: src, unquoted: src }
}

const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER)
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER)

function isRawYamlNumber(value: unknown): value is RawYamlNumber {
  return (
    typeof value === 'object' &&
    value !== null &&
    RAW_YAML_KEY in value &&
    typeof (value as Record<PropertyKey, unknown>)[RAW_YAML_KEY] === 'string'
  )
}

function resolveNumericTagPrefix(tag: string | undefined): '!!float ' | '!!int ' | undefined {
  if (tag === 'tag:yaml.org,2002:float' || tag === '!!float') return '!!float '
  if (tag === 'tag:yaml.org,2002:int' || tag === '!!int') return '!!int '
  return undefined
}

function wrapRawYamlNumber(raw: string, tagPrefix?: '!!float ' | '!!int '): RawYamlNumber {
  if (!isSafeRawYamlNumericToken(raw)) {
    throw new RecordWriteError(`Invalid raw YAML number literal: "${raw}"`)
  }
  return tagPrefix ? { [RAW_YAML_KEY]: raw, tagPrefix } : { [RAW_YAML_KEY]: raw }
}

const rawYamlNumberTag: ScalarTag = {
  default: true,
  tag: 'tag:yaml.org,2002:float',
  identify: isRawYamlNumber,
  test: /(?!)/,
  resolve: (s: string) => s,
  stringify: (item: Scalar) => {
    if (!isRawYamlNumber(item.value)) {
      throw new RecordWriteError('Expected internal raw YAML number wrapper.')
    }
    const raw = item.value[RAW_YAML_KEY]
    if (!isSafeRawYamlNumericToken(raw)) {
      throw new RecordWriteError(`Invalid raw YAML number literal: "${raw}"`)
    }
    return `${item.value.tagPrefix ?? ''}${raw}`
  }
}

function setSafeProperty<T>(target: Record<string, T>, key: string, value: T): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true
    })
    return
  }
  target[key] = value
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function shouldPreserveNumericSource(src: string, num: number): boolean {
  return (
    EXACT_NUMBER_RAW_RE.test(src) &&
    (RADIX_PREFIX_RE.test(src) ||
      !Number.isFinite(num) ||
      compareNumericValues({ kind: 'exact-number', raw: src }, num) !== 0)
  )
}

function getPlainScalarSource(node: Scalar): string | null {
  if (node.type === Scalar.QUOTE_DOUBLE || node.type === Scalar.QUOTE_SINGLE) {
    return null
  }
  const token = node.srcToken
  if (token && 'source' in token && typeof token.source === 'string') {
    const trimmed = token.source.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  if (typeof node.source === 'string') {
    const trimmed = node.source.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  return null
}

function convertBigIntScalar(val: bigint, src: string | null): number | ExactNumberValue {
  if (src !== null && RADIX_PREFIX_RE.test(src) && EXACT_NUMBER_RAW_RE.test(src)) {
    return { kind: 'exact-number', raw: src }
  }
  if (val >= MIN_SAFE_BIGINT && val <= MAX_SAFE_BIGINT) {
    return Number(val)
  }
  return { kind: 'exact-number', raw: val.toString() }
}

function scalarToJsonSafe(node: Scalar): JsonSafeValue {
  if (node.type === Scalar.QUOTE_DOUBLE || node.type === Scalar.QUOTE_SINGLE) {
    const taggedNumeric = extractRawNumericSource(node)
    if (taggedNumeric) {
      if (typeof node.value === 'bigint') {
        return convertBigIntScalar(node.value, taggedNumeric.unquoted)
      }
      if (typeof node.value === 'number') {
        return shouldPreserveNumericSource(taggedNumeric.unquoted, node.value)
          ? { kind: 'exact-number', raw: taggedNumeric.unquoted }
          : node.value
      }
    }
    if (typeof node.value === 'string') return node.value
    if (
      typeof node.value === 'number' ||
      typeof node.value === 'boolean' ||
      typeof node.value === 'bigint'
    ) {
      return String(node.value)
    }
    return node.value === null || node.value === undefined ? '' : (JSON.stringify(node.value) ?? '')
  }
  const val = node.value
  if (isRawYamlNumber(val)) {
    return { kind: 'exact-number', raw: val[RAW_YAML_KEY] }
  }
  if (typeof val === 'bigint') {
    return convertBigIntScalar(val, getPlainScalarSource(node))
  }
  if (typeof val === 'number') {
    const src = getPlainScalarSource(node)
    if (src !== null && shouldPreserveNumericSource(src, val)) {
      return { kind: 'exact-number', raw: src }
    }
    return val
  }
  if (typeof val === 'string' || typeof val === 'boolean' || val === null) {
    return val
  }
  if (val === undefined) {
    return null
  }
  if (val instanceof Date) {
    return val.toISOString()
  }
  return JSON.stringify(val) ?? null
}

function astNodeToJsonSafe(
  node: unknown,
  doc: Document,
  seenAliases: Set<unknown> = new Set(),
  depth = 0
): JsonSafeValue {
  if (node === null || node === undefined || depth > 64) {
    return null
  }
  if (isAlias(node)) {
    if (seenAliases.has(node)) {
      return null
    }
    seenAliases.add(node)
    const resolved = node.resolve(doc)
    const result = astNodeToJsonSafe(resolved, doc, seenAliases, depth + 1)
    seenAliases.delete(node)
    return result
  }
  if (isScalar(node)) {
    return scalarToJsonSafe(node)
  }
  if (isSeq(node)) {
    return node.items.map((item) => astNodeToJsonSafe(item, doc, seenAliases, depth + 1))
  }
  if (isMap(node)) {
    const out: Record<string, JsonSafeValue> = {}
    for (const pair of node.items) {
      const key = getPairKeyString(pair)
      if (key === null) continue
      setSafeProperty(out, key, astNodeToJsonSafe(pair.value, doc, seenAliases, depth + 1))
    }
    return out
  }
  if (typeof node === 'bigint') {
    return convertBigIntScalar(node, null)
  }
  if (typeof node === 'string' || typeof node === 'boolean' || typeof node === 'number') {
    return node
  }
  return null
}

function getPairKeyString(pair: Pair): string | null {
  if (isScalar(pair.key)) {
    const val = pair.key.value
    if (typeof val === 'string') return val
    if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'bigint') {
      return String(val)
    }
    return null
  }
  return typeof pair.key === 'string' ? pair.key : null
}

function protectUntouchedNumericScalars(
  doc: Document,
  touchedTopLevelKeys: ReadonlySet<string>
): void {
  if (!isMap(doc.contents)) {
    return
  }
  for (const pair of doc.contents.items) {
    const keyName = getPairKeyString(pair)
    if (keyName !== null && touchedTopLevelKeys.has(keyName)) {
      continue
    }
    if (!pair.value || !isNode(pair.value)) {
      continue
    }
    visit(pair.value, {
      Scalar(_key, node) {
        if (typeof node.value !== 'number' && typeof node.value !== 'bigint') return
        const extracted = extractRawNumericSource(node)
        if (extracted) {
          node.value = wrapRawYamlNumber(extracted.rawToken, extracted.tagPrefix)
          node.tag = undefined
        }
      }
    })
  }
}

function parseYamlDocument(yamlText: string): Document {
  return parseDocument(yamlText, {
    intAsBigInt: true,
    keepSourceTokens: true,
    customTags: [rawYamlNumberTag]
  })
}

function createYamlDocument(): Document {
  return new Document(undefined, {
    customTags: [rawYamlNumberTag]
  })
}

function createStringScalar(
  value: string,
  style: Scalar.Type = Scalar.QUOTE_DOUBLE
): Scalar<string> {
  const scalar = new Scalar(value)
  scalar.type = style
  return scalar
}

function toYamlValueNode(doc: Document, value: FieldValue, existingNode?: unknown): unknown {
  if (typeof value === 'string') {
    const style =
      isScalar(existingNode) &&
      typeof existingNode.value === 'string' &&
      existingNode.type !== undefined
        ? existingNode.type
        : Scalar.QUOTE_DOUBLE
    return createStringScalar(value, style)
  }
  if (typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new RecordWriteError(`Non-finite numeric value cannot be written to YAML: ${value}`)
    }
    return value
  }
  if (isExactNumberValue(value)) {
    return doc.createNode(wrapRawYamlNumber(value.raw))
  }
  const seq = doc.createNode(value.map((item) => createStringScalar(item)))
  if (isSeq(seq)) {
    seq.flow = true
  }
  return seq
}

function setMapEntry(doc: Document, key: string, value: unknown): void {
  if (!isMap(doc.contents)) {
    return
  }
  const existingPair = doc.contents.items.find((pair) => getPairKeyString(pair) === key)
  if (existingPair) {
    if (isScalar(existingPair.value) && isScalar(value)) {
      existingPair.value.value = value.value
      existingPair.value.type = value.type
      existingPair.value.tag = undefined
      return
    }
    if (isScalar(existingPair.value) && !isNode(value)) {
      existingPair.value.value = value
      existingPair.value.tag = undefined
      return
    }
    existingPair.value = isNode(value) ? value : doc.createNode(value)
    return
  }
  doc.set(key, value)
}

function mapHasKey(doc: Document, key: string): boolean {
  if (!isMap(doc.contents)) {
    return false
  }
  return doc.contents.items.some((pair) => getPairKeyString(pair) === key)
}

function deleteMapKey(doc: Document, key: string): boolean {
  if (!isMap(doc.contents)) {
    return false
  }
  const idx = doc.contents.items.findIndex((pair) => getPairKeyString(pair) === key)
  if (idx < 0) {
    return false
  }
  doc.contents.items.splice(idx, 1)
  return true
}

function normalizeRecordVersion(value: JsonSafeValue): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return value
  }
  if (isExactNumberValue(value) && /^[+-]?\d+$/.test(value.raw)) {
    const parsed = Number(value.raw)
    if (Number.isSafeInteger(parsed)) {
      return parsed
    }
  }
  return null
}

function cloneFieldValue(value: FieldValue): FieldValue {
  if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
    return value
  }
  if (isExactNumberValue(value)) {
    return { kind: 'exact-number', raw: value.raw }
  }
  return [...value]
}

function assertValidFieldValue(
  kind: LocalFieldEntry['kind'],
  value: unknown,
  fieldId: string,
  path: string
): FieldValue {
  const checked = validateFieldValue(kind, value)
  if (!checked.ok) {
    throw new FieldValidationError(fieldId, path, checked.detail, checked.code)
  }
  return cloneFieldValue(checked.value)
}

function jsonSafeToFieldValue(value: JsonSafeValue): FieldValue | undefined {
  if (value === null) {
    return undefined
  }
  if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
    return value
  }
  if (isExactNumberValue(value)) {
    return value
  }
  if (Array.isArray(value)) {
    if (value.every((item): item is string => typeof item === 'string')) {
      return value
    }
    return undefined
  }
  return undefined
}

export function fieldValuesEqual(a: FieldValue, b: FieldValue): boolean {
  const aNum = typeof a === 'number' || isExactNumberValue(a)
  const bNum = typeof b === 'number' || isExactNumberValue(b)
  if (aNum && bNum) {
    if (
      (typeof a === 'number' && !Number.isFinite(a)) ||
      (typeof b === 'number' && !Number.isFinite(b))
    ) {
      return Object.is(a, b)
    }
    return compareNumericValues(a, b) === 0
  }
  if (typeof a !== typeof b) {
    return false
  }
  if (typeof a === 'string' || typeof a === 'boolean') {
    return a === b
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, idx) => item === b[idx])
  }
  return false
}

function localEntriesEqual(a: LocalFieldEntry, b: LocalFieldEntry): boolean {
  if (a.id !== b.id || a.name !== b.name || a.kind !== b.kind) {
    return false
  }
  if (a.encrypted !== b.encrypted) {
    return false
  }
  if (a.value === undefined && b.value === undefined) {
    return true
  }
  if (a.value === undefined || b.value === undefined) {
    return false
  }
  return fieldValuesEqual(a.value, b.value)
}

function normalizeLocalEntryForWrite(entry: LocalFieldEntry, index: number): LocalFieldEntry {
  const basePath = `local[${index}]`
  const rawId = isPlainObject(entry) && typeof entry.id === 'string' ? entry.id : ''
  const parsed = LocalFieldEntrySchema.safeParse(entry)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    const subPath = first ? formatZodPath(first.path) : ''
    const issuePath = subPath.length > 0 ? `${basePath}.${subPath}` : basePath
    const detail = first?.message ?? 'Invalid local field entry.'
    throw new FieldValidationError(rawId, issuePath, detail, 'invalid-local-entry')
  }

  const data = parsed.data
  const id = data.id.trim()
  const name = data.name.trim()
  if (data.encrypted !== undefined) {
    return { id, name, kind: data.kind, encrypted: data.encrypted }
  }
  if (data.value !== undefined) {
    if (FIELD_KIND_SPECS[data.kind].alwaysEncrypted) {
      throw new RecordConflictError(
        `Local field "${id}" of kind "${data.kind}" requires encryption.`
      )
    }
    return {
      id,
      name,
      kind: data.kind,
      value: assertValidFieldValue(data.kind, data.value, id, `${basePath}.value`)
    }
  }
  return { id, name, kind: data.kind }
}

export interface MarkdownBlocks {
  readonly eol: '\r\n' | '\n'
  readonly hasFrontmatter: boolean
  readonly frontmatterRaw: string
  readonly openingLine: string
  readonly closingLine: string
  readonly yamlText: string
  readonly bodyRaw: string
}

export function splitMarkdownBlocks(raw: string): MarkdownBlocks {
  const openMatch = /^---[ \t]*(\r?\n|$)/.exec(raw)
  if (!openMatch) {
    return {
      eol: raw.includes('\r\n') ? '\r\n' : '\n',
      hasFrontmatter: false,
      frontmatterRaw: '',
      openingLine: '',
      closingLine: '',
      yamlText: '',
      bodyRaw: raw
    }
  }

  const openingLine = openMatch[0]
  const eol: '\r\n' | '\n' = openingLine.endsWith('\r\n')
    ? '\r\n'
    : openingLine.endsWith('\n')
      ? '\n'
      : raw.includes('\r\n')
        ? '\r\n'
        : '\n'

  let pos = openingLine.length
  while (pos <= raw.length) {
    const lfIdx = raw.indexOf('\n', pos)
    const lineEnd = lfIdx === -1 ? raw.length : lfIdx
    const nextPos = lfIdx === -1 ? raw.length + 1 : lfIdx + 1
    const contentEnd = lineEnd > pos && raw[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd
    const lineContent = raw.slice(pos, contentEnd)
    if (/^---[ \t]*$/.test(lineContent)) {
      const closingEnd = lfIdx === -1 ? raw.length : lfIdx + 1
      return {
        eol,
        hasFrontmatter: true,
        frontmatterRaw: raw.slice(0, closingEnd),
        openingLine,
        closingLine: raw.slice(pos, closingEnd),
        yamlText: raw.slice(openingLine.length, pos),
        bodyRaw: raw.slice(closingEnd)
      }
    }
    if (lfIdx === -1) {
      break
    }
    pos = nextPos
  }

  return {
    eol,
    hasFrontmatter: false,
    frontmatterRaw: '',
    openingLine: '',
    closingLine: '',
    yamlText: '',
    bodyRaw: raw
  }
}

export interface RecordDataBlock {
  readonly start: number
  readonly end: number
  readonly fenceLength: number
  readonly content: string
  readonly eol: '\r\n' | '\n'
  readonly closed: boolean
  readonly trailingEol: string
}

function scanCodeFences(body: string): {
  readonly blocks: readonly RecordDataBlock[]
  readonly endsInUnclosedFence: boolean
} {
  const blocks: RecordDataBlock[] = []
  let inFence = false
  let openStart = 0
  let openChar = '`'
  let openLength = 0
  let openInfo = ''
  let openEol: '\r\n' | '\n' = '\n'
  let contentStart = 0

  let pos = 0
  while (pos < body.length) {
    const lfIdx = body.indexOf('\n', pos)
    const lineEnd = lfIdx === -1 ? body.length : lfIdx
    const nextPos = lfIdx === -1 ? body.length : lfIdx + 1
    const hasCr = lineEnd > pos && body[lineEnd - 1] === '\r'
    const contentEnd = hasCr ? lineEnd - 1 : lineEnd
    const lineContent = body.slice(pos, contentEnd)
    const lineEol = lfIdx === -1 ? '' : hasCr ? '\r\n' : '\n'

    if (!inFence) {
      const openMatch = /^(`{3,}|~{3,})(.*)$/.exec(lineContent)
      const marker = openMatch?.[1]
      const infoRaw = openMatch?.[2] ?? ''
      if (marker && !(marker[0] === '`' && infoRaw.includes('`'))) {
        inFence = true
        openStart = pos
        openChar = marker[0] ?? '`'
        openLength = marker.length
        openInfo = infoRaw.trim()
        openEol = hasCr ? '\r\n' : '\n'
        contentStart = nextPos
      }
    } else {
      const closeRe = openChar === '`' ? /^(`{3,})[ \t]*$/ : /^(~{3,})[ \t]*$/
      const closeMatch = closeRe.exec(lineContent)
      const closeMarker = closeMatch?.[1] ?? ''
      if (closeMarker.length >= openLength) {
        if (openInfo === RECORD_DATA_FENCE) {
          blocks.push({
            start: openStart,
            end: nextPos,
            fenceLength: openLength,
            content: body.slice(contentStart, pos),
            eol: openEol,
            closed: true,
            trailingEol: lineEol
          })
        }
        inFence = false
      }
    }

    if (lfIdx === -1) {
      break
    }
    pos = nextPos
  }

  if (inFence && openInfo === RECORD_DATA_FENCE) {
    blocks.push({
      start: openStart,
      end: body.length,
      fenceLength: openLength,
      content: body.slice(contentStart),
      eol: openEol,
      closed: false,
      trailingEol: ''
    })
  }

  return { blocks, endsInUnclosedFence: inFence }
}

export function findRecordDataBlocks(body: string): readonly RecordDataBlock[] {
  return scanCodeFences(body).blocks
}

function toStoredLocalEntry(
  raw: {
    readonly id: string
    readonly name: string
    readonly kind: LocalFieldEntry['kind']
    readonly value?: unknown
    readonly encrypted?: string
  },
  seenIds: Set<string>
): LocalFieldEntry | null {
  if (seenIds.has(raw.id)) {
    return null
  }
  seenIds.add(raw.id)

  if (raw.encrypted !== undefined) {
    return { id: raw.id, name: raw.name, kind: raw.kind, encrypted: raw.encrypted }
  }
  if (raw.value !== undefined) {
    const value = raw.value
    if (typeof value === 'string' || typeof value === 'boolean') {
      return { id: raw.id, name: raw.name, kind: raw.kind, value }
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return { id: raw.id, name: raw.name, kind: raw.kind, value }
    }
    if (isExactNumberValue(value) && EXACT_NUMBER_RAW_RE.test(value.raw)) {
      return {
        id: raw.id,
        name: raw.name,
        kind: raw.kind,
        value: { kind: 'exact-number', raw: value.raw }
      }
    }
    if (Array.isArray(value) && value.every((item): item is string => typeof item === 'string')) {
      return { id: raw.id, name: raw.name, kind: raw.kind, value }
    }
    return null
  }
  return { id: raw.id, name: raw.name, kind: raw.kind }
}

function checkCipherVersion(encrypted: string, issues: RecordIssue[]): void {
  const message = cipherVersionMismatch(encrypted)
  if (message) issues.push({ kind: 'unsupported-version', message })
}

export function recordVersionError(record: ParsedRecord): string | undefined {
  const issue = record.issues.find((entry) => entry.kind === 'unsupported-version')
  return issue ? `${record.path} — ${issue.message}` : undefined
}

function parseRecordDataBlocks(body: string, issues: RecordIssue[]): readonly LocalFieldEntry[] {
  const blocks = findRecordDataBlocks(body)
  if (blocks.length === 0) {
    return []
  }
  if (blocks.length > 1) {
    issues.push({
      kind: 'duplicate-record-data',
      message: `Found ${blocks.length} record-data blocks; expected at most 1.`
    })
    return []
  }
  const block = blocks[0]
  if (!block || !block.closed) {
    issues.push({
      kind: 'corrupt-record-data',
      message: 'The record-data code block is not closed.'
    })
    return []
  }
  let parsed: unknown
  const numericTokens = new Map<string, string>()
  try {
    const ast = parseJsonAst(block.content)
    if (ast.kind !== 'object') {
      issues.push({
        kind: 'corrupt-record-data',
        message: 'The record-data JSON must be an object with a "local" array.'
      })
      return []
    }
    const localNode = getAstObjectField(ast, 'local')
    if (localNode?.kind === 'array') {
      const ids = new Set<string>()
      for (let i = 0; i < localNode.items.length; i += 1) {
        const item = localNode.items[i]
        if (item?.kind !== 'object') continue
        const encrypted = getAstObjectField(item, 'encrypted')
        if (encrypted?.kind === 'string') checkCipherVersion(encrypted.value, issues)
        const idNode = getAstObjectField(item, 'id')
        if (idNode?.kind === 'string') {
          if (ids.has(idNode.value)) {
            issues.push({
              kind: 'corrupt-record-data',
              message: `Duplicate local field id "${idNode.value}" in record-data.`
            })
            return []
          }
          ids.add(idNode.value)
          const value = getAstObjectField(item, 'value')
          if (value?.kind === 'number') numericTokens.set(idNode.value, value.raw)
        }
      }
    }
    parsed = JSON.parse(block.content)
  } catch (err) {
    issues.push({
      kind: 'corrupt-record-data',
      message:
        err instanceof JsonFidelityError
          ? err.message
          : 'The record-data block contains invalid JSON.'
    })
    return []
  }
  const validatedBlock = RecordDataBlockSchema.safeParse(parsed)
  if (!validatedBlock.success) {
    const first = validatedBlock.error.issues[0]
    const issuePath = first ? formatZodPath(first.path) : ''
    issues.push({
      kind: 'corrupt-record-data',
      message: issuePath
        ? `Invalid record-data structure at "${issuePath}".`
        : 'The record-data JSON must be an object with a "local" array.'
    })
    return []
  }
  const seenIds = new Set<string>()
  const entries: LocalFieldEntry[] = []
  for (const item of validatedBlock.data.local) {
    if (item.value !== undefined && FIELD_KIND_SPECS[item.kind].alwaysEncrypted) {
      issues.push({
        kind: 'corrupt-record-data',
        fieldId: item.id,
        message:
          'A local field requiring encryption contains plaintext. Repair the record-data block.'
      })
      return []
    }
    const raw = numericTokens.get(item.id)
    const entry = toStoredLocalEntry(
      raw !== undefined &&
        typeof item.value === 'number' &&
        (shouldPreserveNumericSource(raw, item.value) ||
          (Number.isInteger(item.value) && !Number.isSafeInteger(item.value)))
        ? { ...item, value: { kind: 'exact-number', raw } }
        : item,
      seenIds
    )
    if (!entry) {
      issues.push({
        kind: 'corrupt-record-data',
        message: 'The record-data "local" array contains an invalid entry.'
      })
      return []
    }
    entries.push(entry)
  }
  return entries
}

function deepJsonEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true
  }
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    return false
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false
    }
    return a.every((item, idx) => deepJsonEqual(item, b[idx]))
  }
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) {
    return false
  }
  for (const key of keysA) {
    if (!Object.hasOwn(b, key)) {
      return false
    }
    if (!deepJsonEqual(Reflect.get(a, key), Reflect.get(b, key))) {
      return false
    }
  }
  return true
}

function parseRawRecordDataAst(content: string): {
  readonly root: JsonAstObject
  readonly localNode: JsonAstObject['entries'][number]['value']
} {
  const ast = parseJsonAst(content)
  if (ast.kind !== 'object') {
    throw new JsonFidelityError('record-data JSON must be an object.')
  }
  const localNode = getAstObjectField(ast, 'local')
  if (!localNode || localNode.kind !== 'array') {
    throw new JsonFidelityError('record-data JSON must contain a "local" array.')
  }
  return { root: ast, localNode }
}

function buildLocalEntryAst(
  entry: LocalFieldEntry,
  existingRaw: JsonAstObject | undefined,
  original?: LocalFieldEntry
): JsonAstObject {
  return mergeManagedObject(existingRaw, [
    ['id', jsValueToJsonAst(entry.id)],
    ['name', jsValueToJsonAst(entry.name)],
    ['kind', jsValueToJsonAst(entry.kind)],
    [
      'value',
      entry.encrypted !== undefined || entry.value === undefined
        ? undefined
        : original?.kind === entry.kind &&
            original.value !== undefined &&
            existingRaw &&
            fieldValuesEqual(original.value, entry.value)
          ? getAstObjectField(existingRaw, 'value')
          : jsValueToJsonAst(entry.value)
    ],
    ['encrypted', entry.encrypted !== undefined ? jsValueToJsonAst(entry.encrypted) : undefined]
  ])
}

function renderRecordDataAstBlock(
  rootObj: JsonAstObject,
  eol: '\r\n' | '\n',
  trailingEol: string
): string {
  const json = stringifyJsonAst(rootObj, 2).replace(/\n/g, eol)
  return `\`\`\`${RECORD_DATA_FENCE}${eol}${json}${eol}\`\`\`${trailingEol}`
}

function renderRecordDataBlock(
  localFields: readonly LocalFieldEntry[],
  eol: '\r\n' | '\n',
  trailingEol: string
): string {
  const root: JsonAstObject = {
    kind: 'object',
    entries: [
      {
        key: 'local',
        value: {
          kind: 'array',
          items: localFields.map((entry) => buildLocalEntryAst(entry, undefined))
        }
      }
    ]
  }
  return renderRecordDataAstBlock(root, eol, trailingEol)
}

function removeRecordDataBlock(body: string, block: RecordDataBlock): string {
  const before = body.slice(0, block.start)
  const after = body.slice(block.end)
  if (before.length === 0 || /^(?:\r?\n)+$/.test(before)) {
    return after
  }
  if (after.length === 0) {
    return before.replace(/\r?\n$/, '')
  }
  return before.replace(/(\r?\n)\r?\n$/, '$1') + after
}

function appendRecordDataBlock(
  body: string,
  localFields: readonly LocalFieldEntry[],
  eol: '\r\n' | '\n'
): string {
  const blockText = renderRecordDataBlock(localFields, eol, eol)
  if (body.length === 0) {
    return `${eol}${blockText}`
  }
  if (body.endsWith(`${eol}${eol}`)) {
    return `${body}${blockText}`
  }
  if (body.endsWith(eol)) {
    return `${body}${eol}${blockText}`
  }
  return `${body}${eol}${eol}${blockText}`
}

export interface ParseRecordOptions {
  readonly path: string
  readonly mtime?: number
}

export interface ParsedRecordResult {
  readonly record: ParsedRecord
  readonly snapshot: RecordSnapshot
}

export function parseRecordMarkdown(
  rawContent: string,
  schema: SchemaConfig,
  options: ParseRecordOptions
): ParsedRecordResult {
  const blocks = splitMarkdownBlocks(rawContent)
  const issues: RecordIssue[] = []
  const localFields = parseRecordDataBlocks(blocks.bodyRaw, issues)
  const localEncryptedValues: Record<string, string> = {}
  for (const local of localFields) {
    if (local.encrypted !== undefined) {
      setSafeProperty(localEncryptedValues, local.id, local.encrypted)
    }
  }

  let recordId = ''
  let recordType = ''
  let recordVersion = 0
  let templateId = ''
  const fields: Record<string, StoredFieldEntry> = {}
  const unknownProperties: Record<string, JsonSafeValue> = {}
  const encryptedValues: Record<string, string> = {}

  if (!blocks.hasFrontmatter) {
    issues.push({
      kind: 'invalid-frontmatter',
      message: 'Missing or unclosed YAML frontmatter.'
    })
  } else {
    const doc = parseYamlDocument(blocks.yamlText)
    if (doc.errors.length > 0 || !isMap(doc.contents)) {
      issues.push({
        kind: 'invalid-frontmatter',
        message:
          doc.errors.length > 0
            ? (doc.errors[0]?.message ?? 'Invalid YAML frontmatter.')
            : 'YAML frontmatter must be a mapping.'
      })
    } else {
      const propertyToFieldId = new Map<string, string>()
      for (const [fieldId, field] of Object.entries(schema.fields)) {
        if (field.property !== undefined && field.property.length > 0) {
          propertyToFieldId.set(field.property, fieldId)
        }
      }

      const publicValues = new Map<string, FieldValue>()
      const encryptedMap = new Map<string, string>()

      for (const pair of doc.contents.items) {
        const key = getPairKeyString(pair)
        if (key === null) continue
        const safeValue = astNodeToJsonSafe(pair.value, doc)

        if (SYSTEM_RESERVED_PROPERTIES.has(key)) {
          if (key === 'record_type' && typeof safeValue === 'string') {
            recordType = safeValue
            if (recordType !== RECORD_TYPE) {
              issues.push({ kind: 'unsupported-version', message: `record_type ≠ ${RECORD_TYPE}` })
            }
          } else if (key === 'record_version') {
            const normalized = normalizeRecordVersion(safeValue)
            if (normalized !== RECORD_VERSION) {
              issues.push({
                kind: 'unsupported-version',
                message: versionMismatch(normalized, RECORD_VERSION, 'record_version')
              })
            }
            if (normalized !== null) {
              recordVersion = normalized
            } else {
              issues.push({
                kind: 'invalid-frontmatter',
                message: 'Invalid record_version in YAML frontmatter.'
              })
            }
          } else if (key === 'record_id' && typeof safeValue === 'string') {
            recordId = safeValue
          } else if (key === 'record_template' && typeof safeValue === 'string') {
            templateId = safeValue
          }
          continue
        }

        const encFieldId = parseEncryptedPropertyFieldId(key)
        if (encFieldId !== null) {
          if (typeof safeValue === 'string' && safeValue.length > 0) {
            checkCipherVersion(safeValue, issues)
            encryptedMap.set(encFieldId, safeValue)
            setSafeProperty(encryptedValues, encFieldId, safeValue)
          } else if (safeValue !== null && safeValue !== '') {
            setSafeProperty(unknownProperties, key, safeValue)
            issues.push({
              kind: 'invalid-frontmatter',
              fieldId: encFieldId,
              message: `Encrypted property "${key}" must contain a non-empty string.`
            })
          }
          continue
        }

        const mappedFieldId = propertyToFieldId.get(key)
        if (mappedFieldId !== undefined) {
          if (safeValue === null) {
            continue
          }
          const fieldVal = jsonSafeToFieldValue(safeValue)
          if (fieldVal !== undefined) {
            publicValues.set(mappedFieldId, fieldVal)
          } else {
            setSafeProperty(unknownProperties, key, safeValue)
            issues.push({
              kind: 'invalid-frontmatter',
              fieldId: mappedFieldId,
              message: `Property "${key}" has an unsupported value shape.`
            })
          }
          continue
        }

        setSafeProperty(unknownProperties, key, safeValue)
      }

      const allFieldIds = new Set<string>([...publicValues.keys(), ...encryptedMap.keys()])
      for (const fieldId of allFieldIds) {
        const hasPub = publicValues.has(fieldId)
        const hasEnc = encryptedMap.has(fieldId)
        const pubVal = publicValues.get(fieldId)
        const encVal = encryptedMap.get(fieldId)
        const definition = hasPub ? schema.fields[fieldId] : undefined
        if (definition && FIELD_KIND_SPECS[definition.kind].alwaysEncrypted) {
          setSafeProperty(fields, fieldId, {
            fieldId,
            state: 'conflict',
            ...(encVal ? { encrypted: encVal } : {})
          })
          issues.push({
            kind: 'field-conflict',
            fieldId,
            message: `Field "${fieldId}" requires encryption. Repair its plaintext property in the record.`
          })
        } else if (hasPub && hasEnc && pubVal !== undefined && encVal !== undefined) {
          setSafeProperty(fields, fieldId, {
            fieldId,
            state: 'conflict',
            value: pubVal,
            encrypted: encVal
          })
          issues.push({
            kind: 'field-conflict',
            fieldId,
            message: `Field "${fieldId}" has both plaintext and encrypted properties.`
          })
        } else if (hasEnc && encVal !== undefined) {
          setSafeProperty(fields, fieldId, {
            fieldId,
            state: 'encrypted',
            encrypted: encVal
          })
        } else if (hasPub && pubVal !== undefined) {
          setSafeProperty(fields, fieldId, {
            fieldId,
            state: 'public',
            value: pubVal
          })
        }
      }

      const identityCheck = validateRecordIdentity({
        recordType,
        recordVersion,
        recordId,
        templateId
      })
      if (!identityCheck.ok) {
        issues.push({
          kind: 'invalid-identity',
          message: `Invalid record identity: ${identityCheck.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`
        })
      }

      if (templateId.length > 0 && !Object.hasOwn(schema.templates, templateId)) {
        issues.push({
          kind: 'missing-template',
          message: `Template "${templateId}" does not exist in schema.`
        })
      }
    }
  }

  const record: ParsedRecord = {
    path: options.path,
    recordId,
    recordType,
    recordVersion,
    templateId,
    fields,
    unknownProperties,
    localFields,
    issues
  }

  const snapshot: RecordSnapshot = {
    path: options.path,
    ...(options.mtime !== undefined ? { mtime: options.mtime } : {}),
    rawContent,
    recordId,
    recordType,
    recordVersion,
    templateId,
    encryptedValues,
    localEncryptedValues
  }

  return { record, snapshot }
}

export interface CreateRecordInput {
  readonly schema: SchemaConfig
  readonly templateId: string
  readonly recordId?: string
  readonly shortId?: string
  readonly values?: Readonly<Record<string, FieldValue | undefined>>
  readonly encryptedValues?: Readonly<Record<string, string>>
  readonly localFields?: readonly LocalFieldEntry[]
  readonly existingShortIds?: ReadonlySet<string>
  readonly pathForShortId?: (shortId: string) => string
  readonly randomBytes?: (len: number) => Uint8Array
  readonly mtime?: number
}

export interface CreateRecordResult {
  readonly content: string
  readonly record: ParsedRecord
  readonly snapshot: RecordSnapshot
}

export function createRecordMarkdown(input: CreateRecordInput): CreateRecordResult {
  const { schema, templateId } = input
  if (!Object.hasOwn(schema.templates, templateId)) {
    throw new RecordWriteError(`Template "${templateId}" does not exist in schema.`)
  }

  const resolvedFields = resolveTemplateFields(schema, templateId)
  const resolvedById = new Map(resolvedFields.map((field) => [field.fieldId, field]))

  const validatedPublicValues = new Map<string, FieldValue>()
  const publicForRequired: Record<string, FieldValue | undefined> = {}

  if (input.values) {
    for (const [fieldId, rawValue] of Object.entries(input.values)) {
      if (rawValue === undefined) continue
      if (!Object.hasOwn(schema.fields, fieldId)) {
        throw new RecordWriteError(`Unknown field "${fieldId}".`)
      }
      const fieldDef = schema.fields[fieldId]
      if (!fieldDef) continue
      const spec = FIELD_KIND_SPECS[fieldDef.kind]
      const tplField = resolvedById.get(fieldId)
      if (spec.alwaysEncrypted || tplField?.protection === 'encrypted') {
        throw new RecordConflictError(`Field "${fieldId}" requires encryption.`, fieldId)
      }
      if (fieldDef.property === undefined || fieldDef.property.trim().length === 0) {
        throw new RecordWriteError(`Field "${fieldId}" has no YAML property name.`)
      }
      const validated = assertValidFieldValue(fieldDef.kind, rawValue, fieldId, `fields.${fieldId}`)
      if (spec.isEmpty(validated)) {
        continue
      }
      validatedPublicValues.set(fieldId, validated)
      setSafeProperty(publicForRequired, fieldId, validated)
    }
  }

  const validatedEncrypted = new Map<string, string>()
  const encryptedFieldIds = new Set<string>()

  if (input.encryptedValues) {
    for (const [fieldId, ciphertext] of Object.entries(input.encryptedValues)) {
      if (!Object.hasOwn(schema.fields, fieldId)) {
        throw new RecordWriteError(`Unknown field "${fieldId}".`)
      }
      if (typeof ciphertext !== 'string' || ciphertext.length === 0) {
        throw new RecordWriteError(`Field "${fieldId}" requires non-empty ciphertext.`)
      }
      if (validatedPublicValues.has(fieldId)) {
        throw new RecordConflictError(
          `Field "${fieldId}" cannot be created with both plaintext and ciphertext.`,
          fieldId
        )
      }
      validatedEncrypted.set(fieldId, ciphertext)
      encryptedFieldIds.add(fieldId)
    }
  }

  const missingRequired = validateRequiredFields(
    schema,
    templateId,
    publicForRequired,
    encryptedFieldIds
  )
  if (missingRequired.length > 0) {
    const details = missingRequired.map((item) => `${item.label} (${item.fieldId})`).join(', ')
    throw new RecordWriteError(`Missing required fields: ${details}`)
  }

  const localFields: LocalFieldEntry[] = []
  const seenLocalIds = new Set<string>()
  if (input.localFields) {
    for (let i = 0; i < input.localFields.length; i += 1) {
      const entry = input.localFields[i]
      if (entry === undefined) continue
      const normalized = normalizeLocalEntryForWrite(entry, i)
      if (seenLocalIds.has(normalized.id)) {
        throw new RecordWriteError(`Duplicate local field id "${normalized.id}".`)
      }
      seenLocalIds.add(normalized.id)
      localFields.push(normalized)
    }
  }

  let recordId: string
  let shortId: string
  if (input.recordId !== undefined) {
    if (input.recordId.trim().length === 0) {
      throw new RecordWriteError('Explicit recordId must not be blank.')
    }
    recordId = input.recordId
    if (input.shortId !== undefined) {
      if (input.shortId.trim().length === 0) {
        throw new RecordWriteError('Explicit shortId must not be blank.')
      }
      if (input.existingShortIds?.has(input.shortId)) {
        throw new RecordWriteError(`Short ID "${input.shortId}" already exists.`)
      }
      shortId = input.shortId
    } else if (recordId.length < 12) {
      if (input.existingShortIds?.has(recordId)) {
        throw new RecordWriteError(`Short ID "${recordId}" already exists.`)
      }
      shortId = recordId
    } else {
      let resolved: string | null = null
      for (let len = 12; len <= recordId.length; len += 1) {
        const candidate = recordId.slice(0, len)
        if (!input.existingShortIds?.has(candidate)) {
          resolved = candidate
          break
        }
      }
      if (resolved === null) {
        throw new RecordWriteError(`Unable to derive a unique shortId from recordId "${recordId}".`)
      }
      shortId = resolved
    }
  } else {
    const generated = generateRecordId(input.existingShortIds, input.randomBytes)
    recordId = generated.recordId
    shortId = generated.shortId
  }
  const doc = createYamlDocument()
  doc.set('record_type', RECORD_TYPE)
  doc.set('record_version', RECORD_VERSION)
  doc.set('record_id', createStringScalar(recordId))
  doc.set('record_template', templateId)

  const writtenFieldIds = new Set<string>()
  const writeField = (fieldId: string): void => {
    if (writtenFieldIds.has(fieldId)) return
    const enc = validatedEncrypted.get(fieldId)
    if (enc !== undefined) {
      doc.set(encryptedPropertyName(fieldId), createStringScalar(enc))
      writtenFieldIds.add(fieldId)
      return
    }
    const pub = validatedPublicValues.get(fieldId)
    if (pub !== undefined) {
      const fieldDef = schema.fields[fieldId]
      if (fieldDef?.property) {
        doc.set(fieldDef.property, toYamlValueNode(doc, pub))
        writtenFieldIds.add(fieldId)
      }
    }
  }

  for (const field of resolvedFields) {
    writeField(field.fieldId)
  }
  for (const fieldId of validatedPublicValues.keys()) {
    writeField(fieldId)
  }
  for (const fieldId of validatedEncrypted.keys()) {
    writeField(fieldId)
  }

  let yamlText = doc.toString({ lineWidth: 0, flowCollectionPadding: false })
  if (yamlText.length > 0 && !yamlText.endsWith('\n')) {
    yamlText += '\n'
  }
  let content = `---\n${yamlText}---\n`
  if (localFields.length > 0) {
    content += appendRecordDataBlock('', localFields, '\n')
  }

  const path = input.pathForShortId ? input.pathForShortId(shortId) : `records/${shortId}.md`
  const parsed = parseRecordMarkdown(content, schema, {
    path,
    ...(input.mtime !== undefined ? { mtime: input.mtime } : {})
  })
  const versionError = recordVersionError(parsed.record)
  if (versionError) throw new RecordWriteError(versionError)
  return { content, record: parsed.record, snapshot: parsed.snapshot }
}

function stringRecordsEqual(
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>
): boolean {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) {
    return false
  }
  for (const key of keysA) {
    if (!Object.hasOwn(b, key) || a[key] !== b[key]) {
      return false
    }
  }
  return true
}

function verifyPreconditions(
  input: ApplyRecordPatchInput,
  currentParsed: ParsedRecordResult
): void {
  const { currentContent, currentMtime, snapshot } = input
  if (
    snapshot.mtime !== undefined &&
    currentMtime !== undefined &&
    currentMtime !== snapshot.mtime
  ) {
    throw new StaleNoteError('mtime-changed')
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
  if (
    !stringRecordsEqual(snapshot.encryptedValues, currentParsed.snapshot.encryptedValues) ||
    !stringRecordsEqual(snapshot.localEncryptedValues, currentParsed.snapshot.localEncryptedValues)
  ) {
    throw new StaleNoteError('ciphertext-changed')
  }
  if (currentContent !== snapshot.rawContent) {
    throw new StaleNoteError('content-changed')
  }
}

type YamlMutation =
  | { readonly kind: 'set-public'; readonly property: string; readonly value: FieldValue }
  | {
      readonly kind: 'set-encrypted'
      readonly encKey: string
      readonly ciphertext: string
      readonly removeProperty?: string
    }
  | { readonly kind: 'delete'; readonly key: string }

export interface ApplyRecordPatchInput {
  readonly currentContent: string
  readonly currentMtime?: number
  readonly snapshot: RecordSnapshot
  readonly schema: SchemaConfig
  readonly patch: RecordPatch
}

export interface ApplyRecordPatchResult {
  readonly changed: boolean
  readonly content: string
  readonly record: ParsedRecord
  readonly snapshot: RecordSnapshot
}

export function applyRecordPatch(input: ApplyRecordPatchInput): ApplyRecordPatchResult {
  const { currentContent, currentMtime, snapshot, schema, patch } = input
  const currentParsed = parseRecordMarkdown(currentContent, schema, {
    path: snapshot.path,
    ...(currentMtime !== undefined ? { mtime: currentMtime } : {})
  })
  verifyPreconditions(input, currentParsed)

  const blocks = splitMarkdownBlocks(currentContent)
  const fieldPatchEntries = Object.entries(patch.fields ?? {})
  const localOps = patch.local ?? []

  const hasInvalidFrontmatter = currentParsed.record.issues.some(
    (issue) => issue.kind === 'invalid-frontmatter'
  )
  const identityCheck = validateRecordIdentity(currentParsed.record)
  if (!isRecordWritable(currentParsed.record)) {
    const hasMissingTemplate = currentParsed.record.issues.some(
      (issue) => issue.kind === 'missing-template'
    )
    throw new RecordCorruptError(
      !identityCheck.ok
        ? `Cannot modify record with invalid identity: ${identityCheck.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`
        : hasMissingTemplate
          ? `Cannot modify record because template "${currentParsed.record.templateId}" is missing from schema.`
          : 'Cannot modify record with invalid or corrupt YAML frontmatter.'
    )
  }
  const hasCorruptLocal = currentParsed.record.issues.some(
    (issue) => issue.kind === 'corrupt-record-data' || issue.kind === 'duplicate-record-data'
  )

  let doc: Document | null = null
  const getDoc = (): Document => {
    if (doc !== null) return doc
    if (!blocks.hasFrontmatter || hasInvalidFrontmatter) {
      throw new RecordCorruptError('Cannot update missing or corrupt YAML frontmatter.')
    }
    const parsedDoc = parseYamlDocument(blocks.yamlText)
    if (parsedDoc.errors.length > 0 || !isMap(parsedDoc.contents)) {
      throw new RecordCorruptError('Cannot update corrupt YAML frontmatter.')
    }
    doc = parsedDoc
    return parsedDoc
  }

  const resolvedTemplateById = new Map(
    resolveTemplateFields(schema, currentParsed.record.templateId).map((field) => [
      field.fieldId,
      field
    ])
  )
  const touchedYamlKeys = new Set<string>()
  const yamlMutations: YamlMutation[] = []
  const expectedUntouchedEnc = new Map<string, string>(
    Object.entries(currentParsed.snapshot.encryptedValues)
  )

  for (const [fieldId, op] of fieldPatchEntries) {
    if (!Object.hasOwn(schema.fields, fieldId)) {
      throw new RecordWriteError(`Unknown field "${fieldId}".`)
    }
    const fieldDef = schema.fields[fieldId]
    if (!fieldDef) continue
    const spec = FIELD_KIND_SPECS[fieldDef.kind]
    const tplField = resolvedTemplateById.get(fieldId)
    const stored = Object.hasOwn(currentParsed.record.fields, fieldId)
      ? currentParsed.record.fields[fieldId]
      : undefined
    const status = computeFieldProtectionStatus(
      schema,
      currentParsed.record.templateId,
      fieldId,
      stored
    )
    const requiresEncryption = spec.alwaysEncrypted || tplField?.protection === 'encrypted'

    if (status === 'conflict') {
      throw new RecordConflictError(
        `Field "${fieldId}" has conflicting plaintext and ciphertext values.`,
        fieldId
      )
    }

    if (op.op === 'set') {
      if (status === 'encrypted') {
        throw new RecordConflictError(
          `Field "${fieldId}" is already encrypted and cannot be overwritten with plaintext.`,
          fieldId
        )
      }
      if (requiresEncryption) {
        throw new RecordConflictError(`Field "${fieldId}" requires encryption.`, fieldId)
      }
      if (fieldDef.property === undefined || fieldDef.property.trim().length === 0) {
        throw new RecordWriteError(`Field "${fieldId}" has no YAML property name.`)
      }
      const validated = assertValidFieldValue(fieldDef.kind, op.value, fieldId, `fields.${fieldId}`)
      if (
        stored?.state === 'public' &&
        stored.value !== undefined &&
        fieldValuesEqual(stored.value, validated)
      ) {
        continue
      }
      touchedYamlKeys.add(fieldDef.property)
      yamlMutations.push({
        kind: 'set-public',
        property: fieldDef.property,
        value: validated
      })
      continue
    }

    if (op.op === 'set-encrypted') {
      if (typeof op.ciphertext !== 'string' || op.ciphertext.length === 0) {
        throw new RecordWriteError(`Field "${fieldId}" requires non-empty ciphertext.`)
      }
      if (op.expectState === 'public' && (status === 'encrypted' || status === 'empty')) {
        throw new RecordConflictError(
          `Field "${fieldId}" cannot be encrypted as existing plaintext when its status is "${status}".`,
          fieldId
        )
      }
      if (stored?.state === 'encrypted' && stored.encrypted === op.ciphertext) {
        continue
      }
      const encKey = encryptedPropertyName(fieldId)
      touchedYamlKeys.add(encKey)
      expectedUntouchedEnc.delete(fieldId)
      const removeProperty =
        fieldDef.property !== undefined && mapHasKey(getDoc(), fieldDef.property)
          ? fieldDef.property
          : undefined
      if (removeProperty !== undefined) {
        touchedYamlKeys.add(removeProperty)
      }
      yamlMutations.push({
        kind: 'set-encrypted',
        encKey,
        ciphertext: op.ciphertext,
        ...(removeProperty !== undefined ? { removeProperty } : {})
      })
      continue
    }

    const encKey = encryptedPropertyName(fieldId)
    const activeDoc = getDoc()
    const hasPub = fieldDef.property !== undefined && mapHasKey(activeDoc, fieldDef.property)
    const hasEnc = mapHasKey(activeDoc, encKey)
    if (!hasPub && !hasEnc) {
      continue
    }
    if (hasPub && fieldDef.property !== undefined) {
      touchedYamlKeys.add(fieldDef.property)
      yamlMutations.push({ kind: 'delete', key: fieldDef.property })
    }
    if (hasEnc) {
      touchedYamlKeys.add(encKey)
      expectedUntouchedEnc.delete(fieldId)
      yamlMutations.push({ kind: 'delete', key: encKey })
    }
  }

  let localChanged = false
  const nextLocalFields: LocalFieldEntry[] = [...currentParsed.record.localFields]
  if (localOps.length > 0) {
    if (hasCorruptLocal) {
      throw new RecordCorruptError('Cannot update corrupt or duplicate record-data block.')
    }
    for (let i = 0; i < localOps.length; i += 1) {
      const op = localOps[i]
      if (!op) continue
      if (op.op === 'upsert') {
        const normalized = normalizeLocalEntryForWrite(op.entry, i)
        const existingIdx = nextLocalFields.findIndex((entry) => entry.id === normalized.id)
        if (existingIdx >= 0) {
          const existing = nextLocalFields[existingIdx]
          if (existing?.encrypted !== undefined && normalized.value !== undefined) {
            throw new RecordConflictError(
              `Local field "${normalized.id}" is already encrypted and cannot be overwritten with plaintext.`
            )
          }
          if (existing && localEntriesEqual(existing, normalized)) {
            continue
          }
          nextLocalFields[existingIdx] = normalized
          localChanged = true
        } else {
          nextLocalFields.push(normalized)
          localChanged = true
        }
      } else {
        const existingIdx = nextLocalFields.findIndex((entry) => entry.id === op.id)
        if (existingIdx >= 0) {
          nextLocalFields.splice(existingIdx, 1)
          localChanged = true
        }
      }
    }
  }

  const yamlChanged = yamlMutations.length > 0
  if (!yamlChanged && !localChanged) {
    return {
      changed: false,
      content: currentContent,
      record: currentParsed.record,
      snapshot: currentParsed.snapshot
    }
  }

  let nextFrontmatterRaw = blocks.frontmatterRaw
  const untouchedUnknownKeys = Object.keys(currentParsed.record.unknownProperties)
  if (yamlChanged) {
    const activeDoc = getDoc()
    protectUntouchedNumericScalars(activeDoc, touchedYamlKeys)
    for (const mutation of yamlMutations) {
      if (mutation.kind === 'set-public') {
        const existingPair = isMap(activeDoc.contents)
          ? activeDoc.contents.items.find((pair) => getPairKeyString(pair) === mutation.property)
          : undefined
        setMapEntry(
          activeDoc,
          mutation.property,
          toYamlValueNode(activeDoc, mutation.value, existingPair?.value)
        )
      } else if (mutation.kind === 'set-encrypted') {
        setMapEntry(activeDoc, mutation.encKey, createStringScalar(mutation.ciphertext))
        if (mutation.removeProperty !== undefined) {
          deleteMapKey(activeDoc, mutation.removeProperty)
        }
      } else {
        deleteMapKey(activeDoc, mutation.key)
      }
    }
    let yamlOut = activeDoc.toString({ lineWidth: 0, flowCollectionPadding: false })
    if (blocks.eol === '\r\n') {
      yamlOut = yamlOut.replace(/(?<!\r)\n/g, '\r\n')
    }
    if (yamlOut.length > 0 && !yamlOut.endsWith(blocks.eol)) {
      yamlOut += blocks.eol
    }
    nextFrontmatterRaw = `${blocks.openingLine}${yamlOut}${blocks.closingLine}`
  }

  let nextBodyRaw = blocks.bodyRaw
  let expectedRawRoot: JsonAstObject | null = null
  let expectedBlockCount = 0
  if (localChanged) {
    const scan = scanCodeFences(blocks.bodyRaw)
    if (scan.blocks.length > 1) {
      throw new RecordCorruptError('Cannot update duplicate record-data blocks.')
    }
    const existingBlock = scan.blocks[0]
    if (!existingBlock) {
      if (scan.endsInUnclosedFence) {
        throw new RecordCorruptError(
          'Cannot append record-data block while body ends inside an unclosed code fence.'
        )
      }
      if (nextLocalFields.length > 0) {
        expectedRawRoot = {
          kind: 'object',
          entries: [
            {
              key: 'local',
              value: {
                kind: 'array',
                items: nextLocalFields.map((e) => buildLocalEntryAst(e, undefined))
              }
            }
          ]
        }
        expectedBlockCount = 1
        nextBodyRaw = appendRecordDataBlock(blocks.bodyRaw, nextLocalFields, blocks.eol)
      }
    } else {
      let parsedRaw: ReturnType<typeof parseRawRecordDataAst>
      try {
        parsedRaw = parseRawRecordDataAst(existingBlock.content)
      } catch (err) {
        throw new RecordCorruptError(
          err instanceof JsonFidelityError
            ? err.message
            : 'Cannot update corrupt record-data JSON block.'
        )
      }
      const origById = new Map(currentParsed.record.localFields.map((e) => [e.id, e]))
      let nextLocalArray
      try {
        nextLocalArray = mergeManagedIdArray(
          parsedRaw.localNode,
          nextLocalFields,
          (existingItem, entry) => {
            const orig = origById.get(entry.id)
            if (orig && existingItem && localEntriesEqual(orig, entry)) {
              return existingItem
            }
            return buildLocalEntryAst(entry, existingItem, orig)
          }
        )
      } catch (err) {
        throw new RecordCorruptError(
          err instanceof JsonFidelityError
            ? err.message
            : 'Cannot merge corrupt record-data local array.'
        )
      }
      const nextRoot = mergeManagedObject(parsedRaw.root, [['local', nextLocalArray]])
      const hasExtraRootKeys = nextRoot.entries.some((entry) => entry.key !== 'local')
      if (nextLocalFields.length === 0 && !hasExtraRootKeys) {
        expectedBlockCount = 0
        nextBodyRaw = removeRecordDataBlock(blocks.bodyRaw, existingBlock)
      } else {
        expectedRawRoot = nextRoot
        expectedBlockCount = 1
        const rendered = renderRecordDataAstBlock(
          nextRoot,
          existingBlock.eol,
          existingBlock.trailingEol
        )
        nextBodyRaw =
          blocks.bodyRaw.slice(0, existingBlock.start) +
          rendered +
          blocks.bodyRaw.slice(existingBlock.end)
      }
    }
  }

  const nextContent = `${nextFrontmatterRaw}${nextBodyRaw}`
  const nextParsed = parseRecordMarkdown(nextContent, schema, {
    path: snapshot.path,
    ...(currentMtime !== undefined ? { mtime: currentMtime } : {})
  })

  const versionError = recordVersionError(nextParsed.record)
  if (versionError) throw new RecordWriteError(versionError)
  if (yamlChanged) {
    if (nextParsed.record.issues.some((issue) => issue.kind === 'invalid-frontmatter')) {
      throw new RecordWriteError('Post-write check failed: invalid YAML frontmatter.')
    }
    if (
      nextParsed.record.recordId !== snapshot.recordId ||
      nextParsed.record.recordType !== snapshot.recordType ||
      nextParsed.record.recordVersion !== snapshot.recordVersion ||
      nextParsed.record.templateId !== snapshot.templateId
    ) {
      throw new RecordWriteError('Post-write check failed: record identity or template changed.')
    }
    for (const [fieldId, ciphertext] of expectedUntouchedEnc.entries()) {
      if (nextParsed.snapshot.encryptedValues[fieldId] !== ciphertext) {
        throw new RecordWriteError(
          `Post-write check failed: untouched ciphertext for "${fieldId}" changed.`
        )
      }
    }
    for (const unknownKey of untouchedUnknownKeys) {
      if (
        !Object.hasOwn(nextParsed.record.unknownProperties, unknownKey) ||
        !deepJsonEqual(
          currentParsed.record.unknownProperties[unknownKey],
          nextParsed.record.unknownProperties[unknownKey]
        )
      ) {
        throw new RecordWriteError(
          `Post-write check failed: unknown property "${unknownKey}" changed or was lost.`
        )
      }
    }
    for (const [fieldId, op] of fieldPatchEntries) {
      const storedAfter = Object.hasOwn(nextParsed.record.fields, fieldId)
        ? nextParsed.record.fields[fieldId]
        : undefined
      if (op.op === 'set') {
        if (
          storedAfter?.state !== 'public' ||
          storedAfter.value === undefined ||
          !fieldValuesEqual(storedAfter.value, op.value)
        ) {
          throw new RecordWriteError(
            `Post-write check failed: field "${fieldId}" value did not round-trip.`
          )
        }
      } else if (op.op === 'set-encrypted') {
        if (storedAfter?.state !== 'encrypted' || storedAfter.encrypted !== op.ciphertext) {
          throw new RecordWriteError(
            `Post-write check failed: encrypted field "${fieldId}" did not round-trip.`
          )
        }
      } else if (storedAfter && storedAfter.state !== 'empty') {
        throw new RecordWriteError(`Post-write check failed: field "${fieldId}" was not cleared.`)
      }
    }
  }

  if (localChanged) {
    if (
      nextParsed.record.issues.some(
        (issue) => issue.kind === 'corrupt-record-data' || issue.kind === 'duplicate-record-data'
      )
    ) {
      throw new RecordWriteError('Post-write check failed: corrupt record-data block.')
    }
    const postBlocks = findRecordDataBlocks(nextBodyRaw)
    if (postBlocks.length !== expectedBlockCount) {
      throw new RecordWriteError(
        `Post-write check failed: expected ${expectedBlockCount} record-data block(s), found ${postBlocks.length}.`
      )
    }
    if (nextParsed.record.localFields.length !== nextLocalFields.length) {
      throw new RecordWriteError('Post-write check failed: localFields count mismatch.')
    }
    for (let i = 0; i < nextLocalFields.length; i += 1) {
      const expectedLocal = nextLocalFields[i]
      const actualLocal = nextParsed.record.localFields[i]
      if (!expectedLocal || !actualLocal || !localEntriesEqual(expectedLocal, actualLocal)) {
        throw new RecordWriteError(
          `Post-write check failed: local field at index ${i} did not round-trip.`
        )
      }
    }
    if (expectedRawRoot !== null && postBlocks[0]) {
      let postRoot: JsonAstObject
      try {
        postRoot = parseRawRecordDataAst(postBlocks[0].content).root
      } catch {
        throw new RecordWriteError(
          'Post-write check failed: record-data JSON block is invalid after write.'
        )
      }
      if (!jsonAstEqual(postRoot, expectedRawRoot)) {
        throw new RecordWriteError(
          'Post-write check failed: record-data JSON extensions did not round-trip.'
        )
      }
    }
  }

  return {
    changed: true,
    content: nextContent,
    record: nextParsed.record,
    snapshot: nextParsed.snapshot
  }
}
