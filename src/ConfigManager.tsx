import { Collapsible } from '@animate-ui/react/primitives/base-ui/collapsible'
import { Effect } from '@animate-ui/react/primitives/effects/effect'
import { useMotionTokens } from '@animate-ui/react/utils/motion'
import { ChevronDown, Lock, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  LayoutTemplate,
  ListChecks,
  ListTree,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X
} from '@/components/animate-ui/icons'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/components/ui/cn'
import { Input } from '@/components/ui/input'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu'
import { Select } from '@/components/ui/select'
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

const SELECT_CLASS = 'h-[34px]'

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

interface ConfigManagerTemplateRequest {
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

export interface ConfigManagerProps {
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

export function ConfigManager({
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
}: ConfigManagerProps) {
  const { t } = useTranslation()
  const { transition: motionTransition } = useMotionTokens()
  const [activeTab, setActiveTab] = useState<'templates' | 'fields' | 'lists'>('templates')
  const [notice, setNotice] = useState<{
    readonly tone: 'good' | 'danger'
    readonly text: string
  } | null>(null)
  const [partialViewsRetryNeeded, setPartialViewsRetryNeeded] = useState(false)
  const rootRef = useRef<HTMLElement>(null)
  const [query, setQuery] = useState('')
  const [pendingNavigation, setPendingNavigation] = useState<(() => void) | null>(null)
  const discardConfirmOpen = pendingNavigation !== null
  const cancelDiscard = () => setPendingNavigation(null)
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

  // Switching the edited entity is as destructive to its draft as leaving the page.
  const navigate = (go: () => void) => {
    if (busy) return
    if (!hasUnsavedInlineDraft && !newListName.trim()) {
      go()
      return
    }
    const doc = rootRef.current?.ownerDocument ?? document
    const focused = doc.activeElement
    lastFocusedRef.current =
      doc.defaultView && focused instanceof doc.defaultView.HTMLElement ? focused : null
    setPendingNavigation(() => go)
  }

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
      cancelDiscard()
      return
    }
    navigate(() => onOpenChange(false))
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

  useEffect(() => {
    if (open && !hasUnsavedInlineDraft) baseSchemaRawRef.current = schemaRaw ?? undefined
  }, [open, schemaRaw, hasUnsavedInlineDraft])

  if (!open) return null
  const matches = (...labels: (string | undefined)[]) =>
    labels.some((label) => label?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const visibleFields = fieldEntries.filter(
    ([id, field]) =>
      fieldDraft?.fieldId === id ||
      matches(field.name, field.property, t(FIELD_KIND_KEYS[field.kind]))
  )
  const visibleTemplates = templateEntries.filter(([, tpl]) => matches(tpl.name, tpl.description))

  return (
    <>
      <main
        ref={rootRef}
        aria-label={t('configManager.title')}
        className="cb-manager cb-scroll cb-scroll-stable flex h-full w-full flex-col overflow-x-clip overflow-y-auto bg-cb-canvas"
      >
        <Effect
          fade
          blur={{ initialBlur: 4 }}
          slide={{ direction: 'up', offset: 8 }}
          transition={motionTransition.panelIn}
          className="mx-auto flex w-full max-w-cb-content flex-1 flex-col gap-4 px-cb-pad pt-5 pb-14 cb-compact:pt-4 cb-compact:pb-10"
        >
          {notice ? (
            <p
              role={notice.tone === 'danger' ? 'alert' : 'status'}
              className={
                notice.tone === 'danger'
                  ? 'rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3.5 py-2 text-cb-body-sm text-cb-danger'
                  : 'rounded-cb-control border border-solid border-cb-good/30 bg-cb-good-bg px-3.5 py-2 text-cb-body-sm text-cb-good'
              }
            >
              {notice.text}
            </p>
          ) : null}

          <Tabs
            value={activeTab}
            onValueChange={(value) => {
              if (value === 'templates' || value === 'fields' || value === 'lists') {
                if (value !== activeTab)
                  navigate(() => {
                    setActiveTab(value)
                    setQuery('')
                    setFieldDraft(null)
                    setListDraft(null)
                    setNotice(null)
                  })
              }
            }}
            className="flex min-h-0 flex-1 flex-col gap-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <TabsList aria-label={t('configManager.title')}>
                <TabsTrigger animateIcon value="templates">
                  <LayoutTemplate aria-hidden="true" />
                  {t('configManager.tabs.templates')}
                </TabsTrigger>
                <TabsTrigger animateIcon value="fields">
                  <ListTree aria-hidden="true" />
                  {t('configManager.tabs.fields')}
                </TabsTrigger>
                <TabsTrigger animateIcon value="lists">
                  <ListChecks aria-hidden="true" />
                  {t('configManager.tabs.lists')}
                </TabsTrigger>
              </TabsList>
              {activeTab !== 'lists' ? (
                <div className="relative flex w-[250px] max-w-full items-center">
                  <Search
                    className="pointer-events-none absolute left-2.5 size-3.5 text-cb-faint"
                    aria-hidden="true"
                  />
                  <Input
                    type="search"
                    className="h-8 w-full bg-cb-bg pr-7 pl-8 text-cb-body"
                    aria-label={t('configManager.search')}
                    placeholder={t('configManager.search')}
                    value={query}
                    onChange={(evt) => setQuery(evt.currentTarget.value)}
                  />
                  {query.length > 0 ? (
                    <Button
                      animateIcon
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="absolute right-1"
                      aria-label={t('actions.clearSearch')}
                      onClick={() => setQuery('')}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
            {query.trim() &&
            (activeTab === 'templates' ? visibleTemplates : visibleFields).length === 0 ? (
              <output className="py-6 text-center text-cb-body text-cb-label">
                {t('configManager.noMatches')}
              </output>
            ) : null}

            {/* Templates Tab */}
            <TabsContent value="templates" className="flex flex-col gap-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  animateIcon
                  type="button"
                  size="sm"
                  onClick={() => onOpenTemplateBuilder({ mode: 'create' })}
                >
                  <Plus data-icon="inline-start" aria-hidden="true" />
                  {t('configManager.templates.newBlank')}
                </Button>

                <Menu>
                  <MenuTrigger className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                    {t('configManager.templates.fromPreset')}
                    <ChevronDown className="size-3.5 text-cb-label" aria-hidden="true" />
                  </MenuTrigger>
                  <MenuContent container={portalContainer ?? null} align="start">
                    {BUILTIN_TEMPLATE_PRESET_IDS.map((presetId) => (
                      <MenuItem
                        key={presetId}
                        onClick={() => onOpenTemplateBuilder({ mode: 'preset', presetId })}
                      >
                        <LayoutTemplate aria-hidden="true" />
                        {t(PRESET_LABEL_KEYS[presetId])}
                      </MenuItem>
                    ))}
                  </MenuContent>
                </Menu>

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
                <p className="rounded-cb-card border border-solid border-cb-line bg-cb-bg px-4 py-6 text-center text-cb-body text-cb-label">
                  {canBulkLoadStarterPresets
                    ? t('configManager.templates.empty')
                    : t('configManager.templates.nonBlankZeroHint')}
                </p>
              ) : (
                <div className="flex flex-col divide-y divide-cb-line overflow-hidden rounded-cb-card border border-solid border-cb-line bg-cb-bg">
                  {visibleTemplates.map(([tplId, tpl]) => {
                    const refs = countTemplateReferences(allRecords, tplId, {
                      scanComplete
                    })
                    const unverifiableList = [...unreadableRecordPaths, ...refs.unverifiablePaths]
                    const isUnverifiable = !refs.scanComplete || refs.unverifiablePaths.length > 0
                    return (
                      <div key={tplId} className="cb-config-row flex flex-col gap-2 px-4 py-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={cn(
                                  'size-2 shrink-0 rounded-cb-pill',
                                  tpl.enabled ? 'bg-cb-good' : 'bg-cb-outline'
                                )}
                                aria-hidden="true"
                              />
                              <span className="text-[14px] font-cb-heading text-cb-ink">
                                {tpl.name}
                              </span>
                              {!tpl.enabled ? (
                                <Badge variant="neutral">
                                  {t('configManager.templates.disabledBadge')}
                                </Badge>
                              ) : null}
                              <span className="text-cb-caption-lg text-cb-label tabular-nums">
                                {t('configManager.templates.stats', {
                                  fields: tpl.fields.length,
                                  records: refs.recordRefs
                                })}
                              </span>
                            </div>
                            {tpl.description ? (
                              <p className="pl-4 text-cb-body-sm text-cb-label">
                                {tpl.description}
                              </p>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-1">
                            <Button
                              animateIcon
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() =>
                                onOpenTemplateBuilder({ mode: 'edit', templateId: tplId })
                              }
                            >
                              <Pencil data-icon="inline-start" aria-hidden="true" />
                              {t('actions.edit')}
                            </Button>
                            <Button
                              animateIcon
                              type="button"
                              variant="ghost"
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
                              variant="ghost"
                              size="xs"
                              disabled={busy}
                              onClick={() => void handleToggleTemplateEnabled(tplId)}
                            >
                              {tpl.enabled ? t('actions.disable') : t('actions.enable')}
                            </Button>
                            <Button
                              animateIcon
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
                          <p role="alert" className="pl-4 text-cb-caption-lg text-cb-warn">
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
              <p className="rounded-cb-control border border-solid border-cb-line/80 bg-cb-surface px-3.5 py-2 text-cb-caption-lg text-cb-label">
                {t('configManager.fields.lockedHint')}{' '}
                {t('configManager.fields.deleteBlockedNotice')}
              </p>

              {fieldEntries.length === 0 ? (
                <p className="rounded-cb-card border border-solid border-cb-line bg-cb-bg px-4 py-6 text-center text-cb-body text-cb-label">
                  {t('configManager.fields.empty')}
                </p>
              ) : (
                <div className="flex flex-col divide-y divide-cb-line overflow-hidden rounded-cb-card border border-solid border-cb-line bg-cb-bg">
                  <div
                    aria-hidden="true"
                    className="hidden items-center gap-3 bg-cb-subtle px-4 py-2 text-cb-caption font-cb-body text-cb-label md:grid md:grid-cols-cb-fields"
                  >
                    <span>{t('configManager.fields.columnField')}</span>
                    <span>{t('configManager.fields.columnKind')}</span>
                    <span>{t('configManager.fields.columnProperty')}</span>
                    <span>{t('configManager.fields.columnUsage')}</span>
                    <span className="text-right">{t('configManager.fields.columnActions')}</span>
                  </div>

                  {visibleFields.map(([fieldId, field]) => {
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
                      <div key={fieldId} className="cb-config-row flex flex-col px-4 py-3">
                        <div className="flex flex-col gap-2 md:grid md:grid-cols-cb-fields md:items-center md:gap-3">
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={cn(
                                  'size-1.5 shrink-0 rounded-cb-pill',
                                  isEnabled ? 'bg-cb-good' : 'bg-cb-outline'
                                )}
                                aria-hidden="true"
                              />
                              <span className="truncate text-cb-body-lg font-cb-heading text-cb-ink">
                                {field.name}
                              </span>
                              {!isEnabled ? (
                                <Badge variant="neutral">
                                  {t('configManager.fields.disabledBadge')}
                                </Badge>
                              ) : null}
                            </div>
                            <p className="truncate pl-3 text-cb-caption text-cb-label">
                              {usedByNames.length > 0
                                ? t('configManager.fields.usedBy', {
                                    names: usedByNames.join(' · ')
                                  })
                                : t('configManager.fields.usedByNone')}
                            </p>
                          </div>

                          <div className="flex items-center">
                            <Badge variant="neutral">{t(FIELD_KIND_KEYS[field.kind])}</Badge>
                          </div>

                          <div className="flex min-w-0 items-center">
                            {field.property ? (
                              <span className="inline-flex max-w-full items-center gap-1 truncate font-cb-mono text-cb-caption text-cb-text">
                                <Lock
                                  className="size-3 shrink-0 text-cb-faint"
                                  aria-hidden="true"
                                />
                                <span className="truncate">{field.property}</span>
                              </span>
                            ) : (
                              <Badge variant="soft" className="gap-1">
                                <Lock className="size-3" aria-hidden="true" />
                                {t('configManager.fields.encryptedOnly')}
                              </Badge>
                            )}
                          </div>

                          <div className="text-cb-caption-lg text-cb-label tabular-nums">
                            {t('configManager.fields.refCounts', {
                              templates: refs.templateRefs,
                              records: refs.recordRefs
                            })}
                          </div>

                          <div className="flex flex-wrap items-center gap-1 md:justify-end">
                            <Button
                              animateIcon={!isEditing}
                              type="button"
                              variant={isEditing ? 'secondary' : 'outline'}
                              size="xs"
                              onClick={() =>
                                navigate(() =>
                                  setFieldDraft(isEditing ? null : makeFieldDraft(fieldId, field))
                                )
                              }
                            >
                              {isEditing ? (
                                t('actions.cancel')
                              ) : (
                                <>
                                  <Pencil data-icon="inline-start" aria-hidden="true" />
                                  {t('actions.edit')}
                                </>
                              )}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              disabled={busy}
                              onClick={() => void handleToggleFieldEnabled(fieldId)}
                            >
                              {isEnabled ? t('actions.disable') : t('actions.enable')}
                            </Button>
                            {refs.canDelete ? (
                              <Button
                                animateIcon
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                className="text-cb-danger hover:bg-cb-danger-bg hover:text-cb-danger"
                                disabled={busy}
                                aria-label={t('actions.delete')}
                                title={t('actions.delete')}
                                onClick={() => setPendingDeleteFieldId(fieldId)}
                              >
                                <Trash2 aria-hidden="true" />
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        {isUnverifiable ? (
                          <p role="alert" className="mt-1.5 text-cb-caption-lg text-cb-warn">
                            {t('configManager.fields.deleteUnverifiableNotice', {
                              paths: unverifiableList.join(', ')
                            })}
                          </p>
                        ) : null}

                        <Collapsible.Root open={isEditing}>
                          <Collapsible.Panel className="overflow-hidden">
                            {isEditing && fieldDraft ? (
                              <div className="mt-3 flex flex-col gap-3 rounded-cb-control border border-solid border-cb-line bg-cb-surface p-3.5">
                                <div className="grid grid-cols-2 gap-2.5 cb-compact:grid-cols-1">
                                  <label className="flex flex-col gap-1 text-cb-caption-lg text-cb-label">
                                    <span>{t('templateBuilder.fieldKindLabel')}</span>
                                    <Input
                                      value={t(FIELD_KIND_KEYS[field.kind])}
                                      disabled
                                      readOnly
                                    />
                                  </label>
                                  <label className="flex flex-col gap-1 text-cb-caption-lg text-cb-label">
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
                                  <label className="flex flex-col gap-1 text-cb-caption-lg text-cb-label">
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
                                  <label className="flex flex-col gap-1 text-cb-caption-lg text-cb-label">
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
                                  <label className="flex flex-col gap-1 text-cb-caption-lg text-cb-label">
                                    <span>{t('configManager.fields.defaultListLabel')}</span>
                                    <Select
                                      className={SELECT_CLASS}
                                      value={fieldDraft.defaultListId}
                                      onValueChange={(nextValue) =>
                                        setFieldDraft({
                                          ...fieldDraft,
                                          defaultListId: nextValue
                                        })
                                      }
                                      items={[
                                        { value: '', label: t('templateBuilder.listNone') },
                                        ...compatibleLists.map(([value, list]) => ({
                                          value,
                                          label: list.name
                                        }))
                                      ]}
                                    />
                                  </label>
                                ) : null}

                                <div className="flex flex-wrap items-center gap-3 text-cb-body-sm">
                                  {field.kind === 'text' || field.kind === 'password' ? (
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                      <Checkbox
                                        checked={fieldDraft.multiline}
                                        onCheckedChange={(checked) =>
                                          setFieldDraft({
                                            ...fieldDraft,
                                            multiline: checked
                                          })
                                        }
                                      />
                                      {t('templateBuilder.multilineLabel')}
                                    </label>
                                  ) : null}
                                  {field.kind === 'choice' ? (
                                    <>
                                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                        <Checkbox
                                          checked={fieldDraft.multiple}
                                          onCheckedChange={(checked) =>
                                            setFieldDraft({
                                              ...fieldDraft,
                                              multiple: checked
                                            })
                                          }
                                        />
                                        {t('templateBuilder.multipleLabel')}
                                      </label>
                                      <label className="inline-flex items-center gap-1.5 text-cb-text">
                                        <span className="text-cb-label">
                                          {t('templateBuilder.uiLabel')}
                                        </span>
                                        <Select
                                          className={SELECT_CLASS}
                                          value={fieldDraft.ui}
                                          onValueChange={(nextValue) =>
                                            setFieldDraft({
                                              ...fieldDraft,
                                              ui: nextValue === 'select' ? 'select' : 'chips'
                                            })
                                          }
                                          items={[
                                            {
                                              value: 'chips',
                                              label: t('templateBuilder.uiChips')
                                            },
                                            {
                                              value: 'select',
                                              label: t('templateBuilder.uiSelect')
                                            }
                                          ]}
                                        />
                                      </label>
                                    </>
                                  ) : null}
                                  {field.kind === 'choice' || field.kind === 'platform' ? (
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                      <Checkbox
                                        checked={fieldDraft.allowCustom}
                                        onCheckedChange={(checked) =>
                                          setFieldDraft({
                                            ...fieldDraft,
                                            allowCustom: checked
                                          })
                                        }
                                      />
                                      {t('templateBuilder.allowCustomLabel')}
                                    </label>
                                  ) : null}
                                  {field.kind === 'date' ? (
                                    <>
                                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                        <Checkbox
                                          checked={fieldDraft.includeTime}
                                          onCheckedChange={(checked) =>
                                            setFieldDraft({
                                              ...fieldDraft,
                                              includeTime: checked,
                                              ...(checked ? {} : { includeTimezone: false })
                                            })
                                          }
                                        />
                                        {t('templateBuilder.includeTimeLabel')}
                                      </label>
                                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                        <Checkbox
                                          checked={fieldDraft.includeTimezone}
                                          onCheckedChange={(checked) =>
                                            setFieldDraft({
                                              ...fieldDraft,
                                              includeTimezone: checked,
                                              ...(checked ? { includeTime: true } : {})
                                            })
                                          }
                                        />
                                        {t('templateBuilder.includeTimezoneLabel')}
                                      </label>
                                    </>
                                  ) : null}
                                </div>

                                <div className="flex justify-end gap-2">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => navigate(() => setFieldDraft(null))}
                                  >
                                    {t('actions.cancel')}
                                  </Button>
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
                          </Collapsible.Panel>
                        </Collapsible.Root>
                      </div>
                    )
                  })}
                </div>
              )}
            </TabsContent>

            {/* Option Lists Tab: Master-Detail Split */}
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

              <div className="grid gap-4 md:grid-cols-[260px_minmax(0,1fr)] md:items-start">
                {/* Left Sidebar: Existing Lists + New List Card */}
                <div className="flex flex-col gap-3">
                  {listEntries.length > 0 ? (
                    <nav
                      aria-label={t('configManager.lists.selectListLabel')}
                      className="flex flex-col gap-1 rounded-cb-card border border-solid border-cb-line bg-cb-bg p-2"
                    >
                      {listEntries.map(([listId, list]) => {
                        const isSelected = listId === activeListId
                        return (
                          <button
                            key={listId}
                            type="button"
                            aria-current={isSelected ? 'true' : undefined}
                            onClick={() =>
                              navigate(() => {
                                setSelectedListId(listId)
                                setListDraft(makeListDraft(schema, listId))
                                setReuseOptionId('')
                              })
                            }
                            className={cn(
                              'flex w-full items-center justify-between gap-2 rounded-cb-item px-2.5 py-2 text-left text-cb-body transition-colors',
                              isSelected
                                ? 'bg-cb-soft font-cb-body text-cb-accent'
                                : 'text-cb-text hover:bg-cb-subtle hover:text-cb-ink'
                            )}
                          >
                            <span className="truncate">{list.name}</span>
                            <Badge
                              variant="neutral"
                              className="h-[19px] shrink-0 px-1.5 text-cb-badge-sm"
                            >
                              {t(FIELD_KIND_KEYS[list.kind])}
                            </Badge>
                          </button>
                        )
                      })}
                    </nav>
                  ) : null}

                  <div className="flex flex-col gap-2.5 rounded-cb-card border border-solid border-cb-line bg-cb-bg p-3.5">
                    <span className="text-cb-body-sm font-cb-heading text-cb-ink">
                      {t('configManager.lists.createTitle')}
                    </span>
                    <label className="flex flex-col gap-1 text-cb-caption-lg text-cb-label">
                      <span>{t('templateBuilder.newListNameLabel')}</span>
                      <Input
                        value={newListName}
                        placeholder={t('configManager.lists.namePlaceholder')}
                        onChange={(evt) => setNewListName(evt.currentTarget.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-cb-caption-lg text-cb-label">
                      <span>{t('configManager.lists.kindLabel')}</span>
                      <Select
                        className={SELECT_CLASS}
                        value={newListKind}
                        onValueChange={(nextValue) => {
                          if (
                            nextValue === 'platform' ||
                            nextValue === 'choice' ||
                            nextValue === 'phone'
                          ) {
                            setNewListKind(nextValue)
                          }
                        }}
                        items={[
                          { value: 'platform', label: t('configManager.lists.kindPlatform') },
                          { value: 'choice', label: t('configManager.lists.kindChoice') },
                          { value: 'phone', label: t('configManager.lists.kindPhone') }
                        ]}
                      />
                    </label>
                    <Button
                      animateIcon
                      type="button"
                      size="sm"
                      disabled={busy || hasUnsavedInlineDraft}
                      onClick={() => void handleCreateList()}
                    >
                      <Plus data-icon="inline-start" aria-hidden="true" />
                      {t('configManager.lists.createButton')}
                    </Button>
                  </div>
                </div>

                {/* Right Detail Panel: Active List Editor */}
                <div className="min-w-0">
                  {listEntries.length === 0 ? (
                    <p className="rounded-cb-card border border-solid border-cb-line bg-cb-bg px-4 py-8 text-center text-cb-body text-cb-label">
                      {t('configManager.lists.empty')}
                    </p>
                  ) : activeList && activeListDraft ? (
                    <div className="cb-config-row flex flex-col gap-4 rounded-cb-card border border-solid border-cb-line bg-cb-bg p-4">
                      <div className="flex flex-wrap items-end justify-between gap-2.5 border-b border-solid border-cb-line pb-3.5">
                        <label className="flex min-w-[200px] flex-1 flex-col gap-1 text-cb-caption-lg text-cb-label">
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
                          className="rounded-cb-control border border-solid border-cb-warn/40 bg-cb-warn-bg px-3 py-2 text-cb-body-sm text-cb-warn"
                        >
                          {t('configManager.lists.duplicateWarning', {
                            values: duplicateValues.join(', ')
                          })}
                        </p>
                      ) : null}

                      <div className="flex flex-col divide-y divide-cb-line/70">
                        {activeListDraft.items.map((item, idx) => {
                          const opt = activeListDraft.options[item.id] ??
                            schema.options[item.id] ?? { value: '' }
                          const iconKind = opt.icon?.kind ?? 'none'
                          const isHidden = item.enabled === false

                          return (
                            <div
                              key={item.id}
                              className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0"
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
                                  aria-label={t('configManager.lists.aliasesPlaceholder')}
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
                                  <Select
                                    aria-label={t('configManager.lists.colorLabel')}
                                    className={SELECT_CLASS}
                                    value={opt.color ?? ''}
                                    onValueChange={(nextValue) =>
                                      setDraftOptionColor(item.id, nextValue)
                                    }
                                    items={[
                                      { value: '', label: t('configManager.lists.colorNone') },
                                      ...OPTION_COLOR_KEYS.map((value) => ({ value, label: value }))
                                    ]}
                                  />
                                ) : null}
                                {isHidden ? (
                                  <Badge variant="neutral">
                                    {t('configManager.lists.hiddenBadge')}
                                  </Badge>
                                ) : null}
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pl-7">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Select
                                    aria-label={t('configManager.lists.iconLabel')}
                                    className={SELECT_CLASS}
                                    value={iconKind}
                                    onValueChange={(nextValue) => {
                                      if (nextValue === 'none') {
                                        setDraftOptionIcon(item.id, undefined)
                                      } else if (nextValue === 'builtin') {
                                        setDraftOptionIcon(item.id, {
                                          kind: 'builtin',
                                          id: 'globe'
                                        })
                                      } else if (nextValue === 'text') {
                                        setDraftOptionIcon(item.id, {
                                          kind: 'text',
                                          text: opt.value.slice(0, 1) || '•'
                                        })
                                      } else if (nextValue === 'asset') {
                                        const firstAsset = assetIds[0] ?? ''
                                        setDraftOptionIcon(item.id, {
                                          kind: 'asset',
                                          id: firstAsset
                                        })
                                      }
                                    }}
                                    items={[
                                      { value: 'none', label: t('configManager.lists.iconNone') },
                                      {
                                        value: 'builtin',
                                        label: t('configManager.lists.iconBuiltin')
                                      },
                                      { value: 'text', label: t('configManager.lists.iconText') },
                                      { value: 'asset', label: t('configManager.lists.iconAsset') }
                                    ]}
                                  />

                                  {opt.icon?.kind === 'builtin' ? (
                                    <Select
                                      aria-label={t('configManager.lists.iconBuiltin')}
                                      className={SELECT_CLASS}
                                      value={opt.icon.id}
                                      onValueChange={(nextValue) =>
                                        setDraftOptionIcon(item.id, {
                                          kind: 'builtin',
                                          id: nextValue
                                        })
                                      }
                                      items={BUILTIN_ICON_IDS.map((value) => ({
                                        value,
                                        label: value
                                      }))}
                                    />
                                  ) : null}

                                  {opt.icon?.kind === 'text' ? (
                                    <Input
                                      className="w-[96px]"
                                      maxLength={4}
                                      value={opt.icon.text}
                                      aria-label={t('configManager.lists.iconTextPlaceholder')}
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
                                      <Select
                                        aria-label={t('configManager.lists.iconAsset')}
                                        className={SELECT_CLASS}
                                        value={opt.icon.id}
                                        onValueChange={(nextValue) =>
                                          setDraftOptionIcon(item.id, {
                                            kind: 'asset',
                                            id: nextValue
                                          })
                                        }
                                        items={[
                                          {
                                            value: '',
                                            label: t('configManager.lists.iconAssetPlaceholder')
                                          },
                                          ...assetIds.map((value) => ({ value, label: value }))
                                        ]}
                                      />
                                      <Button
                                        animateIcon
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
                                    animateIcon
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
                                    animateIcon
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
                                    animateIcon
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
                                    animateIcon
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    className="text-cb-danger hover:bg-cb-danger-bg hover:text-cb-danger"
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

                      <div className="flex flex-wrap items-center gap-2 border-t border-solid border-cb-line pt-3">
                        <Button
                          animateIcon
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
                            <Select
                              aria-label={t('configManager.lists.reuseOptionPlaceholder')}
                              className={SELECT_CLASS}
                              value={reuseOptionId}
                              onValueChange={(nextValue) => setReuseOptionId(nextValue)}
                              items={[
                                {
                                  value: '',
                                  label: t('configManager.lists.reuseOptionPlaceholder')
                                },
                                ...reusableOptions.map(([value, opt]) => ({
                                  value,
                                  label: opt.value || value
                                }))
                              ]}
                            />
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
              </div>
            </TabsContent>
          </Tabs>
        </Effect>
      </main>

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
                    variant="text"
                    className="px-4"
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
                    variant="text"
                    className="px-4"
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
                      className="px-5"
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
                    variant="text"
                    className="px-4"
                    onClick={() => setPendingDeleteTemplateId(null)}
                  >
                    {t('actions.cancel')}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    className="px-5"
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
                  variant="text"
                  className="px-4"
                  onClick={() => setPendingDeleteFieldId(null)}
                >
                  {t('actions.cancel')}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  className="px-5"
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

      <AlertDialog
        open={discardConfirmOpen}
        onOpenChange={(next) => {
          if (!next) cancelDiscard()
        }}
      >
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
              variant="text"
              className="px-4"
              onClick={() => {
                cancelDiscard()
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
              className="px-4"
              onClick={() => {
                cancelDiscard()
                setFieldDraft(null)
                setListDraft(null)
                setNewListName('')
                pendingNavigation?.()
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
