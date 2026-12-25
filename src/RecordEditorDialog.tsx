import { Eye, EyeOff, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { RefObject, SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useStore } from 'zustand'

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

import {
  formatDisplayDate,
  formatValidationError,
  formatWorkbenchActionError,
  getCurrentDisplayLanguage
} from './i18n'
import type { WorkbenchActionResult } from './i18n'
import { OPTION_COLOR_CHIP_CLASSES, OptionIconView } from './OptionIconView'
import {
  captureFieldPolicy,
  compileRecordFormSubmission,
  createInitialRecordFormState,
  detectDraftPolicyConflicts,
  fieldValueToDraftRaw,
  recordFormReducer,
  validateSingleFieldDraft
} from './record-form'
import type {
  CreateRecordSubmission,
  DraftPolicyConflictReason,
  EditRecordSubmission,
  FieldDraftRawValue,
  LocalFieldDraft,
  RecordFormError
} from './record-form'
import {
  FIELD_KIND_SPECS,
  buildRecordFormView,
  deriveRecordShortId,
  findMatchingOption,
  generateSchemaEntityId,
  resolveTemplateFields
} from './records'
import type {
  FieldKind,
  FieldValue,
  OptionDefinition,
  ParsedRecord,
  RecordFormView,
  RecordSnapshot,
  SchemaConfig
} from './records'

const POLICY_CONFLICT_KEYS = {
  'downgraded-to-public': 'recordEditor.policyConflictDowngraded',
  'tightened-to-encrypted': 'recordEditor.policyConflictTightened',
  'removed-from-template': 'recordEditor.policyConflictRemoved',
  'kind-changed': 'recordEditor.policyConflictKindChanged'
} as const satisfies Record<DraftPolicyConflictReason, string>

function omitMaskedLocalChoiceInputs(
  prev: Readonly<Record<string, string>>,
  drafts: readonly LocalFieldDraft[]
): Readonly<Record<string, string>> {
  if (Object.keys(prev).length === 0) return prev
  const next: Record<string, string> = { ...prev }
  let changed = false
  for (const draft of drafts) {
    if (
      (draft.encrypt || draft.originalEncrypted || FIELD_KIND_SPECS[draft.kind].alwaysEncrypted) &&
      Object.hasOwn(next, draft.id)
    ) {
      delete next[draft.id]
      changed = true
    }
  }
  return changed ? next : prev
}

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}
import type { CabinetStore } from './store'

const FIELD_KIND_ORDER: readonly FieldKind[] = [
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
]

const FIELD_KIND_KEYS = {
  text: 'fieldKinds.text',
  number: 'fieldKinds.number',
  url: 'fieldKinds.url',
  platform: 'fieldKinds.platform',
  email: 'fieldKinds.email',
  phone: 'fieldKinds.phone',
  choice: 'fieldKinds.choice',
  boolean: 'fieldKinds.boolean',
  date: 'fieldKinds.date',
  password: 'fieldKinds.password',
  totp: 'fieldKinds.totp'
} as const satisfies Record<FieldKind, string>

const SELECT_CLASS =
  'h-[38px] w-full min-w-0 rounded-cb-control border border-solid border-cb-control-edge bg-cb-surface px-3 text-[13.5px] text-cb-ink shadow-cb-input transition-colors outline-none hover:border-cb-control-edge-hover focus-visible:border-cb-accent disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20'

const DATE_TIMEZONE_OFFSETS: readonly string[] = [
  'Z',
  '+08:00',
  '+09:00',
  '+00:00',
  '-05:00',
  '-08:00'
]

function splitLeadingAreaCode(
  raw: string,
  codes: readonly string[]
): { readonly areaCode: string; readonly rest: string } {
  const trimmed = raw.trimStart()
  for (const code of codes) {
    if (trimmed === code) {
      return { areaCode: code, rest: '' }
    }
    if (trimmed.startsWith(`${code} `) || trimmed.startsWith(`${code}-`)) {
      return { areaCode: code, rest: trimmed.slice(code.length + 1) }
    }
  }
  return { areaCode: '', rest: raw }
}

function extractDateTimezone(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.endsWith('Z') || trimmed.endsWith('z')) return 'Z'
  const match = /([+-]\d{2}:\d{2})$/.exec(trimmed)
  return match?.[1] ?? ''
}

function applyDateTimezone(raw: string, tz: string): string {
  const stripped = raw
    .trim()
    .replace(/([+-]\d{2}:\d{2}|[Zz])$/, '')
    .trim()
  if (stripped.length === 0) return ''
  return tz.length > 0 ? `${stripped}${tz}` : stripped
}

export interface RecordEditorDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly requestCloseRef?: RefObject<(() => void) | null>
  readonly mode: 'create' | 'edit'
  readonly initialTemplateId: string
  readonly record?: ParsedRecord
  readonly snapshot?: RecordSnapshot
  readonly schema: SchemaConfig
  readonly store: CabinetStore
  readonly portalContainer?: HTMLElement | null
  readonly onCreateRecord: (
    submission: CreateRecordSubmission
  ) => Promise<WorkbenchActionResult<ParsedRecord>>
  readonly onUpdateRecord: (
    recordPath: string,
    snapshot: RecordSnapshot,
    submission: EditRecordSubmission
  ) => Promise<WorkbenchActionResult<ParsedRecord>>
  readonly onReloadLatest?: () => {
    readonly record: ParsedRecord
    readonly snapshot: RecordSnapshot
  } | null
}

function getListOptions(
  schema: SchemaConfig,
  listId: string | undefined
): readonly OptionDefinition[] {
  if (!listId || !Object.hasOwn(schema.lists, listId)) {
    return []
  }
  const list = schema.lists[listId]
  if (!list) return []
  const options: OptionDefinition[] = []
  for (const item of list.items) {
    const opt = Object.hasOwn(schema.options, item.id) ? schema.options[item.id] : undefined
    if (opt && item.enabled !== false) {
      options.push(opt)
    }
  }
  return options
}

function draftRawEqual(a: FieldDraftRawValue, b: FieldDraftRawValue): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => v === b[i])
  }
  return a === b
}

export function RecordEditorDialog({
  open,
  onOpenChange,
  requestCloseRef,
  mode,
  initialTemplateId,
  record,
  snapshot,
  schema,
  store,
  portalContainer,
  onCreateRecord,
  onUpdateRecord,
  onReloadLatest
}: RecordEditorDialogProps) {
  const { t, i18n } = useTranslation()
  const displayLanguage = getCurrentDisplayLanguage(i18n)
  const deviceAuthorized = useStore(store, (s) => s.deviceAuthorized)
  const iconAssetsById = useStore(store, (s) => s.iconAssetsById)

  const [state, dispatch] = useReducer(recordFormReducer, undefined, () =>
    createInitialRecordFormState(mode, initialTemplateId, record)
  )
  const [revealedInputs, setRevealedInputs] = useState<Readonly<Record<string, boolean>>>({})
  const [localChoiceInputs, setLocalChoiceInputs] = useState<Readonly<Record<string, string>>>({})
  const [submitError, setSubmitError] = useState<
    | {
        readonly kind: 'notice'
        readonly key:
          | 'recordEditor.noChangesNotice'
          | 'recordEditor.validationSummary'
          | 'recordEditor.policyConflictBanner'
      }
    | {
        readonly kind: 'action'
        readonly reason: Exclude<WorkbenchActionResult, { readonly ok: true }>['reason']
        readonly detail?: string
      }
    | null
  >(null)
  const [saving, setSaving] = useState(false)
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false)

  const controlRefs = useRef<Map<string, HTMLElement>>(new Map())
  const keepEditingRef = useRef<HTMLButtonElement | null>(null)
  const lastFocusedRef = useRef<HTMLElement | null>(null)
  const editSessionIdRef = useRef(0)
  const wasOpenRef = useRef(false)
  const lastRecordPathRef = useRef<string | undefined>(record?.path)

  const enabledTemplates = Object.entries(schema.templates).filter(([, tpl]) => tpl.enabled)
  const formView: RecordFormView = useMemo(
    () =>
      mode === 'edit' && record
        ? buildRecordFormView(schema, record)
        : {
            templateFields: resolveTemplateFields(schema, state.templateId).map((field) =>
              Object.assign({}, field, { status: 'empty' as const })
            ),
            removedFields: [],
            localFields: []
          },
    [mode, record, schema, state.templateId]
  )

  const draftPolicyConflicts = useMemo(
    () => detectDraftPolicyConflicts(state, schema, mode === 'edit' ? record : undefined),
    [state, schema, mode, record]
  )
  const hasPolicyConflicts = Object.keys(draftPolicyConflicts).length > 0

  const sensitiveFieldIds = useMemo(() => {
    const ids = new Set<string>()
    for (const field of formView.templateFields) {
      if (
        FIELD_KIND_SPECS[field.kind].alwaysEncrypted ||
        field.protection === 'encrypted' ||
        field.status === 'encrypted'
      ) {
        ids.add(field.fieldId)
      }
    }
    for (const removed of formView.removedFields) {
      if (
        removed.status === 'encrypted' ||
        (removed.kind && FIELD_KIND_SPECS[removed.kind].alwaysEncrypted)
      ) {
        ids.add(removed.fieldId)
      }
    }
    for (const [fieldId, policy] of Object.entries(state.startedFieldPolicies)) {
      if (policy.sensitiveAtStart) {
        ids.add(fieldId)
      }
    }
    return ids
  }, [formView, state.startedFieldPolicies])

  const sensitiveFieldIdsRef = useRef<ReadonlySet<string>>(sensitiveFieldIds)
  const localDraftsRef = useRef(state.localDrafts)

  useEffect(() => {
    sensitiveFieldIdsRef.current = sensitiveFieldIds
    localDraftsRef.current = state.localDrafts
  }, [sensitiveFieldIds, state.localDrafts])

  useEffect(() => {
    const opening = open && !wasOpenRef.current
    const recordChanged = open && mode === 'edit' && record?.path !== lastRecordPathRef.current
    if (opening || recordChanged) {
      editSessionIdRef.current += 1
      dispatch({
        type: 'reset',
        mode,
        templateId: initialTemplateId,
        ...(record ? { existingRecord: record } : {})
      })
      setRevealedInputs({})
      setLocalChoiceInputs({})
      setSubmitError(null)
      setSaving(false)
      setDiscardConfirmOpen(false)
    }
    if (!open && wasOpenRef.current) {
      editSessionIdRef.current += 1
      dispatch({ type: 'clear-sensitive-drafts', sensitiveFieldIds: sensitiveFieldIdsRef.current })
      setRevealedInputs({})
      setLocalChoiceInputs((prev) => omitMaskedLocalChoiceInputs(prev, localDraftsRef.current))
      setDiscardConfirmOpen(false)
    }
    wasOpenRef.current = open
    lastRecordPathRef.current = record?.path
  }, [open, mode, initialTemplateId, record])

  useEffect(() => {
    if (!open) return undefined
    return store.subscribe((next, prev) => {
      if (
        next.blurCounter !== prev.blurCounter ||
        next.directoryGeneration !== prev.directoryGeneration ||
        next.protectionEpoch !== prev.protectionEpoch ||
        next.status !== 'ready' ||
        !next.deviceAuthorized ||
        (prev.viewVerified && !next.viewVerified)
      ) {
        dispatch({
          type: 'clear-sensitive-drafts',
          sensitiveFieldIds: sensitiveFieldIdsRef.current
        })
        setRevealedInputs({})
        setLocalChoiceInputs((prevInputs) =>
          omitMaskedLocalChoiceInputs(prevInputs, localDraftsRef.current)
        )
      }
    })
  }, [open, store])

  const setControlRef = (key: string) => (el: HTMLElement | null) => {
    if (el) {
      controlRefs.current.set(key, el)
    } else {
      controlRefs.current.delete(key)
    }
  }

  const translateFormError = (error: RecordFormError): string => {
    if (error.kind === 'required') {
      return formatValidationError(t, { kind: 'required', fieldLabel: error.fieldLabel })
    }
    if (error.kind === 'local-name-required') {
      return t('recordEditor.localNameRequired')
    }
    return formatValidationError(t, {
      kind: 'field-validation',
      fieldLabel: error.fieldLabel,
      code: error.code
    })
  }

  const getPolicyForField = (fieldId: string) =>
    captureFieldPolicy(schema, state.templateId, fieldId, mode === 'edit' ? record : undefined)

  const dispatchSetField = (
    fieldId: string,
    raw: FieldDraftRawValue,
    isEncryptedExisting?: boolean
  ) => {
    dispatch({
      type: 'set-field',
      fieldId,
      raw,
      ...(isEncryptedExisting !== undefined ? { isEncryptedExisting } : {}),
      policy: getPolicyForField(fieldId)
    })
    setSubmitError(null)
  }

  const renderPolicyConflictAlert = (fieldId: string) => {
    const conflict = Object.hasOwn(draftPolicyConflicts, fieldId)
      ? draftPolicyConflicts[fieldId]
      : undefined
    if (!conflict) return null
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3 py-2 text-[12px] text-cb-danger"
      >
        <span>{t(POLICY_CONFLICT_KEYS[conflict.reason])}</span>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => {
            dispatch({ type: 'revert-field', fieldId })
            setRevealedInputs((prev) => {
              if (!Object.hasOwn(prev, fieldId)) return prev
              const next = { ...prev }
              delete next[fieldId]
              return next
            })
            setSubmitError(null)
          }}
        >
          <RotateCcw data-icon="inline-start" aria-hidden="true" />
          {t('recordEditor.discardFieldDraft')}
        </Button>
      </div>
    )
  }

  const getFieldDraftRaw = (
    fieldId: string,
    kind: FieldKind,
    existingValue: FieldValue | undefined
  ): FieldDraftRawValue => {
    const edit = Object.hasOwn(state.fieldEdits, fieldId) ? state.fieldEdits[fieldId] : undefined
    if (edit?.op === 'clear') {
      return kind === 'choice' ? [] : ''
    }
    if (edit?.op === 'set') {
      return edit.raw
    }
    return fieldValueToDraftRaw(kind, existingValue)
  }

  const renderFieldInput = (params: {
    readonly fieldId: string
    readonly label: string
    readonly kind: FieldKind
    readonly isSensitive: boolean
    readonly isExistingEncrypted: boolean
    readonly isPendingEncryption: boolean
    readonly multiline: boolean
    readonly multiple: boolean
    readonly allowCustom: boolean
    readonly ui: 'chips' | 'select'
    readonly includeTime?: boolean
    readonly includeTimezone?: boolean
    readonly listId?: string
    readonly existingValue?: FieldValue
  }) => {
    const {
      fieldId,
      label,
      kind,
      isSensitive,
      isExistingEncrypted,
      isPendingEncryption,
      multiline,
      multiple,
      allowCustom,
      ui,
      includeTime,
      includeTimezone,
      listId,
      existingValue
    } = params
    const edit = Object.hasOwn(state.fieldEdits, fieldId) ? state.fieldEdits[fieldId] : undefined
    const isCleared = edit?.op === 'clear'
    const errorKey = `field:${fieldId}`
    const fieldError = Object.hasOwn(state.errors, errorKey) ? state.errors[errorKey] : undefined
    const errorId = `cb-err-${fieldId}`
    const inputId = `cb-field-${fieldId}`
    const rawValue = isExistingEncrypted
      ? edit?.op === 'set'
        ? edit.raw
        : ''
      : getFieldDraftRaw(fieldId, kind, existingValue)
    const isRevealed = revealedInputs[fieldId] === true
    const hasSavedValue = isExistingEncrypted || existingValue !== undefined

    const handleBlurValidate = () => {
      if (isSensitive) return
      const err = validateSingleFieldDraft({ fieldId, label, kind }, edit)
      dispatch({ type: 'set-field-error', key: errorKey, error: err })
    }

    if (isCleared) {
      return (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-cb-control border border-solid border-cb-warn/30 bg-cb-warn-bg px-3 py-2 text-[12.5px] text-cb-warn">
          <span>{t('recordEditor.willClearNotice')}</span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => dispatch({ type: 'revert-field', fieldId })}
          >
            <RotateCcw data-icon="inline-start" aria-hidden="true" />
            {t('actions.undoClear')}
          </Button>
        </div>
      )
    }

    if (kind === 'boolean') {
      const boolValue = rawValue === true ? 'true' : rawValue === false ? 'false' : ''
      return (
        <div className="flex flex-col gap-1.5">
          <select
            ref={setControlRef(errorKey)}
            id={inputId}
            className={SELECT_CLASS}
            value={boolValue}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? errorId : undefined}
            onChange={(evt) => {
              const val = evt.currentTarget.value
              if (val === '' && isExistingEncrypted) {
                dispatch({ type: 'revert-field', fieldId })
                setSubmitError(null)
                return
              }
              const next: FieldDraftRawValue = val === 'true' ? true : val === 'false' ? false : ''
              dispatchSetField(fieldId, next, isExistingEncrypted)
            }}
          >
            <option value="">
              {isExistingEncrypted
                ? t('recordEditor.encryptedBooleanKeepOption')
                : t('recordEditor.booleanUnset')}
            </option>
            <option value="true">{t('recordEditor.booleanYes')}</option>
            <option value="false">{t('recordEditor.booleanNo')}</option>
          </select>
          {isPendingEncryption ? (
            <p className="text-[12px] text-cb-warn">{t('recordEditor.encryptedPendingHint')}</p>
          ) : isExistingEncrypted ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] text-cb-label">{t('recordEditor.encryptedExistingHint')}</p>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => dispatch({ type: 'clear-field', fieldId })}
              >
                {t('actions.clearValue')}
              </Button>
            </div>
          ) : null}
        </div>
      )
    }

    if (kind === 'choice') {
      const options = getListOptions(schema, listId)
      const baseline: readonly string[] =
        !isExistingEncrypted && isStringList(existingValue) ? existingValue : []
      const selected: readonly string[] = isStringList(rawValue) ? rawValue : []
      const optionValues = new Set(options.map((opt) => opt.value))
      const historicalItems = selected.filter((val) => !optionValues.has(val))
      const useChips = ui === 'chips' || options.length <= 6
      const customDraft = state.customChoiceDrafts[fieldId] ?? ''
      const hasFieldConflict = Object.hasOwn(draftPolicyConflicts, fieldId)

      const addCustomOption = () => {
        if (hasFieldConflict) return
        const trimmed = customDraft.trim()
        if (!trimmed) return
        const next = multiple
          ? selected.includes(trimmed)
            ? selected
            : [...selected, trimmed]
          : [trimmed]
        dispatchSetField(fieldId, next, isExistingEncrypted)
        dispatch({ type: 'set-custom-choice-draft', fieldId, value: '' })
      }

      const handleToggleChoice = (value: string) => {
        dispatch({
          type: 'toggle-choice',
          fieldId,
          value,
          multiple,
          baseline,
          policy: getPolicyForField(fieldId)
        })
        setSubmitError(null)
      }

      return (
        <div className="flex flex-col gap-2">
          {options.length === 0 && historicalItems.length === 0 ? (
            <p className="text-[12.5px] text-cb-label">{t('recordEditor.choiceEmptyHint')}</p>
          ) : useChips ? (
            <ToggleGroup multiple={multiple} value={[...selected]}>
              {options.map((opt) => (
                <ToggleGroupItem
                  key={opt.value}
                  value={opt.value}
                  className={opt.color ? OPTION_COLOR_CHIP_CLASSES[opt.color] : undefined}
                  onClick={() => handleToggleChoice(opt.value)}
                >
                  {opt.icon ? (
                    <OptionIconView
                      icon={opt.icon}
                      iconAssetsById={iconAssetsById}
                      fallbackText={opt.value}
                      className="size-4"
                    />
                  ) : null}
                  {opt.value}
                </ToggleGroupItem>
              ))}
              {historicalItems.map((val) => (
                <ToggleGroupItem
                  key={`hist-${val}`}
                  value={val}
                  onClick={() => handleToggleChoice(val)}
                >
                  {val}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ) : (
            <select
              ref={setControlRef(errorKey)}
              id={inputId}
              className={SELECT_CLASS}
              multiple={multiple}
              value={multiple ? [...selected] : (selected[0] ?? '')}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? errorId : undefined}
              onChange={(evt) => {
                if (multiple) {
                  const chosen = [...evt.currentTarget.selectedOptions].map((o) => o.value)
                  dispatchSetField(fieldId, chosen, isExistingEncrypted)
                } else {
                  const val = evt.currentTarget.value
                  dispatchSetField(fieldId, val ? [val] : [], isExistingEncrypted)
                }
              }}
            >
              {!multiple ? <option value="">{t('common.none')}</option> : null}
              {options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.value}
                </option>
              ))}
              {historicalItems.map((val) => (
                <option key={`hist-${val}`} value={val}>
                  {val}
                </option>
              ))}
            </select>
          )}
          {allowCustom ? (
            <div className="flex items-center gap-2">
              <Input
                type={isSensitive ? 'password' : 'text'}
                data-masked={isSensitive ? 'true' : undefined}
                autoComplete="off"
                spellCheck={!isSensitive}
                onCopy={isSensitive ? (evt) => evt.preventDefault() : undefined}
                onCut={isSensitive ? (evt) => evt.preventDefault() : undefined}
                value={customDraft}
                placeholder={t('recordEditor.customOptionPlaceholder')}
                onChange={(evt) => {
                  const nextValue = evt.currentTarget.value
                  dispatch({
                    type: 'set-custom-choice-draft',
                    fieldId,
                    value: nextValue,
                    policy: getPolicyForField(fieldId)
                  })
                  setSubmitError(null)
                }}
                onKeyDown={(evt) => {
                  if (evt.key === 'Enter' && !evt.nativeEvent.isComposing) {
                    evt.preventDefault()
                    addCustomOption()
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={hasFieldConflict}
                onClick={addCustomOption}
              >
                {t('recordEditor.addOptionButton')}
              </Button>
            </div>
          ) : null}
          {isPendingEncryption ? (
            <p className="text-[12px] text-cb-warn">{t('recordEditor.encryptedPendingHint')}</p>
          ) : isExistingEncrypted ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] text-cb-label">
                {t('recordEditor.encryptedChoiceKeepHint')}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => dispatch({ type: 'clear-field', fieldId })}
              >
                {t('actions.clearValue')}
              </Button>
            </div>
          ) : hasSavedValue && selected.length > 0 ? (
            <div>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => dispatch({ type: 'clear-field', fieldId })}
              >
                {t('actions.clearValue')}
              </Button>
            </div>
          ) : null}
        </div>
      )
    }

    if (isSensitive) {
      const placeholder = isExistingEncrypted
        ? t('recordEditor.encryptedKeepPlaceholder')
        : undefined
      const blockWhileMasked = (evt: SyntheticEvent<HTMLElement>) => {
        if (!isRevealed) {
          evt.preventDefault()
        }
      }
      return (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-start gap-2">
            {multiline ? (
              <Textarea
                ref={setControlRef(errorKey)}
                id={inputId}
                data-masked={isRevealed ? 'false' : 'true'}
                spellCheck={false}
                autoComplete="off"
                className={cn(!isRevealed && 'cb-secret-masked', 'flex-1')}
                value={typeof rawValue === 'string' ? rawValue : ''}
                placeholder={placeholder}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? errorId : undefined}
                onCopy={blockWhileMasked}
                onCut={blockWhileMasked}
                onChange={(evt) => {
                  dispatchSetField(fieldId, evt.currentTarget.value, isExistingEncrypted)
                }}
              />
            ) : (
              <Input
                ref={setControlRef(errorKey)}
                id={inputId}
                type={isRevealed ? 'text' : 'password'}
                data-masked={isRevealed ? 'false' : 'true'}
                spellCheck={false}
                autoComplete="off"
                className="flex-1"
                value={typeof rawValue === 'string' ? rawValue : ''}
                placeholder={placeholder}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? errorId : undefined}
                onCopy={blockWhileMasked}
                onCut={blockWhileMasked}
                onChange={(evt) => {
                  dispatchSetField(fieldId, evt.currentTarget.value, isExistingEncrypted)
                }}
              />
            )}
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-pressed={isRevealed}
              aria-label={
                isRevealed
                  ? t('recordEditor.hideValueAria', { field: label })
                  : t('recordEditor.showValueAria', { field: label })
              }
              onClick={() => setRevealedInputs((prev) => ({ ...prev, [fieldId]: !prev[fieldId] }))}
            >
              {isRevealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </Button>
          </div>
          {isPendingEncryption ? (
            <p className="text-[12px] text-cb-warn">{t('recordEditor.encryptedPendingHint')}</p>
          ) : isExistingEncrypted ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] text-cb-label">{t('recordEditor.encryptedExistingHint')}</p>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => dispatch({ type: 'clear-field', fieldId })}
              >
                {t('actions.clearValue')}
              </Button>
            </div>
          ) : null}
        </div>
      )
    }

    if (kind === 'platform') {
      const options = getListOptions(schema, listId)
      const strVal = typeof rawValue === 'string' ? rawValue : ''
      const inList = options.some((opt) => opt.value === strVal)
      const matchedOpt = findMatchingOption(schema, listId, strVal)
      return (
        <div className="flex flex-col gap-2">
          {options.length > 0 ? (
            <div className="flex items-center gap-2">
              {strVal.trim().length > 0 ? (
                <OptionIconView
                  icon={matchedOpt?.icon}
                  iconAssetsById={iconAssetsById}
                  fallbackText={strVal}
                />
              ) : null}
              <select
                ref={setControlRef(errorKey)}
                id={inputId}
                className={cn(SELECT_CLASS, 'flex-1')}
                value={inList ? strVal : ''}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? errorId : undefined}
                onChange={(evt) => {
                  dispatchSetField(fieldId, evt.currentTarget.value)
                }}
              >
                <option value="">{t('recordEditor.platformSelectPlaceholder')}</option>
                {options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {allowCustom || options.length === 0 ? (
            <Input
              ref={options.length === 0 ? setControlRef(errorKey) : undefined}
              id={options.length === 0 ? inputId : undefined}
              value={strVal}
              placeholder={t('recordEditor.platformCustomPlaceholder')}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? errorId : undefined}
              onChange={(evt) => {
                dispatchSetField(fieldId, evt.currentTarget.value)
              }}
              onBlur={handleBlurValidate}
            />
          ) : null}
        </div>
      )
    }

    if (kind === 'number') {
      const strVal = typeof rawValue === 'string' ? rawValue : ''
      return (
        <Input
          ref={setControlRef(errorKey)}
          id={inputId}
          type="text"
          inputMode="decimal"
          value={strVal}
          placeholder={t('recordEditor.numberPlaceholder')}
          aria-invalid={fieldError ? true : undefined}
          aria-describedby={fieldError ? errorId : undefined}
          onChange={(evt) => {
            dispatchSetField(fieldId, evt.currentTarget.value)
          }}
          onBlur={handleBlurValidate}
        />
      )
    }

    if (kind === 'date') {
      const strVal = typeof rawValue === 'string' ? rawValue : ''
      const formatted = strVal.trim().length > 0 ? formatDisplayDate(strVal, displayLanguage) : ''
      const currentTz = extractDateTimezone(strVal)
      return (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              ref={setControlRef(errorKey)}
              id={inputId}
              type="text"
              className="min-w-[180px] flex-1"
              value={strVal}
              placeholder={includeTime ? 'YYYY-MM-DD HH:mm' : t('recordEditor.datePlaceholder')}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? errorId : undefined}
              onChange={(evt) => {
                dispatchSetField(fieldId, evt.currentTarget.value)
              }}
              onBlur={handleBlurValidate}
            />
            {includeTimezone ? (
              <select
                aria-label={t('date.timezoneLabel')}
                className={cn(SELECT_CLASS, 'w-[140px]')}
                value={currentTz}
                onChange={(evt) => {
                  const nextTz = evt.currentTarget.value
                  if (strVal.trim().length === 0) return
                  dispatchSetField(fieldId, applyDateTimezone(strVal, nextTz))
                }}
              >
                <option value="">{t('date.timezoneNone')}</option>
                {DATE_TIMEZONE_OFFSETS.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz === 'Z' ? 'UTC' : tz}
                  </option>
                ))}
                {currentTz && !DATE_TIMEZONE_OFFSETS.includes(currentTz) ? (
                  <option value={currentTz}>{currentTz}</option>
                ) : null}
              </select>
            ) : null}
          </div>
          {includeTime ? (
            <span className="text-[11.5px] text-cb-faint">{t('date.timeHint')}</span>
          ) : null}
          {formatted && formatted !== strVal ? (
            <span className="text-[11.5px] text-cb-label">
              {t('recordEditor.datePreview', { value: formatted })}
            </span>
          ) : null}
        </div>
      )
    }

    if (kind === 'phone') {
      const strVal = typeof rawValue === 'string' ? rawValue : ''
      const options = getListOptions(schema, listId)
      const areaCodes = options.map((opt) => opt.value)
      const split = splitLeadingAreaCode(strVal, areaCodes)
      return (
        <div className="flex flex-wrap items-center gap-2">
          {areaCodes.length > 0 ? (
            <select
              aria-label={t('phone.areaCodeLabel')}
              className={cn(SELECT_CLASS, 'w-[130px]')}
              value={split.areaCode}
              onChange={(evt) => {
                const chosen = evt.currentTarget.value
                const base = split.areaCode ? split.rest : strVal.trimStart()
                const next = chosen ? (base.length > 0 ? `${chosen} ${base}` : chosen) : base
                dispatchSetField(fieldId, next)
              }}
            >
              <option value="">{t('phone.areaCodeNone')}</option>
              {areaCodes.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          ) : null}
          <Input
            ref={setControlRef(errorKey)}
            id={inputId}
            type="tel"
            className="min-w-[180px] flex-1"
            value={strVal}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? errorId : undefined}
            onChange={(evt) => {
              dispatchSetField(fieldId, evt.currentTarget.value)
            }}
            onBlur={handleBlurValidate}
          />
        </div>
      )
    }

    const strVal = typeof rawValue === 'string' ? rawValue : ''
    if (multiline) {
      return (
        <Textarea
          ref={setControlRef(errorKey)}
          id={inputId}
          value={strVal}
          aria-invalid={fieldError ? true : undefined}
          aria-describedby={fieldError ? errorId : undefined}
          onChange={(evt) => {
            dispatchSetField(fieldId, evt.currentTarget.value)
          }}
          onBlur={handleBlurValidate}
        />
      )
    }
    return (
      <Input
        ref={setControlRef(errorKey)}
        id={inputId}
        type={kind === 'email' ? 'email' : kind === 'url' ? 'url' : 'text'}
        value={strVal}
        aria-invalid={fieldError ? true : undefined}
        aria-describedby={fieldError ? errorId : undefined}
        onChange={(evt) => {
          dispatchSetField(fieldId, evt.currentTarget.value)
        }}
        onBlur={handleBlurValidate}
      />
    )
  }

  const handleAddLocalField = () => {
    const existingIds = new Set(state.localDrafts.map((d) => d.id))
    const id = generateSchemaEntityId('x', existingIds)
    dispatch({ type: 'add-local', id, kind: 'text' })
    setSubmitError(null)
  }

  const isDirty = useMemo(() => {
    if (mode === 'create' && state.templateId !== initialTemplateId) return true
    if (state.removedLocalIds.length > 0) return true
    for (const [fieldId, edit] of Object.entries(state.fieldEdits)) {
      const existingStored =
        mode === 'edit' && record && Object.hasOwn(record.fields, fieldId)
          ? record.fields[fieldId]
          : undefined
      const fieldDef = Object.hasOwn(schema.fields, fieldId) ? schema.fields[fieldId] : undefined
      const isExistingEnc = existingStored?.state === 'encrypted'
      if (edit.op === 'clear') {
        if (existingStored && existingStored.state !== 'empty') return true
        continue
      }
      if (isExistingEnc) {
        if (typeof edit.raw === 'string' && edit.raw.length > 0) return true
        if (typeof edit.raw === 'boolean') return true
        if (Array.isArray(edit.raw) && edit.raw.length > 0) return true
        continue
      }
      const baseline = fieldDef ? fieldValueToDraftRaw(fieldDef.kind, existingStored?.value) : ''
      if (!draftRawEqual(edit.raw, baseline)) return true
    }
    if (Object.values(state.customChoiceDrafts).some((val) => val.length > 0)) return true
    const existingLocalById = new Map(
      (mode === 'edit' && record ? record.localFields : []).map((l) => [l.id, l])
    )
    for (const draft of state.localDrafts) {
      if (draft.isNew) return true
      if (draft.encrypt !== draft.originalEncrypted) return true
      const orig = existingLocalById.get(draft.id)
      if (!orig) return true
      const origRaw =
        orig.encrypted !== undefined ? '' : fieldValueToDraftRaw(orig.kind, orig.value)
      if (
        draft.name !== orig.name ||
        draft.kind !== orig.kind ||
        !draftRawEqual(draft.raw, origRaw)
      ) {
        return true
      }
    }
    return false
  }, [mode, state, initialTemplateId, record, schema.fields])

  const requestClose = () => {
    if (saving) return
    if (discardConfirmOpen) {
      setDiscardConfirmOpen(false)
      return
    }
    if (isDirty) {
      const doc = portalContainer?.ownerDocument ?? document
      lastFocusedRef.current = doc.activeElement instanceof HTMLElement ? doc.activeElement : null
      setDiscardConfirmOpen(true)
      return
    }
    onOpenChange(false)
  }

  useEffect(() => {
    if (!requestCloseRef) return undefined
    requestCloseRef.current = requestClose
    return () => {
      if (requestCloseRef.current === requestClose) {
        requestCloseRef.current = null
      }
    }
  })

  const handleSubmit = async (evt: SyntheticEvent<HTMLFormElement>) => {
    evt.preventDefault()
    if (saving) return

    const compiled = compileRecordFormSubmission(state, schema, record)
    if (!compiled.ok) {
      dispatch({ type: 'set-errors', errors: compiled.errors })
      setSubmitError({
        kind: 'notice',
        key:
          compiled.policyConflicts && Object.keys(compiled.policyConflicts).length > 0
            ? 'recordEditor.policyConflictBanner'
            : 'recordEditor.validationSummary'
      })
      queueMicrotask(() => {
        controlRefs.current.get(compiled.firstErrorKey)?.focus()
      })
      return
    }

    if (compiled.submission.mode === 'edit' && !compiled.submission.hasChanges) {
      onOpenChange(false)
      return
    }

    const sessionId = editSessionIdRef.current
    setSaving(true)
    setSubmitError(null)
    try {
      const result =
        compiled.submission.mode === 'create'
          ? await onCreateRecord(compiled.submission)
          : record && snapshot
            ? await onUpdateRecord(record.path, snapshot, compiled.submission)
            : { ok: false as const, reason: 'not-found' as const }

      if (editSessionIdRef.current !== sessionId) return
      if (!result.ok) {
        setSubmitError({
          kind: 'action',
          reason: result.reason,
          ...(result.detail ? { detail: result.detail } : {})
        })
        return
      }
      onOpenChange(false)
    } catch (err) {
      if (editSessionIdRef.current !== sessionId) return
      setSubmitError({
        kind: 'action',
        reason: 'persist-failed',
        ...(err instanceof Error && err.message ? { detail: err.message } : {})
      })
    } finally {
      if (editSessionIdRef.current === sessionId) {
        setSaving(false)
      }
    }
  }

  const activeTemplateName = Object.hasOwn(schema.templates, state.templateId)
    ? (schema.templates[state.templateId]?.name ?? state.templateId)
    : state.templateId

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            requestClose()
          } else {
            onOpenChange(true)
          }
        }}
      >
        <DialogContent
          container={portalContainer}
          closeLabel={t('actions.close')}
          maxWidthClassName="max-w-[680px]"
        >
          <DialogHeader>
            <DialogTitle>
              {mode === 'edit' && record
                ? t('recordEditor.editTitle', { id: deriveRecordShortId(record) })
                : t('recordEditor.createTitle')}
            </DialogTitle>
            <DialogDescription>
              {mode === 'edit'
                ? t('recordEditor.editDescription')
                : t('recordEditor.createDescription')}
            </DialogDescription>
          </DialogHeader>

          <form
            className="flex min-h-0 flex-1 flex-col"
            noValidate
            onSubmit={(evt) => void handleSubmit(evt)}
          >
            <DialogBody className="flex flex-col gap-5">
              {submitError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3.5 py-2.5 text-[13px] text-cb-danger"
                >
                  <span>
                    {submitError.kind === 'notice'
                      ? t(submitError.key)
                      : formatWorkbenchActionError(t, submitError.reason, submitError.detail)}
                  </span>
                  {mode === 'edit' &&
                  submitError.kind === 'action' &&
                  (submitError.reason === 'stale' || submitError.reason === 'conflict') &&
                  onReloadLatest ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        const latest = onReloadLatest()
                        if (latest) {
                          editSessionIdRef.current += 1
                          setSaving(false)
                          dispatch({
                            type: 'reset',
                            mode: 'edit',
                            templateId: latest.record.templateId,
                            existingRecord: latest.record
                          })
                          setRevealedInputs({})
                          setLocalChoiceInputs({})
                          setSubmitError(null)
                        }
                      }}
                    >
                      <RotateCcw data-icon="inline-start" aria-hidden="true" />
                      {t('recordEditor.reloadLatest')}
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {hasPolicyConflicts ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3.5 py-2.5 text-[13px] text-cb-danger"
                >
                  <span>{t('recordEditor.policyConflictBanner')}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      editSessionIdRef.current += 1
                      setSaving(false)
                      dispatch({
                        type: 'reset',
                        mode,
                        templateId: initialTemplateId,
                        ...(record ? { existingRecord: record } : {})
                      })
                      setRevealedInputs({})
                      setLocalChoiceInputs({})
                      setSubmitError(null)
                    }}
                  >
                    <RotateCcw data-icon="inline-start" aria-hidden="true" />
                    {t('recordEditor.reloadRecord')}
                  </Button>
                </div>
              ) : null}

              {!deviceAuthorized && sensitiveFieldIds.size > 0 ? (
                <p className="rounded-cb-control border border-solid border-cb-warn/30 bg-cb-warn-bg px-3.5 py-2 text-[12.5px] text-cb-warn">
                  {t('recordEditor.unauthorizedEncryptedHint')}
                </p>
              ) : null}

              {mode === 'create' && enabledTemplates.length > 1 ? (
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="cb-record-template"
                    className="text-[12.5px] font-cb-body text-cb-ink"
                  >
                    {t('recordEditor.templateSelectLabel')}
                  </label>
                  <select
                    id="cb-record-template"
                    className={SELECT_CLASS}
                    value={state.templateId}
                    onChange={(evt) => {
                      const nextTemplateId = evt.currentTarget.value
                      editSessionIdRef.current += 1
                      setSaving(false)
                      dispatch({
                        type: 'reset',
                        mode: 'create',
                        templateId: nextTemplateId
                      })
                      setRevealedInputs({})
                      setLocalChoiceInputs({})
                      setSubmitError(null)
                    }}
                  >
                    {enabledTemplates.map(([id, tpl]) => (
                      <option key={id} value={id}>
                        {tpl.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <p className="text-[12.5px] font-cb-body text-cb-label">
                  {t('recordEditor.templateLockedLabel', { name: activeTemplateName })}
                </p>
              )}

              {/* Template fields */}
              <fieldset disabled={saving} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
                {formView.templateFields.map((field) => {
                  const errorKey = `field:${field.fieldId}`
                  const fieldError = Object.hasOwn(state.errors, errorKey)
                    ? state.errors[errorKey]
                    : undefined
                  const startedPolicy = Object.hasOwn(state.startedFieldPolicies, field.fieldId)
                    ? state.startedFieldPolicies[field.fieldId]
                    : undefined
                  const isCurrentlySensitive =
                    FIELD_KIND_SPECS[field.kind].alwaysEncrypted ||
                    field.protection === 'encrypted' ||
                    field.status === 'encrypted'
                  const effectiveSensitive =
                    isCurrentlySensitive || startedPolicy?.sensitiveAtStart === true
                  const isExistingEncrypted = mode === 'edit' && field.status === 'encrypted'
                  const isPendingEncryption =
                    mode === 'edit' && field.status === 'pending-encryption'

                  return (
                    <div key={field.fieldId} className="flex flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <label
                          htmlFor={`cb-field-${field.fieldId}`}
                          className="text-[13px] font-cb-body text-cb-ink"
                        >
                          {field.label}
                          {field.required ? (
                            <span className="ml-1 text-cb-danger" aria-hidden="true">
                              *
                            </span>
                          ) : null}
                        </label>
                        {field.required ? (
                          <Badge variant="neutral" className="h-[20px] px-2 text-[11px]">
                            {t('recordEditor.requiredBadge')}
                          </Badge>
                        ) : null}
                        {isPendingEncryption ? (
                          <Badge variant="warn" className="h-[20px] px-2 text-[11px]">
                            {t('workbench.records.pendingEncryptionBadge')}
                          </Badge>
                        ) : isExistingEncrypted ? (
                          <Badge variant="soft" className="h-[20px] px-2 text-[11px]">
                            {t('workbench.records.encryptedBadge')}
                          </Badge>
                        ) : null}
                      </div>
                      {field.description ? (
                        <p className="text-[12px] text-cb-label">{field.description}</p>
                      ) : null}
                      {renderFieldInput({
                        fieldId: field.fieldId,
                        label: field.label,
                        kind: field.kind,
                        isSensitive: effectiveSensitive,
                        isExistingEncrypted,
                        isPendingEncryption,
                        multiline: field.multiline,
                        multiple: field.multiple,
                        allowCustom: field.allowCustom,
                        ui: field.ui === 'select' ? 'select' : 'chips',
                        includeTime: field.includeTime,
                        includeTimezone: field.includeTimezone,
                        ...(field.listId ? { listId: field.listId } : {}),
                        ...(mode === 'edit' && field.value !== undefined
                          ? { existingValue: field.value }
                          : {})
                      })}
                      {renderPolicyConflictAlert(field.fieldId)}
                      {fieldError ? (
                        <p
                          id={`cb-err-${field.fieldId}`}
                          role="alert"
                          className="text-[12px] text-cb-danger"
                        >
                          {translateFormError(fieldError)}
                        </p>
                      ) : null}
                    </div>
                  )
                })}
              </fieldset>

              {/* Extra fields: removed historical fields + local fields */}
              <fieldset
                disabled={saving}
                className="m-0 flex min-w-0 flex-col gap-3 border-0 border-t border-solid border-cb-line px-0 pt-4 pb-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13.5px] font-cb-heading text-cb-ink">
                    {t('recordEditor.extraFieldsTitle')}
                  </h3>
                  <Button type="button" variant="outline" size="xs" onClick={handleAddLocalField}>
                    <Plus data-icon="inline-start" aria-hidden="true" />
                    {t('actions.addExtraField')}
                  </Button>
                </div>

                {mode === 'edit' && formView.removedFields.length > 0 ? (
                  <div className="flex flex-col gap-3 rounded-cb-card border border-solid border-cb-line bg-cb-subtle/60 p-3.5">
                    <div>
                      <h4 className="text-[12.5px] font-cb-heading text-cb-ink">
                        {t('recordEditor.removedFieldsTitle')}
                      </h4>
                      <p className="text-[12px] text-cb-label">
                        {t('recordEditor.removedFieldHint')}
                      </p>
                    </div>
                    {formView.removedFields.map((removed) => {
                      const label = removed.name ?? removed.fieldId
                      const kind = removed.kind ?? 'text'
                      const isExistingEncrypted = removed.status === 'encrypted'
                      const startedPolicy = Object.hasOwn(
                        state.startedFieldPolicies,
                        removed.fieldId
                      )
                        ? state.startedFieldPolicies[removed.fieldId]
                        : undefined
                      const effectiveSensitive =
                        isExistingEncrypted ||
                        FIELD_KIND_SPECS[kind].alwaysEncrypted ||
                        startedPolicy?.sensitiveAtStart === true
                      const errorKey = `field:${removed.fieldId}`
                      const fieldError = Object.hasOwn(state.errors, errorKey)
                        ? state.errors[errorKey]
                        : undefined
                      return (
                        <div key={removed.fieldId} className="flex flex-col gap-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <label
                              htmlFor={`cb-field-${removed.fieldId}`}
                              className="text-[12.5px] font-cb-body text-cb-ink"
                            >
                              {label}
                            </label>
                            <Badge variant="neutral" className="h-[20px] px-2 text-[11px]">
                              {t('workbench.records.removedFieldBadge')}
                            </Badge>
                          </div>
                          {renderFieldInput({
                            fieldId: removed.fieldId,
                            label,
                            kind,
                            isSensitive: effectiveSensitive,
                            isExistingEncrypted,
                            isPendingEncryption: false,
                            multiline: false,
                            multiple: true,
                            allowCustom: true,
                            ui: 'chips',
                            ...(removed.value !== undefined ? { existingValue: removed.value } : {})
                          })}
                          {renderPolicyConflictAlert(removed.fieldId)}
                          {fieldError ? (
                            <p
                              id={`cb-err-${removed.fieldId}`}
                              role="alert"
                              className="text-[12px] text-cb-danger"
                            >
                              {translateFormError(fieldError)}
                            </p>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                ) : null}

                {Object.keys(draftPolicyConflicts)
                  .filter(
                    (fieldId) =>
                      !formView.templateFields.some((f) => f.fieldId === fieldId) &&
                      !formView.removedFields.some((f) => f.fieldId === fieldId)
                  )
                  .map((fieldId) => (
                    <div key={`orphan-conflict-${fieldId}`} className="flex flex-col gap-1.5">
                      <div className="text-[12.5px] font-cb-body text-cb-ink">
                        {Object.hasOwn(schema.fields, fieldId)
                          ? (schema.fields[fieldId]?.name ?? fieldId)
                          : fieldId}
                      </div>
                      {renderPolicyConflictAlert(fieldId)}
                    </div>
                  ))}

                <div className="flex flex-col gap-2.5">
                  <h4 className="text-[12.5px] font-cb-heading text-cb-label">
                    {t('recordEditor.localFieldsTitle')}
                  </h4>
                  {state.localDrafts.length === 0 ? (
                    <p className="text-[12.5px] text-cb-label">
                      {t('recordEditor.localFieldsEmpty')}
                    </p>
                  ) : (
                    state.localDrafts.map((draft) => {
                      const nameErrKey = `local-name:${draft.id}`
                      const valErrKey = `local:${draft.id}`
                      const nameErr = Object.hasOwn(state.errors, nameErrKey)
                        ? state.errors[nameErrKey]
                        : undefined
                      const valErr = Object.hasOwn(state.errors, valErrKey)
                        ? state.errors[valErrKey]
                        : undefined
                      const alwaysEnc = FIELD_KIND_SPECS[draft.kind].alwaysEncrypted
                      const masked = draft.encrypt || draft.originalEncrypted || alwaysEnc
                      const revealed = revealedInputs[draft.id] === true

                      return (
                        <div
                          key={draft.id}
                          className="flex flex-col gap-2 rounded-cb-card border border-solid border-cb-line bg-cb-surface p-3"
                        >
                          <div className="grid gap-2 md:grid-cols-[1fr_140px_auto]">
                            <Input
                              ref={setControlRef(nameErrKey)}
                              value={draft.name}
                              aria-label={t('recordEditor.localNameLabel')}
                              placeholder={t('recordEditor.localNamePlaceholder')}
                              aria-invalid={nameErr ? true : undefined}
                              onChange={(evt) => {
                                dispatch({
                                  type: 'update-local',
                                  id: draft.id,
                                  patch: { name: evt.currentTarget.value }
                                })
                                setSubmitError(null)
                              }}
                            />
                            <select
                              aria-label={t('recordEditor.localKindLabel')}
                              className={SELECT_CLASS}
                              value={draft.kind}
                              disabled={draft.originalEncrypted}
                              onChange={(evt) => {
                                const nextKind = FIELD_KIND_ORDER.find(
                                  (kind) => kind === evt.currentTarget.value
                                )
                                if (nextKind) {
                                  dispatch({
                                    type: 'update-local',
                                    id: draft.id,
                                    patch: { kind: nextKind }
                                  })
                                  setSubmitError(null)
                                }
                              }}
                            >
                              {FIELD_KIND_ORDER.map((kind) => (
                                <option key={kind} value={kind}>
                                  {t(FIELD_KIND_KEYS[kind])}
                                </option>
                              ))}
                            </select>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={t('actions.remove')}
                              onClick={() => {
                                dispatch({ type: 'remove-local', id: draft.id })
                                setLocalChoiceInputs((prev) => {
                                  if (!Object.hasOwn(prev, draft.id)) return prev
                                  const next = { ...prev }
                                  delete next[draft.id]
                                  return next
                                })
                              }}
                            >
                              <Trash2 aria-hidden="true" />
                            </Button>
                          </div>
                          {nameErr ? (
                            <p role="alert" className="text-[12px] text-cb-danger">
                              {translateFormError(nameErr)}
                            </p>
                          ) : null}

                          <div className="flex items-center gap-2">
                            {draft.kind === 'boolean' ? (
                              <select
                                ref={setControlRef(valErrKey)}
                                aria-label={t('recordEditor.localValueLabel')}
                                className={SELECT_CLASS}
                                value={
                                  draft.raw === true ? 'true' : draft.raw === false ? 'false' : ''
                                }
                                onChange={(evt) => {
                                  const v = evt.currentTarget.value
                                  dispatch({
                                    type: 'update-local',
                                    id: draft.id,
                                    patch: { raw: v === 'true' ? true : v === 'false' ? false : '' }
                                  })
                                  setSubmitError(null)
                                }}
                              >
                                <option value="">
                                  {draft.originalEncrypted
                                    ? t('recordEditor.encryptedBooleanKeepOption')
                                    : t('recordEditor.booleanUnset')}
                                </option>
                                <option value="true">{t('recordEditor.booleanYes')}</option>
                                <option value="false">{t('recordEditor.booleanNo')}</option>
                              </select>
                            ) : draft.kind === 'choice' ? (
                              <Input
                                ref={setControlRef(valErrKey)}
                                type={masked && !revealed ? 'password' : 'text'}
                                data-masked={masked ? (revealed ? 'false' : 'true') : undefined}
                                spellCheck={false}
                                autoComplete="off"
                                aria-label={t('recordEditor.localValueLabel')}
                                value={
                                  Object.hasOwn(localChoiceInputs, draft.id)
                                    ? localChoiceInputs[draft.id]
                                    : Array.isArray(draft.raw)
                                      ? draft.raw.join(', ')
                                      : typeof draft.raw === 'string'
                                        ? draft.raw
                                        : ''
                                }
                                placeholder={
                                  draft.originalEncrypted
                                    ? t('recordEditor.localEncryptedKeepPlaceholder')
                                    : t('recordEditor.localChoicePlaceholder')
                                }
                                aria-invalid={valErr ? true : undefined}
                                onCopy={(evt) => {
                                  if (masked && !revealed) evt.preventDefault()
                                }}
                                onCut={(evt) => {
                                  if (masked && !revealed) evt.preventDefault()
                                }}
                                onChange={(evt) => {
                                  const text = evt.currentTarget.value
                                  setLocalChoiceInputs((prev) => ({ ...prev, [draft.id]: text }))
                                  const parsed = text
                                    .split(/[,，]+/)
                                    .map((item) => item.trim())
                                    .filter((item) => item.length > 0)
                                  const nextRaw: FieldDraftRawValue =
                                    draft.originalEncrypted && parsed.length === 0 ? '' : parsed
                                  dispatch({
                                    type: 'update-local',
                                    id: draft.id,
                                    patch: { raw: nextRaw }
                                  })
                                  setSubmitError(null)
                                }}
                              />
                            ) : (
                              <Input
                                ref={setControlRef(valErrKey)}
                                type={masked && !revealed ? 'password' : 'text'}
                                data-masked={masked ? (revealed ? 'false' : 'true') : undefined}
                                spellCheck={false}
                                autoComplete="off"
                                inputMode={
                                  draft.kind === 'number' && !masked ? 'decimal' : undefined
                                }
                                aria-label={t('recordEditor.localValueLabel')}
                                value={
                                  typeof draft.raw === 'string'
                                    ? draft.raw
                                    : Array.isArray(draft.raw)
                                      ? draft.raw.join(', ')
                                      : String(draft.raw)
                                }
                                placeholder={
                                  draft.originalEncrypted
                                    ? t('recordEditor.localEncryptedKeepPlaceholder')
                                    : undefined
                                }
                                aria-invalid={valErr ? true : undefined}
                                onCopy={(evt) => {
                                  if (masked && !revealed) evt.preventDefault()
                                }}
                                onCut={(evt) => {
                                  if (masked && !revealed) evt.preventDefault()
                                }}
                                onChange={(evt) => {
                                  dispatch({
                                    type: 'update-local',
                                    id: draft.id,
                                    patch: { raw: evt.currentTarget.value }
                                  })
                                  setSubmitError(null)
                                }}
                              />
                            )}
                            {masked && draft.kind !== 'boolean' ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                aria-pressed={revealed}
                                aria-label={
                                  revealed
                                    ? t('recordEditor.hideValueAria', {
                                        field: draft.name || draft.id
                                      })
                                    : t('recordEditor.showValueAria', {
                                        field: draft.name || draft.id
                                      })
                                }
                                onClick={() =>
                                  setRevealedInputs((prev) => ({
                                    ...prev,
                                    [draft.id]: !prev[draft.id]
                                  }))
                                }
                              >
                                {revealed ? (
                                  <EyeOff aria-hidden="true" />
                                ) : (
                                  <Eye aria-hidden="true" />
                                )}
                              </Button>
                            ) : null}
                          </div>
                          {valErr ? (
                            <p role="alert" className="text-[12px] text-cb-danger">
                              {translateFormError(valErr)}
                            </p>
                          ) : null}

                          {!alwaysEnc && !draft.originalEncrypted ? (
                            <label className="inline-flex w-fit cursor-pointer items-center gap-1.5 text-[12px] text-cb-label">
                              <input
                                type="checkbox"
                                checked={draft.encrypt}
                                onChange={(evt) =>
                                  dispatch({
                                    type: 'update-local',
                                    id: draft.id,
                                    patch: { encrypt: evt.currentTarget.checked }
                                  })
                                }
                              />
                              {t('recordEditor.localEncryptLabel')}
                            </label>
                          ) : null}
                        </div>
                      )
                    })
                  )}
                </div>
              </fieldset>
            </DialogBody>

            <DialogFooter>
              <Button type="button" variant="outline" disabled={saving} onClick={requestClose}>
                {t('actions.cancel')}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? t('actions.saving') : t('actions.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={discardConfirmOpen} onOpenChange={setDiscardConfirmOpen}>
        <AlertDialogContent container={portalContainer ?? null} initialFocus={keepEditingRef}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('confirmDialogs.discardDraft.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('confirmDialogs.discardDraft.description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              ref={keepEditingRef}
              type="button"
              variant="outline"
              onClick={() => {
                setDiscardConfirmOpen(false)
                queueMicrotask(() => {
                  lastFocusedRef.current?.focus()
                })
              }}
            >
              {t('confirmDialogs.discardDraft.keepButton')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setDiscardConfirmOpen(false)
                onOpenChange(false)
              }}
            >
              {t('confirmDialogs.discardDraft.discardButton')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
