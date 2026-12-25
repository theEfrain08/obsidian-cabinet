import { describe, expect, it } from 'vitest'

import zhCNLocale from '@/locales/zh-CN.json'
import { buildStarterPresetConfigs, getLocalizedTemplatePreset } from '@/presets'
import {
  assertImmutableFieldLocks,
  findDuplicateOptionValues,
  findMatchingOption,
  parseSchemaConfig,
  parseViewsConfig,
  validateIconAssetBytes
} from '@/records'

const MIN_PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
const MIN_JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
const MIN_GIF = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00])
const MIN_WEBP = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50
])

describe('Starter presets, field locks, options and icon validation', () => {
  it.each(['zh-CN', 'en'] as const)(
    'builds valid starter preset schema and views for %s',
    (lang) => {
      const { schema, views } = buildStarterPresetConfigs(lang)
      const parsedSchema = parseSchemaConfig(schema, '_config/schema.json')
      const parsedViews = parseViewsConfig(views, '_config/views.json')
      expect(parsedSchema.ok).toBe(true)
      expect(parsedViews.ok).toBe(true)

      // Shared platform reused across all 3 templates; access key overrides list
      expect(schema.templates.t_login_account?.fields.some((f) => f.id === 'f_platform')).toBe(true)
      expect(schema.templates.t_email_account?.fields.some((f) => f.id === 'f_platform')).toBe(true)
      expect(schema.templates.t_access_key?.fields.find((f) => f.id === 'f_platform')?.list).toBe(
        'l_cloud_providers'
      )

      // Dual distinct phone fields
      expect(schema.fields.f_login_phone?.kind).toBe('phone')
      expect(schema.fields.f_recovery_phone?.kind).toBe('phone')
      expect(schema.fields.f_login_phone?.property).not.toBe(
        schema.fields.f_recovery_phone?.property
      )

      // +886 hidden by default with no icon/flag
      const phoneItems = schema.lists.l_phone_codes?.items ?? []
      const twItem = phoneItems.find((item) => item.id === 'o_code_tw')
      expect(twItem?.enabled).toBe(false)
      expect(schema.options.o_code_tw?.value).toBe('+886')
      expect(schema.options.o_code_tw?.icon).toBeUndefined()

      // Email required in Email Account; login identifiers optional in Login Account
      const emailReq = schema.templates.t_email_account?.fields.find((f) => f.id === 'f_email')
      expect(emailReq?.required).toBe(true)
      const loginUser = schema.templates.t_login_account?.fields.find((f) => f.id === 'f_username')
      const loginEmail = schema.templates.t_login_account?.fields.find((f) => f.id === 'f_email')
      const loginPhone = schema.templates.t_login_account?.fields.find(
        (f) => f.id === 'f_login_phone'
      )
      expect(loginUser?.required).not.toBe(true)
      expect(loginEmail?.required).not.toBe(true)
      expect(loginPhone?.required).not.toBe(true)

      // Access Key secret required
      const akSecret = schema.templates.t_access_key?.fields.find((f) => f.id === 'f_secret_key')
      expect(akSecret?.required).toBe(true)
    }
  )

  it('localizes single preset metadata independently', () => {
    const zh = getLocalizedTemplatePreset('access-key', 'zh-CN')
    const en = getLocalizedTemplatePreset('access-key', 'en')
    expect(zh.name).toBe(zhCNLocale.configManager.presets['access-key'])
    expect(en.name).toBe('Access Key')
  })

  it('enforces permanent field kind and property locks', () => {
    const { schema } = buildStarterPresetConfigs('en')
    expect(assertImmutableFieldLocks(schema, schema)).toEqual([])

    const mutatedKind = {
      ...schema,
      fields: {
        ...schema.fields,
        f_name: { ...schema.fields.f_name!, kind: 'url' as const }
      }
    }
    expect(assertImmutableFieldLocks(schema, mutatedKind).length).toBeGreaterThan(0)

    const mutatedProp = {
      ...schema,
      fields: {
        ...schema.fields,
        f_name: { ...schema.fields.f_name!, property: 'title' }
      }
    }
    expect(assertImmutableFieldLocks(schema, mutatedProp).length).toBeGreaterThan(0)
  })

  it('matches hidden options and aliases and detects duplicate option values', () => {
    const { schema } = buildStarterPresetConfigs('en')
    expect(findMatchingOption(schema, 'l_phone_codes', '+886')?.value).toBe('+886')
    expect(findMatchingOption(schema, 'l_cloud_providers', 'Alibaba Cloud')?.value).toBe('Aliyun')
    expect(
      findDuplicateOptionValues(schema, [{ id: 'o_plat_aliyun' }, { id: 'o_plat_aliyun' }])
    ).toEqual(['Aliyun'])
  })

  it('validates icon magic bytes and rejects empty, SVG, and oversized files', () => {
    expect(validateIconAssetBytes(MIN_PNG)).toEqual({ ok: true, mime: 'image/png', ext: 'png' })
    expect(validateIconAssetBytes(MIN_JPEG)).toEqual({ ok: true, mime: 'image/jpeg', ext: 'jpg' })
    expect(validateIconAssetBytes(MIN_GIF)).toEqual({ ok: true, mime: 'image/gif', ext: 'gif' })
    expect(validateIconAssetBytes(MIN_WEBP)).toEqual({ ok: true, mime: 'image/webp', ext: 'webp' })

    expect(validateIconAssetBytes(new Uint8Array())).toEqual({ ok: false, reason: 'empty' })
    expect(validateIconAssetBytes(new TextEncoder().encode('<svg></svg>'))).toEqual({
      ok: false,
      reason: 'unsupported-format'
    })
    const oversized = new Uint8Array(512 * 1024 + 1)
    oversized.set(MIN_PNG)
    expect(validateIconAssetBytes(oversized)).toEqual({ ok: false, reason: 'too-large' })
  })
})
