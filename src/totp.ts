export type TotpAlgorithm = 'SHA-1' | 'SHA-256' | 'SHA-512'

export interface ParsedTotpConfig {
  readonly secret: string
  readonly digits: 6 | 8
  readonly period: number
  readonly algorithm: TotpAlgorithm
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function decodeBase32(input: string): Uint8Array | null {
  const cleaned = input.replaceAll(/[\s-]/g, '').replace(/=+$/, '').toUpperCase()
  if (cleaned.length === 0) {
    return null
  }
  let bits = 0
  let value = 0
  const out: number[] = []
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]
    const idx = ch !== undefined ? BASE32_ALPHABET.indexOf(ch) : -1
    if (idx === -1) {
      return null
    }
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  if (out.length === 0) {
    return null
  }
  return Uint8Array.from(out)
}

function parseAlgorithm(raw: string | null): TotpAlgorithm | null {
  if (raw === null || raw.trim().length === 0) return 'SHA-1'
  const normalized = raw.trim().toUpperCase().replaceAll('-', '')
  if (normalized === 'SHA1') return 'SHA-1'
  if (normalized === 'SHA256') return 'SHA-256'
  if (normalized === 'SHA512') return 'SHA-512'
  return null
}

export function parseTotpInput(raw: string): ParsedTotpConfig | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return null
  }

  if (trimmed.toLowerCase().startsWith('otpauth://')) {
    let url: URL
    try {
      url = new URL(trimmed)
    } catch {
      return null
    }
    if (url.protocol !== 'otpauth:' || url.hostname.toLowerCase() !== 'totp') {
      return null
    }
    const secret = url.searchParams.get('secret')
    if (!secret || decodeBase32(secret) === null) {
      return null
    }
    const digitsRaw = url.searchParams.get('digits')
    let digits: 6 | 8 = 6
    if (digitsRaw !== null && digitsRaw.trim().length > 0) {
      if (digitsRaw === '6') digits = 6
      else if (digitsRaw === '8') digits = 8
      else return null
    }
    const periodRaw = url.searchParams.get('period')
    let period = 30
    if (periodRaw !== null && periodRaw.trim().length > 0) {
      const parsed = Number(periodRaw)
      if (!Number.isInteger(parsed) || parsed <= 0) {
        return null
      }
      period = parsed
    }
    const algorithm = parseAlgorithm(url.searchParams.get('algorithm'))
    if (algorithm === null) {
      return null
    }
    return { secret, digits, period, algorithm }
  }

  if (decodeBase32(trimmed) === null) {
    return null
  }
  return {
    secret: trimmed,
    digits: 6,
    period: 30,
    algorithm: 'SHA-1'
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

function encodeCounter(counter: number): ArrayBuffer {
  const buffer = new ArrayBuffer(8)
  const view = new DataView(buffer)
  const high = Math.floor(counter / 0x1_0000_0000)
  const low = counter >>> 0
  view.setUint32(0, high, false)
  view.setUint32(4, low, false)
  return buffer
}

export async function generateTotpCode(
  raw: string,
  nowMs = Date.now()
): Promise<
  | {
      readonly ok: true
      readonly code: string
      readonly remainingSeconds: number
      readonly period: number
    }
  | { readonly ok: false; readonly reason: 'invalid-secret' | 'crypto-unavailable' }
> {
  const config = parseTotpInput(raw)
  if (!config) {
    return { ok: false, reason: 'invalid-secret' }
  }
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    return { ok: false, reason: 'crypto-unavailable' }
  }
  const secretBytes = decodeBase32(config.secret)
  if (!secretBytes) {
    return { ok: false, reason: 'invalid-secret' }
  }
  const owned = new Uint8Array(toArrayBuffer(secretBytes))
  try {
    const key = await subtle.importKey(
      'raw',
      owned,
      { name: 'HMAC', hash: config.algorithm },
      false,
      ['sign']
    )
    const epochSeconds = Math.floor(nowMs / 1000)
    const counter = Math.floor(epochSeconds / config.period)
    const hmacBuffer = await subtle.sign('HMAC', key, encodeCounter(counter))
    const hmac = new Uint8Array(hmacBuffer)
    const lastByte = hmac[hmac.length - 1] ?? 0
    const offset = lastByte & 0x0f
    const b0 = (hmac[offset] ?? 0) & 0x7f
    const b1 = (hmac[offset + 1] ?? 0) & 0xff
    const b2 = (hmac[offset + 2] ?? 0) & 0xff
    const b3 = (hmac[offset + 3] ?? 0) & 0xff
    const binCode = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0
    const mod = 10 ** config.digits
    const code = String(binCode % mod).padStart(config.digits, '0')
    const remainingSeconds = config.period - (epochSeconds % config.period)
    return { ok: true, code, remainingSeconds, period: config.period }
  } catch {
    return { ok: false, reason: 'crypto-unavailable' }
  } finally {
    secretBytes.fill(0)
    owned.fill(0)
  }
}
