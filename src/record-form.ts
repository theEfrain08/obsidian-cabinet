import {
  FIELD_KIND_SPECS,
  formatNumericValue,
  isExactNumberValue,
  parseNumberDraftInput,
  resolveTemplateFields,
  validateFieldValue,
  validateRequiredFields
} from './records'
import type {
  FieldEditOp,
  FieldKind,
  FieldProtection,
  FieldValidationErrorCode,
  FieldValue,
  LocalFieldEditOp,
  LocalFieldEntry,
  ParsedRecord,
  SchemaConfig
} from './records'

export type FieldDraftRawValue = string | boolean | readonly string[]

export type FieldDraftAction =
  | { readonly op: 'set'; readonly raw: FieldDraftRawValue }
  | { readonly op: 'clear' }

export interface LocalFieldDraft {
  readonly id: string
  readonly name: string
  readonly kind: FieldKind
  readonly isNew: boolean
  readonly originalEncrypted: boolean
  readonly originalRaw?: FieldDraftRawValue
  readonly originalName?: string
  readonly originalKind?: FieldKind
  readonly valueEdited: boolean
  readonly encrypt: boolean
  readonly touched: boolean
  readonly raw: FieldDraftRawValue
}

export type RecordFormError =
  | { readonly kind: 'required'; readonly fieldId: string; readonly fieldLabel: string }
  | {
      readonly kind: 'field-validation'
      readonly fieldId: string
      readonly fieldLabel: string
      readonly code: FieldValidationErrorCode
    }
  | { readonly kind: 'local-name-required'; readonly localId: string }
  | {
      readonly kind: 'local-validation'
      readonly localId: string
      readonly fieldLabel: string
      readonly code: FieldValidationErrorCode
    }

export interface StartedFieldPolicy {
  readonly fieldId: string
  readonly templateId: string
  readonly kind: FieldKind
  readonly protection: FieldProtection
  readonly inTemplate: boolean
  readonly wasExistingEncrypted: boolean
  readonly sensitiveAtStart: boolean
}

export type DraftPolicyConflictReason =
  | 'downgraded-to-public'
  | 'tightened-to-encrypted'
  | 'removed-from-template'
  | 'kind-changed'

export interface DraftPolicyConflict {
  readonly fieldId: string
  readonly reason: DraftPolicyConflictReason
}

export interface RecordFormState {
  readonly mode: 'create' | 'edit'
  readonly templateId: string
  readonly fieldEdits: Readonly<Record<string, FieldDraftAction>>
  readonly customChoiceDrafts: Readonly<Record<string, string>>
  readonly startedFieldPolicies: Readonly<Record<string, StartedFieldPolicy>>
  readonly localDrafts: readonly LocalFieldDraft[]
  readonly removedLocalIds: readonly string[]
  readonly errors: Readonly<Record<string, RecordFormError>>
}

export type RecordFormAction =
  | {
      readonly type: 'set-field'
      readonly fieldId: string
      readonly raw: FieldDraftRawValue
      readonly isEncryptedExisting?: boolean
      readonly policy?: StartedFieldPolicy
    }
  | {
      readonly type: 'set-custom-choice-draft'
      readonly fieldId: string
      readonly value: string
      readonly policy?: StartedFieldPolicy
    }
  | {
      readonly type: 'toggle-choice'
      readonly fieldId: string
      readonly value: string
      readonly multiple: boolean
      readonly baseline: readonly string[]
      readonly policy?: StartedFieldPolicy
    }
  | { readonly type: 'clear-field'; readonly fieldId: string }
  | { readonly type: 'revert-field'; readonly fieldId: string }
  | { readonly type: 'clear-sensitive-drafts'; readonly sensitiveFieldIds: ReadonlySet<string> }
  | {
      readonly type: 'add-local'
      readonly id: string
      readonly kind?: FieldKind
      readonly name?: string
      readonly encrypt?: boolean
    }
  | {
      readonly type: 'update-local'
      readonly id: string
      readonly patch: {
        readonly name?: string
        readonly kind?: FieldKind
        readonly encrypt?: boolean
        readonly raw?: FieldDraftRawValue
      }
    }
  | { readonly type: 'remove-local'; readonly id: string }
  | { readonly type: 'set-errors'; readonly errors: Readonly<Record<string, RecordFormError>> }
  | {
      readonly type: 'set-field-error'
      readonly key: string
      readonly error: RecordFormError | null
    }
  | {
      readonly type: 'reset'
      readonly mode: 'create' | 'edit'
      readonly templateId: string
      readonly existingRecord?: ParsedRecord
    }

export interface PendingEncryptFieldValue {
  readonly fieldId: string
  readonly kind: FieldKind
  readonly value: FieldValue
}

export interface PendingEncryptLocalValue {
  readonly id: string
  readonly name: string
  readonly kind: FieldKind
  readonly value: FieldValue
}

export interface CreateRecordSubmission {
  readonly mode: 'create'
  readonly templateId: string
  readonly publicValues: Readonly<Record<string, FieldValue>>
  readonly pendingEncryptFields: readonly PendingEncryptFieldValue[]
  readonly publicLocalFields: readonly LocalFieldEntry[]
  readonly pendingEncryptLocalFields: readonly PendingEncryptLocalValue[]
}

export interface EditRecordSubmission {
  readonly mode: 'edit'
  readonly hasChanges: boolean
  readonly publicFieldOps: Readonly<Record<string, FieldEditOp>>
  readonly pendingEncryptFieldOps: readonly PendingEncryptFieldValue[]
  readonly publicLocalOps: readonly LocalFieldEditOp[]
  readonly pendingEncryptLocalOps: readonly PendingEncryptLocalValue[]
}

export function defaultDraftRawForKind(kind: FieldKind): FieldDraftRawValue {
  if (kind === 'choice') return []
  return ''
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

export function fieldValueToDraftRaw(
  kind: FieldKind,
  value: FieldValue | undefined
): FieldDraftRawValue {
  if (value === undefined) {
    return defaultDraftRawForKind(kind)
  }
  if (kind === 'choice') {
    return isStringArray(value) ? [...value] : []
  }
  if (kind === 'boolean') {
    return typeof value === 'boolean' ? value : ''
  }
  if (kind === 'number') {
    if (typeof value === 'number' || isExactNumberValue(value)) {
      return formatNumericValue(value)
    }
    return ''
  }
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' || isExactNumberValue(value)) {
    return formatNumericValue(value)
  }
  if (isStringArray(value)) {
    return value.join(', ')
  }
  return String(value)
}

function omitErrorKey(
  errors: Readonly<Record<string, RecordFormError>>,
  key: string
): Readonly<Record<string, RecordFormError>> {
  if (!Object.hasOwn(errors, key)) {
    return errors
  }
  const next: Record<string, RecordFormError> = { ...errors }
  delete next[key]
  return next
}

function omitPolicyKey(
  policies: Readonly<Record<string, StartedFieldPolicy>>,
  fieldId: string
): Readonly<Record<string, StartedFieldPolicy>> {
  if (!Object.hasOwn(policies, fieldId)) {
    return policies
  }
  const next: Record<string, StartedFieldPolicy> = { ...policies }
  delete next[fieldId]
  return next
}

function omitCustomDraftKey(
  drafts: Readonly<Record<string, string>>,
  fieldId: string
): Readonly<Record<string, string>> {
  if (!Object.hasOwn(drafts, fieldId)) {
    return drafts
  }
  const next: Record<string, string> = { ...drafts }
  delete next[fieldId]
  return next
}

function draftRawEquals(a: FieldDraftRawValue, b: FieldDraftRawValue): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, idx) => item === b[idx])
  }
  return a === b
}

function fieldValuesMatch(a: FieldValue, b: FieldValue | undefined): boolean {
  if (b === undefined) return false
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, idx) => item === b[idx])
  }
  if (isExactNumberValue(a) && isExactNumberValue(b)) {
    return a.raw === b.raw
  }
  return a === b
}

function withStartedPolicy(
  policies: Readonly<Record<string, StartedFieldPolicy>>,
  fieldId: string,
  policy: StartedFieldPolicy | undefined
): Readonly<Record<string, StartedFieldPolicy>> {
  if (!policy || Object.hasOwn(policies, fieldId)) {
    return policies
  }
  return {
    ...policies,
    [fieldId]: policy
  }
}

export function captureFieldPolicy(
  schema: SchemaConfig,
  templateId: string,
  fieldId: string,
  existingRecord?: ParsedRecord
): StartedFieldPolicy {
  const fieldDef = Object.hasOwn(schema.fields, fieldId) ? schema.fields[fieldId] : undefined
  const tplField = resolveTemplateFields(schema, templateId).find((f) => f.fieldId === fieldId)
  const existingStored =
    existingRecord && Object.hasOwn(existingRecord.fields, fieldId)
      ? existingRecord.fields[fieldId]
      : undefined
  const kind: FieldKind = fieldDef?.kind ?? 'text'
  const alwaysEncrypted = fieldDef ? FIELD_KIND_SPECS[fieldDef.kind].alwaysEncrypted : false
  const protection: FieldProtection =
    tplField?.protection === 'encrypted' || alwaysEncrypted ? 'encrypted' : 'public'
  const inTemplate = tplField !== undefined
  const wasExistingEncrypted = existingStored?.state === 'encrypted'
  const sensitiveAtStart = protection === 'encrypted' || wasExistingEncrypted || alwaysEncrypted
  return {
    fieldId,
    templateId,
    kind,
    protection,
    inTemplate,
    wasExistingEncrypted,
    sensitiveAtStart
  }
}

export function detectDraftPolicyConflicts(
  state: RecordFormState,
  currentSchema: SchemaConfig,
  existingRecord?: ParsedRecord
): Readonly<Record<string, DraftPolicyConflict>> {
  const conflicts: Record<string, DraftPolicyConflict> = {}
  const currentTplFields = resolveTemplateFields(currentSchema, state.templateId)
  const currentTplFieldById = new Map(currentTplFields.map((f) => [f.fieldId, f]))

  for (const [fieldId, policy] of Object.entries(state.startedFieldPolicies)) {
    const edit = Object.hasOwn(state.fieldEdits, fieldId) ? state.fieldEdits[fieldId] : undefined
    const customDraft = Object.hasOwn(state.customChoiceDrafts, fieldId)
      ? state.customChoiceDrafts[fieldId]
      : undefined
    const hasPendingCustomDraft = typeof customDraft === 'string' && customDraft.length > 0
    if ((!edit || edit.op !== 'set') && !hasPendingCustomDraft) {
      continue
    }
    const currentFieldDef = Object.hasOwn(currentSchema.fields, fieldId)
      ? currentSchema.fields[fieldId]
      : undefined
    const currentTplField = currentTplFieldById.get(fieldId)
    const currentInTemplate = currentTplField !== undefined

    if (!currentFieldDef || (policy.inTemplate && !currentInTemplate)) {
      conflicts[fieldId] = { fieldId, reason: 'removed-from-template' }
      continue
    }
    if (currentFieldDef.kind !== policy.kind) {
      conflicts[fieldId] = { fieldId, reason: 'kind-changed' }
      continue
    }

    const existingStored =
      existingRecord && Object.hasOwn(existingRecord.fields, fieldId)
        ? existingRecord.fields[fieldId]
        : undefined
    const isExistingEncrypted = policy.wasExistingEncrypted || existingStored?.state === 'encrypted'
    const currentAlwaysEncrypted = FIELD_KIND_SPECS[currentFieldDef.kind].alwaysEncrypted
    const currentEffectiveProtection: FieldProtection =
      currentTplField?.protection === 'encrypted' || currentAlwaysEncrypted || isExistingEncrypted
        ? 'encrypted'
        : 'public'

    if (policy.protection === 'encrypted' && currentEffectiveProtection === 'public') {
      conflicts[fieldId] = { fieldId, reason: 'downgraded-to-public' }
      continue
    }
    if (
      policy.protection === 'public' &&
      currentEffectiveProtection === 'encrypted' &&
      !policy.wasExistingEncrypted
    ) {
      conflicts[fieldId] = { fieldId, reason: 'tightened-to-encrypted' }
    }
  }
  return conflicts
}

export function createInitialRecordFormState(
  mode: 'create' | 'edit',
  templateId: string,
  existingRecord?: ParsedRecord
): RecordFormState {
  const localDrafts: LocalFieldDraft[] =
    mode === 'edit' && existingRecord
      ? existingRecord.localFields.map((local) => {
          const originalEncrypted = local.encrypted !== undefined
          const originalRaw = originalEncrypted ? '' : fieldValueToDraftRaw(local.kind, local.value)
          return {
            id: local.id,
            name: local.name,
            kind: local.kind,
            isNew: false,
            originalEncrypted,
            originalRaw,
            originalName: local.name,
            originalKind: local.kind,
            valueEdited: false,
            encrypt: originalEncrypted || FIELD_KIND_SPECS[local.kind].alwaysEncrypted,
            touched: false,
            raw: originalRaw
          }
        })
      : []

  return {
    mode,
    templateId,
    fieldEdits: {},
    customChoiceDrafts: {},
    startedFieldPolicies: {},
    localDrafts,
    removedLocalIds: [],
    errors: {}
  }
}

export function recordFormReducer(
  state: RecordFormState,
  action: RecordFormAction
): RecordFormState {
  switch (action.type) {
    case 'set-field': {
      const errorKey = `field:${action.fieldId}`
      const isEmptyEncryptedReset =
        action.isEncryptedExisting &&
        ((typeof action.raw === 'string' && action.raw.length === 0) ||
          (Array.isArray(action.raw) && action.raw.length === 0))
      if (isEmptyEncryptedReset) {
        if (
          !Object.hasOwn(state.fieldEdits, action.fieldId) &&
          !Object.hasOwn(state.startedFieldPolicies, action.fieldId) &&
          !Object.hasOwn(state.errors, errorKey)
        ) {
          return state
        }
        const nextEdits: Record<string, FieldDraftAction> = { ...state.fieldEdits }
        delete nextEdits[action.fieldId]
        const keepPolicy = Object.hasOwn(state.customChoiceDrafts, action.fieldId)
        return {
          ...state,
          fieldEdits: nextEdits,
          startedFieldPolicies: keepPolicy
            ? state.startedFieldPolicies
            : omitPolicyKey(state.startedFieldPolicies, action.fieldId),
          errors: omitErrorKey(state.errors, errorKey)
        }
      }
      return {
        ...state,
        fieldEdits: {
          ...state.fieldEdits,
          [action.fieldId]: { op: 'set', raw: action.raw }
        },
        startedFieldPolicies: withStartedPolicy(
          state.startedFieldPolicies,
          action.fieldId,
          action.policy
        ),
        errors: omitErrorKey(state.errors, errorKey)
      }
    }

    case 'set-custom-choice-draft': {
      if (action.value.length === 0) {
        const nextCustomDrafts = omitCustomDraftKey(state.customChoiceDrafts, action.fieldId)
        const shouldDropPolicy = !Object.hasOwn(state.fieldEdits, action.fieldId)
        const nextPolicies = shouldDropPolicy
          ? omitPolicyKey(state.startedFieldPolicies, action.fieldId)
          : state.startedFieldPolicies
        if (
          nextCustomDrafts === state.customChoiceDrafts &&
          nextPolicies === state.startedFieldPolicies
        ) {
          return state
        }
        return {
          ...state,
          customChoiceDrafts: nextCustomDrafts,
          startedFieldPolicies: nextPolicies
        }
      }
      return {
        ...state,
        customChoiceDrafts: {
          ...state.customChoiceDrafts,
          [action.fieldId]: action.value
        },
        startedFieldPolicies: withStartedPolicy(
          state.startedFieldPolicies,
          action.fieldId,
          action.policy
        )
      }
    }

    case 'toggle-choice': {
      const existing = Object.hasOwn(state.fieldEdits, action.fieldId)
        ? state.fieldEdits[action.fieldId]
        : undefined
      const current: readonly string[] =
        existing?.op === 'set' && isStringArray(existing.raw)
          ? existing.raw
          : existing?.op === 'clear'
            ? []
            : action.baseline
      const next: readonly string[] = action.multiple
        ? current.includes(action.value)
          ? current.filter((item) => item !== action.value)
          : [...current, action.value]
        : current.length === 1 && current[0] === action.value
          ? []
          : [action.value]
      return {
        ...state,
        fieldEdits: {
          ...state.fieldEdits,
          [action.fieldId]: { op: 'set', raw: next }
        },
        startedFieldPolicies: withStartedPolicy(
          state.startedFieldPolicies,
          action.fieldId,
          action.policy
        ),
        errors: omitErrorKey(state.errors, `field:${action.fieldId}`)
      }
    }

    case 'clear-field': {
      return {
        ...state,
        fieldEdits: {
          ...state.fieldEdits,
          [action.fieldId]: { op: 'clear' }
        },
        customChoiceDrafts: omitCustomDraftKey(state.customChoiceDrafts, action.fieldId),
        startedFieldPolicies: omitPolicyKey(state.startedFieldPolicies, action.fieldId),
        errors: omitErrorKey(state.errors, `field:${action.fieldId}`)
      }
    }

    case 'revert-field': {
      const errorKey = `field:${action.fieldId}`
      if (
        !Object.hasOwn(state.fieldEdits, action.fieldId) &&
        !Object.hasOwn(state.customChoiceDrafts, action.fieldId) &&
        !Object.hasOwn(state.startedFieldPolicies, action.fieldId) &&
        !Object.hasOwn(state.errors, errorKey)
      ) {
        return state
      }
      const nextEdits: Record<string, FieldDraftAction> = { ...state.fieldEdits }
      delete nextEdits[action.fieldId]
      return {
        ...state,
        fieldEdits: nextEdits,
        customChoiceDrafts: omitCustomDraftKey(state.customChoiceDrafts, action.fieldId),
        startedFieldPolicies: omitPolicyKey(state.startedFieldPolicies, action.fieldId),
        errors: omitErrorKey(state.errors, errorKey)
      }
    }

    case 'clear-sensitive-drafts': {
      let editsChanged = false
      let customDraftsChanged = false
      const nextEdits: Record<string, FieldDraftAction> = { ...state.fieldEdits }
      const nextCustomDrafts: Record<string, string> = { ...state.customChoiceDrafts }
      let nextPolicies: Record<string, StartedFieldPolicy> | null = null
      let nextErrors = state.errors

      const fieldsToClear = new Set<string>(action.sensitiveFieldIds)
      for (const [fieldId, policy] of Object.entries(state.startedFieldPolicies)) {
        if (policy.sensitiveAtStart) {
          fieldsToClear.add(fieldId)
        }
      }

      for (const fieldId of fieldsToClear) {
        const entry = Object.hasOwn(nextEdits, fieldId) ? nextEdits[fieldId] : undefined
        const hasCustomDraft = Object.hasOwn(nextCustomDrafts, fieldId)
        if (entry?.op === 'set' || hasCustomDraft) {
          if (entry?.op === 'set') {
            delete nextEdits[fieldId]
            editsChanged = true
          }
          if (hasCustomDraft) {
            delete nextCustomDrafts[fieldId]
            customDraftsChanged = true
          }
          nextErrors = omitErrorKey(nextErrors, `field:${fieldId}`)
          if (Object.hasOwn(state.startedFieldPolicies, fieldId)) {
            nextPolicies ??= { ...state.startedFieldPolicies }
            delete nextPolicies[fieldId]
          }
        }
      }

      let localsChanged = false
      const nextLocals = state.localDrafts.map((draft) => {
        if (!draft.encrypt && !draft.originalEncrypted) {
          return draft
        }
        if (draft.originalEncrypted) {
          const nextTouched = draft.name !== draft.originalName
          if (draft.raw === '' && draft.touched === nextTouched && !draft.valueEdited) {
            return draft
          }
          localsChanged = true
          nextErrors = omitErrorKey(nextErrors, `local:${draft.id}`)
          return {
            ...draft,
            raw: '',
            touched: nextTouched,
            valueEdited: false
          }
        }
        if (draft.isNew) {
          const clearedRaw = defaultDraftRawForKind(draft.kind)
          if (draftRawEquals(draft.raw, clearedRaw) && draft.touched) {
            return draft
          }
          localsChanged = true
          nextErrors = omitErrorKey(nextErrors, `local:${draft.id}`)
          return {
            ...draft,
            raw: clearedRaw,
            touched: true
          }
        }
        // Existing public local toggled to encrypt: preserve original public value if unedited; wipe if edited.
        const nextRaw = draft.valueEdited
          ? defaultDraftRawForKind(draft.kind)
          : (draft.originalRaw ?? draft.raw)
        if (draftRawEquals(draft.raw, nextRaw) && draft.touched) {
          return draft
        }
        localsChanged = true
        nextErrors = omitErrorKey(nextErrors, `local:${draft.id}`)
        return {
          ...draft,
          raw: nextRaw,
          touched: true
        }
      })

      if (
        !editsChanged &&
        !customDraftsChanged &&
        nextPolicies === null &&
        !localsChanged &&
        nextErrors === state.errors
      ) {
        return state
      }
      return {
        ...state,
        fieldEdits: editsChanged ? nextEdits : state.fieldEdits,
        customChoiceDrafts: customDraftsChanged ? nextCustomDrafts : state.customChoiceDrafts,
        startedFieldPolicies: nextPolicies ?? state.startedFieldPolicies,
        localDrafts: localsChanged ? nextLocals : state.localDrafts,
        errors: nextErrors
      }
    }

    case 'add-local': {
      const kind = action.kind ?? 'text'
      const encrypt = FIELD_KIND_SPECS[kind].alwaysEncrypted ? true : (action.encrypt ?? false)
      const draft: LocalFieldDraft = {
        id: action.id,
        name: action.name ?? '',
        kind,
        isNew: true,
        originalEncrypted: false,
        valueEdited: false,
        encrypt,
        touched: true,
        raw: defaultDraftRawForKind(kind)
      }
      return {
        ...state,
        localDrafts: [...state.localDrafts, draft]
      }
    }

    case 'update-local': {
      const idx = state.localDrafts.findIndex((draft) => draft.id === action.id)
      if (idx === -1) return state
      const current = state.localDrafts[idx]
      if (!current) return state

      const nextKind = action.patch.kind ?? current.kind
      const kindChanged = nextKind !== current.kind
      const alwaysEncrypted = FIELD_KIND_SPECS[nextKind].alwaysEncrypted
      const nextEncrypt =
        alwaysEncrypted || current.originalEncrypted
          ? true
          : (action.patch.encrypt ?? current.encrypt)
      const nextRaw =
        action.patch.raw !== undefined
          ? action.patch.raw
          : kindChanged
            ? defaultDraftRawForKind(nextKind)
            : current.raw
      const rawChanged =
        action.patch.raw !== undefined && !draftRawEquals(action.patch.raw, current.raw)

      const updated: LocalFieldDraft = {
        ...current,
        name: action.patch.name ?? current.name,
        kind: nextKind,
        encrypt: nextEncrypt,
        raw: nextRaw,
        valueEdited: current.valueEdited || rawChanged || kindChanged,
        touched: true
      }
      const nextLocals = [...state.localDrafts]
      nextLocals[idx] = updated
      const nextErrors = omitErrorKey(
        omitErrorKey(state.errors, `local:${action.id}`),
        `local-name:${action.id}`
      )
      return {
        ...state,
        localDrafts: nextLocals,
        errors: nextErrors
      }
    }

    case 'remove-local': {
      const target = state.localDrafts.find((draft) => draft.id === action.id)
      if (!target) return state
      const nextLocals = state.localDrafts.filter((draft) => draft.id !== action.id)
      const nextRemoved =
        target.isNew || state.removedLocalIds.includes(action.id)
          ? state.removedLocalIds
          : [...state.removedLocalIds, action.id]
      const nextErrors = omitErrorKey(
        omitErrorKey(state.errors, `local:${action.id}`),
        `local-name:${action.id}`
      )
      return {
        ...state,
        localDrafts: nextLocals,
        removedLocalIds: nextRemoved,
        errors: nextErrors
      }
    }

    case 'set-errors':
      return {
        ...state,
        errors: action.errors
      }

    case 'set-field-error': {
      if (action.error === null) {
        return {
          ...state,
          errors: omitErrorKey(state.errors, action.key)
        }
      }
      return {
        ...state,
        errors: {
          ...state.errors,
          [action.key]: action.error
        }
      }
    }

    case 'reset':
      return createInitialRecordFormState(action.mode, action.templateId, action.existingRecord)

    default:
      return state
  }
}

type DraftParseResult =
  | { readonly kind: 'empty' }
  | { readonly kind: 'value'; readonly value: FieldValue }
  | { readonly kind: 'error'; readonly code: FieldValidationErrorCode }

function parseDraftRawValue(kind: FieldKind, raw: FieldDraftRawValue): DraftParseResult {
  if (kind === 'number') {
    if (typeof raw !== 'string') {
      return { kind: 'error', code: 'invalid-number' }
    }
    if (raw.trim().length === 0) {
      return { kind: 'empty' }
    }
    const parsed = parseNumberDraftInput(raw)
    return parsed.ok ? { kind: 'value', value: parsed.value } : { kind: 'error', code: parsed.code }
  }

  if (kind === 'boolean') {
    if (raw === '') {
      return { kind: 'empty' }
    }
    const checked = validateFieldValue('boolean', raw)
    return checked.ok
      ? { kind: 'value', value: checked.value }
      : { kind: 'error', code: checked.code }
  }

  if (kind === 'choice') {
    if (!Array.isArray(raw)) {
      return { kind: 'error', code: 'invalid-choice' }
    }
    const cleaned = raw.filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0
    )
    if (cleaned.length === 0) {
      return { kind: 'empty' }
    }
    const checked = validateFieldValue('choice', cleaned)
    return checked.ok
      ? { kind: 'value', value: checked.value }
      : { kind: 'error', code: checked.code }
  }

  if (typeof raw !== 'string') {
    return { kind: 'error', code: 'invalid-string' }
  }
  const spec = FIELD_KIND_SPECS[kind]
  if (raw.trim().length === 0) {
    return { kind: 'empty' }
  }
  const normalized = spec.alwaysEncrypted ? raw : raw.trim()
  const checked = validateFieldValue(kind, normalized)
  return checked.ok
    ? { kind: 'value', value: checked.value }
    : { kind: 'error', code: checked.code }
}

export function validateSingleFieldDraft(
  field: { readonly fieldId: string; readonly label: string; readonly kind: FieldKind },
  action: FieldDraftAction | undefined
): RecordFormError | null {
  if (!action || action.op === 'clear') {
    return null
  }
  const parsed = parseDraftRawValue(field.kind, action.raw)
  if (parsed.kind === 'error') {
    return {
      kind: 'field-validation',
      fieldId: field.fieldId,
      fieldLabel: field.label,
      code: parsed.code
    }
  }
  return null
}

function recordError(
  errors: Record<string, RecordFormError>,
  key: string,
  error: RecordFormError,
  order: string[]
): void {
  if (!Object.hasOwn(errors, key)) {
    order.push(key)
  }
  errors[key] = error
}

function emptyLocalErrorCode(kind: FieldKind): FieldValidationErrorCode {
  if (kind === 'number') return 'invalid-number'
  if (kind === 'boolean') return 'invalid-boolean'
  if (kind === 'choice') return 'invalid-choice'
  return 'invalid-string'
}

export type CompileRecordFormResult =
  | { readonly ok: true; readonly submission: CreateRecordSubmission | EditRecordSubmission }
  | {
      readonly ok: false
      readonly errors: Readonly<Record<string, RecordFormError>>
      readonly firstErrorKey: string
      readonly policyConflicts?: Readonly<Record<string, DraftPolicyConflict>>
    }

export function compileRecordFormSubmission(
  state: RecordFormState,
  schema: SchemaConfig,
  existingRecord?: ParsedRecord
): CompileRecordFormResult {
  const policyConflicts = detectDraftPolicyConflicts(state, schema, existingRecord)
  const conflictFieldIds = Object.keys(policyConflicts)
  if (conflictFieldIds.length > 0 && conflictFieldIds[0] !== undefined) {
    return {
      ok: false,
      errors: {},
      firstErrorKey: `field:${conflictFieldIds[0]}`,
      policyConflicts
    }
  }

  const errors: Record<string, RecordFormError> = {}
  const errorOrder: string[] = []
  const templateFields = resolveTemplateFields(schema, state.templateId)
  const templateFieldById = new Map(templateFields.map((field) => [field.fieldId, field]))

  if (state.mode === 'create') {
    const publicValues: Record<string, FieldValue> = {}
    const pendingEncryptFields: PendingEncryptFieldValue[] = []
    const encryptedFieldIds = new Set<string>()

    for (const field of templateFields) {
      const action = Object.hasOwn(state.fieldEdits, field.fieldId)
        ? state.fieldEdits[field.fieldId]
        : undefined
      if (!action || action.op === 'clear') {
        continue
      }
      const parsed = parseDraftRawValue(field.kind, action.raw)
      if (parsed.kind === 'error') {
        recordError(
          errors,
          `field:${field.fieldId}`,
          {
            kind: 'field-validation',
            fieldId: field.fieldId,
            fieldLabel: field.label,
            code: parsed.code
          },
          errorOrder
        )
        continue
      }
      if (parsed.kind === 'empty') {
        continue
      }
      const startedPolicy = Object.hasOwn(state.startedFieldPolicies, field.fieldId)
        ? state.startedFieldPolicies[field.fieldId]
        : undefined
      if (
        field.protection === 'encrypted' ||
        FIELD_KIND_SPECS[field.kind].alwaysEncrypted ||
        startedPolicy?.sensitiveAtStart === true
      ) {
        pendingEncryptFields.push({
          fieldId: field.fieldId,
          kind: field.kind,
          value: parsed.value
        })
        encryptedFieldIds.add(field.fieldId)
      } else {
        publicValues[field.fieldId] = parsed.value
      }
    }

    const missingRequired = validateRequiredFields(
      schema,
      state.templateId,
      publicValues,
      encryptedFieldIds
    )
    for (const item of missingRequired) {
      const key = `field:${item.fieldId}`
      if (!Object.hasOwn(errors, key)) {
        recordError(
          errors,
          key,
          { kind: 'required', fieldId: item.fieldId, fieldLabel: item.label },
          errorOrder
        )
      }
    }

    const publicLocalFields: LocalFieldEntry[] = []
    const pendingEncryptLocalFields: PendingEncryptLocalValue[] = []

    for (const draft of state.localDrafts) {
      const name = draft.name.trim()
      if (name.length === 0) {
        recordError(
          errors,
          `local-name:${draft.id}`,
          { kind: 'local-name-required', localId: draft.id },
          errorOrder
        )
      }
      const parsed = parseDraftRawValue(draft.kind, draft.raw)
      if (parsed.kind === 'error') {
        recordError(
          errors,
          `local:${draft.id}`,
          {
            kind: 'local-validation',
            localId: draft.id,
            fieldLabel: name || draft.id,
            code: parsed.code
          },
          errorOrder
        )
        continue
      }
      if (parsed.kind === 'empty') {
        recordError(
          errors,
          `local:${draft.id}`,
          {
            kind: 'local-validation',
            localId: draft.id,
            fieldLabel: name || draft.id,
            code: emptyLocalErrorCode(draft.kind)
          },
          errorOrder
        )
        continue
      }
      if (name.length === 0) {
        continue
      }
      if (draft.encrypt || FIELD_KIND_SPECS[draft.kind].alwaysEncrypted) {
        pendingEncryptLocalFields.push({
          id: draft.id,
          name,
          kind: draft.kind,
          value: parsed.value
        })
      } else {
        publicLocalFields.push({
          id: draft.id,
          name,
          kind: draft.kind,
          value: parsed.value
        })
      }
    }

    if (errorOrder.length > 0 && errorOrder[0] !== undefined) {
      return { ok: false, errors, firstErrorKey: errorOrder[0] }
    }

    return {
      ok: true,
      submission: {
        mode: 'create',
        templateId: state.templateId,
        publicValues,
        pendingEncryptFields,
        publicLocalFields,
        pendingEncryptLocalFields
      }
    }
  }

  // Edit mode: emit diffs only for explicitly edited fields & locals
  const publicFieldOps: Record<string, FieldEditOp> = {}
  const pendingEncryptFieldOps: PendingEncryptFieldValue[] = []

  for (const [fieldId, action] of Object.entries(state.fieldEdits)) {
    const fieldDef = Object.hasOwn(schema.fields, fieldId) ? schema.fields[fieldId] : undefined
    const tplField = templateFieldById.get(fieldId)
    const existingStored =
      existingRecord && Object.hasOwn(existingRecord.fields, fieldId)
        ? existingRecord.fields[fieldId]
        : undefined
    const label = tplField?.label ?? fieldDef?.name ?? fieldId

    if (action.op === 'clear') {
      if (existingStored && existingStored.state !== 'empty') {
        publicFieldOps[fieldId] = { op: 'clear' }
      }
      continue
    }

    if (!fieldDef) {
      continue
    }
    const spec = FIELD_KIND_SPECS[fieldDef.kind]
    const parsed = parseDraftRawValue(fieldDef.kind, action.raw)
    if (parsed.kind === 'error') {
      recordError(
        errors,
        `field:${fieldId}`,
        {
          kind: 'field-validation',
          fieldId,
          fieldLabel: label,
          code: parsed.code
        },
        errorOrder
      )
      continue
    }

    const startedPolicy = Object.hasOwn(state.startedFieldPolicies, fieldId)
      ? state.startedFieldPolicies[fieldId]
      : undefined
    const mustEncrypt =
      spec.alwaysEncrypted ||
      tplField?.protection === 'encrypted' ||
      existingStored?.state === 'encrypted' ||
      startedPolicy?.sensitiveAtStart === true

    if (parsed.kind === 'empty') {
      if (existingStored?.state === 'encrypted') {
        // An empty replacement input on an existing encrypted field never clears it.
        continue
      }
      if (existingStored && existingStored.state !== 'empty') {
        publicFieldOps[fieldId] = { op: 'clear' }
      }
      continue
    }

    if (mustEncrypt) {
      pendingEncryptFieldOps.push({
        fieldId,
        kind: fieldDef.kind,
        value: parsed.value
      })
    } else {
      publicFieldOps[fieldId] = { op: 'set', value: parsed.value }
    }
  }

  const publicLocalOps: LocalFieldEditOp[] = []
  const pendingEncryptLocalOps: PendingEncryptLocalValue[] = []
  const existingLocalById = new Map(
    (existingRecord?.localFields ?? []).map((entry) => [entry.id, entry])
  )

  for (const removedId of state.removedLocalIds) {
    if (existingLocalById.has(removedId)) {
      publicLocalOps.push({ op: 'remove', id: removedId })
    }
  }

  for (const draft of state.localDrafts) {
    if (!draft.isNew && !draft.touched) {
      continue
    }
    const name = draft.name.trim()
    if (name.length === 0) {
      recordError(
        errors,
        `local-name:${draft.id}`,
        { kind: 'local-name-required', localId: draft.id },
        errorOrder
      )
    }

    const existingLocal = existingLocalById.get(draft.id)
    const isEmptyString = typeof draft.raw === 'string' && draft.raw.length === 0
    if (draft.originalEncrypted && existingLocal?.encrypted !== undefined && isEmptyString) {
      if (name.length > 0 && name !== existingLocal.name) {
        publicLocalOps.push({
          op: 'upsert',
          entry: {
            id: draft.id,
            name,
            kind: existingLocal.kind,
            encrypted: existingLocal.encrypted
          }
        })
      }
      continue
    }

    const parsed = parseDraftRawValue(draft.kind, draft.raw)
    if (parsed.kind === 'error') {
      recordError(
        errors,
        `local:${draft.id}`,
        {
          kind: 'local-validation',
          localId: draft.id,
          fieldLabel: name || draft.id,
          code: parsed.code
        },
        errorOrder
      )
      continue
    }
    if (parsed.kind === 'empty') {
      recordError(
        errors,
        `local:${draft.id}`,
        {
          kind: 'local-validation',
          localId: draft.id,
          fieldLabel: name || draft.id,
          code: emptyLocalErrorCode(draft.kind)
        },
        errorOrder
      )
      continue
    }
    if (name.length === 0) {
      continue
    }

    const mustEncrypt =
      draft.encrypt || draft.originalEncrypted || FIELD_KIND_SPECS[draft.kind].alwaysEncrypted
    if (mustEncrypt) {
      pendingEncryptLocalOps.push({
        id: draft.id,
        name,
        kind: draft.kind,
        value: parsed.value
      })
    } else if (
      draft.isNew ||
      !existingLocal ||
      existingLocal.encrypted !== undefined ||
      name !== existingLocal.name ||
      draft.kind !== existingLocal.kind ||
      !fieldValuesMatch(parsed.value, existingLocal.value)
    ) {
      publicLocalOps.push({
        op: 'upsert',
        entry: {
          id: draft.id,
          name,
          kind: draft.kind,
          value: parsed.value
        }
      })
    }
  }

  if (errorOrder.length > 0 && errorOrder[0] !== undefined) {
    return { ok: false, errors, firstErrorKey: errorOrder[0] }
  }

  const hasChanges =
    Object.keys(publicFieldOps).length > 0 ||
    pendingEncryptFieldOps.length > 0 ||
    publicLocalOps.length > 0 ||
    pendingEncryptLocalOps.length > 0

  return {
    ok: true,
    submission: {
      mode: 'edit',
      hasChanges,
      publicFieldOps,
      pendingEncryptFieldOps,
      publicLocalOps,
      pendingEncryptLocalOps
    }
  }
}
