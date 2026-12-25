import { DATA_FORMAT } from './data-format'
import { SCHEMA_FORMAT, SCHEMA_VERSION } from './records'
import type {
  FieldKind,
  FieldProtection,
  OptionDefinition,
  OptionListDefinition,
  OptionListKind,
  SchemaConfig,
  SharedFieldDefinition,
  TemplateDefinition,
  TemplateFieldUsage,
  ViewsConfig
} from './records'

export type PresetLanguage = 'en' | 'zh-CN'

export type BuiltinPresetId = 'login-account' | 'email-account' | 'access-key'

export type QuickFieldPresetId = 'tags' | 'port' | 'endpoint' | 'private-key' | 'recovery-codes'

export const BUILTIN_TEMPLATE_PRESET_IDS: readonly BuiltinPresetId[] = [
  'login-account',
  'email-account',
  'access-key'
]

export interface QuickFieldPreset {
  readonly id: QuickFieldPresetId
  readonly label: Readonly<Record<PresetLanguage, string>>
  readonly suggestedProperty: string
  readonly kind: FieldKind
  readonly multiline?: boolean
  readonly multiple?: boolean
  readonly allowCustom?: boolean
  readonly ui?: 'chips' | 'select'
}

export const QUICK_FIELD_PRESETS: readonly QuickFieldPreset[] = [
  {
    id: 'tags',
    label: { 'zh-CN': '标签', en: 'Tags' },
    suggestedProperty: 'tags',
    kind: 'choice',
    multiple: true,
    allowCustom: true,
    ui: 'chips'
  },
  {
    id: 'port',
    label: { 'zh-CN': '端口', en: 'Port' },
    suggestedProperty: 'port',
    kind: 'number'
  },
  {
    id: 'endpoint',
    label: { 'zh-CN': '服务端点', en: 'Endpoint' },
    suggestedProperty: 'endpoint',
    kind: 'text'
  },
  {
    id: 'private-key',
    label: { 'zh-CN': '私钥', en: 'Private Key' },
    suggestedProperty: '',
    kind: 'password',
    multiline: true
  },
  {
    id: 'recovery-codes',
    label: { 'zh-CN': '恢复码', en: 'Recovery Codes' },
    suggestedProperty: '',
    kind: 'password',
    multiline: true
  }
]

export interface PresetOptionSpec {
  readonly key: string
  readonly value: Readonly<Record<PresetLanguage, string>>
  readonly color?: string
  readonly icon?: OptionDefinition['icon']
  readonly aliases?: readonly string[]
  readonly enabled?: boolean
}

export interface PresetListSpec {
  readonly key: string
  readonly name: Readonly<Record<PresetLanguage, string>>
  readonly kind: OptionListKind
  readonly items: readonly PresetOptionSpec[]
}

export interface PresetFieldSpec {
  readonly key: string
  readonly name: Readonly<Record<PresetLanguage, string>>
  readonly kind: FieldKind
  readonly property?: string
  readonly description?: Readonly<Record<PresetLanguage, string>>
  readonly listKey?: string
  readonly multiple?: boolean
  readonly allowCustom?: boolean
  readonly multiline?: boolean
  readonly ui?: 'chips' | 'select'
  readonly includeTime?: boolean
  readonly includeTimezone?: boolean
}

export interface PresetTemplateFieldUsageSpec {
  readonly fieldKey: string
  readonly label?: Readonly<Record<PresetLanguage, string>>
  readonly description?: Readonly<Record<PresetLanguage, string>>
  readonly listKey?: string
  readonly required?: boolean
  readonly protection?: FieldProtection
  readonly ui?: 'chips' | 'select'
  readonly multiline?: boolean
  readonly multiple?: boolean
  readonly allowCustom?: boolean
  readonly includeTime?: boolean
  readonly includeTimezone?: boolean
}

export interface LocalizedPresetList {
  readonly key: string
  readonly name: string
  readonly kind: OptionListKind
  readonly items: ReadonlyArray<{
    readonly key: string
    readonly value: string
    readonly color?: string
    readonly icon?: OptionDefinition['icon']
    readonly aliases?: readonly string[]
    readonly enabled?: boolean
  }>
}

export interface LocalizedPresetField {
  readonly key: string
  readonly name: string
  readonly kind: FieldKind
  readonly property?: string
  readonly description?: string
  readonly list?: LocalizedPresetList
  readonly label?: string
  readonly usageDescription?: string
  readonly required: boolean
  readonly protection: FieldProtection
  readonly ui?: 'chips' | 'select'
  readonly multiline: boolean
  readonly multiple: boolean
  readonly allowCustom: boolean
  readonly includeTime: boolean
  readonly includeTimezone: boolean
}

export interface LocalizedTemplatePreset {
  readonly id: BuiltinPresetId
  readonly name: string
  readonly description: string
  readonly fields: readonly LocalizedPresetField[]
}

const PRESET_LISTS: Readonly<Record<string, PresetListSpec>> = {
  l_common_platforms: {
    key: 'l_common_platforms',
    name: { 'zh-CN': '常用平台', en: 'Common Platforms' },
    kind: 'platform',
    items: [
      {
        key: 'o_plat_github',
        value: { 'zh-CN': 'GitHub', en: 'GitHub' },
        icon: { kind: 'builtin', id: 'code' }
      },
      {
        key: 'o_plat_openai',
        value: { 'zh-CN': 'OpenAI', en: 'OpenAI' },
        icon: { kind: 'builtin', id: 'cpu' }
      },
      {
        key: 'o_plat_cloudflare',
        value: { 'zh-CN': 'Cloudflare', en: 'Cloudflare' },
        icon: { kind: 'builtin', id: 'cloud' }
      },
      {
        key: 'o_plat_aliyun',
        value: { 'zh-CN': '阿里云', en: 'Aliyun' },
        aliases: ['aliyun', 'alibaba cloud'],
        icon: { kind: 'text', text: '云' }
      },
      {
        key: 'o_plat_google',
        value: { 'zh-CN': 'Google', en: 'Google' },
        icon: { kind: 'builtin', id: 'globe' }
      },
      {
        key: 'o_plat_apple',
        value: { 'zh-CN': 'Apple', en: 'Apple' },
        icon: { kind: 'builtin', id: 'shield' }
      }
    ]
  },
  l_cloud_providers: {
    key: 'l_cloud_providers',
    name: { 'zh-CN': '云服务商', en: 'Cloud Providers' },
    kind: 'platform',
    items: [
      {
        key: 'o_plat_aliyun',
        value: { 'zh-CN': '阿里云', en: 'Aliyun' },
        aliases: ['aliyun', 'alibaba cloud'],
        icon: { kind: 'text', text: '云' }
      },
      {
        key: 'o_plat_tencent',
        value: { 'zh-CN': '腾讯云', en: 'Tencent Cloud' },
        aliases: ['tencent'],
        icon: { kind: 'text', text: '腾' }
      },
      {
        key: 'o_plat_aws',
        value: { 'zh-CN': 'AWS', en: 'AWS' },
        icon: { kind: 'builtin', id: 'server' }
      },
      {
        key: 'o_plat_cloudflare',
        value: { 'zh-CN': 'Cloudflare', en: 'Cloudflare' },
        icon: { kind: 'builtin', id: 'cloud' }
      }
    ]
  },
  l_phone_codes: {
    key: 'l_phone_codes',
    name: { 'zh-CN': '电话区号', en: 'Phone Area Codes' },
    kind: 'phone',
    items: [
      { key: 'o_code_cn', value: { 'zh-CN': '+86', en: '+86' }, aliases: ['china', '中国'] },
      { key: 'o_code_us', value: { 'zh-CN': '+1', en: '+1' }, aliases: ['usa', 'us', '美国'] },
      { key: 'o_code_hk', value: { 'zh-CN': '+852', en: '+852' }, aliases: ['hong kong', '香港'] },
      { key: 'o_code_jp', value: { 'zh-CN': '+81', en: '+81' }, aliases: ['japan', '日本'] },
      { key: 'o_code_uk', value: { 'zh-CN': '+44', en: '+44' }, aliases: ['uk', '英国'] },
      // Hide +886 in the picker while preserving stored numbers.
      {
        key: 'o_code_tw',
        value: { 'zh-CN': '+886', en: '+886' },
        enabled: false
      }
    ]
  },
  l_account_status: {
    key: 'l_account_status',
    name: { 'zh-CN': '状态', en: 'Status' },
    kind: 'choice',
    items: [
      { key: 'o_st_active', value: { 'zh-CN': '正常', en: 'Active' }, color: 'green' },
      {
        key: 'o_st_forgot',
        value: { 'zh-CN': '忘记密码', en: 'Forgot Password' },
        color: 'orange'
      },
      {
        key: 'o_st_appeal',
        value: { 'zh-CN': '待申诉', en: 'Pending Appeal' },
        color: 'purple'
      },
      {
        key: 'o_st_retiring',
        value: { 'zh-CN': '准备停用', en: 'Retiring' },
        color: 'red'
      }
    ]
  },
  l_env: {
    key: 'l_env',
    name: { 'zh-CN': '环境', en: 'Environment' },
    kind: 'choice',
    items: [
      { key: 'o_env_prod', value: { 'zh-CN': '生产', en: 'Production' }, color: 'orange' },
      { key: 'o_env_staging', value: { 'zh-CN': '预发', en: 'Staging' }, color: 'purple' },
      { key: 'o_env_dev', value: { 'zh-CN': '测试', en: 'Development' }, color: 'blue' }
    ]
  }
}

const PRESET_FIELDS: Readonly<Record<string, PresetFieldSpec>> = {
  f_platform: {
    key: 'f_platform',
    name: { 'zh-CN': '平台', en: 'Platform' },
    kind: 'platform',
    property: 'platform',
    listKey: 'l_common_platforms',
    allowCustom: true
  },
  f_name: {
    key: 'f_name',
    name: { 'zh-CN': '名称', en: 'Name' },
    kind: 'text',
    property: 'name'
  },
  f_username: {
    key: 'f_username',
    name: { 'zh-CN': '用户名', en: 'Username' },
    kind: 'text',
    property: 'username'
  },
  f_email: {
    key: 'f_email',
    name: { 'zh-CN': '邮箱地址', en: 'Email' },
    kind: 'email',
    property: 'email'
  },
  f_recovery_email: {
    key: 'f_recovery_email',
    name: { 'zh-CN': '恢复邮箱', en: 'Recovery Email' },
    kind: 'email',
    property: 'recovery_email'
  },
  f_login_phone: {
    key: 'f_login_phone',
    name: { 'zh-CN': '登录手机', en: 'Login Phone' },
    kind: 'phone',
    property: 'login_phone',
    listKey: 'l_phone_codes'
  },
  f_recovery_phone: {
    key: 'f_recovery_phone',
    name: { 'zh-CN': '恢复手机', en: 'Recovery Phone' },
    kind: 'phone',
    property: 'recovery_phone',
    listKey: 'l_phone_codes'
  },
  f_password: {
    key: 'f_password',
    name: { 'zh-CN': '密码', en: 'Password' },
    kind: 'password'
  },
  f_totp: {
    key: 'f_totp',
    name: { 'zh-CN': '动态验证码（TOTP）', en: 'TOTP Seed' },
    kind: 'totp'
  },
  f_recovery_codes: {
    key: 'f_recovery_codes',
    name: { 'zh-CN': '恢复码', en: 'Recovery Codes' },
    kind: 'password',
    multiline: true
  },
  f_url: {
    key: 'f_url',
    name: { 'zh-CN': '网址', en: 'URL' },
    kind: 'url',
    property: 'url'
  },
  f_status: {
    key: 'f_status',
    name: { 'zh-CN': '状态', en: 'Status' },
    kind: 'choice',
    property: 'status',
    listKey: 'l_account_status',
    multiple: true,
    allowCustom: true,
    ui: 'chips'
  },
  f_access_id: {
    key: 'f_access_id',
    name: { 'zh-CN': '访问标识', en: 'AccessKeyId' },
    kind: 'text',
    property: 'access_id'
  },
  f_secret_key: {
    key: 'f_secret_key',
    name: { 'zh-CN': '密钥', en: 'AccessKeySecret' },
    kind: 'password'
  },
  f_environment: {
    key: 'f_environment',
    name: { 'zh-CN': '环境', en: 'Environment' },
    kind: 'choice',
    property: 'environment',
    listKey: 'l_env',
    multiple: true,
    allowCustom: true,
    ui: 'chips'
  },
  f_due_date: {
    key: 'f_due_date',
    name: { 'zh-CN': '到期日', en: 'Expiration Date' },
    kind: 'date',
    property: 'due_date'
  },
  f_memo: {
    key: 'f_memo',
    name: { 'zh-CN': '备注', en: 'Notes' },
    kind: 'text',
    property: 'memo',
    multiline: true
  }
}

interface PresetTemplateSpec {
  readonly id: BuiltinPresetId
  readonly templateKey: string
  readonly name: Readonly<Record<PresetLanguage, string>>
  readonly description: Readonly<Record<PresetLanguage, string>>
  readonly fields: readonly PresetTemplateFieldUsageSpec[]
}

const PRESET_TEMPLATES: Readonly<Record<BuiltinPresetId, PresetTemplateSpec>> = {
  'login-account': {
    id: 'login-account',
    templateKey: 't_login_account',
    name: { 'zh-CN': '登录账号', en: 'Login Account' },
    description: {
      'zh-CN': '管理网站与应用的登录账号、密码、TOTP 与恢复码。',
      en: 'Manage website and app logins, passwords, TOTP seeds, and recovery codes.'
    },
    fields: [
      { fieldKey: 'f_platform' },
      { fieldKey: 'f_name' },
      { fieldKey: 'f_username' },
      { fieldKey: 'f_email' },
      { fieldKey: 'f_login_phone' },
      { fieldKey: 'f_password', protection: 'encrypted' },
      { fieldKey: 'f_totp', protection: 'encrypted' },
      { fieldKey: 'f_recovery_codes', protection: 'encrypted', multiline: true },
      { fieldKey: 'f_url' },
      { fieldKey: 'f_status', ui: 'chips', multiple: true, allowCustom: true },
      { fieldKey: 'f_memo', multiline: true }
    ]
  },
  'email-account': {
    id: 'email-account',
    templateKey: 't_email_account',
    name: { 'zh-CN': '邮箱', en: 'Email Account' },
    description: {
      'zh-CN': '管理邮箱地址、恢复方式与关联密码。',
      en: 'Manage email addresses, recovery contacts, and passwords.'
    },
    fields: [
      { fieldKey: 'f_name' },
      { fieldKey: 'f_email', required: true },
      { fieldKey: 'f_platform', label: { 'zh-CN': '服务商', en: 'Provider' } },
      { fieldKey: 'f_recovery_email' },
      { fieldKey: 'f_recovery_phone' },
      { fieldKey: 'f_password', protection: 'encrypted' },
      { fieldKey: 'f_status', ui: 'chips', multiple: true, allowCustom: true },
      { fieldKey: 'f_memo', multiline: true }
    ]
  },
  'access-key': {
    id: 'access-key',
    templateKey: 't_access_key',
    name: { 'zh-CN': '访问密钥', en: 'Access Key' },
    description: {
      'zh-CN': '管理云服务与 API 的访问标识、密钥、环境与到期日。',
      en: 'Manage cloud and API access keys, environments, and expiration dates.'
    },
    fields: [
      {
        fieldKey: 'f_platform',
        label: { 'zh-CN': '云平台', en: 'Cloud Platform' },
        listKey: 'l_cloud_providers'
      },
      { fieldKey: 'f_access_id' },
      { fieldKey: 'f_secret_key', required: true, protection: 'encrypted' },
      { fieldKey: 'f_environment', ui: 'chips', multiple: true, allowCustom: true },
      { fieldKey: 'f_due_date' },
      { fieldKey: 'f_memo', multiline: true }
    ]
  }
}

function localizeList(spec: PresetListSpec, language: PresetLanguage): LocalizedPresetList {
  return {
    key: spec.key,
    name: spec.name[language],
    kind: spec.kind,
    items: spec.items.map((item) => ({
      key: item.key,
      value: item.value[language],
      ...(item.color !== undefined ? { color: item.color } : {}),
      ...(item.icon !== undefined ? { icon: item.icon } : {}),
      ...(item.aliases !== undefined ? { aliases: item.aliases } : {}),
      ...(item.enabled !== undefined ? { enabled: item.enabled } : {})
    }))
  }
}

export function getLocalizedTemplatePreset(
  presetId: BuiltinPresetId,
  language: PresetLanguage
): LocalizedTemplatePreset {
  const tpl = PRESET_TEMPLATES[presetId]
  const fields: LocalizedPresetField[] = []
  for (const usage of tpl.fields) {
    const fieldSpec = PRESET_FIELDS[usage.fieldKey]
    if (!fieldSpec) continue
    const listKey = usage.listKey ?? fieldSpec.listKey
    const listSpec = listKey ? PRESET_LISTS[listKey] : undefined
    const ui = usage.ui ?? fieldSpec.ui
    fields.push({
      key: fieldSpec.key,
      name: fieldSpec.name[language],
      kind: fieldSpec.kind,
      ...(fieldSpec.property !== undefined ? { property: fieldSpec.property } : {}),
      ...(fieldSpec.description ? { description: fieldSpec.description[language] } : {}),
      ...(listSpec ? { list: localizeList(listSpec, language) } : {}),
      ...(usage.label ? { label: usage.label[language] } : {}),
      ...(usage.description ? { usageDescription: usage.description[language] } : {}),
      required: usage.required ?? false,
      protection:
        fieldSpec.kind === 'password' || fieldSpec.kind === 'totp'
          ? 'encrypted'
          : (usage.protection ?? 'public'),
      ...(ui !== undefined ? { ui } : {}),
      multiline: usage.multiline ?? fieldSpec.multiline ?? false,
      multiple: usage.multiple ?? fieldSpec.multiple ?? false,
      allowCustom: usage.allowCustom ?? fieldSpec.allowCustom ?? false,
      includeTime: usage.includeTime ?? fieldSpec.includeTime ?? false,
      includeTimezone: usage.includeTimezone ?? fieldSpec.includeTimezone ?? false
    })
  }
  return {
    id: tpl.id,
    name: tpl.name[language],
    description: tpl.description[language],
    fields
  }
}

export function buildStarterPresetConfigs(language: PresetLanguage): {
  readonly schema: SchemaConfig
  readonly views: ViewsConfig
} {
  const options: Record<string, OptionDefinition> = {}
  const lists: Record<string, OptionListDefinition> = {}

  for (const [listId, listSpec] of Object.entries(PRESET_LISTS)) {
    const items: Array<{ readonly id: string; readonly enabled?: boolean }> = []
    for (const item of listSpec.items) {
      if (!Object.hasOwn(options, item.key)) {
        const optionDef: OptionDefinition = {
          value: item.value[language],
          ...(item.color !== undefined ? { color: item.color } : {}),
          ...(item.icon !== undefined ? { icon: item.icon } : {}),
          ...(item.aliases !== undefined ? { aliases: [...item.aliases] } : {})
        }
        options[item.key] = optionDef
      }
      items.push(
        item.enabled !== undefined ? { id: item.key, enabled: item.enabled } : { id: item.key }
      )
    }
    lists[listId] = {
      name: listSpec.name[language],
      kind: listSpec.kind,
      items
    }
  }

  const fields: Record<string, SharedFieldDefinition> = {}
  for (const [fieldId, fieldSpec] of Object.entries(PRESET_FIELDS)) {
    fields[fieldId] = {
      name: fieldSpec.name[language],
      kind: fieldSpec.kind,
      ...(fieldSpec.property !== undefined ? { property: fieldSpec.property } : {}),
      ...(fieldSpec.description ? { description: fieldSpec.description[language] } : {}),
      ...(fieldSpec.listKey !== undefined ? { list: fieldSpec.listKey } : {}),
      ...(fieldSpec.multiple !== undefined ? { multiple: fieldSpec.multiple } : {}),
      ...(fieldSpec.allowCustom !== undefined ? { allowCustom: fieldSpec.allowCustom } : {}),
      ...(fieldSpec.multiline !== undefined ? { multiline: fieldSpec.multiline } : {}),
      ...(fieldSpec.ui !== undefined ? { ui: fieldSpec.ui } : {}),
      ...(fieldSpec.includeTime !== undefined ? { includeTime: fieldSpec.includeTime } : {}),
      ...(fieldSpec.includeTimezone !== undefined
        ? { includeTimezone: fieldSpec.includeTimezone }
        : {})
    }
  }

  const templates: Record<string, TemplateDefinition> = {}
  for (const presetId of BUILTIN_TEMPLATE_PRESET_IDS) {
    const spec = PRESET_TEMPLATES[presetId]
    const templateFields: TemplateFieldUsage[] = []
    for (const usage of spec.fields) {
      const fieldDef = PRESET_FIELDS[usage.fieldKey]
      const alwaysEnc = fieldDef?.kind === 'password' || fieldDef?.kind === 'totp'
      const resolvedUsage: TemplateFieldUsage = {
        id: usage.fieldKey,
        ...(usage.label ? { label: usage.label[language] } : {}),
        ...(usage.description ? { description: usage.description[language] } : {}),
        ...(usage.listKey !== undefined ? { list: usage.listKey } : {}),
        ...(usage.required ? { required: true } : {}),
        ...(alwaysEnc
          ? { protection: 'encrypted' }
          : usage.protection !== undefined
            ? { protection: usage.protection }
            : {}),
        ...(usage.ui !== undefined ? { ui: usage.ui } : {}),
        ...(usage.multiline !== undefined ? { multiline: usage.multiline } : {}),
        ...(usage.multiple !== undefined ? { multiple: usage.multiple } : {}),
        ...(usage.allowCustom !== undefined ? { allowCustom: usage.allowCustom } : {}),
        ...(usage.includeTime !== undefined ? { includeTime: usage.includeTime } : {}),
        ...(usage.includeTimezone !== undefined ? { includeTimezone: usage.includeTimezone } : {})
      }
      templateFields.push(resolvedUsage)
    }
    templates[spec.templateKey] = {
      name: spec.name[language],
      enabled: true,
      description: spec.description[language],
      fields: templateFields
    }
  }

  const schema: SchemaConfig = {
    format: SCHEMA_FORMAT,
    version: SCHEMA_VERSION,
    options,
    lists,
    fields,
    templates
  }

  const views: ViewsConfig = {
    version: DATA_FORMAT.views.version,
    defaultView: 'v_accounts',
    views: [
      {
        id: 'v_accounts',
        name: language === 'zh-CN' ? '我的账号' : 'My Accounts',
        templates: ['t_login_account'],
        tables: {
          t_login_account: {
            columns: ['f_platform', 'f_name', 'f_username', 'f_login_phone']
          }
        }
      },
      {
        id: 'v_emails',
        name: language === 'zh-CN' ? '我的邮箱' : 'My Emails',
        templates: ['t_email_account'],
        tables: {
          t_email_account: {
            columns: ['f_name', 'f_email', 'f_status']
          }
        }
      },
      {
        id: 'v_secrets',
        name: language === 'zh-CN' ? '密钥库' : 'Secrets',
        templates: ['t_access_key'],
        tables: {
          t_access_key: {
            columns: ['f_platform', 'f_access_id', 'f_environment', 'f_due_date']
          }
        }
      },
      {
        id: 'v_cloud',
        name: language === 'zh-CN' ? '云服务' : 'Cloud Services',
        templates: ['t_login_account', 't_access_key'],
        tables: {
          t_login_account: { columns: ['f_platform', 'f_username'] },
          t_access_key: { columns: ['f_platform', 'f_access_id', 'f_environment', 'f_due_date'] }
        },
        merged: {
          columns: ['f_platform', 'f_username', 'f_access_id', 'f_environment', 'f_due_date']
        }
      }
    ]
  }

  return { schema, views }
}

export function matchPresetFieldToSchema(
  schema: SchemaConfig,
  presetField: Pick<LocalizedPresetField, 'kind' | 'property' | 'name'>
): readonly string[] {
  const matches: string[] = []
  const propLower = presetField.property?.trim().toLowerCase() ?? ''
  const nameLower = presetField.name.trim().toLowerCase()

  for (const [fieldId, field] of Object.entries(schema.fields)) {
    if (field.kind !== presetField.kind) continue
    if (propLower.length > 0 && (field.property?.trim().toLowerCase() ?? '') === propLower) {
      matches.push(fieldId)
      continue
    }
    if (nameLower.length > 0 && field.name.trim().toLowerCase() === nameLower) {
      matches.push(fieldId)
    }
  }
  return matches
}
