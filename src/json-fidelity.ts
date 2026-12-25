export class JsonFidelityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'JsonFidelityError'
  }
}

export interface JsonAstNull {
  readonly kind: 'null'
}

export interface JsonAstBoolean {
  readonly kind: 'boolean'
  readonly value: boolean
}

export interface JsonAstNumber {
  readonly kind: 'number'
  readonly raw: string
}

export interface JsonAstString {
  readonly kind: 'string'
  readonly value: string
}

export interface JsonAstArray {
  readonly kind: 'array'
  readonly items: readonly JsonAstNode[]
}

export interface JsonAstObjectEntry {
  readonly key: string
  readonly value: JsonAstNode
}

export interface JsonAstObject {
  readonly kind: 'object'
  readonly entries: readonly JsonAstObjectEntry[]
}

export type JsonAstNode =
  | JsonAstNull
  | JsonAstBoolean
  | JsonAstNumber
  | JsonAstString
  | JsonAstArray
  | JsonAstObject

const JSON_NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/
const MAX_JSON_DEPTH = 128

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t'
}

function isExactNumberObject(
  value: unknown
): value is { readonly kind: 'exact-number'; readonly raw: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'kind' in value &&
    value.kind === 'exact-number' &&
    'raw' in value &&
    typeof value.raw === 'string' &&
    Object.keys(value).length === 2
  )
}

export function parseJsonAst(raw: string): JsonAstNode {
  let pos = 0
  const len = raw.length

  const skipWs = (): void => {
    while (pos < len && isWhitespace(raw[pos] ?? '')) {
      pos += 1
    }
  }

  const parseString = (): string => {
    if (raw[pos] !== '"') {
      throw new JsonFidelityError(`Expected '"' at offset ${pos}.`)
    }
    pos += 1
    let out = ''
    while (pos < len) {
      const ch = raw[pos] ?? ''
      if (ch === '"') {
        pos += 1
        return out
      }
      if (ch.charCodeAt(0) < 0x20) {
        throw new JsonFidelityError(`Unescaped control character in string at offset ${pos}.`)
      }
      if (ch !== '\\') {
        out += ch
        pos += 1
        continue
      }
      pos += 1
      const esc = raw[pos]
      if (esc === undefined) {
        throw new JsonFidelityError(`Unterminated escape sequence at offset ${pos}.`)
      }
      pos += 1
      switch (esc) {
        case '"':
          out += '"'
          break
        case '\\':
          out += '\\'
          break
        case '/':
          out += '/'
          break
        case 'b':
          out += '\b'
          break
        case 'f':
          out += '\f'
          break
        case 'n':
          out += '\n'
          break
        case 'r':
          out += '\r'
          break
        case 't':
          out += '\t'
          break
        case 'u': {
          const hex = raw.slice(pos, pos + 4)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            throw new JsonFidelityError(`Invalid Unicode escape at offset ${pos}.`)
          }
          pos += 4
          out += String.fromCharCode(Number.parseInt(hex, 16))
          break
        }
        default:
          throw new JsonFidelityError(`Invalid escape "\\${esc}" at offset ${pos - 1}.`)
      }
    }
    throw new JsonFidelityError('Unterminated JSON string.')
  }

  const parseNumber = (): JsonAstNumber => {
    const start = pos
    if (raw[pos] === '-') pos += 1
    const firstDigit = raw[pos]
    if (firstDigit === '0') {
      pos += 1
    } else if (firstDigit !== undefined && firstDigit >= '1' && firstDigit <= '9') {
      while (pos < len && (raw[pos] ?? '') >= '0' && (raw[pos] ?? '') <= '9') {
        pos += 1
      }
    } else {
      throw new JsonFidelityError(`Invalid number at offset ${start}.`)
    }
    if (raw[pos] === '.') {
      pos += 1
      const fracStart = pos
      while (pos < len && (raw[pos] ?? '') >= '0' && (raw[pos] ?? '') <= '9') {
        pos += 1
      }
      if (pos === fracStart) {
        throw new JsonFidelityError(`Invalid fractional number at offset ${start}.`)
      }
    }
    if (raw[pos] === 'e' || raw[pos] === 'E') {
      pos += 1
      if (raw[pos] === '+' || raw[pos] === '-') pos += 1
      const expStart = pos
      while (pos < len && (raw[pos] ?? '') >= '0' && (raw[pos] ?? '') <= '9') {
        pos += 1
      }
      if (pos === expStart) {
        throw new JsonFidelityError(`Invalid exponent in number at offset ${start}.`)
      }
    }
    const token = raw.slice(start, pos)
    if (!JSON_NUMBER_RE.test(token)) {
      throw new JsonFidelityError(`Invalid JSON number token "${token}".`)
    }
    return { kind: 'number', raw: token }
  }

  const parseLiteral = (literal: string, node: JsonAstNode): JsonAstNode => {
    if (raw.slice(pos, pos + literal.length) !== literal) {
      throw new JsonFidelityError(`Unexpected token at offset ${pos}.`)
    }
    pos += literal.length
    return node
  }

  const parseValue = (depth: number): JsonAstNode => {
    if (depth > MAX_JSON_DEPTH) {
      throw new JsonFidelityError('JSON nesting exceeds maximum supported depth.')
    }
    skipWs()
    const ch = raw[pos]
    if (ch === undefined) {
      throw new JsonFidelityError('Unexpected end of JSON input.')
    }
    if (ch === '{') {
      pos += 1
      skipWs()
      const entries: JsonAstObjectEntry[] = []
      const seenKeys = new Set<string>()
      if (raw[pos] === '}') {
        pos += 1
        return { kind: 'object', entries }
      }
      while (pos < len) {
        skipWs()
        const key = parseString()
        if (seenKeys.has(key)) {
          throw new JsonFidelityError(`Duplicate object key "${key}".`)
        }
        seenKeys.add(key)
        skipWs()
        if (raw[pos] !== ':') {
          throw new JsonFidelityError(`Expected ':' after key "${key}" at offset ${pos}.`)
        }
        pos += 1
        const value = parseValue(depth + 1)
        entries.push({ key, value })
        skipWs()
        const sep = raw[pos]
        if (sep === ',') {
          pos += 1
          continue
        }
        if (sep === '}') {
          pos += 1
          return { kind: 'object', entries }
        }
        throw new JsonFidelityError(`Expected ',' or '}' in object at offset ${pos}.`)
      }
      throw new JsonFidelityError('Unterminated JSON object.')
    }
    if (ch === '[') {
      pos += 1
      skipWs()
      const items: JsonAstNode[] = []
      if (raw[pos] === ']') {
        pos += 1
        return { kind: 'array', items }
      }
      while (pos < len) {
        items.push(parseValue(depth + 1))
        skipWs()
        const sep = raw[pos]
        if (sep === ',') {
          pos += 1
          continue
        }
        if (sep === ']') {
          pos += 1
          return { kind: 'array', items }
        }
        throw new JsonFidelityError(`Expected ',' or ']' in array at offset ${pos}.`)
      }
      throw new JsonFidelityError('Unterminated JSON array.')
    }
    if (ch === '"') {
      return { kind: 'string', value: parseString() }
    }
    if (ch === 't') {
      return parseLiteral('true', { kind: 'boolean', value: true })
    }
    if (ch === 'f') {
      return parseLiteral('false', { kind: 'boolean', value: false })
    }
    if (ch === 'n') {
      return parseLiteral('null', { kind: 'null' })
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      return parseNumber()
    }
    throw new JsonFidelityError(`Unexpected character "${ch}" at offset ${pos}.`)
  }

  const root = parseValue(0)
  skipWs()
  if (pos !== len) {
    throw new JsonFidelityError(`Unexpected trailing content at offset ${pos}.`)
  }
  return root
}

export function stringifyJsonAst(node: JsonAstNode, indent = 2): string {
  const padUnit = ' '.repeat(indent)
  const format = (current: JsonAstNode, level: number): string => {
    switch (current.kind) {
      case 'null':
        return 'null'
      case 'boolean':
        return current.value ? 'true' : 'false'
      case 'number':
        return current.raw
      case 'string':
        return JSON.stringify(current.value)
      case 'array': {
        if (current.items.length === 0) return '[]'
        const innerPad = padUnit.repeat(level + 1)
        const closePad = padUnit.repeat(level)
        const body = current.items
          .map((item) => `${innerPad}${format(item, level + 1)}`)
          .join(',\n')
        return `[\n${body}\n${closePad}]`
      }
      case 'object': {
        if (current.entries.length === 0) return '{}'
        const innerPad = padUnit.repeat(level + 1)
        const closePad = padUnit.repeat(level)
        const body = current.entries
          .map(
            (entry) => `${innerPad}${JSON.stringify(entry.key)}: ${format(entry.value, level + 1)}`
          )
          .join(',\n')
        return `{\n${body}\n${closePad}}`
      }
      default:
        throw new JsonFidelityError('Unknown JSON AST node kind.')
    }
  }
  return format(node, 0)
}

export function jsValueToJsonAst(value: unknown): JsonAstNode {
  if (value === null || value === undefined) {
    return { kind: 'null' }
  }
  if (typeof value === 'boolean') {
    return { kind: 'boolean', value }
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new JsonFidelityError(`Cannot serialize non-finite number "${String(value)}" to JSON.`)
    }
    return { kind: 'number', raw: Object.is(value, -0) ? '0' : String(value) }
  }
  if (typeof value === 'string') {
    return { kind: 'string', value }
  }
  if (isExactNumberObject(value)) {
    return {
      kind: 'object',
      entries: [
        { key: 'kind', value: { kind: 'string', value: 'exact-number' } },
        { key: 'raw', value: { kind: 'string', value: value.raw } }
      ]
    }
  }
  if (Array.isArray(value)) {
    return {
      kind: 'array',
      items: value.map((item) => jsValueToJsonAst(item))
    }
  }
  if (typeof value === 'object') {
    const entries: JsonAstObjectEntry[] = []
    for (const [key, entryVal] of Object.entries(value)) {
      if (entryVal === undefined) continue
      entries.push({ key, value: jsValueToJsonAst(entryVal) })
    }
    return { kind: 'object', entries }
  }
  throw new JsonFidelityError(`Unsupported JSON value type "${typeof value}".`)
}

export function jsonAstEqual(a: JsonAstNode, b: JsonAstNode): boolean {
  if (a.kind !== b.kind) return false
  switch (a.kind) {
    case 'null':
      return true
    case 'boolean':
      return b.kind === 'boolean' && a.value === b.value
    case 'number':
      return b.kind === 'number' && a.raw === b.raw
    case 'string':
      return b.kind === 'string' && a.value === b.value
    case 'array':
      return (
        b.kind === 'array' &&
        a.items.length === b.items.length &&
        a.items.every((item, idx) => {
          const other = b.items[idx]
          return other !== undefined && jsonAstEqual(item, other)
        })
      )
    case 'object': {
      if (b.kind !== 'object' || a.entries.length !== b.entries.length) {
        return false
      }
      const bMap = new Map<string, JsonAstNode>()
      for (const entry of b.entries) {
        bMap.set(entry.key, entry.value)
      }
      return a.entries.every((entry) => {
        const other = bMap.get(entry.key)
        return other !== undefined && jsonAstEqual(entry.value, other)
      })
    }
    default:
      return false
  }
}

export function getAstObjectField(
  obj: JsonAstObject | undefined,
  key: string
): JsonAstNode | undefined {
  if (!obj) return undefined
  return obj.entries.find((entry) => entry.key === key)?.value
}

export function mergeManagedObject(
  existing: JsonAstNode | undefined,
  managedEntries: ReadonlyArray<readonly [string, JsonAstNode | undefined]>
): JsonAstObject {
  if (existing !== undefined && existing.kind !== 'object') {
    throw new JsonFidelityError('Expected JSON object for managed merge.')
  }
  const managedMap = new Map<string, JsonAstNode | undefined>(managedEntries)
  const out: JsonAstObjectEntry[] = []
  const emitted = new Set<string>()

  if (existing) {
    for (const entry of existing.entries) {
      if (managedMap.has(entry.key)) {
        const nextVal = managedMap.get(entry.key)
        emitted.add(entry.key)
        if (nextVal !== undefined) {
          out.push({ key: entry.key, value: nextVal })
        }
      } else {
        out.push(entry)
      }
    }
  }

  for (const [key, nextVal] of managedEntries) {
    if (emitted.has(key) || nextVal === undefined) continue
    emitted.add(key)
    out.push({ key, value: nextVal })
  }

  return { kind: 'object', entries: out }
}

export function mergeManagedRecordMap<T>(
  existing: JsonAstNode | undefined,
  nextMap: Readonly<Record<string, T>>,
  mergeEntry: (existingEntry: JsonAstNode | undefined, nextValue: T) => JsonAstNode
): JsonAstObject {
  if (existing !== undefined && existing.kind !== 'object') {
    throw new JsonFidelityError('Expected JSON object map.')
  }
  const existingByKey = new Map<string, JsonAstNode>()
  if (existing) {
    for (const entry of existing.entries) {
      existingByKey.set(entry.key, entry.value)
    }
  }
  const out: JsonAstObjectEntry[] = []
  for (const [key, nextValue] of Object.entries(nextMap)) {
    out.push({
      key,
      value: mergeEntry(existingByKey.get(key), nextValue)
    })
  }
  return { kind: 'object', entries: out }
}

export function mergeManagedIdArray<T extends { readonly id: string }>(
  existing: JsonAstNode | undefined,
  nextItems: readonly T[],
  mergeItem: (existingItem: JsonAstObject | undefined, nextItem: T) => JsonAstNode,
  idField = 'id'
): JsonAstArray {
  const existingById = new Map<string, JsonAstObject>()
  if (existing !== undefined) {
    if (existing.kind !== 'array') {
      throw new JsonFidelityError('Expected JSON array for ID-keyed merge.')
    }
    for (let i = 0; i < existing.items.length; i += 1) {
      const item = existing.items[i]
      if (!item || item.kind !== 'object') {
        throw new JsonFidelityError(`Expected JSON object at array index ${i}.`)
      }
      const idNode = getAstObjectField(item, idField)
      if (!idNode || idNode.kind !== 'string' || idNode.value.length === 0) {
        throw new JsonFidelityError(`Missing string "${idField}" at array index ${i}.`)
      }
      if (existingById.has(idNode.value)) {
        throw new JsonFidelityError(`Duplicate "${idField}" value "${idNode.value}" in JSON array.`)
      }
      existingById.set(idNode.value, item)
    }
  }

  return {
    kind: 'array',
    items: nextItems.map((nextItem) => mergeItem(existingById.get(nextItem.id), nextItem))
  }
}
