import { describe, expect, it } from 'vitest'

import { generateTotpCode, parseTotpInput } from '@/totp'

// RFC 6238 test secret "12345678901234567890" encoded in Base32
const RFC_SECRET_BASE32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'

describe('offline TOTP (RFC 6238)', () => {
  it('matches RFC 6238 SHA-1 test vectors', async () => {
    const v1 = await generateTotpCode(RFC_SECRET_BASE32, 59_000)
    expect(v1).toEqual({
      ok: true,
      code: '287082',
      remainingSeconds: 1,
      period: 30
    })

    const v2 = await generateTotpCode(RFC_SECRET_BASE32, 1_111_111_109_000)
    expect(v2).toEqual({
      ok: true,
      code: '081804',
      remainingSeconds: 1,
      period: 30
    })
  })

  it('parses otpauth://totp URIs with digits, period, and algorithm', async () => {
    const uri = `otpauth://totp/Cabinet:alice@example.com?secret=${RFC_SECRET_BASE32}&digits=8&period=60&algorithm=SHA1`
    expect(parseTotpInput(uri)).toEqual({
      secret: RFC_SECRET_BASE32,
      digits: 8,
      period: 60,
      algorithm: 'SHA-1'
    })
    const generated = await generateTotpCode(uri, 59_000)
    expect(generated).toEqual({
      ok: true,
      code: expect.stringMatching(/^\d{8}$/),
      period: 60,
      remainingSeconds: 1
    })
  })

  it('handles Base32 whitespace/padding/lowercase, leading zeros, SHA-256/512 RFC vectors, and exact period boundaries', async () => {
    // Lowercase + spaces + dashes + padding
    const messyBase32 = 'gezd gnbv-gy3t qojq gezd gnbv gy3t qojq==='
    expect(await generateTotpCode(messyBase32, 1_111_111_109_000)).toEqual({
      ok: true,
      code: '081804',
      remainingSeconds: 1,
      period: 30
    })

    // Exact period boundary: t=29_999 vs t=30_000 (30s period)
    const beforeBoundary = await generateTotpCode(RFC_SECRET_BASE32, 29_999)
    const atBoundary = await generateTotpCode(RFC_SECRET_BASE32, 30_000)
    expect(beforeBoundary).toMatchObject({ ok: true, remainingSeconds: 1, period: 30 })
    expect(atBoundary).toMatchObject({ ok: true, remainingSeconds: 30, period: 30 })
    if (!beforeBoundary.ok || !atBoundary.ok) {
      throw new Error('Expected boundary TOTP generations to succeed')
    }
    expect(atBoundary.code).not.toBe(beforeBoundary.code)

    // RFC 6238 SHA-256 ("12345678901234567890123456789012" -> 8 digits at t=59)
    const secret32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA'
    const sha256Uri = `otpauth://totp/Test?secret=${secret32}&digits=8&period=30&algorithm=SHA256`
    expect(await generateTotpCode(sha256Uri, 59_000)).toEqual({
      ok: true,
      code: '46119246',
      remainingSeconds: 1,
      period: 30
    })

    // RFC 6238 SHA-512 ("1234567890...64 bytes" -> 8 digits at t=59)
    const secret64 =
      'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA'
    const sha512Uri = `otpauth://totp/Test?secret=${secret64}&digits=8&period=30&algorithm=SHA512`
    expect(await generateTotpCode(sha512Uri, 59_000)).toEqual({
      ok: true,
      code: '90693936',
      remainingSeconds: 1,
      period: 30
    })
  })

  it('rejects invalid Base32, non-totp URIs, and bad parameters', async () => {
    expect(parseTotpInput('')).toBeNull()
    expect(parseTotpInput('not!valid!base32')).toBeNull()
    expect(parseTotpInput(`otpauth://hotp/test?secret=${RFC_SECRET_BASE32}`)).toBeNull()
    expect(parseTotpInput(`otpauth://totp/test?secret=${RFC_SECRET_BASE32}&digits=7`)).toBeNull()
    expect(parseTotpInput(`otpauth://totp/test?secret=${RFC_SECRET_BASE32}&period=0`)).toBeNull()

    const bad = await generateTotpCode('!!!invalid!!!', 59_000)
    expect(bad).toEqual({ ok: false, reason: 'invalid-secret' })
  })
})
