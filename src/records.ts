import { z } from 'zod'

import { DATA_FORMAT, headerMismatch } from './data-format'
import { getAstObjectField, parseJsonAst } from './json-fidelity'

export const SCHEMA_FORMAT = DATA_FORMAT.schema.format
export const SCHEMA_VERSION = DATA_FORMAT.schema.version
export const RECORD_TYPE = DATA_FORMAT.record.type
export const RECORD_VERSION = DATA_FORMAT.record.version
export const RECORD_ENC_PREFIX = 'record_enc_' as const
export const RECORD_DATA_FENCE = 'record-data' as const

export const SYSTEM_RESERVED_PROPERTIES: ReadonlySet<string> = new Set([
  'record_type',
  'record_version',
  'record_id',
  'record_template'
])

export function encryptedPropertyName(fieldId: string): string {
  return `${RECORD_ENC_PREFIX}${fieldId}`
}

export function parseEncryptedPropertyFieldId(prop: string): string | null {
  if (!prop.startsWith(RECORD_ENC_PREFIX) || prop.length <= RECORD_ENC_PREFIX.length) {
    return null
  }
  return prop.slice(RECORD_ENC_PREFIX.length)
}

export const EXACT_NUMBER_RAW_RE =
  /^[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|0[xX][0-9a-fA-F]+|0[oO][0-7]+)$/

export const ExactNumberValueSchema = z.strictObject({
  kind: z.literal('exact-number'),
  raw: z.string().regex(EXACT_NUMBER_RAW_RE)
})

export interface ExactNumberValue {
  readonly kind: 'exact-number'
  readonly raw: string
}

export function isExactNumberValue(value: unknown): value is ExactNumberValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'kind' in value &&
    'raw' in value &&
    value.kind === 'exact-number' &&
    typeof value.raw === 'string' &&
    value.raw.length > 0 &&
    Object.keys(value).length === 2
  )
}

export type NumericFieldValue = number | ExactNumberValue

export type FieldValue = string | number | ExactNumberValue | boolean | readonly string[]

export type JsonSafeValue =
  | null
  | boolean
  | number
  | string
  | ExactNumberValue
  | readonly JsonSafeValue[]
  | { readonly [key: string]: JsonSafeValue }

export function formatNumericValue(value: NumericFieldValue): string {
  if (typeof value === 'number') {
    return Object.is(value, -0) ? '0' : String(value)
  }
  return value.raw
}

export type NormalizedNumeric =
  | { readonly kind: 'nan' }
  | { readonly kind: 'infinity'; readonly neg: boolean }
  | { readonly kind: 'zero' }
  | {
      readonly kind: 'finite'
      readonly neg: boolean
      readonly digits: string
      readonly exp10: number
    }
  | { readonly kind: 'raw'; readonly raw: string }

const RADIX_NUMBER_RE = /^([+-]?)(?:0[xX]([0-9a-fA-F]+)|0[oO]([0-7]+))$/
const DECIMAL_NUMBER_RE = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/

function normalizeDecimalDigits(
  neg: boolean,
  rawDigits: string,
  rawExp10: number
): NormalizedNumeric {
  let start = 0
  while (start < rawDigits.length && rawDigits[start] === '0') {
    start += 1
  }
  if (start === rawDigits.length) {
    return { kind: 'zero' }
  }
  let end = rawDigits.length
  let exp10 = rawExp10
  while (end > start && rawDigits[end - 1] === '0') {
    end -= 1
    exp10 += 1
  }
  return { kind: 'finite', neg, digits: rawDigits.slice(start, end), exp10 }
}

function parseNumeric(value: NumericFieldValue): NormalizedNumeric {
  if (typeof value === 'number') {
    if (Number.isNaN(value)) {
      return { kind: 'nan' }
    }
    if (!Number.isFinite(value)) {
      return { kind: 'infinity', neg: value < 0 }
    }
    if (value === 0) {
      return { kind: 'zero' }
    }
    return parseNumericString(String(value))
  }
  return parseNumericString(value.raw.trim())
}

function parseNumericString(raw: string): NormalizedNumeric {
  const radixMatch = RADIX_NUMBER_RE.exec(raw)
  if (radixMatch) {
    const neg = radixMatch[1] === '-'
    const hex = radixMatch[2]
    const oct = radixMatch[3]
    const magnitude = hex !== undefined ? BigInt(`0x${hex}`) : BigInt(`0o${oct ?? '0'}`)
    if (magnitude === 0n) {
      return { kind: 'zero' }
    }
    return normalizeDecimalDigits(neg, magnitude.toString(10), 0)
  }

  const decMatch = DECIMAL_NUMBER_RE.exec(raw)
  if (decMatch) {
    const neg = decMatch[1] === '-'
    const intPart = decMatch[2] ?? ''
    const fracPart = decMatch[3] ?? decMatch[4] ?? ''
    const expPart = decMatch[5] !== undefined ? Number(decMatch[5]) : 0
    if (!Number.isSafeInteger(expPart)) {
      return { kind: 'raw', raw }
    }
    return normalizeDecimalDigits(neg, `${intPart}${fracPart}`, expPart - fracPart.length)
  }

  return { kind: 'raw', raw }
}

function compareFiniteNormalized(
  a: Extract<NormalizedNumeric, { readonly kind: 'finite' }>,
  b: Extract<NormalizedNumeric, { readonly kind: 'finite' }>
): number {
  if (a.neg !== b.neg) {
    return a.neg ? -1 : 1
  }
  const sign = a.neg ? -1 : 1
  const magA = a.digits.length + a.exp10
  const magB = b.digits.length + b.exp10
  if (magA !== magB) {
    return magA < magB ? -sign : sign
  }
  if (a.digits === b.digits) {
    return 0
  }
  return a.digits < b.digits ? -sign : sign
}

export function compareNumericValues(a: NumericFieldValue, b: NumericFieldValue): number {
  const na = parseNumeric(a)
  const nb = parseNumeric(b)

  if (na.kind === 'nan' && nb.kind === 'nan') return 0
  if (na.kind === 'nan') return 1
  if (nb.kind === 'nan') return -1

  if (na.kind === 'raw' || nb.kind === 'raw') {
    const sa = formatNumericValue(a)
    const sb = formatNumericValue(b)
    return sa < sb ? -1 : sa > sb ? 1 : 0
  }

  if (na.kind === 'infinity' || nb.kind === 'infinity') {
    if (na.kind === 'infinity' && nb.kind === 'infinity') {
      return na.neg === nb.neg ? 0 : na.neg ? -1 : 1
    }
    if (na.kind === 'infinity') return na.neg ? -1 : 1
    return nb.kind === 'infinity' && nb.neg ? 1 : -1
  }

  if (na.kind === 'zero' && nb.kind === 'zero') return 0
  if (na.kind === 'zero') return nb.kind === 'finite' && nb.neg ? 1 : -1
  if (nb.kind === 'zero') return na.kind === 'finite' && na.neg ? -1 : 1

  return compareFiniteNormalized(na, nb)
}

export const FieldKindSchema = z.enum([
  'text',
  'number',
  'url',
  'platform',
  'email',
  'phone',
  'choice',
  'boolean',
  'date',
  'password',
  'totp'
])

export type FieldKind = z.infer<typeof FieldKindSchema>

export const OptionListKindSchema = z.enum(['platform', 'choice', 'phone'])

export type OptionListKind = z.infer<typeof OptionListKindSchema>

export const FieldProtectionSchema = z.enum(['public', 'encrypted'])

export type FieldProtection = z.infer<typeof FieldProtectionSchema>

const STRING_VALUE_SCHEMA: z.ZodType<FieldValue> = z.string()
const NUMBER_VALUE_SCHEMA: z.ZodType<FieldValue> = z.union([z.number(), ExactNumberValueSchema])
const BOOLEAN_VALUE_SCHEMA: z.ZodType<FieldValue> = z.boolean()
const CHOICE_VALUE_SCHEMA: z.ZodType<FieldValue> = z.array(z.string())

export type FieldValidationErrorCode =
  | 'unknown-kind'
  | 'invalid-number'
  | 'invalid-exact-number'
  | 'invalid-boolean'
  | 'invalid-choice'
  | 'invalid-choice-item'
  | 'invalid-string'
  | 'non-finite-number'
  | 'invalid-local-entry'

export class FieldValidationError extends Error {
  readonly fieldId: string
  readonly path: string
  readonly detail: string
  readonly code?: FieldValidationErrorCode

  constructor(fieldId: string, path: string, detail: string, code?: FieldValidationErrorCode) {
    super(`Invalid value at "${path}": ${detail}`)
    this.name = 'FieldValidationError'
    this.fieldId = fieldId
    this.path = path
    this.detail = detail
    if (code !== undefined) {
      this.code = code
    }
  }
}

export interface FieldKindSpec {
  readonly alwaysEncrypted: boolean
  readonly listKind?: OptionListKind
  readonly valueSchema: z.ZodType<FieldValue>
  readonly isEmpty: (value: FieldValue | undefined) => boolean
  readonly toSearchStrings: (value: FieldValue) => readonly string[]
  readonly compareValues: (a: FieldValue | undefined, b: FieldValue | undefined) => number
}

function isStringArray(value: FieldValue): value is readonly string[] {
  return (
    typeof value !== 'string' &&
    typeof value !== 'boolean' &&
    typeof value !== 'number' &&
    !isExactNumberValue(value)
  )
}

function isStringEmpty(value: FieldValue | undefined): boolean {
  if (value === undefined) return true
  if (typeof value === 'string') return value.trim().length === 0
  if (isStringArray(value)) return value.every((item) => item.trim().length === 0)
  return false
}

function isNumericEmpty(value: FieldValue | undefined): boolean {
  if (value === undefined) return true
  if (typeof value === 'number') return !Number.isFinite(value)
  if (isExactNumberValue(value)) return value.raw.trim().length === 0
  if (typeof value === 'string') return value.trim().length === 0
  return true
}

function isBooleanEmpty(value: FieldValue | undefined): boolean {
  return typeof value !== 'boolean'
}

function isChoiceEmpty(value: FieldValue | undefined): boolean {
  if (value === undefined) return true
  if (typeof value === 'string') return value.trim().length === 0
  if (isStringArray(value)) return value.every((item) => item.trim().length === 0)
  return true
}

function valueToComparableString(value: FieldValue): string {
  if (typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number' || isExactNumberValue(value)) return formatNumericValue(value)
  return value.join(', ')
}

function compareStrings(a: string, b: string): number {
  const al = a.toLowerCase()
  const bl = b.toLowerCase()
  if (al !== bl) return al < bl ? -1 : 1
  if (a === b) return 0
  return a < b ? -1 : 1
}

function withEmptyLast(
  isEmpty: (value: FieldValue | undefined) => boolean,
  compareNonEmpty: (a: FieldValue, b: FieldValue) => number
): (a: FieldValue | undefined, b: FieldValue | undefined) => number {
  return (a, b) => {
    const aEmpty = isEmpty(a)
    const bEmpty = isEmpty(b)
    if (aEmpty && bEmpty) return 0
    if (aEmpty) return 1
    if (bEmpty) return -1
    if (a === undefined || b === undefined) return 0
    return compareNonEmpty(a, b)
  }
}

function stringToSearchStrings(value: FieldValue): readonly string[] {
  if (typeof value === 'string') {
    return value.trim().length > 0 ? [value] : []
  }
  return []
}

function choiceToSearchStrings(value: FieldValue): readonly string[] {
  if (isStringArray(value)) {
    const out: string[] = []
    for (const item of value) {
      const trimmed = item.trim()
      if (trimmed.length > 0) out.push(trimmed)
    }
    return out
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? [trimmed] : []
  }
  return []
}

function numberToSearchStrings(value: FieldValue): readonly string[] {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? [formatNumericValue(value)] : []
  }
  if (isExactNumberValue(value)) {
    return value.raw.trim().length > 0 ? [value.raw] : []
  }
  return []
}

function emptySearchStrings(): readonly string[] {
  return []
}

const DATE_INSTANT_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?\s*(Z|UTC|GMT)?\s*(?:([+-])(\d{1,2})(?::?(\d{2}))?)?$/i

function parseDateInstant(raw: string): number | null {
  const match = DATE_INSTANT_RE.exec(raw.trim())
  if (!match) return null
  const tzWord = match[8]
  const tzSign = match[9]
  if (tzWord === undefined && tzSign === undefined) {
    return null
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = match[6] !== undefined ? Number(match[6]) : 0
  const ms = match[7] !== undefined ? Number(match[7].padEnd(3, '0')) : 0
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null
  }
  const checkDate = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms))
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return null
  }
  let offsetMinutes = 0
  if (tzSign !== undefined) {
    const tzHours = Number(match[10] ?? '0')
    const tzMins = Number(match[11] ?? '0')
    if (tzHours > 23 || tzMins > 59) return null
    offsetMinutes = (tzSign === '+' ? 1 : -1) * (tzHours * 60 + tzMins)
  }
  return checkDate.getTime() - offsetMinutes * 60_000
}

export function normalizeNumericForSort(value: NumericFieldValue): NormalizedNumeric {
  return parseNumeric(value)
}

export function compareNormalizedNumerics(a: NormalizedNumeric, b: NormalizedNumeric): number {
  if (a.kind === 'nan' && b.kind === 'nan') return 0
  if (a.kind === 'nan') return 1
  if (b.kind === 'nan') return -1
  if (a.kind === 'raw' && b.kind === 'raw') {
    return a.raw === b.raw ? 0 : a.raw < b.raw ? -1 : 1
  }
  if (a.kind === 'raw') return 1
  if (b.kind === 'raw') return -1
  if (a.kind === 'infinity' && b.kind === 'infinity') {
    return a.neg === b.neg ? 0 : a.neg ? -1 : 1
  }
  if (a.kind === 'infinity') return a.neg ? -1 : 1
  if (b.kind === 'infinity') return b.neg ? 1 : -1
  if (a.kind === 'zero' && b.kind === 'zero') return 0
  if (a.kind === 'zero') return b.kind === 'finite' && b.neg ? 1 : -1
  if (b.kind === 'zero') return a.neg ? -1 : 1
  return compareFiniteNormalized(a, b)
}

export function toComparableString(value: FieldValue): string {
  return valueToComparableString(value)
}

export function computeDateSortKey(raw: string): string {
  return dateSortKey(raw)
}

function compareStringFieldValues(a: FieldValue | undefined, b: FieldValue | undefined): number {
  return compareStringFieldValuesBase(a, b)
}

const compareStringFieldValuesBase = withEmptyLast(isStringEmpty, (a, b) =>
  compareStrings(valueToComparableString(a), valueToComparableString(b))
)

const compareNumberFieldValues = withEmptyLast(isNumericEmpty, (a, b) => {
  const aNum = typeof a === 'number' || isExactNumberValue(a)
  const bNum = typeof b === 'number' || isExactNumberValue(b)
  if (aNum && bNum) {
    return compareNumericValues(a, b)
  }
  return compareStrings(valueToComparableString(a), valueToComparableString(b))
})

const compareBooleanFieldValues = withEmptyLast(isBooleanEmpty, (a, b) => {
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return a === b ? 0 : a ? 1 : -1
  }
  return compareStrings(valueToComparableString(a), valueToComparableString(b))
})

const compareChoiceFieldValues = withEmptyLast(isChoiceEmpty, (a, b) =>
  compareStrings(valueToComparableString(a), valueToComparableString(b))
)

function dateSortKey(raw: string): string {
  const instant = parseDateInstant(raw)
  if (instant !== null) {
    return new Date(instant).toISOString()
  }
  return raw.trim()
}

const compareDateFieldValues = withEmptyLast(isStringEmpty, (a, b) =>
  compareStrings(dateSortKey(valueToComparableString(a)), dateSortKey(valueToComparableString(b)))
)

function makeStringKindSpec(listKind?: OptionListKind): FieldKindSpec {
  return {
    alwaysEncrypted: false,
    ...(listKind !== undefined ? { listKind } : {}),
    valueSchema: STRING_VALUE_SCHEMA,
    isEmpty: isStringEmpty,
    toSearchStrings: stringToSearchStrings,
    compareValues: compareStringFieldValues
  }
}

const ENCRYPTED_KIND_SPEC: FieldKindSpec = {
  alwaysEncrypted: true,
  valueSchema: STRING_VALUE_SCHEMA,
  isEmpty: isStringEmpty,
  toSearchStrings: emptySearchStrings,
  compareValues: compareStringFieldValues
}

export const FIELD_KIND_SPECS: Readonly<Record<FieldKind, FieldKindSpec>> = {
  text: makeStringKindSpec(),
  number: {
    alwaysEncrypted: false,
    valueSchema: NUMBER_VALUE_SCHEMA,
    isEmpty: isNumericEmpty,
    toSearchStrings: numberToSearchStrings,
    compareValues: compareNumberFieldValues
  },
  url: makeStringKindSpec(),
  platform: makeStringKindSpec('platform'),
  email: makeStringKindSpec(),
  phone: makeStringKindSpec('phone'),
  choice: {
    alwaysEncrypted: false,
    listKind: 'choice',
    valueSchema: CHOICE_VALUE_SCHEMA,
    isEmpty: isChoiceEmpty,
    toSearchStrings: choiceToSearchStrings,
    compareValues: compareChoiceFieldValues
  },
  boolean: {
    alwaysEncrypted: false,
    valueSchema: BOOLEAN_VALUE_SCHEMA,
    isEmpty: isBooleanEmpty,
    toSearchStrings: emptySearchStrings,
    compareValues: compareBooleanFieldValues
  },
  date: {
    alwaysEncrypted: false,
    valueSchema: STRING_VALUE_SCHEMA,
    isEmpty: isStringEmpty,
    toSearchStrings: stringToSearchStrings,
    compareValues: compareDateFieldValues
  },
  password: ENCRYPTED_KIND_SPEC,
  totp: ENCRYPTED_KIND_SPEC
}

function describeFieldValueFailure(
  kind: FieldKind,
  error: z.ZodError,
  value: unknown
): { readonly code: FieldValidationErrorCode; readonly detail: string } {
  const first = error.issues[0]
  if (kind === 'number') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      return {
        code: 'non-finite-number',
        detail: 'Expected a finite number or exact-number object.'
      }
    }
    const branchIssues = error.issues.flatMap((issue) =>
      issue.code === 'invalid_union' ? issue.errors.flat() : [issue]
    )
    if (
      branchIssues.some((sub) => sub.code === 'unrecognized_keys' || sub.code === 'invalid_format')
    ) {
      const hasUnexpectedKeys = branchIssues.some((sub) => sub.code === 'unrecognized_keys')
      return {
        code: 'invalid-exact-number',
        detail: hasUnexpectedKeys
          ? 'Exact-number object contains unexpected keys.'
          : 'Invalid exact-number literal format.'
      }
    }
    return {
      code: 'invalid-number',
      detail: 'Expected a finite number or exact-number object.'
    }
  }
  if (kind === 'boolean') {
    return { code: 'invalid-boolean', detail: 'Expected a boolean value.' }
  }
  if (kind === 'choice') {
    if (first && first.path.length > 0 && typeof first.path[0] === 'number') {
      return {
        code: 'invalid-choice-item',
        detail: `Expected a string at index ${first.path[0]}.`
      }
    }
    return { code: 'invalid-choice', detail: 'Expected an array of strings.' }
  }
  return { code: 'invalid-string', detail: 'Expected a string value.' }
}

export function validateFieldValue(
  kind: FieldKind,
  value: unknown
):
  | { readonly ok: true; readonly value: FieldValue }
  | { readonly ok: false; readonly code: FieldValidationErrorCode; readonly detail: string } {
  if (!Object.hasOwn(FIELD_KIND_SPECS, kind)) {
    return { ok: false, code: 'unknown-kind', detail: 'Unknown field kind.' }
  }
  const parsed = FIELD_KIND_SPECS[kind].valueSchema.safeParse(value)
  if (!parsed.success) {
    return { ok: false, ...describeFieldValueFailure(kind, parsed.error, value) }
  }
  return { ok: true, value: parsed.data }
}

export const OptionIconSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string() }),
  z.object({ kind: z.literal('builtin'), id: z.string() }),
  z.object({ kind: z.literal('asset'), id: z.string() })
])

export type OptionIcon =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'builtin'; readonly id: string }
  | { readonly kind: 'asset'; readonly id: string }

export const OptionDefinitionSchema = z.object({
  value: z.string(),
  icon: OptionIconSchema.optional(),
  color: z.string().optional(),
  aliases: z.array(z.string()).optional(),
  description: z.string().optional()
})

export interface OptionDefinition {
  readonly value: string
  readonly icon?: OptionIcon
  readonly color?: string
  readonly aliases?: readonly string[]
  readonly description?: string
}

export const OptionListItemSchema = z.object({
  id: z.string(),
  label: z.string().optional(),
  enabled: z.boolean().optional()
})

export interface OptionListItem {
  readonly id: string
  readonly label?: string
  readonly enabled?: boolean
}

export const OptionListDefinitionSchema = z.object({
  name: z.string(),
  kind: OptionListKindSchema,
  items: z.array(OptionListItemSchema)
})

export interface OptionListDefinition {
  readonly name: string
  readonly kind: OptionListKind
  readonly items: readonly OptionListItem[]
}

export const SharedFieldDefinitionSchema = z.object({
  name: z.string(),
  kind: FieldKindSchema,
  property: z.string().optional(),
  description: z.string().optional(),
  list: z.string().optional(),
  multiple: z.boolean().optional(),
  allowCustom: z.boolean().optional(),
  multiline: z.boolean().optional(),
  ui: z.enum(['chips', 'select']).optional(),
  enabled: z.boolean().optional(),
  includeTime: z.boolean().optional(),
  includeTimezone: z.boolean().optional()
})

export interface SharedFieldDefinition {
  readonly name: string
  readonly kind: FieldKind
  readonly property?: string
  readonly description?: string
  readonly list?: string
  readonly multiple?: boolean
  readonly allowCustom?: boolean
  readonly multiline?: boolean
  readonly ui?: string
  readonly enabled?: boolean
  readonly includeTime?: boolean
  readonly includeTimezone?: boolean
}

export const TemplateFieldUsageSchema = z.object({
  id: z.string(),
  label: z.string().optional(),
  description: z.string().optional(),
  list: z.string().optional(),
  required: z.boolean().optional(),
  protection: FieldProtectionSchema.optional(),
  ui: z.enum(['chips', 'select']).optional(),
  multiline: z.boolean().optional(),
  multiple: z.boolean().optional(),
  allowCustom: z.boolean().optional(),
  includeTime: z.boolean().optional(),
  includeTimezone: z.boolean().optional()
})

export interface TemplateFieldUsage {
  readonly id: string
  readonly label?: string
  readonly description?: string
  readonly list?: string
  readonly required?: boolean
  readonly protection?: FieldProtection
  readonly ui?: string
  readonly multiline?: boolean
  readonly multiple?: boolean
  readonly allowCustom?: boolean
  readonly includeTime?: boolean
  readonly includeTimezone?: boolean
}

export const TemplateDefinitionSchema = z.object({
  name: z.string(),
  enabled: z.boolean(),
  description: z.string().optional(),
  fields: z.array(TemplateFieldUsageSchema)
})

export interface TemplateDefinition {
  readonly name: string
  readonly enabled: boolean
  readonly description?: string
  readonly fields: readonly TemplateFieldUsage[]
}

export const SchemaConfigSchema = z.object({
  format: z.literal(SCHEMA_FORMAT),
  version: z.literal(SCHEMA_VERSION),
  options: z.record(z.string(), OptionDefinitionSchema),
  lists: z.record(z.string(), OptionListDefinitionSchema),
  fields: z.record(z.string(), SharedFieldDefinitionSchema),
  templates: z.record(z.string(), TemplateDefinitionSchema)
})

export interface SchemaConfig {
  readonly format: typeof SCHEMA_FORMAT
  readonly version: typeof SCHEMA_VERSION
  readonly options: Readonly<Record<string, OptionDefinition>>
  readonly lists: Readonly<Record<string, OptionListDefinition>>
  readonly fields: Readonly<Record<string, SharedFieldDefinition>>
  readonly templates: Readonly<Record<string, TemplateDefinition>>
}

export const SortDirectionSchema = z.enum(['asc', 'desc'])

export type SortDirection = z.infer<typeof SortDirectionSchema>

export const SortSpecSchema = z.object({
  field: z.string(),
  direction: SortDirectionSchema
})

export interface SortSpec {
  readonly field: string
  readonly direction: SortDirection
}

export const TableLayoutConfigSchema = z.object({
  columns: z.array(z.string()),
  widths: z.record(z.string(), z.number()).optional(),
  sort: z.array(SortSpecSchema).optional()
})

export interface TableLayoutConfig {
  readonly columns: readonly string[]
  readonly widths?: Readonly<Record<string, number>>
  readonly sort?: readonly SortSpec[]
}

export const ViewConfigSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  templates: z.array(z.string()),
  tables: z.record(z.string(), TableLayoutConfigSchema),
  merged: TableLayoutConfigSchema.optional()
})

export interface ViewConfig {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly templates: readonly string[]
  readonly tables: Readonly<Record<string, TableLayoutConfig>>
  readonly merged?: TableLayoutConfig
}

export const ViewsConfigSchema = z.object({
  version: z.literal(DATA_FORMAT.views.version),
  defaultView: z.string().min(1),
  views: z.array(ViewConfigSchema)
})

export interface ViewsConfig {
  readonly version: number
  readonly defaultView?: string
  readonly views: readonly ViewConfig[]
}

export function isBlankDirectoryConfig(schema: SchemaConfig, views: ViewsConfig | null): boolean {
  if (
    Object.keys(schema.templates).length > 0 ||
    Object.keys(schema.fields).length > 0 ||
    Object.keys(schema.lists).length > 0 ||
    Object.keys(schema.options).length > 0
  ) {
    return false
  }
  if (!views || views.views.length > 0) {
    return false
  }
  return views.defaultView === undefined || views.defaultView === 'all'
}

export const DirectoryLanguageSchema = z.enum(['auto', 'zh-CN', 'en'])

export type DirectoryLanguage = z.infer<typeof DirectoryLanguageSchema>

export const DirectorySettingsSchema = z.object({
  version: z.literal(DATA_FORMAT.settings.version),
  language: DirectoryLanguageSchema,
  requireSystemAuth: z.boolean()
})

export type DirectorySettings = Readonly<z.infer<typeof DirectorySettingsSchema>>

export const LocalFieldEntrySchema = z
  .object({
    id: z
      .string()
      .min(1)
      .refine((value) => value.trim().length > 0, 'Local field id must not be blank.'),
    name: z
      .string()
      .min(1)
      .refine((value) => value.trim().length > 0, 'Local field name must not be blank.'),
    kind: FieldKindSchema,
    value: z.unknown().optional(),
    encrypted: z.string().min(1).optional()
  })
  .refine(
    (entry) => !(entry.value !== undefined && entry.encrypted !== undefined),
    'Local field entry must not contain both plaintext value and encrypted ciphertext.'
  )

export const RecordDataBlockSchema = z.object({
  local: z.array(LocalFieldEntrySchema)
})

export const RecordFrontmatterIdentitySchema = z.object({
  record_type: z.literal(RECORD_TYPE),
  record_version: z.literal(RECORD_VERSION),
  record_id: z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0, 'Record id must not be blank.'),
  record_template: z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0, 'Record template must not be blank.')
})

export type RecordFrontmatterIdentity = Readonly<z.infer<typeof RecordFrontmatterIdentitySchema>>

export function validateRecordIdentity(
  record: Pick<ParsedRecord, 'recordType' | 'recordVersion' | 'recordId' | 'templateId'>
): ConfigParseResult<RecordFrontmatterIdentity> {
  const result = RecordFrontmatterIdentitySchema.safeParse({
    record_type: record.recordType,
    record_version: record.recordVersion,
    record_id: record.recordId,
    record_template: record.templateId
  })
  if (!result.success) {
    return {
      ok: false,
      stage: 'structure',
      issues: mapZodIssues(result.error)
    }
  }
  return { ok: true, data: result.data }
}

export function isRecordWritable(record: ParsedRecord): boolean {
  if (!validateRecordIdentity(record).ok) {
    return false
  }
  for (const issue of record.issues) {
    if (
      issue.kind === 'invalid-frontmatter' ||
      issue.kind === 'invalid-identity' ||
      issue.kind === 'unsupported-version' ||
      issue.kind === 'missing-template'
    ) {
      return false
    }
  }
  return true
}

export interface ConfigValidationIssue {
  readonly path: string
  readonly message: string
  readonly code: string
}

export type ConfigParseResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false
      readonly stage: 'version' | 'json' | 'structure' | 'reference'
      readonly file?: string
      readonly issues: readonly ConfigValidationIssue[]
    }

const IDENTIFIER_PATH_SEGMENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/

export function formatZodPath(path: readonly PropertyKey[]): string {
  let out = ''
  for (const segment of path) {
    if (typeof segment === 'number') {
      out += `[${segment}]`
    } else if (typeof segment === 'symbol') {
      out += `[${String(segment)}]`
    } else if (IDENTIFIER_PATH_SEGMENT_RE.test(segment)) {
      out += out.length === 0 ? segment : `.${segment}`
    } else {
      out += `["${segment.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"]`
    }
  }
  return out
}

function mapZodIssues(error: z.ZodError): readonly ConfigValidationIssue[] {
  return error.issues.map((issue) => ({
    path: formatZodPath(issue.path),
    message: issue.message,
    code: issue.code
  }))
}

function unsupportedVersion(
  message: string,
  file?: string
): Extract<ConfigParseResult<never>, { ok: false }> {
  return {
    ok: false,
    stage: 'version',
    ...(file !== undefined ? { file } : {}),
    issues: [{ path: '', code: 'unsupported-version', message }]
  }
}

export function parseSchemaConfig(raw: unknown, file?: string): ConfigParseResult<SchemaConfig> {
  const mismatch = headerMismatch(raw, DATA_FORMAT.schema)
  if (mismatch) return unsupportedVersion(mismatch, file)
  const structural = SchemaConfigSchema.safeParse(raw)
  if (!structural.success) {
    return {
      ok: false,
      stage: 'structure',
      ...(file !== undefined ? { file } : {}),
      issues: mapZodIssues(structural.error)
    }
  }
  const refErrors = validateSchema(structural.data)
  if (refErrors.length > 0) {
    return {
      ok: false,
      stage: 'reference',
      ...(file !== undefined ? { file } : {}),
      issues: refErrors.map((err) => ({
        path: err.path,
        message: err.message,
        code: err.code
      }))
    }
  }
  return { ok: true, data: structural.data }
}

export function parseViewsConfig(raw: unknown, file?: string): ConfigParseResult<ViewsConfig> {
  const mismatch = headerMismatch(raw, DATA_FORMAT.views)
  if (mismatch) return unsupportedVersion(mismatch, file)
  const structural = ViewsConfigSchema.safeParse(raw)
  if (!structural.success) {
    return {
      ok: false,
      stage: 'structure',
      ...(file !== undefined ? { file } : {}),
      issues: mapZodIssues(structural.error)
    }
  }
  return { ok: true, data: structural.data }
}

export function parseDirectorySettings(
  raw: unknown,
  file?: string
): ConfigParseResult<DirectorySettings> {
  const mismatch = headerMismatch(raw, DATA_FORMAT.settings)
  if (mismatch) return unsupportedVersion(mismatch, file)
  const structural = DirectorySettingsSchema.safeParse(raw)
  if (!structural.success) {
    return {
      ok: false,
      stage: 'structure',
      ...(file !== undefined ? { file } : {}),
      issues: mapZodIssues(structural.error)
    }
  }
  return { ok: true, data: structural.data }
}

export function parseJsonConfig<T>(
  rawText: string,
  parser: (raw: unknown, file?: string) => ConfigParseResult<T>,
  file?: string
): ConfigParseResult<T> {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch (err) {
    return {
      ok: false,
      stage: 'json',
      ...(file !== undefined ? { file } : {}),
      issues: [
        {
          path: '',
          message: err instanceof Error ? err.message : 'Invalid JSON.',
          code: 'invalid_json'
        }
      ]
    }
  }
  // JSON.parse silently accepts duplicate keys and can round a fractional
  // version to 1. Never use an ambiguous header to authorize a v1 rewrite.
  try {
    const root = parseJsonAst(rawText)
    const version = root.kind === 'object' ? getAstObjectField(root, 'version') : undefined
    if (version?.kind === 'number' && !/^-?\d+$/.test(version.raw)) {
      return unsupportedVersion('Invalid version token.', file)
    }
  } catch {
    return unsupportedVersion('Ambiguous JSON header.', file)
  }
  return parser(parsed, file)
}

export interface SchemaValidationError {
  readonly code:
    | 'invalid-format'
    | 'invalid-version'
    | 'missing-property'
    | 'reserved-property'
    | 'encrypted-prefix-property'
    | 'duplicate-property'
    | 'unknown-field'
    | 'duplicate-template-field'
    | 'unknown-list'
    | 'mismatched-list-kind'
  readonly path: string
  readonly message: string
}

function validateListRef(
  schema: SchemaConfig,
  listId: string,
  expectedKind: OptionListKind | undefined,
  path: string,
  errors: SchemaValidationError[]
): void {
  if (!Object.hasOwn(schema.lists, listId)) {
    errors.push({
      code: 'unknown-list',
      path,
      message: `List "${listId}" does not exist.`
    })
    return
  }
  const list = schema.lists[listId]
  if (list && (expectedKind === undefined || list.kind !== expectedKind)) {
    errors.push({
      code: 'mismatched-list-kind',
      path,
      message: `List "${listId}" has kind "${list.kind}", incompatible with "${expectedKind ?? 'none'}".`
    })
  }
}

export function validateSchema(schema: SchemaConfig): readonly SchemaValidationError[] {
  const errors: SchemaValidationError[] = []
  const format: string = schema.format
  const version: number = schema.version

  if (format !== SCHEMA_FORMAT) {
    errors.push({
      code: 'invalid-format',
      path: 'format',
      message: `Expected format "${SCHEMA_FORMAT}", received "${format}".`
    })
  }
  if (version !== SCHEMA_VERSION) {
    errors.push({
      code: 'invalid-version',
      path: 'version',
      message: `Expected version ${SCHEMA_VERSION}, received ${version}.`
    })
  }

  const seenProperties = new Map<string, string>()

  for (const [fieldId, field] of Object.entries(schema.fields)) {
    const spec = FIELD_KIND_SPECS[field.kind]
    if (!spec.alwaysEncrypted) {
      const prop = field.property?.trim() ?? ''
      const propPath = `fields.${fieldId}.property`
      if (prop.length === 0) {
        errors.push({
          code: 'missing-property',
          path: propPath,
          message: `Field "${fieldId}" requires a non-empty YAML property name.`
        })
      } else {
        const normalized = prop.toLowerCase()
        if (SYSTEM_RESERVED_PROPERTIES.has(normalized)) {
          errors.push({
            code: 'reserved-property',
            path: propPath,
            message: `Property "${prop}" is reserved by the system.`
          })
        } else if (normalized.startsWith(RECORD_ENC_PREFIX)) {
          errors.push({
            code: 'encrypted-prefix-property',
            path: propPath,
            message: `Property "${prop}" must not start with "${RECORD_ENC_PREFIX}".`
          })
        } else {
          const prev = seenProperties.get(normalized)
          if (prev !== undefined) {
            errors.push({
              code: 'duplicate-property',
              path: propPath,
              message: `Property "${prop}" duplicates field "${prev}" (case-insensitive).`
            })
          } else {
            seenProperties.set(normalized, fieldId)
          }
        }
      }
    }

    if (field.list !== undefined) {
      validateListRef(schema, field.list, spec.listKind, `fields.${fieldId}.list`, errors)
    }
  }

  for (const [templateId, template] of Object.entries(schema.templates)) {
    const seenFieldIds = new Set<string>()
    for (let i = 0; i < template.fields.length; i += 1) {
      const usage = template.fields[i]
      if (!usage) continue
      const basePath = `templates.${templateId}.fields[${i}]`
      if (!Object.hasOwn(schema.fields, usage.id)) {
        errors.push({
          code: 'unknown-field',
          path: `${basePath}.id`,
          message: `Template "${templateId}" references unknown field "${usage.id}".`
        })
        continue
      }
      if (seenFieldIds.has(usage.id)) {
        errors.push({
          code: 'duplicate-template-field',
          path: `${basePath}.id`,
          message: `Template "${templateId}" references field "${usage.id}" more than once.`
        })
      } else {
        seenFieldIds.add(usage.id)
      }
      const field = schema.fields[usage.id]
      if (usage.list !== undefined && field) {
        validateListRef(
          schema,
          usage.list,
          FIELD_KIND_SPECS[field.kind].listKind,
          `${basePath}.list`,
          errors
        )
      }
    }
  }

  return errors
}

export type StoredFieldState = 'empty' | 'public' | 'encrypted' | 'conflict'

export type FieldProtectionStatus =
  | 'empty'
  | 'public'
  | 'pending-encryption'
  | 'encrypted'
  | 'conflict'

export interface StoredFieldEntry {
  readonly fieldId: string
  readonly state: StoredFieldState
  readonly value?: FieldValue
  readonly encrypted?: string
}

export interface LocalFieldEntry {
  readonly id: string
  readonly name: string
  readonly kind: FieldKind
  readonly value?: FieldValue
  readonly encrypted?: string
}

export type RecordIssueKind =
  | 'missing-template'
  | 'field-conflict'
  | 'corrupt-record-data'
  | 'duplicate-record-data'
  | 'invalid-frontmatter'
  | 'invalid-identity'
  | 'unsupported-version'
  | 'duplicate-record-id'

export interface RecordIssue {
  readonly kind: RecordIssueKind
  readonly message: string
  readonly fieldId?: string
}

export interface ParsedRecord {
  readonly path: string
  readonly recordId: string
  readonly recordType: string
  readonly recordVersion: number
  readonly templateId: string
  readonly fields: Readonly<Record<string, StoredFieldEntry>>
  readonly unknownProperties: Readonly<Record<string, JsonSafeValue>>
  readonly localFields: readonly LocalFieldEntry[]
  readonly issues: readonly RecordIssue[]
}

export interface RecordSnapshot {
  readonly path: string
  readonly mtime?: number
  readonly rawContent: string
  readonly recordId: string
  readonly recordType: string
  readonly recordVersion: number
  readonly templateId: string
  readonly encryptedValues: Readonly<Record<string, string>>
  readonly localEncryptedValues: Readonly<Record<string, string>>
}

export type FieldEditOp =
  | { readonly op: 'set'; readonly value: FieldValue }
  | { readonly op: 'set-encrypted'; readonly ciphertext: string; readonly expectState?: 'public' }
  | { readonly op: 'clear' }

export type LocalFieldEditOp =
  | { readonly op: 'upsert'; readonly entry: LocalFieldEntry }
  | { readonly op: 'remove'; readonly id: string }

export interface RecordPatch {
  readonly fields?: Readonly<Record<string, FieldEditOp>>
  readonly local?: readonly LocalFieldEditOp[]
}

export function createSingleFieldEncryptPatch(fieldId: string, ciphertext: string): RecordPatch {
  return {
    fields: {
      [fieldId]: { op: 'set-encrypted', ciphertext, expectState: 'public' }
    }
  }
}

export interface ResolvedTemplateField {
  readonly fieldId: string
  readonly name: string
  readonly label: string
  readonly description?: string
  readonly kind: FieldKind
  readonly property?: string
  readonly listId?: string
  readonly required: boolean
  readonly protection: FieldProtection
  readonly ui?: string
  readonly multiline: boolean
  readonly multiple: boolean
  readonly allowCustom: boolean
  readonly includeTime: boolean
  readonly includeTimezone: boolean
}

export interface CompiledTemplate {
  readonly resolvedFields: readonly ResolvedTemplateField[]
  readonly fieldById: ReadonlyMap<string, ResolvedTemplateField>
}

export interface CompiledSchema {
  readonly templates: ReadonlyMap<string, CompiledTemplate>
  readonly templateNames: ReadonlyMap<string, string>
  readonly propertyToFieldId: ReadonlyMap<string, string>
}

const EMPTY_RESOLVED_FIELDS: readonly ResolvedTemplateField[] = []
const COMPILED_SCHEMA_CACHE = new WeakMap<SchemaConfig, CompiledSchema>()

function buildCompiledSchema(schema: SchemaConfig): CompiledSchema {
  const templateNames = new Map<string, string>()
  const templates = new Map<string, CompiledTemplate>()
  const propertyToFieldId = new Map<string, string>()

  for (const [fieldId, field] of Object.entries(schema.fields)) {
    if (field.property !== undefined && field.property.length > 0) {
      propertyToFieldId.set(field.property, fieldId)
    }
  }

  for (const [templateId, template] of Object.entries(schema.templates)) {
    templateNames.set(templateId, template.name)
    const resolvedFields: ResolvedTemplateField[] = []
    const fieldById = new Map<string, ResolvedTemplateField>()
    for (const usage of template.fields) {
      if (!Object.hasOwn(schema.fields, usage.id)) continue
      const field = schema.fields[usage.id]
      if (!field) continue
      const spec = FIELD_KIND_SPECS[field.kind]
      const description = usage.description ?? field.description
      const listId = usage.list ?? field.list
      const ui = usage.ui ?? field.ui

      const item: ResolvedTemplateField = {
        fieldId: usage.id,
        name: field.name,
        label: usage.label ?? field.name,
        ...(description !== undefined ? { description } : {}),
        kind: field.kind,
        ...(field.property !== undefined ? { property: field.property } : {}),
        ...(listId !== undefined ? { listId } : {}),
        required: usage.required ?? false,
        protection: spec.alwaysEncrypted ? 'encrypted' : (usage.protection ?? 'public'),
        ...(ui !== undefined ? { ui } : {}),
        multiline: usage.multiline ?? field.multiline ?? false,
        multiple: usage.multiple ?? field.multiple ?? false,
        allowCustom: usage.allowCustom ?? field.allowCustom ?? false,
        includeTime: usage.includeTime ?? field.includeTime ?? false,
        includeTimezone: usage.includeTimezone ?? field.includeTimezone ?? false
      }
      resolvedFields.push(item)
      fieldById.set(item.fieldId, item)
    }
    templates.set(templateId, { resolvedFields, fieldById })
  }

  return { templates, templateNames, propertyToFieldId }
}

export function getCompiledSchema(schema: SchemaConfig): CompiledSchema {
  let compiled = COMPILED_SCHEMA_CACHE.get(schema)
  if (!compiled) {
    compiled = buildCompiledSchema(schema)
    COMPILED_SCHEMA_CACHE.set(schema, compiled)
  }
  return compiled
}

export function resolveTemplateFields(
  schema: SchemaConfig,
  templateId: string
): readonly ResolvedTemplateField[] {
  return (
    getCompiledSchema(schema).templates.get(templateId)?.resolvedFields ?? EMPTY_RESOLVED_FIELDS
  )
}

export function hasRawFieldReference(
  schema: SchemaConfig,
  entry: StoredFieldEntry | undefined
): boolean {
  if (!entry || entry.state === 'empty') return false
  if (entry.state === 'conflict') return true
  if (entry.state === 'encrypted') {
    return entry.encrypted !== undefined && entry.encrypted.length > 0
  }
  if (entry.value === undefined) return false
  const field = Object.hasOwn(schema.fields, entry.fieldId)
    ? schema.fields[entry.fieldId]
    : undefined
  if (field) {
    if (!validateFieldValue(field.kind, entry.value).ok) {
      return true
    }
    return !FIELD_KIND_SPECS[field.kind].isEmpty(entry.value)
  }
  return !valueIsEmptyFallback(entry.value)
}

function isStoredEntryEmpty(schema: SchemaConfig, entry: StoredFieldEntry | undefined): boolean {
  if (!entry || entry.state === 'empty') return true
  if (entry.state === 'conflict') return false
  if (entry.state === 'encrypted') {
    return entry.encrypted === undefined || entry.encrypted.length === 0
  }
  const field = Object.hasOwn(schema.fields, entry.fieldId)
    ? schema.fields[entry.fieldId]
    : undefined
  if (field) {
    return FIELD_KIND_SPECS[field.kind].isEmpty(entry.value)
  }
  if (entry.value === undefined) return true
  return valueIsEmptyFallback(entry.value)
}

function valueIsEmptyFallback(value: FieldValue): boolean {
  if (typeof value === 'boolean') return false
  if (typeof value === 'number') return !Number.isFinite(value)
  if (isExactNumberValue(value)) return value.raw.trim().length === 0
  if (typeof value === 'string') return value.trim().length === 0
  return value.every((item) => item.trim().length === 0)
}

export function computeFieldProtectionStatus(
  schema: SchemaConfig,
  templateId: string,
  fieldId: string,
  storedEntry: StoredFieldEntry | undefined
): FieldProtectionStatus {
  if (!storedEntry || storedEntry.state === 'empty') {
    return 'empty'
  }
  if (storedEntry.state === 'conflict') {
    return 'conflict'
  }
  if (storedEntry.state === 'encrypted') {
    return 'encrypted'
  }
  if (isStoredEntryEmpty(schema, storedEntry)) {
    return 'empty'
  }
  const templateField = getCompiledSchema(schema).templates.get(templateId)?.fieldById.get(fieldId)
  if (templateField && templateField.protection === 'encrypted') {
    return 'pending-encryption'
  }
  return 'public'
}

export interface RecordFormFieldItem extends ResolvedTemplateField {
  readonly status: FieldProtectionStatus
  readonly value?: FieldValue
  readonly encrypted?: string
}

export interface RemovedRecordFieldItem {
  readonly fieldId: string
  readonly name?: string
  readonly kind?: FieldKind
  readonly property?: string
  readonly state: StoredFieldState
  readonly status: FieldProtectionStatus
  readonly value?: FieldValue
  readonly encrypted?: string
}

export interface RecordFormView {
  readonly templateFields: readonly RecordFormFieldItem[]
  readonly removedFields: readonly RemovedRecordFieldItem[]
  readonly localFields: readonly LocalFieldEntry[]
}

export function buildRecordFormView(schema: SchemaConfig, record: ParsedRecord): RecordFormView {
  const compiledTpl = getCompiledSchema(schema).templates.get(record.templateId)
  const resolved = compiledTpl?.resolvedFields ?? EMPTY_RESOLVED_FIELDS
  const activeFieldIds = new Set<string>()
  const templateFields: RecordFormFieldItem[] = []

  for (const field of resolved) {
    activeFieldIds.add(field.fieldId)
    const stored = Object.hasOwn(record.fields, field.fieldId)
      ? record.fields[field.fieldId]
      : undefined
    const status = computeFieldProtectionStatusCompiled(schema, field, stored)
    templateFields.push({
      ...field,
      status,
      ...(stored?.value !== undefined ? { value: stored.value } : {}),
      ...(stored?.encrypted !== undefined ? { encrypted: stored.encrypted } : {})
    })
  }

  const removedFields: RemovedRecordFieldItem[] = []
  for (const [fieldId, stored] of Object.entries(record.fields)) {
    if (activeFieldIds.has(fieldId) || !hasRawFieldReference(schema, stored)) {
      continue
    }
    const fieldDef = Object.hasOwn(schema.fields, fieldId) ? schema.fields[fieldId] : undefined
    const status = computeFieldProtectionStatus(schema, record.templateId, fieldId, stored)
    removedFields.push({
      fieldId,
      ...(fieldDef
        ? {
            name: fieldDef.name,
            kind: fieldDef.kind,
            ...(fieldDef.property !== undefined ? { property: fieldDef.property } : {})
          }
        : {}),
      state: stored.state,
      status,
      ...(stored.value !== undefined ? { value: stored.value } : {}),
      ...(stored.encrypted !== undefined ? { encrypted: stored.encrypted } : {})
    })
  }

  return {
    templateFields,
    removedFields,
    localFields: record.localFields
  }
}

export interface TableColumnAlias {
  readonly templateId: string
  readonly templateName: string
  readonly label: string
  readonly description?: string
}

export interface ResolvedTableColumn {
  readonly fieldId: string
  readonly label: string
  readonly aliases: readonly TableColumnAlias[]
  readonly disambiguatedLabel: string
  readonly description?: string
}

export function resolveTableColumns(
  schema: SchemaConfig,
  templateIds: readonly string[],
  merged: boolean
): readonly ResolvedTableColumn[] {
  const seenTemplates = new Set<string>()
  const columnUsages = new Map<string, TableColumnAlias[]>()

  for (const templateId of templateIds) {
    if (seenTemplates.has(templateId) || !Object.hasOwn(schema.templates, templateId)) {
      continue
    }
    seenTemplates.add(templateId)
    const template = schema.templates[templateId]
    if (!template) continue
    for (const field of resolveTemplateFields(schema, templateId)) {
      let usages = columnUsages.get(field.fieldId)
      if (!usages) {
        usages = []
        columnUsages.set(field.fieldId, usages)
      }
      usages.push({
        templateId,
        templateName: template.name,
        label: field.label,
        ...(field.description !== undefined ? { description: field.description } : {})
      })
    }
  }

  const drafts: Array<{
    readonly fieldId: string
    readonly label: string
    readonly usages: readonly TableColumnAlias[]
    readonly aliases: readonly TableColumnAlias[]
    readonly description?: string
  }> = []
  const labelCounts = new Map<string, number>()

  for (const [fieldId, usages] of columnUsages.entries()) {
    const firstUsage = usages[0]
    if (!firstUsage) continue
    const fieldDef = schema.fields[fieldId]
    const label = merged && fieldDef ? fieldDef.name : firstUsage.label
    const hasDiff = merged && usages.some((usage) => usage.label !== label)
    const description = merged
      ? (fieldDef?.description ?? (usages.length === 1 ? firstUsage.description : undefined))
      : firstUsage.description

    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1)
    drafts.push({
      fieldId,
      label,
      usages,
      aliases: hasDiff ? usages : [],
      ...(description !== undefined ? { description } : {})
    })
  }

  const result: ResolvedTableColumn[] = []
  for (const draft of drafts) {
    const duplicate = (labelCounts.get(draft.label) ?? 0) > 1
    const suffix = duplicate
      ? `（${draft.usages.map((usage) => usage.templateName).join('、')}）`
      : ''
    const base: ResolvedTableColumn = {
      fieldId: draft.fieldId,
      label: draft.label,
      aliases: draft.aliases,
      disambiguatedLabel: `${draft.label}${suffix}`
    }
    result.push(
      draft.description !== undefined ? { ...base, description: draft.description } : base
    )
  }
  return result
}

export interface TableCellValue {
  readonly status: FieldProtectionStatus
  readonly value?: FieldValue
}

function computeFieldProtectionStatusCompiled(
  schema: SchemaConfig,
  templateField: ResolvedTemplateField | undefined,
  storedEntry: StoredFieldEntry | undefined
): FieldProtectionStatus {
  if (!storedEntry || storedEntry.state === 'empty') {
    return 'empty'
  }
  if (storedEntry.state === 'conflict') {
    return 'conflict'
  }
  if (storedEntry.state === 'encrypted') {
    return 'encrypted'
  }
  if (isStoredEntryEmpty(schema, storedEntry)) {
    return 'empty'
  }
  if (templateField && templateField.protection === 'encrypted') {
    return 'pending-encryption'
  }
  return 'public'
}

export function getTableCellValue(
  schema: SchemaConfig,
  record: ParsedRecord,
  fieldId: string
): TableCellValue | null {
  const tplField = getCompiledSchema(schema)
    .templates.get(record.templateId)
    ?.fieldById.get(fieldId)
  if (!tplField) {
    return null
  }
  const stored = Object.hasOwn(record.fields, fieldId) ? record.fields[fieldId] : undefined
  const status = computeFieldProtectionStatusCompiled(schema, tplField, stored)
  if (status !== 'public') {
    return { status }
  }
  return stored?.value !== undefined ? { status, value: stored.value } : { status }
}

export interface SearchIndexEntry {
  readonly recordId: string
  readonly shortId: string
  readonly values: readonly string[]
  readonly loweredValues: readonly string[]
}

export function deriveRecordShortId(record: Pick<ParsedRecord, 'recordId' | 'path'>): string {
  return deriveShortId(record.recordId, record.path)
}

function deriveShortId(recordId: string, path: string): string {
  const slashIdx = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  const fileName = slashIdx >= 0 ? path.slice(slashIdx + 1) : path
  const stem = fileName.endsWith('.md') ? fileName.slice(0, -3) : fileName
  if (stem.length >= 12 && stem.length <= recordId.length && recordId.startsWith(stem)) {
    return stem
  }
  return recordId.slice(0, 12)
}

function toAsciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32))
}

export function buildSearchIndexEntry(
  schema: SchemaConfig,
  record: ParsedRecord
): SearchIndexEntry {
  const shortId = deriveShortId(record.recordId, record.path)
  const values: string[] = []
  if (shortId.length > 0) values.push(shortId)
  if (record.recordId.length > 0 && record.recordId !== shortId) {
    values.push(record.recordId)
  }

  const compiledTpl = getCompiledSchema(schema).templates.get(record.templateId)
  const fields = compiledTpl?.resolvedFields ?? EMPTY_RESOLVED_FIELDS
  for (const field of fields) {
    const stored = Object.hasOwn(record.fields, field.fieldId)
      ? record.fields[field.fieldId]
      : undefined
    const status = computeFieldProtectionStatusCompiled(schema, field, stored)
    if (status !== 'public' || stored?.value === undefined) continue
    values.push(...FIELD_KIND_SPECS[field.kind].toSearchStrings(stored.value))
  }

  for (const local of record.localFields) {
    if (local.encrypted !== undefined || local.value === undefined) continue
    values.push(...FIELD_KIND_SPECS[local.kind].toSearchStrings(local.value))
  }

  return {
    recordId: record.recordId,
    shortId,
    values,
    loweredValues: values.map(toAsciiLower)
  }
}

export function matchesSearchQuery(entry: SearchIndexEntry, query: string): boolean {
  const trimmed = query.trim()
  if (trimmed.length === 0) return true
  const terms = toAsciiLower(trimmed)
    .split(/\s+/)
    .filter((term) => term.length > 0)
  if (terms.length === 0) return true
  const loweredValues = entry.loweredValues
  return terms.every((term) => loweredValues.some((value) => value.includes(term)))
}

export interface FieldReferenceCount {
  readonly templateRefs: number
  readonly recordRefs: number
  readonly recordRefPaths: readonly string[]
  readonly scanComplete: boolean
  readonly unverifiablePaths: readonly string[]
  readonly canDelete: boolean
}

function isRecordReferenceUnverifiable(record: ParsedRecord): boolean {
  if (!validateRecordIdentity(record).ok) {
    return true
  }
  return record.issues.some(
    (issue) =>
      issue.kind === 'invalid-frontmatter' ||
      issue.kind === 'invalid-identity' ||
      issue.kind === 'unsupported-version' ||
      issue.kind === 'corrupt-record-data' ||
      issue.kind === 'duplicate-record-data'
  )
}

function collectUnverifiablePaths(
  records: readonly ParsedRecord[],
  extraUnverifiablePaths?: readonly string[]
): readonly string[] {
  const paths = new Set<string>(extraUnverifiablePaths)
  for (const record of records) {
    if (isRecordReferenceUnverifiable(record)) {
      paths.add(record.path)
    }
  }
  return [...paths].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

export function countFieldReferences(
  schema: SchemaConfig,
  records: readonly ParsedRecord[],
  fieldId: string,
  options?: {
    readonly scanComplete?: boolean
    readonly extraUnverifiablePaths?: readonly string[]
  }
): FieldReferenceCount {
  let templateRefs = 0
  for (const template of Object.values(schema.templates)) {
    if (template.fields.some((usage) => usage.id === fieldId)) {
      templateRefs += 1
    }
  }

  let recordRefs = 0
  const refPathSet = new Set<string>()
  for (const record of records) {
    const stored = Object.hasOwn(record.fields, fieldId) ? record.fields[fieldId] : undefined
    if (hasRawFieldReference(schema, stored)) {
      recordRefs += 1
      refPathSet.add(record.path)
    }
  }
  const recordRefPaths = [...refPathSet].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))

  const scanComplete = options?.scanComplete ?? true
  const unverifiablePaths = collectUnverifiablePaths(records, options?.extraUnverifiablePaths)
  return {
    templateRefs,
    recordRefs,
    recordRefPaths,
    scanComplete,
    unverifiablePaths,
    canDelete:
      scanComplete && unverifiablePaths.length === 0 && templateRefs === 0 && recordRefs === 0
  }
}

export interface TemplateReferenceCount {
  readonly recordRefs: number
  readonly recordRefPaths: readonly string[]
  readonly scanComplete: boolean
  readonly unverifiablePaths: readonly string[]
  readonly canDelete: boolean
}

export function countTemplateReferences(
  records: readonly ParsedRecord[],
  templateId: string,
  options?: {
    readonly scanComplete?: boolean
    readonly extraUnverifiablePaths?: readonly string[]
  }
): TemplateReferenceCount {
  let recordRefs = 0
  const refPathSet = new Set<string>()
  for (const record of records) {
    if (record.templateId === templateId) {
      recordRefs += 1
      refPathSet.add(record.path)
    }
  }
  const recordRefPaths = [...refPathSet].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const scanComplete = options?.scanComplete ?? true
  const unverifiablePaths = collectUnverifiablePaths(records, options?.extraUnverifiablePaths)
  return {
    recordRefs,
    recordRefPaths,
    scanComplete,
    unverifiablePaths,
    canDelete: scanComplete && unverifiablePaths.length === 0 && recordRefs === 0
  }
}

export interface MissingRequiredField {
  readonly fieldId: string
  readonly label: string
}

export function validateRequiredFields(
  schema: SchemaConfig,
  templateId: string,
  publicValues: Readonly<Record<string, FieldValue | undefined>>,
  encryptedFieldIds?: ReadonlySet<string>
): readonly MissingRequiredField[] {
  const missing: MissingRequiredField[] = []
  for (const field of resolveTemplateFields(schema, templateId)) {
    if (!field.required) continue
    if (encryptedFieldIds?.has(field.fieldId)) continue
    const value = Object.hasOwn(publicValues, field.fieldId)
      ? publicValues[field.fieldId]
      : undefined
    if (FIELD_KIND_SPECS[field.kind].isEmpty(value)) {
      missing.push({ fieldId: field.fieldId, label: field.label })
    }
  }
  return missing
}

export interface GeneratedRecordId {
  readonly recordId: string
  readonly shortId: string
}

function defaultRandomBytes(len: number): Uint8Array {
  const bytes = new Uint8Array(len)
  globalThis.crypto.getRandomValues(bytes)
  return bytes
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = ''
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0')
  }
  return hex
}

export function generateRecordId(
  existingShortIds?: ReadonlySet<string>,
  randomBytes: (len: number) => Uint8Array = defaultRandomBytes
): GeneratedRecordId {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const recordId = bytesToHex(randomBytes(16)).toLowerCase()
    for (let len = 12; len <= recordId.length; len += 1) {
      const shortId = recordId.slice(0, len)
      if (!existingShortIds?.has(shortId)) {
        return { recordId, shortId }
      }
    }
  }
  throw new Error('Unable to generate a unique record ID after 8 attempts.')
}

export function generateSchemaEntityId(
  prefix: 'o' | 'l' | 'f' | 't' | 'x' | 'v',
  existingIds: ReadonlySet<string>,
  randomBytes: (len: number) => Uint8Array = defaultRandomBytes
): string {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const candidate = `${prefix}_${bytesToHex(randomBytes(3)).toLowerCase()}`
    if (!existingIds.has(candidate)) {
      return candidate
    }
  }
  throw new Error(`Unable to generate a unique "${prefix}" identifier after 16 attempts.`)
}

const ASCII_ONLY_RE = /^[\x20-\x7e]+$/
const UNSAFE_PROPERTY_PUNCT_RE = /[:'"[\]{},#&*!|>%@`?/\\]/g

function stripUnsafePropertyChars(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    if (code >= 0x20 && code !== 0x7f) {
      out += raw[i]
    }
  }
  return out.replaceAll(UNSAFE_PROPERTY_PUNCT_RE, '')
}

export function suggestFieldPropertyName(
  name: string,
  existingProperties: ReadonlySet<string>,
  fallbackId: string
): string {
  const takenLower = new Set<string>()
  for (const prop of existingProperties) {
    takenLower.add(prop.toLowerCase())
  }

  let cleaned = stripUnsafePropertyChars(name.trim())
    .replaceAll(/\s+/g, '_')
    .replaceAll(/_+/g, '_')
    .replaceAll(/^_+|_+$/g, '')

  if (cleaned.length > 0 && ASCII_ONLY_RE.test(cleaned)) {
    cleaned = cleaned.toLowerCase()
  }

  const lower = cleaned.toLowerCase()
  const base =
    cleaned.length === 0 ||
    SYSTEM_RESERVED_PROPERTIES.has(lower) ||
    lower.startsWith(RECORD_ENC_PREFIX)
      ? `field_${fallbackId}`
      : cleaned

  if (!takenLower.has(base.toLowerCase())) {
    return base
  }
  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const candidate = `${base}_${suffix}`
    if (!takenLower.has(candidate.toLowerCase())) {
      return candidate
    }
  }
  return `${base}_${fallbackId}`
}

const PLAIN_INTEGER_RE = /^[+-]?\d+$/

export function parseNumberDraftInput(
  raw: string
):
  | { readonly ok: true; readonly value: NumericFieldValue }
  | { readonly ok: false; readonly code: FieldValidationErrorCode } {
  const trimmed = raw.trim()
  if (!EXACT_NUMBER_RAW_RE.test(trimmed)) {
    return { ok: false, code: 'invalid-number' }
  }

  const num = Number(trimmed)
  let candidate: NumericFieldValue
  if (PLAIN_INTEGER_RE.test(trimmed)) {
    candidate =
      !/^[+-]?0\d/.test(trimmed) && Number.isSafeInteger(num) && String(num) === trimmed
        ? num
        : { kind: 'exact-number', raw: trimmed }
  } else {
    candidate =
      Number.isFinite(num) && String(num) === trimmed ? num : { kind: 'exact-number', raw: trimmed }
  }

  const checked = validateFieldValue('number', candidate)
  if (!checked.ok) {
    return { ok: false, code: checked.code }
  }
  return {
    ok: true,
    value: isExactNumberValue(checked.value) ? checked.value : Number(checked.value)
  }
}

export function buildRecordPublicSummary(
  schema: SchemaConfig,
  record: ParsedRecord,
  maxParts = 3
): readonly string[] {
  if (maxParts <= 0) {
    return []
  }
  const parts: string[] = []
  let firstBoolean: string | null = null

  const compiledTpl = getCompiledSchema(schema).templates.get(record.templateId)
  const fields = compiledTpl?.resolvedFields ?? EMPTY_RESOLVED_FIELDS
  for (const field of fields) {
    const stored = Object.hasOwn(record.fields, field.fieldId)
      ? record.fields[field.fieldId]
      : undefined
    if (computeFieldProtectionStatusCompiled(schema, field, stored) !== 'public') {
      continue
    }
    const value = stored?.value
    if (value === undefined || FIELD_KIND_SPECS[field.kind].isEmpty(value)) {
      continue
    }
    if (typeof value === 'boolean') {
      if (firstBoolean === null) {
        firstBoolean = value ? 'true' : 'false'
      }
      continue
    }
    let text: string
    if (isStringArray(value)) {
      text = value.filter((item) => item.trim().length > 0).join(', ')
    } else if (typeof value === 'number' || isExactNumberValue(value)) {
      text = formatNumericValue(value)
    } else if (typeof value === 'string') {
      text = value.trim()
    } else {
      continue
    }
    if (text.length === 0) {
      continue
    }
    parts.push(text)
    if (parts.length >= maxParts) {
      return parts
    }
  }

  if (parts.length === 0 && firstBoolean !== null) {
    return [firstBoolean]
  }
  return parts
}

export function findMatchingOption(
  schema: SchemaConfig,
  listId: string | undefined,
  value: string
): OptionDefinition | null {
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    return null
  }
  const lower = toAsciiLower(trimmed)

  if (listId !== undefined && Object.hasOwn(schema.lists, listId)) {
    const list = schema.lists[listId]
    if (list) {
      // Search all items including hidden ones (enabled === false) so historical values keep icons/colors.
      for (const item of list.items) {
        if (!Object.hasOwn(schema.options, item.id)) continue
        const opt = schema.options[item.id]
        if (!opt) continue
        if (opt.value === value || opt.value === trimmed) {
          return opt
        }
        if (opt.aliases?.some((alias) => toAsciiLower(alias.trim()) === lower)) {
          return opt
        }
      }
    }
  }

  for (const opt of Object.values(schema.options)) {
    if (opt.value === value || opt.value === trimmed) {
      return opt
    }
  }
  return null
}

export function findDuplicateOptionValues(
  schema: SchemaConfig,
  items: readonly OptionListItem[]
): readonly string[] {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const item of items) {
    if (!Object.hasOwn(schema.options, item.id)) continue
    const opt = schema.options[item.id]
    if (!opt) continue
    const normalized = opt.value.trim()
    if (normalized.length === 0) continue
    if (seen.has(normalized)) {
      duplicates.add(normalized)
    } else {
      seen.add(normalized)
    }
  }
  return [...duplicates]
}

export function assertImmutableFieldLocks(
  prevSchema: SchemaConfig,
  nextSchema: SchemaConfig
): readonly string[] {
  const errors: string[] = []
  for (const [fieldId, prevField] of Object.entries(prevSchema.fields)) {
    if (!Object.hasOwn(nextSchema.fields, fieldId)) {
      continue
    }
    const nextField = nextSchema.fields[fieldId]
    if (!nextField) continue
    if (nextField.kind !== prevField.kind) {
      errors.push(
        `Field "${fieldId}" kind is permanently locked (${prevField.kind} -> ${nextField.kind}).`
      )
    }
    const prevProp = prevField.property ?? ''
    const nextProp = nextField.property ?? ''
    if (nextProp !== prevProp) {
      errors.push(
        `Field "${fieldId}" property is permanently locked ("${prevProp}" -> "${nextProp}").`
      )
    }
  }
  return errors
}

export type IconAssetMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
export type IconAssetExt = 'png' | 'jpg' | 'webp' | 'gif'

const MAX_ICON_ASSET_BYTES = 512 * 1024

export function validateIconAssetBytes(
  bytes: Uint8Array
):
  | { readonly ok: true; readonly mime: IconAssetMime; readonly ext: IconAssetExt }
  | { readonly ok: false; readonly reason: 'empty' | 'too-large' | 'unsupported-format' } {
  if (bytes.byteLength === 0) {
    return { ok: false, reason: 'empty' }
  }
  if (bytes.byteLength > MAX_ICON_ASSET_BYTES) {
    return { ok: false, reason: 'too-large' }
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ok: true, mime: 'image/png', ext: 'png' }
  }

  // JPEG: FF D8 FF
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ok: true, mime: 'image/jpeg', ext: 'jpg' }
  }

  // GIF: GIF87a or GIF89a
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return { ok: true, mime: 'image/gif', ext: 'gif' }
  }

  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { ok: true, mime: 'image/webp', ext: 'webp' }
  }

  return { ok: false, reason: 'unsupported-format' }
}

function isPlainRecordObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function jsonValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, idx) => jsonValuesEqual(item, b[idx]))
  }
  if (isPlainRecordObject(a) && isPlainRecordObject(b)) {
    const keysA = Object.keys(a).filter((key) => a[key] !== undefined)
    const keysB = Object.keys(b).filter((key) => b[key] !== undefined)
    if (keysA.length !== keysB.length) return false
    return keysA.every((key) => Object.hasOwn(b, key) && jsonValuesEqual(a[key], b[key]))
  }
  return false
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, idx) => item === b[idx])
}

function mergeRecordByKey<T>(
  baseMap: Readonly<Record<string, T>>,
  latestMap: Readonly<Record<string, T>>,
  draftMap: Readonly<Record<string, T>>,
  label: string
):
  | { readonly ok: true; readonly value: Record<string, T> }
  | { readonly ok: false; readonly detail: string } {
  const result: Record<string, T> = { ...latestMap }
  const allKeys = new Set([...Object.keys(baseMap), ...Object.keys(draftMap)])
  for (const key of allKeys) {
    const inBase = Object.hasOwn(baseMap, key)
    const inLatest = Object.hasOwn(latestMap, key)
    const inDraft = Object.hasOwn(draftMap, key)
    const b = inBase ? baseMap[key] : undefined
    const l = inLatest ? latestMap[key] : undefined
    const d = inDraft ? draftMap[key] : undefined

    if (!inBase && inDraft) {
      if (inLatest) {
        if (!jsonValuesEqual(l, d)) {
          return {
            ok: false,
            detail: `Concurrent conflict adding ${label} "${key}".`
          }
        }
        continue
      }
      if (d !== undefined) {
        result[key] = d
      }
      continue
    }
    if (inBase && !inDraft) {
      if (!inLatest) continue
      if (!jsonValuesEqual(l, b)) {
        return {
          ok: false,
          detail: `Concurrent conflict removing ${label} "${key}".`
        }
      }
      delete result[key]
      continue
    }
    if (inBase && inDraft && !jsonValuesEqual(b, d)) {
      if (!inLatest) {
        return {
          ok: false,
          detail: `Concurrent conflict editing removed ${label} "${key}".`
        }
      }
      if (!jsonValuesEqual(l, b) && !jsonValuesEqual(l, d)) {
        return {
          ok: false,
          detail: `Concurrent conflict editing ${label} "${key}".`
        }
      }
      if (d !== undefined) {
        result[key] = d
      }
    }
  }
  return { ok: true, value: result }
}

const USAGE_KEYS = [
  'label',
  'description',
  'list',
  'required',
  'protection',
  'ui',
  'multiple',
  'allowCustom',
  'multiline',
  'includeTime',
  'includeTimezone'
] as const

function indexTemplateUsages(
  fields: readonly TemplateFieldUsage[]
): Map<string, TemplateFieldUsage> | null {
  const map = new Map<string, TemplateFieldUsage>()
  for (const usage of fields) {
    if (map.has(usage.id)) return null
    map.set(usage.id, usage)
  }
  return map
}

function mergeTemplateUsage(
  templateId: string,
  baseUsage: TemplateFieldUsage,
  latestUsage: TemplateFieldUsage,
  draftUsage: TemplateFieldUsage
):
  | { readonly ok: true; readonly value: TemplateFieldUsage }
  | { readonly ok: false; readonly detail: string } {
  const next: Record<string, unknown> = { id: baseUsage.id }
  for (const key of USAGE_KEYS) {
    const b = baseUsage[key]
    const l = latestUsage[key]
    const d = draftUsage[key]
    let chosen: unknown
    if (jsonValuesEqual(d, b)) {
      chosen = l
    } else if (jsonValuesEqual(l, b) || jsonValuesEqual(l, d)) {
      chosen = d
    } else {
      return {
        ok: false,
        detail: `Concurrent conflict on template "${templateId}" field "${baseUsage.id}" property "${key}".`
      }
    }
    if (chosen !== undefined) {
      next[key] = chosen
    }
  }
  const checked = TemplateFieldUsageSchema.safeParse(next)
  if (!checked.success) {
    return {
      ok: false,
      detail: `Merged field usage "${baseUsage.id}" in template "${templateId}" is invalid.`
    }
  }
  return { ok: true, value: checked.data }
}

export function mergeTemplateEditIntoSchema(
  baseSchema: SchemaConfig,
  latestSchema: SchemaConfig,
  draftSchema: SchemaConfig,
  templateId: string
):
  | { readonly ok: true; readonly schema: SchemaConfig }
  | { readonly ok: false; readonly detail: string } {
  const mergedOptions = mergeRecordByKey(
    baseSchema.options,
    latestSchema.options,
    draftSchema.options,
    'option'
  )
  if (!mergedOptions.ok) return mergedOptions

  const mergedLists = mergeRecordByKey(
    baseSchema.lists,
    latestSchema.lists,
    draftSchema.lists,
    'list'
  )
  if (!mergedLists.ok) return mergedLists

  const mergedFields = mergeRecordByKey(
    baseSchema.fields,
    latestSchema.fields,
    draftSchema.fields,
    'field'
  )
  if (!mergedFields.ok) return mergedFields

  const baseTpl = Object.hasOwn(baseSchema.templates, templateId)
    ? baseSchema.templates[templateId]
    : undefined
  const latestTpl = Object.hasOwn(latestSchema.templates, templateId)
    ? latestSchema.templates[templateId]
    : undefined
  const draftTpl = Object.hasOwn(draftSchema.templates, templateId)
    ? draftSchema.templates[templateId]
    : undefined

  if (!draftTpl) {
    return { ok: false, detail: `Draft schema is missing template "${templateId}".` }
  }
  if (baseTpl && !latestTpl) {
    return {
      ok: false,
      detail: `Template "${templateId}" was deleted externally.`
    }
  }

  let mergedTemplate: TemplateDefinition
  if (!baseTpl) {
    if (latestTpl && !jsonValuesEqual(latestTpl, draftTpl)) {
      return {
        ok: false,
        detail: `Template "${templateId}" was created externally with different settings.`
      }
    }
    mergedTemplate = latestTpl ?? draftTpl
  } else if (!latestTpl) {
    return { ok: false, detail: `Template "${templateId}" was deleted externally.` }
  } else {
    const mergeScalar = <T>(
      prop: string,
      b: T,
      l: T,
      d: T
    ):
      | { readonly ok: true; readonly value: T }
      | { readonly ok: false; readonly detail: string } => {
      if (jsonValuesEqual(d, b)) return { ok: true, value: l }
      if (jsonValuesEqual(l, b) || jsonValuesEqual(l, d)) return { ok: true, value: d }
      return {
        ok: false,
        detail: `Concurrent conflict on template "${templateId}" property "${prop}".`
      }
    }

    const nameRes = mergeScalar('name', baseTpl.name, latestTpl.name, draftTpl.name)
    if (!nameRes.ok) return nameRes
    const enabledRes = mergeScalar('enabled', baseTpl.enabled, latestTpl.enabled, draftTpl.enabled)
    if (!enabledRes.ok) return enabledRes
    const descRes = mergeScalar(
      'description',
      baseTpl.description,
      latestTpl.description,
      draftTpl.description
    )
    if (!descRes.ok) return descRes

    const baseById = indexTemplateUsages(baseTpl.fields)
    const latestById = indexTemplateUsages(latestTpl.fields)
    const draftById = indexTemplateUsages(draftTpl.fields)
    if (!baseById || !latestById || !draftById) {
      return {
        ok: false,
        detail: `Template "${templateId}" contains duplicate field IDs; cannot merge safely.`
      }
    }

    const mergedById = new Map<string, TemplateFieldUsage>()
    const allIds = new Set([...baseById.keys(), ...latestById.keys(), ...draftById.keys()])
    for (const id of allIds) {
      const b = baseById.get(id)
      const l = latestById.get(id)
      const d = draftById.get(id)
      if (!b) {
        if (d && l) {
          if (!jsonValuesEqual(l, d)) {
            return {
              ok: false,
              detail: `Concurrent conflict adding field "${id}" to template "${templateId}".`
            }
          }
          mergedById.set(id, l)
        } else if (d) {
          mergedById.set(id, d)
        } else if (l) {
          mergedById.set(id, l)
        }
        continue
      }
      if (!d) {
        if (!l) continue
        if (!jsonValuesEqual(l, b)) {
          return {
            ok: false,
            detail: `Concurrent conflict removing field "${id}" from template "${templateId}".`
          }
        }
        continue
      }
      if (!l) {
        if (!jsonValuesEqual(d, b)) {
          return {
            ok: false,
            detail: `Field "${id}" was removed externally from template "${templateId}".`
          }
        }
        continue
      }
      const usageRes = mergeTemplateUsage(templateId, b, l, d)
      if (!usageRes.ok) return usageRes
      mergedById.set(id, usageRes.value)
    }

    const baseOrder = baseTpl.fields.map((f) => f.id)
    const latestOrder = latestTpl.fields.map((f) => f.id)
    const draftOrder = draftTpl.fields.map((f) => f.id)
    const survivedBaseIds = baseOrder.filter((id) => mergedById.has(id))
    const survivedBaseSet = new Set(survivedBaseIds)
    const latestBaseOrder = latestOrder.filter((id) => survivedBaseSet.has(id))
    const draftBaseOrder = draftOrder.filter((id) => survivedBaseSet.has(id))
    const latestReordered = !stringArraysEqual(survivedBaseIds, latestBaseOrder)
    const draftReordered = !stringArraysEqual(survivedBaseIds, draftBaseOrder)
    if (latestReordered && draftReordered && !stringArraysEqual(latestBaseOrder, draftBaseOrder)) {
      return {
        ok: false,
        detail: `Concurrent conflict reordering fields in template "${templateId}".`
      }
    }

    // Keep the reordered side as the backbone. Insert runs before their next surviving neighbour.
    const primary = (draftReordered ? draftOrder : latestOrder).filter((id) => mergedById.has(id))
    const secondary = draftReordered ? latestOrder : draftOrder
    const positions = new Map(primary.map((id, index) => [id, index]))
    const before = new Map<string, string[]>()
    let pending: string[] = []
    let previous: string | undefined
    for (const id of secondary) {
      if (!mergedById.has(id)) continue
      const position = positions.get(id)
      if (position === undefined) {
        pending.push(id)
        continue
      }
      if (
        previous !== undefined &&
        positions.get(previous)! > position &&
        (pending.length > 0 || !baseById.has(previous) || !baseById.has(id))
      ) {
        return { ok: false, detail: `Conflicting insertion positions in template "${templateId}".` }
      }
      if (pending.length) {
        before.set(id, pending)
        pending = []
      }
      previous = id
    }
    const orderedFields: TemplateFieldUsage[] = []
    for (const id of primary) {
      for (const added of before.get(id) ?? []) orderedFields.push(mergedById.get(added)!)
      orderedFields.push(mergedById.get(id)!)
    }
    for (const added of pending) orderedFields.push(mergedById.get(added)!)

    mergedTemplate = {
      name: nameRes.value,
      enabled: enabledRes.value,
      ...(descRes.value !== undefined ? { description: descRes.value } : {}),
      fields: orderedFields
    }
  }

  const candidate: SchemaConfig = {
    format: latestSchema.format,
    version: latestSchema.version,
    options: mergedOptions.value,
    lists: mergedLists.value,
    fields: mergedFields.value,
    templates: {
      ...latestSchema.templates,
      [templateId]: mergedTemplate
    }
  }
  const validated = parseSchemaConfig(candidate, '_config/schema.json')
  if (!validated.ok) {
    return {
      ok: false,
      detail: validated.issues
        .map((i) => (i.path ? `${i.path}: ${i.message}` : i.message))
        .join('; ')
    }
  }
  return { ok: true, schema: validated.data }
}
