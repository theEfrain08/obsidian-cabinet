import { ArrowDown, ArrowUp, Copy, Eye, EyeOff, Lock, Plus, Trash2, Upload } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'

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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { formatWorkbenchActionError } from './i18n'
import type { WorkbenchActionResult } from './i18n'
import { BUILTIN_ICON_IDS, OPTION_COLOR_KEYS, OptionIconView } from './OptionIconView'
import { BUILTIN_TEMPLATE_PRESET_IDS } from './presets'
import type { BuiltinPresetId } from './presets'
import {
  FIELD_KIND_SPECS,
  countFieldReferences,
  countTemplateReferences,
  findDuplicateOptionValues,
  generateSchemaEntityId,
  isBlankDirectoryConfig,
  parseSchemaConfig
} from './records'
import type {
  FieldKind,
  OptionDefinition,
  OptionIcon,
  OptionListItem,
  OptionListKind,
  ParsedRecord,
  SchemaConfig,
  SharedFieldDefinition,
  ViewsConfig
} from './records'

const EMPTY_PATHS: readonly string[] = []

const SELECT_CLASS =
  'h-[34px] min-w-0 rounded-cb-control border border-solid border-cb-control-edge bg-cb-surface px-2.5 text-[12.5px] text-cb-ink shadow-cb-input transition-colors outline-none hover:border-cb-control-edge-hover focus-visible:border-cb-accent disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50'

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

const PRESET_LABEL_KEYS = {
  'login-account': 'configManager.presets.login-account',
  'email-account': 'configManager.presets.email-account',
  'access-key': 'configManager.presets.access-key'
} as const satisfies Record<BuiltinPresetId, string>

export interface ConfigManagerTemplateRequest {
  readonly mode: 'create' | 'edit' | 'clone' | 'preset'
  readonly templateId?: string
  readonly presetId?: BuiltinPresetId
}

export type IconImportResult =
  | { readonly ok: true; readonly assetId: string; readonly dataUrl: string }
  | {
      readonly ok: false
      readonly reason: Exclude<WorkbenchActionResult, { readonly ok: true }>['reason']
      readonly detail?: string
    }

export type ApplyStarterPresetsUiResult = WorkbenchActionResult & {
  readonly partialSaved?: { readonly schema: boolean; readonly views: boolean }
}

export interface ConfigManagerDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly requestCloseRef?: RefObject<(() => void) | null>
  readonly schema: SchemaConfig
  readonly schemaRaw?: string | null
  readonly views?: ViewsConfig | null
  readonly viewsCorruptDetail?: string | null
  readonly recordsByPath: Readonly<Record<string, ParsedRecord>>
  readonly unreadableRecordPaths?: readonly string[]
  readonly iconAssetsById: Readonly<Record<string, string>>
  readonly portalContainer?: HTMLElement | null
  readonly onSaveSchema: (
    nextSchema: SchemaConfig,
    options?: {
      readonly baseSchema?: SchemaConfig
      readonly baseSchemaRaw?: string
      readonly templateEditId?: string
    }
  ) => Promise<WorkbenchActionResult>
  readonly onDeleteSharedField: (fieldId: string) => Promise<WorkbenchActionResult>
  readonly onDeleteTemplate: (templateId: string) => Promise<WorkbenchActionResult>
  readonly onApplyStarterPresets: () => Promise<ApplyStarterPresetsUiResult>
  readonly onApplyStarterViewsOnly?: () => Promise<WorkbenchActionResult>
  readonly onImportIconAsset: (bytes: Uint8Array) => Promise<IconImportResult>
  readonly onOpenTemplateBuilder: (request: ConfigManagerTemplateRequest) => void
  readonly onViewTemplateRecords: (templateId: string) => void
}

interface FieldDraft {
  readonly fieldId: string
  readonly name: string
  readonly description: string
  readonly defaultListId: string
  readonly multiple: boolean
  readonly allowCustom: boolean
  readonly multiline: boolean
  readonly ui: 'chips' | 'select'
  readonly includeTime: boolean
  readonly includeTimezone: boolean
}

interface ListDraft {
  readonly listId: string
  readonly name: string
  readonly items: readonly OptionListItem[]
  readonly options: Readonly<Record<string, OptionDefinition>>
}

function makeListDraft(schema: SchemaConfig, listId: string): ListDraft | null {
  if (!Object.hasOwn(schema.lists, listId)) return null
  const list = schema.lists[listId]
  if (!list) return null
  const options: Record<string, OptionDefinition> = {}
  for (const item of list.items) {
    if (Object.hasOwn(schema.options, item.id)) {
      const opt = schema.options[item.id]
      if (opt) options[item.id] = opt
    }
  }
  return {
    listId,
    name: list.name,
    items: [...list.items],
    options
  }
}

function makeFieldDraft(fieldId: string, field: SharedFieldDefinition): FieldDraft {
  return {
    fieldId,
    name: field.name,
    description: field.description ?? '',
    defaultListId: field.list ?? '',
    multiple: field.multiple ?? false,
    allowCustom: field.allowCustom ?? false,
    multiline: field.multiline ?? false,
    ui: field.ui === 'select' ? 'select' : 'chips',
    includeTime: field.includeTime ?? false,
    includeTimezone: field.includeTimezone ?? false
  }
}

function formatActionError(
  t: ReturnType<typeof useTranslation>['t'],
  result: Exclude<WorkbenchActionResult, { readonly ok: true }>
): string {
  return formatWorkbenchActionError(t, result.reason, result.detail)
}

export function ConfigManagerDialog({
  open,
  onOpenChange,
  requestCloseRef,
  schema,
  schemaRaw = null,
  views = null,
  viewsCorruptDetail = null,
  recordsByPath,
  unreadableRecordPaths = EMPTY_PATHS,
  iconAssetsById,
  portalContainer,
  onSaveSchema,
  onDeleteSharedField,
  onDeleteTemplate,
  onApplyStarterPresets,
  onApplyStarterViewsOnly,
  onImportIconAsset,
  onOpenTemplateBuilder,
  onViewTemplateRecords
}: ConfigManagerDialogProps) {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useState<'templates' | 'fields' | 'lists'>('templates')
  const [notice, setNotice] = useState<{
    readonly tone: 'good' | 'danger'
    readonly text: string
  } | null>(null)
  const [partialViewsRetryNeeded, setPartialViewsRetryNeeded] = useState(false)
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false)
  const keepEditingRef = useRef<HTMLButtonElement | null>(null)
  const lastFocusedRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)
  const baseSchemaRawRef = useRef<string | undefined>(schemaRaw ?? undefined)
  const pendingOwnSaveRef = useRef(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      baseSchemaRawRef.current = schemaRaw ?? undefined
      pendingOwnSaveRef.current = false
    } else if (open && pendingOwnSaveRef.current && schemaRaw !== null) {
      baseSchemaRawRef.current = schemaRaw
      pendingOwnSaveRef.current = false
    }
    wasOpenRef.current = open
  }, [open, schemaRaw])

  // Templates tab state
  const [selectedPresetId, setSelectedPresetId] = useState<BuiltinPresetId>('login-account')
  const [pendingDeleteTemplateId, setPendingDeleteTemplateId] = useState<string | null>(null)

  // Fields tab state
  const [fieldDraft, setFieldDraft] = useState<FieldDraft | null>(null)
  const [pendingDeleteFieldId, setPendingDeleteFieldId] = useState<string | null>(null)

  // Lists tab state
  const [newListName, setNewListName] = useState('')
  const [newListKind, setNewListKind] = useState<OptionListKind>('platform')
  const [selectedListId, setSelectedListId] = useState<string>('')
  const [listDraft, setListDraft] = useState<ListDraft | null>(null)
  const [reuseOptionId, setReuseOptionId] = useState('')
  const [uploadTargetOptionId, setUploadTargetOptionId] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const allRecords = useMemo(() => Object.values(recordsByPath), [recordsByPath])
  const templateEntries = useMemo(() => Object.entries(schema.templates), [schema.templates])
  const fieldEntries = useMemo(() => Object.entries(schema.fields), [schema.fields])
  const listEntries = useMemo(() => Object.entries(schema.lists), [schema.lists])
  const assetIds = useMemo(() => Object.keys(iconAssetsById), [iconAssetsById])

  const activeListId =
    selectedListId && Object.hasOwn(schema.lists, selectedListId)
      ? selectedListId
      : (listEntries[0]?.[0] ?? '')
  const activeList =
    activeListId && Object.hasOwn(schema.lists, activeListId)
      ? schema.lists[activeListId]
      : undefined
  const activeListDraft =
    listDraft && listDraft.listId === activeListId
      ? listDraft
      : activeListId
        ? makeListDraft(schema, activeListId)
        : null

  const duplicateValues = useMemo(() => {
    if (!activeListDraft) return []
    const tempSchema: SchemaConfig = {
      ...schema,
      options: {
        ...schema.options,
        ...activeListDraft.options
      }
    }
    return findDuplicateOptionValues(tempSchema, activeListDraft.items)
  }, [schema, activeListDraft])

  const saveSchemaWithNotice = async (nextSchema: SchemaConfig, successMessage: string) => {
    const validated = parseSchemaConfig(nextSchema, '_config/schema.json')
    if (!validated.ok) {
      setNotice({
        tone: 'danger',
        text: formatWorkbenchActionError(
          t,
          'validation',
          validated.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')
        )
      })
      return false
    }
    setBusy(true)
    setNotice(null)
    try {
      const result = await onSaveSchema(
        validated.data,
        baseSchemaRawRef.current !== undefined
          ? { baseSchemaRaw: baseSchemaRawRef.current }
          : undefined
      )
      if (!result.ok) {
        setNotice({ tone: 'danger', text: formatActionError(t, result) })
        return false
      }
      pendingOwnSaveRef.current = true
      setNotice({ tone: 'good', text: successMessage })
      return true
    } finally {
      setBusy(false)
    }
  }

  const canBulkLoadStarterPresets =
    isBlankDirectoryConfig(schema, views) && viewsCorruptDetail === null

  const handleApplyStarterPresets = async () => {
    setBusy(true)
    setNotice(null)
    setPartialViewsRetryNeeded(false)
    try {
      const result = await onApplyStarterPresets()
      if (!result.ok) {
        if (result.partialSaved?.schema && !result.partialSaved.views) {
          setPartialViewsRetryNeeded(true)
          setNotice({
            tone: 'danger',
            text: `${t('configManager.templates.partialSaveNotice')} (${formatActionError(t, result)})`
          })
          return
        }
        setNotice({ tone: 'danger', text: formatActionError(t, result) })
        return
      }
      setNotice({ tone: 'good', text: t('configManager.templates.starterLoaded') })
    } finally {
      setBusy(false)
    }
  }

  const handleRetryStarterViews = async () => {
    if (!onApplyStarterViewsOnly) return
    setBusy(true)
    setNotice(null)
    try {
      const result = await onApplyStarterViewsOnly()
      if (!result.ok) {
        setNotice({ tone: 'danger', text: formatActionError(t, result) })
        return
      }
      setPartialViewsRetryNeeded(false)
      setNotice({ tone: 'good', text: t('configManager.templates.starterViewsLoaded') })
    } finally {
      setBusy(false)
    }
  }

  const handleToggleTemplateEnabled = async (templateId: string) => {
    const tpl = Object.hasOwn(schema.templates, templateId)
      ? schema.templates[templateId]
      : undefined
    if (!tpl) return
    const nextSchema: SchemaConfig = {
      ...schema,
      templates: {
        ...schema.templates,
        [templateId]: {
          ...tpl,
          enabled: !tpl.enabled
        }
      }
    }
    await saveSchemaWithNotice(nextSchema, tpl.enabled ? t('actions.disable') : t('actions.enable'))
  }

  const handleConfirmDeleteTemplate = async (templateId: string) => {
    const tpl = Object.hasOwn(schema.templates, templateId)
      ? schema.templates[templateId]
      : undefined
    const name = tpl?.name ?? templateId
    setBusy(true)
    setNotice(null)
    try {
      const result = await onDeleteTemplate(templateId)
      if (!result.ok) {
        setNotice({ tone: 'danger', text: formatActionError(t, result) })
        return
      }
      setPendingDeleteTemplateId(null)
      setNotice({ tone: 'good', text: t('configManager.templates.deletedNotice', { name }) })
    } finally {
      setBusy(false)
    }
  }

  const handleToggleFieldEnabled = async (fieldId: string) => {
    const field = Object.hasOwn(schema.fields, fieldId) ? schema.fields[fieldId] : undefined
    if (!field) return
    const currentlyEnabled = field.enabled !== false
    const nextSchema: SchemaConfig = {
      ...schema,
      fields: {
        ...schema.fields,
        [fieldId]: {
          ...field,
          enabled: !currentlyEnabled
        }
      }
    }
    await saveSchemaWithNotice(
      nextSchema,
      currentlyEnabled ? t('actions.disable') : t('actions.enable')
    )
  }

  const handleSaveFieldDraft = async () => {
    if (!fieldDraft) return
    const existing = Object.hasOwn(schema.fields, fieldDraft.fieldId)
      ? schema.fields[fieldDraft.fieldId]
      : undefined
    if (!existing) return
    const trimmedName = fieldDraft.name.trim()
    if (trimmedName.length === 0) {
      setNotice({ tone: 'danger', text: t('templateBuilder.validation.fieldNameRequired') })
      return
    }
    const spec = FIELD_KIND_SPECS[existing.kind]
    const trimmedDesc = fieldDraft.description.trim()
    const nextField: SharedFieldDefinition = {
      name: trimmedName,
      kind: existing.kind,
      ...(existing.property !== undefined ? { property: existing.property } : {}),
      ...(existing.enabled !== undefined ? { enabled: existing.enabled } : {}),
      ...(trimmedDesc.length > 0 ? { description: trimmedDesc } : {}),
      ...(spec.listKind && fieldDraft.defaultListId.length > 0
        ? { list: fieldDraft.defaultListId }
        : {}),
      ...(existing.kind === 'choice' ? { multiple: fieldDraft.multiple, ui: fieldDraft.ui } : {}),
      ...(existing.kind === 'choice' || existing.kind === 'platform'
        ? { allowCustom: fieldDraft.allowCustom }
        : {}),
      ...((existing.kind === 'text' || existing.kind === 'password') && fieldDraft.multiline
        ? { multiline: true }
        : {}),
      ...(existing.kind === 'date' && fieldDraft.includeTime ? { includeTime: true } : {}),
      ...(existing.kind === 'date' && fieldDraft.includeTime && fieldDraft.includeTimezone
        ? { includeTimezone: true }
        : {})
    }
    const ok = await saveSchemaWithNotice(
      {
        ...schema,
        fields: {
          ...schema.fields,
          [fieldDraft.fieldId]: nextField
        }
      },
      t('configManager.fields.savedNotice')
    )
    if (ok) {
      setFieldDraft(null)
    }
  }

  const handleConfirmDeleteField = async (fieldId: string) => {
    const field = Object.hasOwn(schema.fields, fieldId) ? schema.fields[fieldId] : undefined
    const name = field?.name ?? fieldId
    setBusy(true)
    setNotice(null)
    try {
      const result = await onDeleteSharedField(fieldId)
      if (!result.ok) {
        setNotice({ tone: 'danger', text: formatActionError(t, result) })
        return
      }
      setPendingDeleteFieldId(null)
      if (fieldDraft?.fieldId === fieldId) setFieldDraft(null)
      setNotice({ tone: 'good', text: t('configManager.fields.deletedNotice', { name }) })
    } finally {
      setBusy(false)
    }
  }

  const updateActiveListDraft = (updater: (draft: ListDraft) => ListDraft) => {
    if (!activeListDraft) return
    setListDraft(updater(activeListDraft))
    setNotice(null)
  }

  const handleCreateList = async () => {
    const trimmed = newListName.trim()
    if (trimmed.length === 0) {
      setNotice({ tone: 'danger', text: t('templateBuilder.validation.listNameRequired') })
      return
    }
    const listId = generateSchemaEntityId('l', new Set(Object.keys(schema.lists)))
    const nextSchema: SchemaConfig = {
      ...schema,
      lists: {
        ...schema.lists,
        [listId]: {
          name: trimmed,
          kind: newListKind,
          items: []
        }
      }
    }
    const ok = await saveSchemaWithNotice(nextSchema, t('configManager.lists.savedNotice'))
    if (ok) {
      setNewListName('')
      setSelectedListId(listId)
      setListDraft({ listId, name: trimmed, items: [], options: {} })
    }
  }

  const handleAddNewOption = () => {
    if (!activeListDraft) return
    const takenIds = new Set([
      ...Object.keys(schema.options),
      ...Object.keys(activeListDraft.options)
    ])
    const optionId = generateSchemaEntityId('o', takenIds)
    updateActiveListDraft((draft) => ({
      ...draft,
      items: [...draft.items, { id: optionId }],
      options: {
        ...draft.options,
        [optionId]: { value: '' }
      }
    }))
  }

  const handleReuseOption = () => {
    if (!activeListDraft || !reuseOptionId || !Object.hasOwn(schema.options, reuseOptionId)) return
    const opt = schema.options[reuseOptionId]
    if (!opt) return
    if (activeListDraft.items.some((item) => item.id === reuseOptionId)) return
    updateActiveListDraft((draft) => ({
      ...draft,
      items: [...draft.items, { id: reuseOptionId }],
      options: {
        ...draft.options,
        [reuseOptionId]: opt
      }
    }))
    setReuseOptionId('')
  }

  const updateDraftOption = (optionId: string, patch: Partial<OptionDefinition>) => {
    updateActiveListDraft((draft) => {
      const current = draft.options[optionId] ?? schema.options[optionId] ?? { value: '' }
      return {
        ...draft,
        options: {
          ...draft.options,
          [optionId]: {
            ...current,
            ...patch
          }
        }
      }
    })
  }

  const setDraftOptionIcon = (optionId: string, icon: OptionIcon | undefined) => {
    updateActiveListDraft((draft) => {
      const current = draft.options[optionId] ?? schema.options[optionId] ?? { value: '' }
      const { icon: _removed, ...rest } = current
      return {
        ...draft,
        options: {
          ...draft.options,
          [optionId]: icon ? { ...rest, icon } : rest
        }
      }
    })
  }

  const setDraftOptionColor = (optionId: string, color: string) => {
    updateActiveListDraft((draft) => {
      const current = draft.options[optionId] ?? schema.options[optionId] ?? { value: '' }
      const { color: _removed, ...rest } = current
      return {
        ...draft,
        options: {
          ...draft.options,
          [optionId]: color.length > 0 ? { ...rest, color } : rest
        }
      }
    })
  }

  const moveDraftItem = (index: number, delta: -1 | 1) => {
    updateActiveListDraft((draft) => {
      const targetIndex = index + delta
      if (targetIndex < 0 || targetIndex >= draft.items.length) return draft
      const items = [...draft.items]
      const current = items[index]
      const target = items[targetIndex]
      if (!current || !target) return draft
      items[index] = target
      items[targetIndex] = current
      return { ...draft, items }
    })
  }

  const toggleDraftItemEnabled = (index: number) => {
    updateActiveListDraft((draft) => {
      const items = draft.items.map((item, idx) =>
        idx === index
          ? {
              ...item,
              enabled: item.enabled === false
            }
          : item
      )
      return { ...draft, items }
    })
  }

  const removeDraftItem = (index: number) => {
    updateActiveListDraft((draft) => ({
      ...draft,
      items: draft.items.filter((_, idx) => idx !== index)
    }))
  }

  const handleIconFileSelected = async (file: File | undefined, targetId: string | null) => {
    if (!file || !targetId) return
    setBusy(true)
    setNotice(null)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const result = await onImportIconAsset(bytes)
      if (!result.ok) {
        setNotice({ tone: 'danger', text: formatActionError(t, result) })
        return
      }
      setDraftOptionIcon(targetId, { kind: 'asset', id: result.assetId })
      setNotice({ tone: 'good', text: t('configManager.lists.iconImportSuccess') })
    } finally {
      setBusy(false)
      setUploadTargetOptionId(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleSaveList = async () => {
    if (!activeListDraft || !activeList) return
    const trimmedName = activeListDraft.name.trim()
    if (trimmedName.length === 0) {
      setNotice({ tone: 'danger', text: t('templateBuilder.validation.listNameRequired') })
      return
    }
    const nextOptions: Record<string, OptionDefinition> = { ...schema.options }
    for (const item of activeListDraft.items) {
      const draftOpt = activeListDraft.options[item.id]
      if (draftOpt) {
        nextOptions[item.id] = draftOpt
      }
    }
    const nextSchema: SchemaConfig = {
      ...schema,
      options: nextOptions,
      lists: {
        ...schema.lists,
        [activeListDraft.listId]: {
          ...activeList,
          name: trimmedName,
          items: activeListDraft.items
        }
      }
    }
    const ok = await saveSchemaWithNotice(nextSchema, t('configManager.lists.savedNotice'))
    if (ok) {
      setListDraft(makeListDraft(nextSchema, activeListDraft.listId))
    }
  }

  const scanComplete = unreadableRecordPaths.length === 0

  const pendingDeleteTemplate =
    pendingDeleteTemplateId && Object.hasOwn(schema.templates, pendingDeleteTemplateId)
      ? schema.templates[pendingDeleteTemplateId]
      : undefined
  const pendingDeleteTemplateRefs = pendingDeleteTemplateId
    ? countTemplateReferences(allRecords, pendingDeleteTemplateId, { scanComplete })
    : null

  const pendingDeleteField =
    pendingDeleteFieldId && Object.hasOwn(schema.fields, pendingDeleteFieldId)
      ? schema.fields[pendingDeleteFieldId]
      : undefined

  const reusableOptions = useMemo(() => {
    if (!activeListDraft) return []
    const usedIds = new Set(activeListDraft.items.map((item) => item.id))
    return Object.entries(schema.options).filter(([id]) => !usedIds.has(id))
  }, [schema.options, activeListDraft])

  const hasUnsavedInlineDraft = useMemo(() => {
    if (fieldDraft !== null && Object.hasOwn(schema.fields, fieldDraft.fieldId)) {
      const orig = schema.fields[fieldDraft.fieldId]
      if (
        orig &&
        JSON.stringify(fieldDraft) !== JSON.stringify(makeFieldDraft(fieldDraft.fieldId, orig))
      ) {
        return true
      }
    }
    if (listDraft !== null && Object.hasOwn(schema.lists, listDraft.listId)) {
      const orig = makeListDraft(schema, listDraft.listId)
      if (orig && JSON.stringify(listDraft) !== JSON.stringify(orig)) {
        return true
      }
    }
    return false
  }, [fieldDraft, listDraft, schema])

  const requestClose = () => {
    if (busy) return
    if (pendingDeleteTemplateId !== null) {
      setPendingDeleteTemplateId(null)
      return
    }
    if (pendingDeleteFieldId !== null) {
      setPendingDeleteFieldId(null)
      return
    }
    if (discardConfirmOpen) {
      setDiscardConfirmOpen(false)
      return
    }
    if (hasUnsavedInlineDraft) {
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
          maxWidthClassName="max-w-[880px]"
        >
          <DialogHeader>
            <DialogTitle>{t('configManager.title')}</DialogTitle>
            <DialogDescription>{t('configManager.description')}</DialogDescription>
          </DialogHeader>

          <DialogBody className="flex flex-col gap-4">
            {notice ? (
              <p
                role={notice.tone === 'danger' ? 'alert' : 'status'}
                className={
                  notice.tone === 'danger'
                    ? 'rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3.5 py-2 text-[12.5px] text-cb-danger'
                    : 'rounded-cb-control border border-solid border-cb-good/30 bg-cb-good-bg px-3.5 py-2 text-[12.5px] text-cb-good'
                }
              >
                {notice.text}
              </p>
            ) : null}

            <Tabs
              value={activeTab}
              onValueChange={(value) => {
                if (value === 'templates' || value === 'fields' || value === 'lists') {
                  setActiveTab(value)
                  setNotice(null)
                }
              }}
              className="flex min-h-0 flex-1 flex-col gap-4"
            >
              <TabsList>
                <TabsTrigger value="templates">{t('configManager.tabs.templates')}</TabsTrigger>
                <TabsTrigger value="fields">{t('configManager.tabs.fields')}</TabsTrigger>
                <TabsTrigger value="lists">{t('configManager.tabs.lists')}</TabsTrigger>
              </TabsList>

              {/* Templates Tab */}
              <TabsContent value="templates" className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => onOpenTemplateBuilder({ mode: 'create' })}
                  >
                    <Plus data-icon="inline-start" aria-hidden="true" />
                    {t('configManager.templates.newBlank')}
                  </Button>

                  <select
                    aria-label={t('configManager.templates.presetPlaceholder')}
                    className={SELECT_CLASS}
                    value={selectedPresetId}
                    onChange={(evt) => {
                      const val = evt.currentTarget.value
                      const found = BUILTIN_TEMPLATE_PRESET_IDS.find((id) => id === val)
                      if (found) setSelectedPresetId(found)
                    }}
                  >
                    {BUILTIN_TEMPLATE_PRESET_IDS.map((id) => (
                      <option key={id} value={id}>
                        {t(PRESET_LABEL_KEYS[id])}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      onOpenTemplateBuilder({ mode: 'preset', presetId: selectedPresetId })
                    }
                  >
                    {t('configManager.templates.fromPreset')}
                  </Button>

                  {canBulkLoadStarterPresets ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleApplyStarterPresets()}
                    >
                      {t('configManager.templates.loadStarter')}
                    </Button>
                  ) : null}
                  {partialViewsRetryNeeded && onApplyStarterViewsOnly ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleRetryStarterViews()}
                    >
                      {t('configManager.templates.retryStarterViews')}
                    </Button>
                  ) : null}
                </div>

                {templateEntries.length === 0 ? (
                  <p className="rounded-cb-control border border-solid border-cb-line bg-cb-subtle px-3.5 py-4 text-[13px] text-cb-label">
                    {canBulkLoadStarterPresets
                      ? t('configManager.templates.empty')
                      : t('configManager.templates.nonBlankZeroHint')}
                  </p>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {templateEntries.map(([tplId, tpl]) => {
                      const refs = countTemplateReferences(allRecords, tplId, {
                        scanComplete
                      })
                      const unverifiableList = [...unreadableRecordPaths, ...refs.unverifiablePaths]
                      const isUnverifiable = !refs.scanComplete || refs.unverifiablePaths.length > 0
                      return (
                        <div
                          key={tplId}
                          className="flex flex-col gap-2 rounded-cb-card border border-solid border-cb-line bg-cb-surface p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex min-w-0 flex-1 flex-col gap-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] font-cb-heading text-cb-ink">
                                  {tpl.name}
                                </span>
                                <Badge variant={tpl.enabled ? 'good' : 'neutral'}>
                                  {tpl.enabled
                                    ? t('configManager.templates.enabledBadge')
                                    : t('configManager.templates.disabledBadge')}
                                </Badge>
                                <span className="text-[12px] text-cb-label">
                                  {t('configManager.templates.stats', {
                                    fields: tpl.fields.length,
                                    records: refs.recordRefs
                                  })}
                                </span>
                              </div>
                              {tpl.description ? (
                                <p className="text-[12.5px] text-cb-label">{tpl.description}</p>
                              ) : null}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() =>
                                  onOpenTemplateBuilder({ mode: 'edit', templateId: tplId })
                                }
                              >
                                {t('actions.edit')}
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() =>
                                  onOpenTemplateBuilder({ mode: 'clone', templateId: tplId })
                                }
                              >
                                <Copy data-icon="inline-start" aria-hidden="true" />
                                {t('actions.clone')}
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                disabled={busy}
                                onClick={() => void handleToggleTemplateEnabled(tplId)}
                              >
                                {tpl.enabled ? t('actions.disable') : t('actions.enable')}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                className="text-cb-danger hover:bg-cb-danger-bg hover:text-cb-danger"
                                disabled={busy || isUnverifiable}
                                onClick={() => setPendingDeleteTemplateId(tplId)}
                              >
                                <Trash2 data-icon="inline-start" aria-hidden="true" />
                                {t('actions.delete')}
                              </Button>
                            </div>
                          </div>
                          {isUnverifiable ? (
                            <p role="alert" className="text-[12px] text-cb-warn">
                              {t('configManager.templates.unverifiableNotice', {
                                paths: unverifiableList.join(', ')
                              })}
                            </p>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                )}
              </TabsContent>

              {/* Fields Library Tab */}
              <TabsContent value="fields" className="flex flex-col gap-3">
                <p className="text-[12.5px] text-cb-label">
                  {t('configManager.fields.lockedHint')}
                </p>

                {fieldEntries.length === 0 ? (
                  <p className="rounded-cb-control border border-solid border-cb-line bg-cb-subtle px-3.5 py-4 text-[13px] text-cb-label">
                    {t('configManager.fields.empty')}
                  </p>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {fieldEntries.map(([fieldId, field]) => {
                      const refs = countFieldReferences(schema, allRecords, fieldId, {
                        scanComplete
                      })
                      const unverifiableList = [...unreadableRecordPaths, ...refs.unverifiablePaths]
                      const isUnverifiable = !refs.scanComplete || refs.unverifiablePaths.length > 0
                      const usedByNames = templateEntries
                        .filter(([, tpl]) => tpl.fields.some((u) => u.id === fieldId))
                        .map(([, tpl]) => tpl.name)
                      const isEnabled = field.enabled !== false
                      const isEditing = fieldDraft?.fieldId === fieldId
                      const spec = FIELD_KIND_SPECS[field.kind]
                      const compatibleLists = spec.listKind
                        ? listEntries.filter(([, list]) => list.kind === spec.listKind)
                        : []

                      return (
                        <div
                          key={fieldId}
                          className="flex flex-col gap-3 rounded-cb-card border border-solid border-cb-line bg-cb-surface p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-1 flex-col gap-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[13.5px] font-cb-heading text-cb-ink">
                                  {field.name}
                                </span>
                                <Badge variant="neutral">{t(FIELD_KIND_KEYS[field.kind])}</Badge>
                                <Badge variant={isEnabled ? 'good' : 'neutral'}>
                                  {isEnabled
                                    ? t('configManager.fields.enabledBadge')
                                    : t('configManager.fields.disabledBadge')}
                                </Badge>
                                {field.property ? (
                                  <span className="inline-flex items-center gap-1 font-cb-mono text-[11.5px] text-cb-label">
                                    <Lock className="size-3" aria-hidden="true" />
                                    {field.property}
                                  </span>
                                ) : null}
                                <span className="text-[12px] text-cb-label">
                                  {t('configManager.fields.refCounts', {
                                    templates: refs.templateRefs,
                                    records: refs.recordRefs
                                  })}
                                </span>
                              </div>
                              <p className="text-[12px] text-cb-label">
                                {usedByNames.length > 0
                                  ? t('configManager.fields.usedBy', {
                                      names: usedByNames.join(' · ')
                                    })
                                  : t('configManager.fields.usedByNone')}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() =>
                                  setFieldDraft(isEditing ? null : makeFieldDraft(fieldId, field))
                                }
                              >
                                {isEditing ? t('actions.cancel') : t('actions.edit')}
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                disabled={busy}
                                onClick={() => void handleToggleFieldEnabled(fieldId)}
                              >
                                {isEnabled ? t('actions.disable') : t('actions.enable')}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                className="text-cb-danger hover:bg-cb-danger-bg hover:text-cb-danger"
                                disabled={busy || !refs.canDelete}
                                onClick={() => setPendingDeleteFieldId(fieldId)}
                              >
                                <Trash2 data-icon="inline-start" aria-hidden="true" />
                                {t('actions.delete')}
                              </Button>
                            </div>
                          </div>

                          {!refs.canDelete ? (
                            <p
                              role={isUnverifiable ? 'alert' : undefined}
                              className={
                                isUnverifiable
                                  ? 'text-[12px] text-cb-warn'
                                  : 'text-[12px] text-cb-label'
                              }
                            >
                              {isUnverifiable
                                ? t('configManager.fields.deleteUnverifiableNotice', {
                                    paths: unverifiableList.join(', ')
                                  })
                                : t('configManager.fields.deleteBlockedNotice')}
                            </p>
                          ) : null}

                          {isEditing && fieldDraft ? (
                            <div className="flex flex-col gap-3 rounded-cb-control border border-solid border-cb-line bg-cb-subtle p-3">
                              <div className="grid gap-2.5 md:grid-cols-2">
                                <label className="flex flex-col gap-1 text-[12px] text-cb-label">
                                  <span>{t('templateBuilder.fieldKindLabel')}</span>
                                  <Input value={t(FIELD_KIND_KEYS[field.kind])} disabled readOnly />
                                </label>
                                <label className="flex flex-col gap-1 text-[12px] text-cb-label">
                                  <span>{t('templateBuilder.propertyLabel')}</span>
                                  <Input
                                    value={
                                      field.property ??
                                      t('templateBuilder.protectionAlwaysEncrypted')
                                    }
                                    disabled
                                    readOnly
                                  />
                                </label>
                                <label className="flex flex-col gap-1 text-[12px] text-cb-label">
                                  <span>{t('configManager.fields.nameLabel')}</span>
                                  <Input
                                    value={fieldDraft.name}
                                    onChange={(evt) =>
                                      setFieldDraft({
                                        ...fieldDraft,
                                        name: evt.currentTarget.value
                                      })
                                    }
                                  />
                                </label>
                                <label className="flex flex-col gap-1 text-[12px] text-cb-label">
                                  <span>{t('configManager.fields.descriptionLabel')}</span>
                                  <Input
                                    value={fieldDraft.description}
                                    onChange={(evt) =>
                                      setFieldDraft({
                                        ...fieldDraft,
                                        description: evt.currentTarget.value
                                      })
                                    }
                                  />
                                </label>
                              </div>

                              {spec.listKind ? (
                                <label className="flex flex-col gap-1 text-[12px] text-cb-label">
                                  <span>{t('configManager.fields.defaultListLabel')}</span>
                                  <select
                                    className={SELECT_CLASS}
                                    value={fieldDraft.defaultListId}
                                    onChange={(evt) =>
                                      setFieldDraft({
                                        ...fieldDraft,
                                        defaultListId: evt.currentTarget.value
                                      })
                                    }
                                  >
                                    <option value="">{t('templateBuilder.listNone')}</option>
                                    {compatibleLists.map(([id, list]) => (
                                      <option key={id} value={id}>
                                        {list.name}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              ) : null}

                              <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
                                {field.kind === 'text' || field.kind === 'password' ? (
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                    <input
                                      type="checkbox"
                                      checked={fieldDraft.multiline}
                                      onChange={(evt) =>
                                        setFieldDraft({
                                          ...fieldDraft,
                                          multiline: evt.currentTarget.checked
                                        })
                                      }
                                    />
                                    {t('templateBuilder.multilineLabel')}
                                  </label>
                                ) : null}
                                {field.kind === 'choice' ? (
                                  <>
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                      <input
                                        type="checkbox"
                                        checked={fieldDraft.multiple}
                                        onChange={(evt) =>
                                          setFieldDraft({
                                            ...fieldDraft,
                                            multiple: evt.currentTarget.checked
                                          })
                                        }
                                      />
                                      {t('templateBuilder.multipleLabel')}
                                    </label>
                                    <label className="inline-flex items-center gap-1.5 text-cb-text">
                                      <span className="text-cb-label">
                                        {t('templateBuilder.uiLabel')}
                                      </span>
                                      <select
                                        className={SELECT_CLASS}
                                        value={fieldDraft.ui}
                                        onChange={(evt) =>
                                          setFieldDraft({
                                            ...fieldDraft,
                                            ui:
                                              evt.currentTarget.value === 'select'
                                                ? 'select'
                                                : 'chips'
                                          })
                                        }
                                      >
                                        <option value="chips">
                                          {t('templateBuilder.uiChips')}
                                        </option>
                                        <option value="select">
                                          {t('templateBuilder.uiSelect')}
                                        </option>
                                      </select>
                                    </label>
                                  </>
                                ) : null}
                                {field.kind === 'choice' || field.kind === 'platform' ? (
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                    <input
                                      type="checkbox"
                                      checked={fieldDraft.allowCustom}
                                      onChange={(evt) =>
                                        setFieldDraft({
                                          ...fieldDraft,
                                          allowCustom: evt.currentTarget.checked
                                        })
                                      }
                                    />
                                    {t('templateBuilder.allowCustomLabel')}
                                  </label>
                                ) : null}
                                {field.kind === 'date' ? (
                                  <>
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                      <input
                                        type="checkbox"
                                        checked={fieldDraft.includeTime}
                                        onChange={(evt) =>
                                          setFieldDraft({
                                            ...fieldDraft,
                                            includeTime: evt.currentTarget.checked,
                                            ...(evt.currentTarget.checked
                                              ? {}
                                              : { includeTimezone: false })
                                          })
                                        }
                                      />
                                      {t('templateBuilder.includeTimeLabel')}
                                    </label>
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                      <input
                                        type="checkbox"
                                        checked={fieldDraft.includeTimezone}
                                        onChange={(evt) =>
                                          setFieldDraft({
                                            ...fieldDraft,
                                            includeTimezone: evt.currentTarget.checked,
                                            ...(evt.currentTarget.checked
                                              ? { includeTime: true }
                                              : {})
                                          })
                                        }
                                      />
                                      {t('templateBuilder.includeTimezoneLabel')}
                                    </label>
                                  </>
                                ) : null}
                              </div>

                              <div className="flex justify-end">
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => void handleSaveFieldDraft()}
                                >
                                  {t('configManager.fields.saveButton')}
                                </Button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                )}
              </TabsContent>

              {/* Option Lists Tab */}
              <TabsContent value="lists" className="flex flex-col gap-4">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  aria-label={t('configManager.lists.iconUploadButton')}
                  className="hidden"
                  onChange={(evt) =>
                    void handleIconFileSelected(evt.currentTarget.files?.[0], uploadTargetOptionId)
                  }
                />

                <div className="flex flex-wrap items-end gap-2 rounded-cb-card border border-solid border-cb-line bg-cb-subtle/60 p-3">
                  <label className="flex min-w-[180px] flex-1 flex-col gap-1 text-[12px] text-cb-label">
                    <span>{t('configManager.lists.createTitle')}</span>
                    <Input
                      value={newListName}
                      placeholder={t('configManager.lists.namePlaceholder')}
                      onChange={(evt) => setNewListName(evt.currentTarget.value)}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[12px] text-cb-label">
                    <span>{t('configManager.lists.kindLabel')}</span>
                    <select
                      className={SELECT_CLASS}
                      value={newListKind}
                      onChange={(evt) => {
                        const val = evt.currentTarget.value
                        if (val === 'platform' || val === 'choice' || val === 'phone') {
                          setNewListKind(val)
                        }
                      }}
                    >
                      <option value="platform">{t('configManager.lists.kindPlatform')}</option>
                      <option value="choice">{t('configManager.lists.kindChoice')}</option>
                      <option value="phone">{t('configManager.lists.kindPhone')}</option>
                    </select>
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleCreateList()}
                  >
                    <Plus data-icon="inline-start" aria-hidden="true" />
                    {t('configManager.lists.createButton')}
                  </Button>
                </div>

                {listEntries.length === 0 ? (
                  <p className="rounded-cb-control border border-solid border-cb-line bg-cb-subtle px-3.5 py-4 text-[13px] text-cb-label">
                    {t('configManager.lists.empty')}
                  </p>
                ) : (
                  <div className="flex flex-col gap-3">
                    <label className="flex flex-col gap-1 text-[12px] text-cb-label">
                      <span>{t('configManager.lists.selectListLabel')}</span>
                      <select
                        className={SELECT_CLASS}
                        value={activeListId}
                        onChange={(evt) => {
                          const nextId = evt.currentTarget.value
                          setSelectedListId(nextId)
                          setListDraft(makeListDraft(schema, nextId))
                          setReuseOptionId('')
                        }}
                      >
                        {listEntries.map(([id, list]) => (
                          <option key={id} value={id}>
                            {`${list.name} (${list.kind})`}
                          </option>
                        ))}
                      </select>
                    </label>

                    {activeList && activeListDraft ? (
                      <div className="flex flex-col gap-3 rounded-cb-card border border-solid border-cb-line bg-cb-surface p-3.5">
                        <div className="flex flex-wrap items-end justify-between gap-2">
                          <label className="flex min-w-[200px] flex-1 flex-col gap-1 text-[12px] text-cb-label">
                            <span>{t('configManager.lists.nameLabel')}</span>
                            <Input
                              value={activeListDraft.name}
                              onChange={(evt) =>
                                updateActiveListDraft((draft) => ({
                                  ...draft,
                                  name: evt.currentTarget.value
                                }))
                              }
                            />
                          </label>
                          <Button
                            type="button"
                            size="sm"
                            disabled={busy}
                            onClick={() => void handleSaveList()}
                          >
                            {t('configManager.lists.saveListButton')}
                          </Button>
                        </div>

                        {duplicateValues.length > 0 ? (
                          <p
                            role="alert"
                            className="rounded-cb-control border border-solid border-cb-warn/40 bg-cb-warn-bg px-3 py-2 text-[12.5px] text-cb-warn"
                          >
                            {t('configManager.lists.duplicateWarning', {
                              values: duplicateValues.join(', ')
                            })}
                          </p>
                        ) : null}

                        <div className="flex flex-col gap-2">
                          {activeListDraft.items.map((item, idx) => {
                            const opt = activeListDraft.options[item.id] ??
                              schema.options[item.id] ?? { value: '' }
                            const iconKind = opt.icon?.kind ?? 'none'
                            const isHidden = item.enabled === false

                            return (
                              <div
                                key={item.id}
                                className="flex flex-col gap-2 rounded-cb-control border border-solid border-cb-line bg-cb-subtle/70 p-2.5"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <OptionIconView
                                    icon={opt.icon}
                                    iconAssetsById={iconAssetsById}
                                    fallbackText={opt.value}
                                  />
                                  <Input
                                    aria-label={`${t('configManager.lists.valuePlaceholder')} ${idx + 1}`}
                                    className="min-w-[120px] flex-1"
                                    value={opt.value}
                                    placeholder={t('configManager.lists.valuePlaceholder')}
                                    onChange={(evt) =>
                                      updateDraftOption(item.id, {
                                        value: evt.currentTarget.value
                                      })
                                    }
                                  />
                                  <Input
                                    className="min-w-[140px] flex-1"
                                    value={opt.aliases?.join(', ') ?? ''}
                                    placeholder={t('configManager.lists.aliasesPlaceholder')}
                                    onChange={(evt) => {
                                      const aliases = evt.currentTarget.value
                                        .split(/[,，]+/)
                                        .map((s) => s.trim())
                                        .filter((s) => s.length > 0)
                                      updateDraftOption(
                                        item.id,
                                        aliases.length > 0 ? { aliases } : { aliases: [] }
                                      )
                                    }}
                                  />
                                  {activeList.kind === 'choice' ? (
                                    <select
                                      className={SELECT_CLASS}
                                      value={opt.color ?? ''}
                                      onChange={(evt) =>
                                        setDraftOptionColor(item.id, evt.currentTarget.value)
                                      }
                                    >
                                      <option value="">{t('configManager.lists.colorNone')}</option>
                                      {OPTION_COLOR_KEYS.map((color) => (
                                        <option key={color} value={color}>
                                          {color}
                                        </option>
                                      ))}
                                    </select>
                                  ) : null}
                                  {isHidden ? (
                                    <Badge variant="neutral">
                                      {t('configManager.lists.hiddenBadge')}
                                    </Badge>
                                  ) : null}
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <select
                                      className={SELECT_CLASS}
                                      value={iconKind}
                                      onChange={(evt) => {
                                        const val = evt.currentTarget.value
                                        if (val === 'none') {
                                          setDraftOptionIcon(item.id, undefined)
                                        } else if (val === 'builtin') {
                                          setDraftOptionIcon(item.id, {
                                            kind: 'builtin',
                                            id: 'globe'
                                          })
                                        } else if (val === 'text') {
                                          setDraftOptionIcon(item.id, {
                                            kind: 'text',
                                            text: opt.value.slice(0, 1) || '•'
                                          })
                                        } else if (val === 'asset') {
                                          const firstAsset = assetIds[0] ?? ''
                                          setDraftOptionIcon(item.id, {
                                            kind: 'asset',
                                            id: firstAsset
                                          })
                                        }
                                      }}
                                    >
                                      <option value="none">
                                        {t('configManager.lists.iconNone')}
                                      </option>
                                      <option value="builtin">
                                        {t('configManager.lists.iconBuiltin')}
                                      </option>
                                      <option value="text">
                                        {t('configManager.lists.iconText')}
                                      </option>
                                      <option value="asset">
                                        {t('configManager.lists.iconAsset')}
                                      </option>
                                    </select>

                                    {opt.icon?.kind === 'builtin' ? (
                                      <select
                                        className={SELECT_CLASS}
                                        value={opt.icon.id}
                                        onChange={(evt) =>
                                          setDraftOptionIcon(item.id, {
                                            kind: 'builtin',
                                            id: evt.currentTarget.value
                                          })
                                        }
                                      >
                                        {BUILTIN_ICON_IDS.map((iconId) => (
                                          <option key={iconId} value={iconId}>
                                            {iconId}
                                          </option>
                                        ))}
                                      </select>
                                    ) : null}

                                    {opt.icon?.kind === 'text' ? (
                                      <Input
                                        className="w-[96px]"
                                        maxLength={4}
                                        value={opt.icon.text}
                                        placeholder={t('configManager.lists.iconTextPlaceholder')}
                                        onChange={(evt) =>
                                          setDraftOptionIcon(item.id, {
                                            kind: 'text',
                                            text: evt.currentTarget.value
                                          })
                                        }
                                      />
                                    ) : null}

                                    {opt.icon?.kind === 'asset' ? (
                                      <>
                                        <select
                                          className={SELECT_CLASS}
                                          value={opt.icon.id}
                                          onChange={(evt) =>
                                            setDraftOptionIcon(item.id, {
                                              kind: 'asset',
                                              id: evt.currentTarget.value
                                            })
                                          }
                                        >
                                          <option value="">
                                            {t('configManager.lists.iconAssetPlaceholder')}
                                          </option>
                                          {assetIds.map((id) => (
                                            <option key={id} value={id}>
                                              {id}
                                            </option>
                                          ))}
                                        </select>
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="xs"
                                          disabled={busy}
                                          onClick={() => {
                                            setUploadTargetOptionId(item.id)
                                            fileInputRef.current?.click()
                                          }}
                                        >
                                          <Upload data-icon="inline-start" aria-hidden="true" />
                                          {t('configManager.lists.iconUploadButton')}
                                        </Button>
                                      </>
                                    ) : null}
                                  </div>

                                  <div className="flex items-center gap-1">
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-xs"
                                      disabled={idx === 0}
                                      aria-label={t('actions.moveUp')}
                                      onClick={() => moveDraftItem(idx, -1)}
                                    >
                                      <ArrowUp aria-hidden="true" />
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-xs"
                                      disabled={idx === activeListDraft.items.length - 1}
                                      aria-label={t('actions.moveDown')}
                                      onClick={() => moveDraftItem(idx, 1)}
                                    >
                                      <ArrowDown aria-hidden="true" />
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="xs"
                                      onClick={() => toggleDraftItemEnabled(idx)}
                                    >
                                      {isHidden ? (
                                        <>
                                          <Eye data-icon="inline-start" aria-hidden="true" />
                                          {t('configManager.lists.showAction')}
                                        </>
                                      ) : (
                                        <>
                                          <EyeOff data-icon="inline-start" aria-hidden="true" />
                                          {t('configManager.lists.hideAction')}
                                        </>
                                      )}
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-xs"
                                      aria-label={t('actions.remove')}
                                      onClick={() => removeDraftItem(idx)}
                                    >
                                      <Trash2 aria-hidden="true" />
                                    </Button>
                                  </div>
                                </div>
                              </div>
                            )
                          })}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={handleAddNewOption}
                          >
                            <Plus data-icon="inline-start" aria-hidden="true" />
                            {t('configManager.lists.addNewOption')}
                          </Button>
                          {reusableOptions.length > 0 ? (
                            <>
                              <select
                                className={SELECT_CLASS}
                                value={reuseOptionId}
                                onChange={(evt) => setReuseOptionId(evt.currentTarget.value)}
                              >
                                <option value="">
                                  {t('configManager.lists.reuseOptionPlaceholder')}
                                </option>
                                {reusableOptions.map(([id, opt]) => (
                                  <option key={id} value={id}>
                                    {opt.value || id}
                                  </option>
                                ))}
                              </select>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={!reuseOptionId}
                                onClick={handleReuseOption}
                              >
                                {t('configManager.lists.reuseOptionButton')}
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </DialogBody>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={requestClose}>
              {t('actions.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Template Delete Blocked / Confirm AlertDialog */}
      <AlertDialog
        open={pendingDeleteTemplateId !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingDeleteTemplateId(null)
        }}
      >
        <AlertDialogContent container={portalContainer}>
          {pendingDeleteTemplate && pendingDeleteTemplateRefs && pendingDeleteTemplateId ? (
            !pendingDeleteTemplateRefs.scanComplete ||
            pendingDeleteTemplateRefs.unverifiablePaths.length > 0 ? (
              <>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {t('configManager.templates.deleteUnverifiableTitle', {
                      name: pendingDeleteTemplate.name
                    })}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('configManager.templates.deleteUnverifiableDescription', {
                      paths: [
                        ...unreadableRecordPaths,
                        ...pendingDeleteTemplateRefs.unverifiablePaths
                      ].join(', ')
                    })}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPendingDeleteTemplateId(null)}
                  >
                    {t('actions.cancel')}
                  </Button>
                </AlertDialogFooter>
              </>
            ) : pendingDeleteTemplateRefs.recordRefs > 0 ? (
              <>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {t('configManager.templates.deleteBlockedTitle', {
                      name: pendingDeleteTemplate.name
                    })}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('configManager.templates.deleteBlockedDescription', {
                      name: pendingDeleteTemplate.name,
                      count: pendingDeleteTemplateRefs.recordRefs
                    })}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPendingDeleteTemplateId(null)}
                  >
                    {t('actions.cancel')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const targetId = pendingDeleteTemplateId
                      setPendingDeleteTemplateId(null)
                      onOpenChange(false)
                      onViewTemplateRecords(targetId)
                    }}
                  >
                    {t('actions.viewRecords')}
                  </Button>
                  {pendingDeleteTemplate.enabled ? (
                    <Button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const targetId = pendingDeleteTemplateId
                        setPendingDeleteTemplateId(null)
                        void handleToggleTemplateEnabled(targetId)
                      }}
                    >
                      {t('actions.disable')}
                    </Button>
                  ) : null}
                </AlertDialogFooter>
              </>
            ) : (
              <>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {t('configManager.templates.deleteConfirmTitle', {
                      name: pendingDeleteTemplate.name
                    })}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('configManager.templates.deleteConfirmDescription')}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPendingDeleteTemplateId(null)}
                  >
                    {t('actions.cancel')}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => void handleConfirmDeleteTemplate(pendingDeleteTemplateId)}
                  >
                    {t('actions.delete')}
                  </Button>
                </AlertDialogFooter>
              </>
            )
          ) : null}
        </AlertDialogContent>
      </AlertDialog>

      {/* Shared Field Delete Confirm AlertDialog */}
      <AlertDialog
        open={pendingDeleteFieldId !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingDeleteFieldId(null)
        }}
      >
        <AlertDialogContent container={portalContainer}>
          {pendingDeleteField && pendingDeleteFieldId ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t('configManager.fields.deleteConfirmTitle', {
                    name: pendingDeleteField.name
                  })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t('configManager.fields.deleteConfirmDescription')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPendingDeleteFieldId(null)}
                >
                  {t('actions.cancel')}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busy}
                  onClick={() => void handleConfirmDeleteField(pendingDeleteFieldId)}
                >
                  {t('actions.delete')}
                </Button>
              </AlertDialogFooter>
            </>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>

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
                setFieldDraft(null)
                setListDraft(null)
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
