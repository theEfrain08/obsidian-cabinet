import { Collapsible } from '@animate-ui/react/primitives/base-ui/collapsible'
import { ChevronDown, Lock } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { RefObject, SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { ArrowDown, ArrowUp, Plus, Trash2 } from '@/components/animate-ui/icons'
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
import { Checkbox } from '@/components/ui/checkbox'
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle
} from '@/components/ui/drawer'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

import { formatWorkbenchActionError, getCurrentDisplayLanguage } from './i18n'
import type { WorkbenchActionResult } from './i18n'
import { getLocalizedTemplatePreset, QUICK_FIELD_PRESETS } from './presets'
import type { BuiltinPresetId, LocalizedPresetField, QuickFieldPreset } from './presets'
import { matchPresetFieldToSchema } from './presets'
import {
  FIELD_KIND_SPECS,
  RECORD_ENC_PREFIX,
  SYSTEM_RESERVED_PROPERTIES,
  generateSchemaEntityId,
  parseSchemaConfig,
  suggestFieldPropertyName
} from './records'
import type {
  FieldKind,
  FieldProtection,
  OptionDefinition,
  OptionListDefinition,
  OptionListKind,
  SchemaConfig,
  SharedFieldDefinition,
  TemplateFieldUsage
} from './records'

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

const SELECT_CLASS = 'w-full'

const NEW_LIST_SENTINEL = '__new_list__'
const PRESET_LIST_SENTINEL = '__preset_list__'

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

interface BuilderFieldRow {
  readonly rowKey: string
  readonly source: 'existing' | 'new'
  readonly fieldId: string
  readonly sharedName: string
  readonly kind: FieldKind
  readonly property: string
  readonly defaultListId: string
  readonly label: string
  readonly description: string
  readonly required: boolean
  readonly protection: FieldProtection
  readonly multiline: boolean
  readonly multiple: boolean
  readonly allowCustom: boolean
  readonly ui: 'chips' | 'select'
  readonly includeTime: boolean
  readonly includeTimezone: boolean
  readonly listChoice: string
  readonly newListName: string
  readonly newListItemsText: string
  readonly presetSource?: LocalizedPresetField
  readonly presetMatchIds?: readonly string[]
  readonly presetDecision?: 'reuse' | 'create'
}

type BuilderError =
  | {
      readonly kind: 'key'
      readonly key:
        | 'templateBuilder.validation.templateNameRequired'
        | 'templateBuilder.validation.fieldNameRequired'
        | 'templateBuilder.validation.propertyRequired'
        | 'templateBuilder.validation.listNameRequired'
        | 'templateBuilder.validation.listItemsRequired'
        | 'templateBuilder.validation.saveFailed'
    }
  | {
      readonly kind: 'property'
      readonly key:
        | 'templateBuilder.validation.propertyReserved'
        | 'templateBuilder.validation.propertyEncryptedPrefix'
        | 'templateBuilder.validation.propertyDuplicate'
      readonly property: string
    }
  | {
      readonly kind: 'action'
      readonly reason: Exclude<WorkbenchActionResult, { readonly ok: true }>['reason']
      readonly detail?: string
    }

export interface TemplateBuilderDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly requestCloseRef?: RefObject<(() => void) | null>
  readonly mode: 'create' | 'edit' | 'clone' | 'preset'
  readonly templateId?: string
  readonly sourceTemplateId?: string
  readonly presetId?: BuiltinPresetId
  readonly schema: SchemaConfig
  readonly schemaRaw?: string | null
  readonly portalContainer?: HTMLElement | null
  readonly activeCustomViewName?: string
  readonly onSaveSchema: (
    nextSchema: SchemaConfig,
    options?: {
      readonly baseSchema?: SchemaConfig
      readonly baseSchemaRaw?: string
      readonly templateEditId?: string
    }
  ) => Promise<WorkbenchActionResult>
  readonly onTemplateCreated?: (
    templateId: string,
    addToCurrentView: boolean
  ) => Promise<void> | void
}

function parseListItems(raw: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of raw.split(/[\n,，]+/)) {
    const trimmed = part.trim()
    if (trimmed.length === 0 || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

function compatibleLists(
  schema: SchemaConfig,
  listKind: OptionListKind | undefined
): ReadonlyArray<readonly [string, OptionListDefinition]> {
  if (!listKind) return []
  return Object.entries(schema.lists).filter(([, list]) => list.kind === listKind)
}

function findMatchingListId(
  schema: SchemaConfig,
  kind: OptionListKind,
  name: string
): string | undefined {
  const target = name.trim().toLowerCase()
  for (const [listId, list] of Object.entries(schema.lists)) {
    if (list.kind === kind && list.name.trim().toLowerCase() === target) {
      return listId
    }
  }
  return undefined
}

function buildInitialRows(
  mode: 'create' | 'edit' | 'clone' | 'preset',
  sourceTemplateId: string | undefined,
  presetId: BuiltinPresetId | undefined,
  displayLang: 'en' | 'zh-CN',
  schema: SchemaConfig
): BuilderFieldRow[] {
  if (mode === 'preset' && presetId) {
    const preset = getLocalizedTemplatePreset(presetId, displayLang)
    const takenFieldIds = new Set(Object.keys(schema.fields))
    const takenProps = collectSchemaProperties(schema)
    return preset.fields.map((pf, index): BuilderFieldRow => {
      const spec = FIELD_KIND_SPECS[pf.kind]
      const matches = matchPresetFieldToSchema(schema, pf)
      const firstMatchId = matches[0]
      const matchedDef =
        firstMatchId !== undefined && Object.hasOwn(schema.fields, firstMatchId)
          ? schema.fields[firstMatchId]
          : undefined
      const presetListMatch = pf.list
        ? findMatchingListId(schema, pf.list.kind, pf.list.name)
        : undefined
      if (firstMatchId !== undefined && matchedDef) {
        let listChoice = ''
        if (pf.list) {
          if (presetListMatch && presetListMatch !== matchedDef.list) {
            listChoice = presetListMatch
          } else if (!presetListMatch) {
            listChoice = PRESET_LIST_SENTINEL
          }
        }
        return {
          rowKey: `preset-${index}-${pf.key}`,
          source: 'existing',
          fieldId: firstMatchId,
          sharedName: matchedDef.name,
          kind: matchedDef.kind,
          property: matchedDef.property ?? '',
          defaultListId: matchedDef.list ?? '',
          label: pf.label ?? '',
          description: pf.usageDescription ?? '',
          required: pf.required,
          protection: spec.alwaysEncrypted ? 'encrypted' : pf.protection,
          multiline: pf.multiline || (matchedDef.multiline ?? false),
          multiple: pf.multiple || (matchedDef.multiple ?? false),
          allowCustom: pf.allowCustom || (matchedDef.allowCustom ?? false),
          ui: pf.ui ?? (matchedDef.ui === 'select' ? 'select' : 'chips'),
          includeTime: pf.includeTime || (matchedDef.includeTime ?? false),
          includeTimezone: pf.includeTimezone || (matchedDef.includeTimezone ?? false),
          listChoice,
          newListName: '',
          newListItemsText: '',
          presetSource: pf,
          presetMatchIds: matches,
          presetDecision: 'reuse'
        }
      }
      const fieldId = generateSchemaEntityId('f', takenFieldIds)
      takenFieldIds.add(fieldId)
      const suggestedProp = spec.alwaysEncrypted
        ? ''
        : suggestPresetProperty(pf, takenProps, fieldId)
      if (suggestedProp) takenProps.add(suggestedProp)
      return {
        rowKey: `preset-${index}-${pf.key}`,
        source: 'new',
        fieldId,
        sharedName: pf.name,
        kind: pf.kind,
        property: suggestedProp,
        defaultListId: '',
        label: pf.label ?? '',
        description: pf.usageDescription ?? '',
        required: pf.required,
        protection: spec.alwaysEncrypted ? 'encrypted' : pf.protection,
        multiline: pf.multiline,
        multiple: pf.multiple,
        allowCustom: pf.allowCustom,
        ui: pf.ui ?? 'chips',
        includeTime: pf.includeTime,
        includeTimezone: pf.includeTimezone,
        listChoice: pf.list ? (presetListMatch ?? PRESET_LIST_SENTINEL) : '',
        newListName: '',
        newListItemsText: '',
        presetSource: pf,
        presetMatchIds: [],
        presetDecision: 'create'
      }
    })
  }

  if (
    (mode !== 'edit' && mode !== 'clone') ||
    !sourceTemplateId ||
    !Object.hasOwn(schema.templates, sourceTemplateId)
  ) {
    return []
  }
  const template = schema.templates[sourceTemplateId]
  if (!template) return []
  const rows: BuilderFieldRow[] = []
  for (const usage of template.fields) {
    const fieldDef = Object.hasOwn(schema.fields, usage.id) ? schema.fields[usage.id] : undefined
    if (!fieldDef) continue
    const spec = FIELD_KIND_SPECS[fieldDef.kind]
    rows.push({
      rowKey: usage.id,
      source: 'existing',
      fieldId: usage.id,
      sharedName: fieldDef.name,
      kind: fieldDef.kind,
      property: fieldDef.property ?? '',
      defaultListId: fieldDef.list ?? '',
      label: usage.label ?? '',
      description: usage.description ?? '',
      required: usage.required ?? false,
      protection: spec.alwaysEncrypted ? 'encrypted' : (usage.protection ?? 'public'),
      multiline: usage.multiline ?? fieldDef.multiline ?? false,
      multiple: usage.multiple ?? fieldDef.multiple ?? false,
      allowCustom: usage.allowCustom ?? fieldDef.allowCustom ?? false,
      ui: usage.ui === 'select' || fieldDef.ui === 'select' ? 'select' : 'chips',
      includeTime: usage.includeTime ?? fieldDef.includeTime ?? false,
      includeTimezone: usage.includeTimezone ?? fieldDef.includeTimezone ?? false,
      listChoice: usage.list ?? '',
      newListName: '',
      newListItemsText: ''
    })
  }
  return rows
}

function collectSchemaProperties(schema: SchemaConfig): Set<string> {
  const props = new Set<string>()
  for (const field of Object.values(schema.fields)) {
    if (field.property) props.add(field.property)
  }
  return props
}

function suggestPresetProperty(
  pf: LocalizedPresetField,
  takenProps: ReadonlySet<string>,
  fallbackId: string
): string {
  const seed = pf.property?.trim() || pf.name
  return suggestFieldPropertyName(seed, takenProps, fallbackId)
}

function validateNewProperty(
  property: string,
  takenLower: ReadonlySet<string>
): BuilderError | null {
  const trimmed = property.trim()
  if (trimmed.length === 0) {
    return { kind: 'key', key: 'templateBuilder.validation.propertyRequired' }
  }
  const lower = trimmed.toLowerCase()
  if (SYSTEM_RESERVED_PROPERTIES.has(lower)) {
    return {
      kind: 'property',
      key: 'templateBuilder.validation.propertyReserved',
      property: trimmed
    }
  }
  if (lower.startsWith(RECORD_ENC_PREFIX)) {
    return {
      kind: 'property',
      key: 'templateBuilder.validation.propertyEncryptedPrefix',
      property: trimmed
    }
  }
  if (takenLower.has(lower)) {
    return {
      kind: 'property',
      key: 'templateBuilder.validation.propertyDuplicate',
      property: trimmed
    }
  }
  return null
}

function collectExistingProperties(
  schema: SchemaConfig,
  rows: readonly BuilderFieldRow[],
  excludeRowKey?: string
): Set<string> {
  const props = new Set<string>()
  for (const field of Object.values(schema.fields)) {
    if (field.property) props.add(field.property)
  }
  for (const row of rows) {
    if (row.source === 'new' && row.rowKey !== excludeRowKey && row.property.trim().length > 0) {
      props.add(row.property.trim())
    }
  }
  return props
}

function toLowerSet(values: Iterable<string>): Set<string> {
  const set = new Set<string>()
  for (const value of values) {
    set.add(value.toLowerCase())
  }
  return set
}

export function TemplateBuilderDialog({
  open,
  onOpenChange,
  requestCloseRef,
  mode,
  templateId,
  sourceTemplateId,
  presetId,
  schema,
  schemaRaw = null,
  portalContainer,
  activeCustomViewName,
  onSaveSchema,
  onTemplateCreated
}: TemplateBuilderDialogProps) {
  const { t, i18n } = useTranslation()
  const displayLang = getCurrentDisplayLanguage(i18n)
  const effectiveSourceId = sourceTemplateId ?? templateId
  const wasOpenRef = useRef(false)
  const editSessionIdRef = useRef(0)
  const baseSchemaRef = useRef<SchemaConfig>(schema)
  const baseSchemaRawRef = useRef<string | undefined>(schemaRaw ?? undefined)
  const keepEditingRef = useRef<HTMLButtonElement | null>(null)
  const lastFocusedRef = useRef<HTMLElement | null>(null)
  const addFieldSectionRef = useRef<HTMLElement | null>(null)
  const [initialSnapshot, setInitialSnapshot] = useState('')
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false)

  const [templateName, setTemplateName] = useState('')
  const [templateDesc, setTemplateDesc] = useState('')
  const [rows, setRows] = useState<BuilderFieldRow[]>([])
  const [reuseFieldId, setReuseFieldId] = useState('')

  // Draft controls for adding a new shared field
  const [newName, setNewName] = useState('')
  const [newKind, setNewKind] = useState<FieldKind>('text')
  const [newProperty, setNewProperty] = useState('')
  const [propertyManuallyEdited, setPropertyManuallyEdited] = useState(false)
  const [newRequired, setNewRequired] = useState(false)
  const [newProtection, setNewProtection] = useState<FieldProtection>('public')
  const [newMultiline, setNewMultiline] = useState(false)
  const [newMultiple, setNewMultiple] = useState(false)
  const [newAllowCustom, setNewAllowCustom] = useState(true)
  const [newUi, setNewUi] = useState<'chips' | 'select'>('chips')
  const [newIncludeTime, setNewIncludeTime] = useState(false)
  const [newIncludeTimezone, setNewIncludeTimezone] = useState(false)
  const [newListChoice, setNewListChoice] = useState('')
  const [newListName, setNewListName] = useState('')
  const [newListItemsText, setNewListItemsText] = useState('')

  const [addFieldError, setAddFieldError] = useState<BuilderError | null>(null)
  const [saveError, setSaveError] = useState<BuilderError | null>(null)
  const [saving, setSaving] = useState(false)
  const [addToCurrentView, setAddToCurrentView] = useState(false)

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      editSessionIdRef.current += 1
      baseSchemaRef.current = schema
      baseSchemaRawRef.current = schemaRaw ?? undefined
      const existingTpl =
        (mode === 'edit' || mode === 'clone') &&
        effectiveSourceId &&
        Object.hasOwn(schema.templates, effectiveSourceId)
          ? schema.templates[effectiveSourceId]
          : undefined
      const preset =
        mode === 'preset' && presetId ? getLocalizedTemplatePreset(presetId, displayLang) : null
      const initialName =
        mode === 'clone' && existingTpl
          ? displayLang === 'en'
            ? `${existingTpl.name} (Copy)`
            : `${existingTpl.name} (副本)`
          : mode === 'preset' && preset
            ? preset.name
            : (existingTpl?.name ?? '')
      const initialDesc =
        mode === 'preset' && preset ? preset.description : (existingTpl?.description ?? '')
      const initialRows = buildInitialRows(mode, effectiveSourceId, presetId, displayLang, schema)
      setTemplateName(initialName)
      setTemplateDesc(initialDesc)
      setRows(initialRows)
      setInitialSnapshot(
        JSON.stringify({
          name: initialName,
          desc: initialDesc,
          rows: initialRows,
          addToCurrentView: false
        })
      )
      setDiscardConfirmOpen(false)
      setReuseFieldId('')
      setNewName('')
      setNewKind('text')
      setNewProperty('')
      setPropertyManuallyEdited(false)
      setNewRequired(false)
      setNewProtection('public')
      setNewMultiline(false)
      setNewMultiple(false)
      setNewAllowCustom(true)
      setNewUi('chips')
      setNewIncludeTime(false)
      setNewIncludeTimezone(false)
      setNewListChoice('')
      setNewListName('')
      setNewListItemsText('')
      setAddFieldError(null)
      setSaveError(null)
      setSaving(false)
      setAddToCurrentView(false)
    } else if (!open && wasOpenRef.current) {
      editSessionIdRef.current += 1
      setDiscardConfirmOpen(false)
    }
    wasOpenRef.current = open
  }, [open, mode, effectiveSourceId, presetId, displayLang, schema, schemaRaw])

  const isDirty =
    JSON.stringify({
      name: templateName,
      desc: templateDesc,
      rows,
      addToCurrentView
    }) !== initialSnapshot ||
    newName.trim().length > 0 ||
    newProperty.trim().length > 0 ||
    newListName.trim().length > 0 ||
    newListItemsText.trim().length > 0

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

  const renderError = (error: BuilderError | null): string | null => {
    if (!error) return null
    if (error.kind === 'key') return t(error.key)
    if (error.kind === 'property') return t(error.key, { property: error.property })
    return formatWorkbenchActionError(t, error.reason, error.detail)
  }

  const usedFieldIds = new Set(rows.map((row) => row.fieldId))
  const reusableFields = Object.entries(schema.fields).filter(
    ([id, field]) => field.enabled !== false && !usedFieldIds.has(id)
  )
  const newFieldSpec = FIELD_KIND_SPECS[newKind]
  const newCompatibleLists = compatibleLists(schema, newFieldSpec.listKind)

  const handleNewNameChange = (value: string) => {
    setNewName(value)
    setAddFieldError(null)
    if (!propertyManuallyEdited && !newFieldSpec.alwaysEncrypted) {
      const existingProps = collectExistingProperties(schema, rows)
      const suggested =
        value.trim().length === 0 ? '' : suggestFieldPropertyName(value, existingProps, 'field')
      setNewProperty(suggested)
    }
  }

  const handleNewKindChange = (kind: FieldKind) => {
    const spec = FIELD_KIND_SPECS[kind]
    setNewKind(kind)
    setAddFieldError(null)
    setNewProtection(spec.alwaysEncrypted ? 'encrypted' : 'public')
    setNewListChoice('')
    setNewListName('')
    setNewListItemsText('')
    if (kind !== 'text' && kind !== 'password') {
      setNewMultiline(false)
    }
    if (kind !== 'choice') {
      setNewMultiple(false)
    }
    if (kind !== 'date') {
      setNewIncludeTime(false)
      setNewIncludeTimezone(false)
    }
    if (!spec.alwaysEncrypted && !propertyManuallyEdited && newName.trim().length > 0) {
      const existingProps = collectExistingProperties(schema, rows)
      setNewProperty(suggestFieldPropertyName(newName, existingProps, 'field'))
    }
  }

  const handleApplyQuickPreset = (preset: QuickFieldPreset) => {
    const spec = FIELD_KIND_SPECS[preset.kind]
    const label = preset.label[displayLang]
    setNewName(label)
    setNewKind(preset.kind)
    setNewProtection(spec.alwaysEncrypted ? 'encrypted' : 'public')
    setNewMultiline(preset.multiline ?? false)
    setNewMultiple(preset.multiple ?? false)
    setNewAllowCustom(preset.allowCustom ?? true)
    setNewUi(preset.ui ?? 'chips')
    setNewIncludeTime(false)
    setNewIncludeTimezone(false)
    setNewListChoice('')
    setNewListName('')
    setNewListItemsText('')
    setPropertyManuallyEdited(false)
    if (spec.alwaysEncrypted) {
      setNewProperty('')
    } else {
      const existingProps = collectExistingProperties(schema, rows)
      const seed = preset.suggestedProperty || label
      setNewProperty(suggestFieldPropertyName(seed, existingProps, 'field'))
    }
    setAddFieldError(null)
  }

  const handleAddNewField = () => {
    const trimmedName = newName.trim()
    if (trimmedName.length === 0) {
      setAddFieldError({ kind: 'key', key: 'templateBuilder.validation.fieldNameRequired' })
      return
    }
    const existingFieldIds = new Set([...Object.keys(schema.fields), ...rows.map((r) => r.fieldId)])
    const fieldId = generateSchemaEntityId('f', existingFieldIds)
    let resolvedProp = ''
    if (!newFieldSpec.alwaysEncrypted) {
      const existingProps = collectExistingProperties(schema, rows)
      resolvedProp =
        newProperty.trim() || suggestFieldPropertyName(trimmedName, existingProps, fieldId)
      const propError = validateNewProperty(resolvedProp, toLowerSet(existingProps))
      if (propError) {
        setAddFieldError(propError)
        return
      }
    }

    if (newFieldSpec.listKind && newListChoice === NEW_LIST_SENTINEL) {
      if (newListName.trim().length === 0) {
        setAddFieldError({ kind: 'key', key: 'templateBuilder.validation.listNameRequired' })
        return
      }
      if (parseListItems(newListItemsText).length === 0) {
        setAddFieldError({ kind: 'key', key: 'templateBuilder.validation.listItemsRequired' })
        return
      }
    }

    const row: BuilderFieldRow = {
      rowKey: fieldId,
      source: 'new',
      fieldId,
      sharedName: trimmedName,
      kind: newKind,
      property: resolvedProp,
      defaultListId: newListChoice,
      label: '',
      description: '',
      required: newRequired,
      protection: newFieldSpec.alwaysEncrypted ? 'encrypted' : newProtection,
      multiline: (newKind === 'text' || newKind === 'password') && newMultiline,
      multiple: newKind === 'choice' && newMultiple,
      allowCustom: (newKind === 'choice' || newKind === 'platform') && newAllowCustom,
      ui: newKind === 'choice' ? newUi : 'select',
      includeTime: newKind === 'date' && newIncludeTime,
      includeTimezone: newKind === 'date' && newIncludeTime && newIncludeTimezone,
      listChoice: newListChoice,
      newListName: newListName.trim(),
      newListItemsText
    }

    setRows((prev) => [...prev, row])
    setNewName('')
    setNewProperty('')
    setPropertyManuallyEdited(false)
    setNewRequired(false)
    setNewProtection(newFieldSpec.alwaysEncrypted ? 'encrypted' : 'public')
    setNewMultiline(false)
    setNewIncludeTime(false)
    setNewIncludeTimezone(false)
    setNewListChoice('')
    setNewListName('')
    setNewListItemsText('')
    setAddFieldError(null)
    setSaveError(null)
  }

  const handleReuseField = () => {
    if (!reuseFieldId || !Object.hasOwn(schema.fields, reuseFieldId)) return
    const fieldDef = schema.fields[reuseFieldId]
    if (!fieldDef) return
    const spec = FIELD_KIND_SPECS[fieldDef.kind]
    const row: BuilderFieldRow = {
      rowKey: reuseFieldId,
      source: 'existing',
      fieldId: reuseFieldId,
      sharedName: fieldDef.name,
      kind: fieldDef.kind,
      property: fieldDef.property ?? '',
      defaultListId: fieldDef.list ?? '',
      label: '',
      description: '',
      required: false,
      protection: spec.alwaysEncrypted ? 'encrypted' : 'public',
      multiline: fieldDef.multiline ?? false,
      multiple: fieldDef.multiple ?? false,
      allowCustom: fieldDef.allowCustom ?? false,
      ui: fieldDef.ui === 'select' ? 'select' : 'chips',
      includeTime: fieldDef.includeTime ?? false,
      includeTimezone: fieldDef.includeTimezone ?? false,
      listChoice: '',
      newListName: '',
      newListItemsText: ''
    }
    setRows((prev) => [...prev, row])
    setReuseFieldId('')
    setSaveError(null)
  }

  const handleDetachToNewField = (rowKey: string) => {
    setRows((prev) => {
      const target = prev.find((row) => row.rowKey === rowKey)
      if (!target || target.source !== 'existing') return prev
      const spec = FIELD_KIND_SPECS[target.kind]
      const takenFieldIds = new Set([...Object.keys(schema.fields), ...prev.map((r) => r.fieldId)])
      const nextFieldId = generateSchemaEntityId('f', takenFieldIds)
      const existingProps = collectExistingProperties(schema, prev, rowKey)
      const seed = target.presetSource?.property ?? (target.label.trim() || target.sharedName)
      const nextProperty = spec.alwaysEncrypted
        ? ''
        : suggestFieldPropertyName(seed, existingProps, nextFieldId)
      const nextName = target.presetSource?.name ?? (target.label.trim() || target.sharedName)
      const nextListChoice = target.listChoice.length > 0 ? target.listChoice : target.defaultListId
      return prev.map((row) =>
        row.rowKey === rowKey
          ? {
              ...row,
              source: 'new',
              fieldId: nextFieldId,
              sharedName: nextName,
              property: nextProperty,
              defaultListId: '',
              listChoice: nextListChoice,
              ...(row.presetSource ? { presetDecision: 'create' as const } : {})
            }
          : row
      )
    })
    setSaveError(null)
  }

  const handlePresetMatchToggle = (rowKey: string, decision: 'reuse' | 'create') => {
    if (decision === 'create') {
      handleDetachToNewField(rowKey)
      return
    }
    setRows((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey || !row.presetSource || !row.presetMatchIds?.length) return row
        const matchId = row.presetMatchIds[0]
        if (!matchId || !Object.hasOwn(schema.fields, matchId)) return row
        const matchedDef = schema.fields[matchId]
        if (!matchedDef) return row
        const presetListMatch = row.presetSource.list
          ? findMatchingListId(schema, row.presetSource.list.kind, row.presetSource.list.name)
          : undefined
        let listChoice = ''
        if (row.presetSource.list) {
          if (presetListMatch && presetListMatch !== matchedDef.list) {
            listChoice = presetListMatch
          } else if (!presetListMatch) {
            listChoice = PRESET_LIST_SENTINEL
          }
        }
        return {
          ...row,
          source: 'existing',
          fieldId: matchId,
          sharedName: matchedDef.name,
          property: matchedDef.property ?? '',
          defaultListId: matchedDef.list ?? '',
          listChoice,
          presetDecision: 'reuse'
        }
      })
    )
    setSaveError(null)
  }

  const updateRow = (rowKey: string, patch: Partial<BuilderFieldRow>) => {
    setRows((prev) => prev.map((row) => (row.rowKey === rowKey ? { ...row, ...patch } : row)))
    setSaveError(null)
  }

  const moveRow = (index: number, delta: -1 | 1) => {
    const nextIndex = index + delta
    if (nextIndex < 0 || nextIndex >= rows.length) return
    setRows((prev) => {
      const copy = [...prev]
      const current = copy[index]
      const target = copy[nextIndex]
      if (!current || !target) return prev
      copy[index] = target
      copy[nextIndex] = current
      return copy
    })
  }

  const removeRow = (rowKey: string) => {
    setRows((prev) => prev.filter((row) => row.rowKey !== rowKey))
  }

  const handleSubmit = async (evt: SyntheticEvent<HTMLFormElement>) => {
    evt.preventDefault()
    if (saving) return

    const trimmedTemplateName = templateName.trim()
    if (trimmedTemplateName.length === 0) {
      setSaveError({ kind: 'key', key: 'templateBuilder.validation.templateNameRequired' })
      return
    }

    const nextOptions: Record<string, OptionDefinition> = { ...schema.options }
    const nextLists: Record<string, OptionListDefinition> = { ...schema.lists }
    const nextFields: Record<string, SharedFieldDefinition> = { ...schema.fields }
    const optionIds = new Set(Object.keys(nextOptions))
    const listIds = new Set(Object.keys(nextLists))
    const takenProps = toLowerSet(
      Object.values(schema.fields)
        .map((field) => field.property)
        .filter((prop): prop is string => prop !== undefined && prop.length > 0)
    )

    const nextUsages: TemplateFieldUsage[] = []
    for (const row of rows) {
      const spec = FIELD_KIND_SPECS[row.kind]
      let resolvedListId: string | undefined

      if (spec.listKind && row.listChoice === PRESET_LIST_SENTINEL && row.presetSource?.list) {
        const presetList = row.presetSource.list
        const existingListId = Object.entries(nextLists).find(
          ([, list]) =>
            list.kind === presetList.kind &&
            list.name.trim().toLowerCase() === presetList.name.trim().toLowerCase()
        )?.[0]
        if (existingListId) {
          resolvedListId = existingListId
        } else {
          const newListId = generateSchemaEntityId('l', listIds)
          listIds.add(newListId)
          const listItems = presetList.items.map((item) => {
            const existingOptId = Object.entries(nextOptions).find(
              ([, opt]) => opt.value.trim() === item.value.trim()
            )?.[0]
            let optionId = existingOptId
            if (!optionId) {
              optionId = generateSchemaEntityId('o', optionIds)
              optionIds.add(optionId)
              nextOptions[optionId] = {
                value: item.value,
                ...(item.color !== undefined ? { color: item.color } : {}),
                ...(item.icon !== undefined ? { icon: item.icon } : {}),
                ...(item.aliases !== undefined ? { aliases: [...item.aliases] } : {})
              }
            }
            return {
              id: optionId,
              ...(item.enabled !== undefined ? { enabled: item.enabled } : {})
            }
          })
          nextLists[newListId] = {
            name: presetList.name,
            kind: presetList.kind,
            items: listItems
          }
          resolvedListId = newListId
        }
      } else if (spec.listKind && row.listChoice === NEW_LIST_SENTINEL) {
        const listName = row.newListName.trim()
        if (listName.length === 0) {
          setSaveError({ kind: 'key', key: 'templateBuilder.validation.listNameRequired' })
          return
        }
        const items = parseListItems(row.newListItemsText)
        if (items.length === 0) {
          setSaveError({ kind: 'key', key: 'templateBuilder.validation.listItemsRequired' })
          return
        }
        const newListId = generateSchemaEntityId('l', listIds)
        listIds.add(newListId)
        const listItems = items.map((value) => {
          const optionId = generateSchemaEntityId('o', optionIds)
          optionIds.add(optionId)
          nextOptions[optionId] = { value }
          return { id: optionId }
        })
        nextLists[newListId] = {
          name: listName,
          kind: spec.listKind,
          items: listItems
        }
        resolvedListId = newListId
      } else if (spec.listKind && row.listChoice.length > 0) {
        resolvedListId = row.listChoice
      }

      if (row.source === 'new') {
        const sharedName = row.sharedName.trim()
        if (sharedName.length === 0) {
          setSaveError({ kind: 'key', key: 'templateBuilder.validation.fieldNameRequired' })
          return
        }
        let property: string | undefined
        if (!spec.alwaysEncrypted) {
          const propErr = validateNewProperty(row.property, takenProps)
          if (propErr) {
            setSaveError(propErr)
            return
          }
          property = row.property.trim()
          takenProps.add(property.toLowerCase())
        }
        nextFields[row.fieldId] = {
          name: sharedName,
          kind: row.kind,
          ...(property !== undefined ? { property } : {}),
          ...(resolvedListId !== undefined ? { list: resolvedListId } : {}),
          ...(row.kind === 'choice' ? { multiple: row.multiple, ui: row.ui } : {}),
          ...(row.kind === 'choice' || row.kind === 'platform'
            ? { allowCustom: row.allowCustom }
            : {}),
          ...((row.kind === 'text' || row.kind === 'password') && row.multiline
            ? { multiline: true }
            : {}),
          ...(row.kind === 'date' && row.includeTime ? { includeTime: true } : {}),
          ...(row.kind === 'date' && row.includeTime && row.includeTimezone
            ? { includeTimezone: true }
            : {})
        }
      }

      const usageLabel = row.label.trim()
      const usageDesc = row.description.trim()
      const baseSchemaForUsage = baseSchemaRef.current
      const origTplForUsage =
        mode === 'edit' && templateId && Object.hasOwn(baseSchemaForUsage.templates, templateId)
          ? baseSchemaForUsage.templates[templateId]
          : undefined
      const origUsage = origTplForUsage?.fields.find((u) => u.id === row.fieldId)
      const origFieldDef = Object.hasOwn(baseSchemaForUsage.fields, row.fieldId)
        ? baseSchemaForUsage.fields[row.fieldId]
        : undefined
      const effectiveProtection: FieldProtection = spec.alwaysEncrypted
        ? 'encrypted'
        : row.protection
      const emitProtection =
        spec.alwaysEncrypted ||
        origUsage?.protection !== undefined ||
        effectiveProtection !== 'public'
      const emitList =
        row.source === 'existing' &&
        resolvedListId !== undefined &&
        (origUsage?.list !== undefined || resolvedListId !== origFieldDef?.list)
      const defaultUi = origFieldDef?.ui === 'select' ? 'select' : 'chips'
      const emitChoiceUi =
        row.kind === 'choice' && (origUsage?.ui !== undefined || row.ui !== defaultUi)
      const emitChoiceMultiple =
        row.kind === 'choice' &&
        (origUsage?.multiple !== undefined || row.multiple !== (origFieldDef?.multiple ?? false))
      const emitAllowCustom =
        (row.kind === 'choice' || row.kind === 'platform') &&
        (origUsage?.allowCustom !== undefined ||
          row.allowCustom !== (origFieldDef?.allowCustom ?? false))
      const emitMultiline =
        (row.kind === 'text' || row.kind === 'password') &&
        (origUsage?.multiline !== undefined || row.multiline !== (origFieldDef?.multiline ?? false))
      const usage: TemplateFieldUsage = {
        id: row.fieldId,
        ...(usageLabel.length > 0 ? { label: usageLabel } : {}),
        ...(usageDesc.length > 0 ? { description: usageDesc } : {}),
        ...(emitList ? { list: resolvedListId } : {}),
        ...(row.required ? { required: true } : {}),
        ...(emitProtection ? { protection: effectiveProtection } : {}),
        ...(emitChoiceUi ? { ui: row.ui } : {}),
        ...(emitChoiceMultiple ? { multiple: row.multiple } : {}),
        ...(emitAllowCustom ? { allowCustom: row.allowCustom } : {}),
        ...(emitMultiline ? { multiline: row.multiline } : {}),
        ...(row.kind === 'date' && row.includeTime ? { includeTime: true } : {}),
        ...(row.kind === 'date' && row.includeTime && row.includeTimezone
          ? { includeTimezone: true }
          : {})
      }
      nextUsages.push(usage)
    }

    const baseSchema = baseSchemaRef.current
    const resolvedTemplateId =
      mode === 'edit' && templateId
        ? templateId
        : generateSchemaEntityId('t', new Set(Object.keys(baseSchema.templates)))
    const existingTpl =
      mode === 'edit' && templateId && Object.hasOwn(baseSchema.templates, templateId)
        ? baseSchema.templates[templateId]
        : undefined
    const trimmedDesc = templateDesc.trim()

    const nextSchema: SchemaConfig = {
      ...baseSchema,
      options: { ...baseSchema.options, ...nextOptions },
      lists: { ...baseSchema.lists, ...nextLists },
      fields: { ...baseSchema.fields, ...nextFields },
      templates: {
        ...baseSchema.templates,
        [resolvedTemplateId]: {
          name: trimmedTemplateName,
          enabled: existingTpl?.enabled ?? true,
          ...(trimmedDesc.length > 0 ? { description: trimmedDesc } : {}),
          fields: nextUsages
        }
      }
    }

    const validated = parseSchemaConfig(nextSchema, '_config/schema.json')
    if (!validated.ok) {
      setSaveError({
        kind: 'action',
        reason: 'validation',
        detail: validated.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')
      })
      return
    }

    const sessionId = editSessionIdRef.current
    setSaving(true)
    setSaveError(null)
    try {
      const result = await onSaveSchema(validated.data, {
        baseSchema,
        ...(baseSchemaRawRef.current !== undefined
          ? { baseSchemaRaw: baseSchemaRawRef.current }
          : {}),
        ...(mode === 'edit' && templateId ? { templateEditId: templateId } : {})
      })
      if (editSessionIdRef.current !== sessionId) return
      if (!result.ok) {
        setSaveError({
          kind: 'action',
          reason: result.reason,
          ...(result.detail ? { detail: result.detail } : {})
        })
        return
      }
      if (mode !== 'edit' && onTemplateCreated) {
        await onTemplateCreated(resolvedTemplateId, addToCurrentView)
      }
      if (editSessionIdRef.current !== sessionId) return
      onOpenChange(false)
    } catch (err) {
      if (editSessionIdRef.current !== sessionId) return
      setSaveError({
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

  return (
    <>
      <Drawer
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            requestClose()
          } else {
            onOpenChange(true)
          }
        }}
      >
        <DrawerContent
          container={portalContainer}
          closeLabel={t('actions.close')}
          maxWidthClassName="max-w-[720px]"
        >
          <DrawerHeader>
            <DrawerTitle>
              {mode === 'edit'
                ? t('templateBuilder.editTitle')
                : mode === 'clone'
                  ? t('templateBuilder.cloneTitle')
                  : mode === 'preset'
                    ? t('templateBuilder.presetTitle')
                    : t('templateBuilder.createTitle')}
            </DrawerTitle>
            <DrawerDescription>{t('templateBuilder.description')}</DrawerDescription>
          </DrawerHeader>

          <form
            className="flex min-h-0 flex-1 flex-col"
            noValidate
            onSubmit={(evt) => void handleSubmit(evt)}
          >
            <DrawerBody className="flex flex-col gap-5">
              {saveError ? (
                <p
                  role="alert"
                  className="rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3.5 py-2.5 text-cb-body text-cb-danger"
                >
                  {renderError(saveError)}
                </p>
              ) : null}

              <div className="grid gap-3 md:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="cb-tpl-name" className="text-cb-body-sm font-cb-body text-cb-ink">
                    {t('templateBuilder.nameLabel')}
                  </label>
                  <Input
                    id="cb-tpl-name"
                    value={templateName}
                    placeholder={t('templateBuilder.namePlaceholder')}
                    onChange={(evt) => {
                      setTemplateName(evt.currentTarget.value)
                      setSaveError(null)
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="cb-tpl-desc" className="text-cb-body-sm font-cb-body text-cb-ink">
                    {t('templateBuilder.descLabel')}
                  </label>
                  <Input
                    id="cb-tpl-desc"
                    value={templateDesc}
                    placeholder={t('templateBuilder.descPlaceholder')}
                    onChange={(evt) => {
                      setTemplateDesc(evt.currentTarget.value)
                    }}
                  />
                </div>
              </div>

              <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-cb-body-lg font-cb-heading text-cb-ink">
                    {t('templateBuilder.fieldsSectionTitle')}
                  </h3>
                  <Button
                    animateIcon
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="text-cb-label hover:text-cb-ink"
                    onClick={() => {
                      addFieldSectionRef.current?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'start'
                      })
                    }}
                  >
                    <Plus data-icon="inline-start" aria-hidden="true" />
                    {t('templateBuilder.jumpToAddField')}
                  </Button>
                </div>

                {rows.length === 0 ? (
                  <p className="rounded-cb-control border border-solid border-cb-line bg-cb-subtle px-3.5 py-3 text-cb-body text-cb-label">
                    {t('templateBuilder.fieldsEmpty')}
                  </p>
                ) : (
                  <div className="flex flex-col">
                    {rows.map((row, idx) => {
                      const spec = FIELD_KIND_SPECS[row.kind]
                      const lists = compatibleLists(schema, spec.listKind)
                      const defaultListName =
                        row.defaultListId && Object.hasOwn(schema.lists, row.defaultListId)
                          ? schema.lists[row.defaultListId]?.name
                          : undefined
                      const effectiveLabel = row.label.trim()
                      const displayTitle = effectiveLabel || row.sharedName
                      const kindLabel = t(FIELD_KIND_KEYS[row.kind])
                      const showKindBadge =
                        displayTitle.trim().toLowerCase() !== kindLabel.trim().toLowerCase()
                      return (
                        <Collapsible.Root
                          key={row.rowKey}
                          defaultOpen={idx === 0}
                          className="border-b border-solid border-cb-line"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                            <Collapsible.Trigger className="group flex min-w-0 flex-1 basis-[180px] flex-wrap items-center gap-2 rounded-cb-item px-1 py-2 text-left hover:bg-cb-subtle">
                              <ChevronDown
                                className="size-4 shrink-0 -rotate-90 text-cb-label transition-transform duration-200 group-data-panel-open:rotate-0 motion-reduce:transition-none"
                                aria-hidden="true"
                              />
                              <span className="text-cb-body-lg font-cb-heading text-cb-ink">
                                {displayTitle}
                              </span>
                              {showKindBadge ? <Badge variant="neutral">{kindLabel}</Badge> : null}
                              <Badge variant={row.source === 'existing' ? 'soft' : 'good'}>
                                {row.source === 'existing'
                                  ? t('templateBuilder.reusedBadge')
                                  : t('templateBuilder.newBadge')}
                              </Badge>
                              {!spec.alwaysEncrypted && row.property ? (
                                <span className="inline-flex items-center gap-1 font-cb-mono text-cb-caption text-cb-label">
                                  {row.source === 'existing' ? (
                                    <Lock className="size-3" aria-hidden="true" />
                                  ) : null}
                                  {row.property}
                                </span>
                              ) : null}
                              {row.required ? (
                                <span className="text-xs text-cb-label">
                                  {t('recordEditor.requiredBadge')}
                                </span>
                              ) : null}
                              {row.protection === 'encrypted' || spec.alwaysEncrypted ? (
                                <Lock
                                  className="size-3.5 text-cb-accent"
                                  aria-label={t('templateBuilder.protectionEncrypted')}
                                />
                              ) : null}
                            </Collapsible.Trigger>
                            <div className="flex items-center gap-1">
                              <Button
                                animateIcon
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                disabled={idx === 0}
                                aria-label={t('actions.moveUp')}
                                onClick={() => moveRow(idx, -1)}
                              >
                                <ArrowUp aria-hidden="true" />
                              </Button>
                              <Button
                                animateIcon
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                disabled={idx === rows.length - 1}
                                aria-label={t('actions.moveDown')}
                                onClick={() => moveRow(idx, 1)}
                              >
                                <ArrowDown aria-hidden="true" />
                              </Button>
                              <span className="mx-0.5 h-3.5 w-px bg-cb-line" aria-hidden="true" />
                              <Button
                                animateIcon
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                className="text-cb-label hover:bg-cb-danger-bg hover:text-cb-danger"
                                aria-label={t('actions.remove')}
                                onClick={() => removeRow(row.rowKey)}
                              >
                                <Trash2 aria-hidden="true" />
                              </Button>
                            </div>
                          </div>

                          <Collapsible.Panel className="overflow-hidden">
                            <div className="flex flex-col gap-3 bg-cb-surface p-3">
                              {row.source === 'existing' ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 text-cb-caption-lg text-cb-label">
                                  <span>{t('templateBuilder.propertyLockedHint')}</span>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {row.presetMatchIds && row.presetMatchIds.length > 0 ? (
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="xs"
                                        onClick={() =>
                                          handlePresetMatchToggle(row.rowKey, 'create')
                                        }
                                      >
                                        {t('templateBuilder.presetMatchCreateNew')}
                                      </Button>
                                    ) : mode === 'clone' ? (
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="xs"
                                        onClick={() => handleDetachToNewField(row.rowKey)}
                                      >
                                        {t('templateBuilder.replaceWithNewField')}
                                      </Button>
                                    ) : null}
                                  </div>
                                </div>
                              ) : row.presetMatchIds && row.presetMatchIds.length > 0 ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 text-cb-caption-lg text-cb-label">
                                  <span className="font-cb-mono text-cb-accent">
                                    {row.property}
                                  </span>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="xs"
                                    onClick={() => handlePresetMatchToggle(row.rowKey, 'reuse')}
                                  >
                                    {t('templateBuilder.presetMatchReuse')}
                                  </Button>
                                </div>
                              ) : null}

                              <div className="grid gap-2.5 md:grid-cols-2">
                                <div className="flex flex-col gap-1">
                                  <label
                                    htmlFor={`cb-row-label-${row.rowKey}`}
                                    className="text-cb-caption-lg text-cb-label"
                                  >
                                    {t('templateBuilder.aliasLabel')}
                                  </label>
                                  <Input
                                    id={`cb-row-label-${row.rowKey}`}
                                    value={row.label}
                                    placeholder={t('templateBuilder.aliasPlaceholder', {
                                      name: row.sharedName
                                    })}
                                    onChange={(evt) =>
                                      updateRow(row.rowKey, { label: evt.currentTarget.value })
                                    }
                                  />
                                  {effectiveLabel.length > 0 &&
                                  effectiveLabel !== row.sharedName ? (
                                    <span className="text-cb-caption text-cb-accent">
                                      {t('templateBuilder.sharesColumnHint', {
                                        name: row.sharedName
                                      })}
                                    </span>
                                  ) : null}
                                </div>

                                <div className="flex flex-col gap-1">
                                  <label
                                    htmlFor={`cb-row-desc-${row.rowKey}`}
                                    className="text-cb-caption-lg text-cb-label"
                                  >
                                    {t('templateBuilder.fieldDescLabel')}
                                  </label>
                                  <Input
                                    id={`cb-row-desc-${row.rowKey}`}
                                    value={row.description}
                                    placeholder={t('templateBuilder.fieldDescPlaceholder')}
                                    onChange={(evt) =>
                                      updateRow(row.rowKey, {
                                        description: evt.currentTarget.value
                                      })
                                    }
                                  />
                                </div>
                              </div>

                              <div className="flex flex-col gap-2.5 text-cb-body-sm">
                                <div className="flex flex-wrap items-center gap-3">
                                  {!spec.alwaysEncrypted ? (
                                    <label className="inline-flex items-center gap-1.5 text-cb-text">
                                      <span className="text-cb-label">
                                        {t('templateBuilder.protectionLabel')}
                                      </span>
                                      <Select
                                        className="h-cb-control-sm text-cb-body-sm"
                                        value={row.protection}
                                        onValueChange={(nextValue) =>
                                          updateRow(row.rowKey, {
                                            protection:
                                              nextValue === 'encrypted' ? 'encrypted' : 'public'
                                          })
                                        }
                                        items={[
                                          {
                                            value: 'public',
                                            label: t('templateBuilder.protectionPublic')
                                          },
                                          {
                                            value: 'encrypted',
                                            label: t('templateBuilder.protectionEncrypted')
                                          }
                                        ]}
                                      />
                                    </label>
                                  ) : (
                                    <Badge variant="soft">
                                      {t('templateBuilder.protectionAlwaysEncrypted')}
                                    </Badge>
                                  )}

                                  {row.kind === 'choice' ? (
                                    <label className="inline-flex items-center gap-1.5 text-cb-text">
                                      <span className="text-cb-label">
                                        {t('templateBuilder.uiLabel')}
                                      </span>
                                      <Select
                                        className="h-cb-control-sm text-cb-body-sm"
                                        value={row.ui}
                                        onValueChange={(nextValue) =>
                                          updateRow(row.rowKey, {
                                            ui: nextValue === 'select' ? 'select' : 'chips'
                                          })
                                        }
                                        items={[
                                          { value: 'chips', label: t('templateBuilder.uiChips') },
                                          { value: 'select', label: t('templateBuilder.uiSelect') }
                                        ]}
                                      />
                                    </label>
                                  ) : null}
                                </div>

                                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                    <Checkbox
                                      checked={row.required}
                                      onCheckedChange={(checked) =>
                                        updateRow(row.rowKey, { required: checked })
                                      }
                                    />
                                    {t('templateBuilder.requiredLabel')}
                                  </label>

                                  {row.kind === 'text' || row.kind === 'password' ? (
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                      <Checkbox
                                        checked={row.multiline}
                                        onCheckedChange={(checked) =>
                                          updateRow(row.rowKey, { multiline: checked })
                                        }
                                      />
                                      {t('templateBuilder.multilineLabel')}
                                    </label>
                                  ) : null}

                                  {row.kind === 'choice' ? (
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                      <Checkbox
                                        checked={row.multiple}
                                        onCheckedChange={(checked) =>
                                          updateRow(row.rowKey, { multiple: checked })
                                        }
                                      />
                                      {t('templateBuilder.multipleLabel')}
                                    </label>
                                  ) : null}

                                  {row.kind === 'choice' || row.kind === 'platform' ? (
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                      <Checkbox
                                        checked={row.allowCustom}
                                        onCheckedChange={(checked) =>
                                          updateRow(row.rowKey, {
                                            allowCustom: checked
                                          })
                                        }
                                      />
                                      {t('templateBuilder.allowCustomLabel')}
                                    </label>
                                  ) : null}

                                  {row.kind === 'date' ? (
                                    <>
                                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                        <Checkbox
                                          checked={row.includeTime}
                                          onCheckedChange={(checked) =>
                                            updateRow(row.rowKey, {
                                              includeTime: checked,
                                              ...(checked ? {} : { includeTimezone: false })
                                            })
                                          }
                                        />
                                        {t('templateBuilder.includeTimeLabel')}
                                      </label>
                                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                                        <Checkbox
                                          checked={row.includeTimezone}
                                          onCheckedChange={(checked) =>
                                            updateRow(row.rowKey, {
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
                              </div>

                              {spec.listKind ? (
                                <div className="flex flex-col gap-2">
                                  <label className="flex flex-col gap-1 text-cb-caption-lg text-cb-label">
                                    <span>{t('templateBuilder.listLabel')}</span>
                                    <Select
                                      className={SELECT_CLASS}
                                      value={row.listChoice}
                                      onValueChange={(nextValue) =>
                                        updateRow(row.rowKey, { listChoice: nextValue })
                                      }
                                      items={[
                                        {
                                          value: '',
                                          label:
                                            row.source === 'existing' && defaultListName
                                              ? t('templateBuilder.listFollowDefault', {
                                                  name: defaultListName
                                                })
                                              : t('templateBuilder.listNone')
                                        },
                                        ...(row.presetSource?.list
                                          ? [
                                              {
                                                value: PRESET_LIST_SENTINEL,
                                                label: row.presetSource.list.name
                                              }
                                            ]
                                          : []),
                                        ...lists.map(([value, list]) => ({
                                          value,
                                          label: list.name
                                        })),
                                        {
                                          value: NEW_LIST_SENTINEL,
                                          label: t('templateBuilder.listCreateNew')
                                        }
                                      ]}
                                    />
                                  </label>

                                  {row.listChoice === NEW_LIST_SENTINEL ? (
                                    <div className="grid gap-2 rounded-cb-control border border-solid border-cb-line bg-cb-bg p-2.5 md:grid-cols-2">
                                      <Input
                                        value={row.newListName}
                                        placeholder={t('templateBuilder.newListNamePlaceholder')}
                                        onChange={(evt) =>
                                          updateRow(row.rowKey, {
                                            newListName: evt.currentTarget.value
                                          })
                                        }
                                      />
                                      <Textarea
                                        className="min-h-cb-textarea-sm"
                                        value={row.newListItemsText}
                                        placeholder={t('templateBuilder.newListItemsPlaceholder')}
                                        onChange={(evt) =>
                                          updateRow(row.rowKey, {
                                            newListItemsText: evt.currentTarget.value
                                          })
                                        }
                                      />
                                    </div>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          </Collapsible.Panel>
                        </Collapsible.Root>
                      )
                    })}
                  </div>
                )}
              </section>

              {/* Reuse existing shared field */}
              <section className="flex flex-col gap-2 rounded-cb-card border border-solid border-cb-line bg-cb-subtle/60 p-3.5">
                <h3 className="text-cb-body font-cb-heading text-cb-ink">
                  {t('templateBuilder.reuseFieldTitle')}
                </h3>
                {reusableFields.length === 0 ? (
                  <p className="text-cb-body-sm text-cb-label">
                    {t('templateBuilder.allFieldsInTemplate')}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      aria-label={t('templateBuilder.reuseFieldTitle')}
                      className={`${SELECT_CLASS} flex-1`}
                      value={reuseFieldId}
                      onValueChange={(nextValue) => setReuseFieldId(nextValue)}
                      items={[
                        { value: '', label: t('templateBuilder.reuseFieldPlaceholder') },
                        ...reusableFields.map(([value, field]) => ({
                          value,
                          label:
                            field.name +
                            ' (' +
                            t(FIELD_KIND_KEYS[field.kind]) +
                            (field.property ? ' · ' + field.property : '') +
                            ')'
                        }))
                      ]}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!reuseFieldId}
                      onClick={handleReuseField}
                    >
                      {t('templateBuilder.reuseFieldButton')}
                    </Button>
                  </div>
                )}
              </section>

              {/* Add new shared field */}
              <section
                ref={addFieldSectionRef}
                className="flex flex-col gap-3 rounded-cb-card border border-solid border-cb-line bg-cb-subtle/60 p-3.5"
              >
                <h3 className="text-cb-body font-cb-heading text-cb-ink">
                  {t('templateBuilder.addNewFieldTitle')}
                </h3>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-cb-caption-lg text-cb-label">
                    {t('templateBuilder.quickPresetsTitle')}
                  </span>
                  {QUICK_FIELD_PRESETS.map((preset) => (
                    <Button
                      key={preset.id}
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => handleApplyQuickPreset(preset)}
                    >
                      {preset.label[displayLang]}
                    </Button>
                  ))}
                </div>

                {addFieldError ? (
                  <p
                    role="alert"
                    className="rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3 py-2 text-cb-body-sm text-cb-danger"
                  >
                    {renderError(addFieldError)}
                  </p>
                ) : null}

                <div className="grid gap-2.5 md:grid-cols-3">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="cb-new-field-name" className="text-cb-caption-lg text-cb-label">
                      {t('templateBuilder.fieldNameLabel')}
                    </label>
                    <Input
                      id="cb-new-field-name"
                      value={newName}
                      placeholder={t('templateBuilder.fieldNamePlaceholder')}
                      onChange={(evt) => handleNewNameChange(evt.currentTarget.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="cb-new-field-kind" className="text-cb-caption-lg text-cb-label">
                      {t('templateBuilder.fieldKindLabel')}
                    </label>
                    <Select
                      id="cb-new-field-kind"
                      className={SELECT_CLASS}
                      value={newKind}
                      onValueChange={(nextValue) => {
                        const chosen = nextValue
                        const found = FIELD_KIND_ORDER.find((kind) => kind === chosen)
                        if (found) handleNewKindChange(found)
                      }}
                      items={FIELD_KIND_ORDER.map((value) => ({
                        value,
                        label: t(FIELD_KIND_KEYS[value])
                      }))}
                    />
                  </div>
                  {!newFieldSpec.alwaysEncrypted ? (
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="cb-new-field-prop"
                        className="text-cb-caption-lg text-cb-label"
                      >
                        {t('templateBuilder.propertyLabel')}
                      </label>
                      <Input
                        id="cb-new-field-prop"
                        value={newProperty}
                        placeholder={t('templateBuilder.propertyPlaceholder')}
                        onChange={(evt) => {
                          setPropertyManuallyEdited(true)
                          setNewProperty(evt.currentTarget.value)
                          setAddFieldError(null)
                        }}
                      />
                      {newProperty.trim().length > 0 ? (
                        <span className="font-cb-mono text-cb-caption text-cb-label">
                          {t('templateBuilder.propertyPreview', { property: newProperty.trim() })}
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <div className="flex flex-col justify-end gap-1">
                      <Badge variant="soft" className="w-fit">
                        {t('templateBuilder.protectionAlwaysEncrypted')}
                      </Badge>
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-2.5 text-cb-body-sm">
                  {!newFieldSpec.alwaysEncrypted || newKind === 'choice' ? (
                    <div className="flex flex-wrap items-center gap-3">
                      {!newFieldSpec.alwaysEncrypted ? (
                        <label className="inline-flex items-center gap-1.5 text-cb-text">
                          <span className="text-cb-label">
                            {t('templateBuilder.protectionLabel')}
                          </span>
                          <Select
                            className="h-cb-control-sm text-cb-body-sm"
                            value={newProtection}
                            onValueChange={(nextValue) =>
                              setNewProtection(nextValue === 'encrypted' ? 'encrypted' : 'public')
                            }
                            items={[
                              { value: 'public', label: t('templateBuilder.protectionPublic') },
                              {
                                value: 'encrypted',
                                label: t('templateBuilder.protectionEncrypted')
                              }
                            ]}
                          />
                        </label>
                      ) : null}

                      {newKind === 'choice' ? (
                        <label className="inline-flex items-center gap-1.5 text-cb-text">
                          <span className="text-cb-label">{t('templateBuilder.uiLabel')}</span>
                          <Select
                            className="h-cb-control-sm text-cb-body-sm"
                            value={newUi}
                            onValueChange={(nextValue) =>
                              setNewUi(nextValue === 'select' ? 'select' : 'chips')
                            }
                            items={[
                              { value: 'chips', label: t('templateBuilder.uiChips') },
                              { value: 'select', label: t('templateBuilder.uiSelect') }
                            ]}
                          />
                        </label>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                      <Checkbox
                        checked={newRequired}
                        onCheckedChange={(checked) => setNewRequired(checked)}
                      />
                      {t('templateBuilder.requiredLabel')}
                    </label>

                    {newKind === 'text' || newKind === 'password' ? (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                        <Checkbox
                          checked={newMultiline}
                          onCheckedChange={(checked) => setNewMultiline(checked)}
                        />
                        {t('templateBuilder.multilineLabel')}
                      </label>
                    ) : null}

                    {newKind === 'choice' ? (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                        <Checkbox
                          checked={newMultiple}
                          onCheckedChange={(checked) => setNewMultiple(checked)}
                        />
                        {t('templateBuilder.multipleLabel')}
                      </label>
                    ) : null}

                    {newKind === 'choice' || newKind === 'platform' ? (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                        <Checkbox
                          checked={newAllowCustom}
                          onCheckedChange={(checked) => setNewAllowCustom(checked)}
                        />
                        {t('templateBuilder.allowCustomLabel')}
                      </label>
                    ) : null}

                    {newKind === 'date' ? (
                      <>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                          <Checkbox
                            checked={newIncludeTime}
                            onCheckedChange={(checked) => {
                              setNewIncludeTime(checked)
                              if (!checked) setNewIncludeTimezone(false)
                            }}
                          />
                          {t('templateBuilder.includeTimeLabel')}
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-cb-text">
                          <Checkbox
                            checked={newIncludeTimezone}
                            onCheckedChange={(checked) => {
                              setNewIncludeTimezone(checked)
                              if (checked) setNewIncludeTime(true)
                            }}
                          />
                          {t('templateBuilder.includeTimezoneLabel')}
                        </label>
                      </>
                    ) : null}
                  </div>
                </div>

                {newFieldSpec.listKind ? (
                  <div className="flex flex-col gap-2">
                    <label className="flex flex-col gap-1 text-cb-caption-lg text-cb-label">
                      <span>{t('templateBuilder.listLabel')}</span>
                      <Select
                        className={SELECT_CLASS}
                        value={newListChoice}
                        onValueChange={(nextValue) => {
                          setNewListChoice(nextValue)
                          setAddFieldError(null)
                        }}
                        items={[
                          { value: '', label: t('templateBuilder.listNone') },
                          ...newCompatibleLists.map(([value, list]) => ({
                            value,
                            label: list.name
                          })),
                          { value: NEW_LIST_SENTINEL, label: t('templateBuilder.listCreateNew') }
                        ]}
                      />
                    </label>
                    {newListChoice === NEW_LIST_SENTINEL ? (
                      <div className="grid gap-2 md:grid-cols-2">
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor="cb-new-list-name"
                            className="text-cb-caption-lg text-cb-label"
                          >
                            {t('templateBuilder.newListNameLabel')}
                          </label>
                          <Input
                            id="cb-new-list-name"
                            value={newListName}
                            placeholder={t('templateBuilder.newListNamePlaceholder')}
                            onChange={(evt) => {
                              setNewListName(evt.currentTarget.value)
                              setAddFieldError(null)
                            }}
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor="cb-new-list-items"
                            className="text-cb-caption-lg text-cb-label"
                          >
                            {t('templateBuilder.newListItemsLabel')}
                          </label>
                          <Textarea
                            id="cb-new-list-items"
                            className="min-h-cb-textarea-sm"
                            value={newListItemsText}
                            placeholder={t('templateBuilder.newListItemsPlaceholder')}
                            onChange={(evt) => {
                              setNewListItemsText(evt.currentTarget.value)
                              setAddFieldError(null)
                            }}
                          />
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <div>
                  <Button
                    animateIcon
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddNewField}
                  >
                    <Plus data-icon="inline-start" aria-hidden="true" />
                    {t('templateBuilder.addNewFieldButton')}
                  </Button>
                </div>
              </section>
            </DrawerBody>

            <DrawerFooter className="items-center gap-2">
              {mode !== 'edit' && activeCustomViewName ? (
                <label className="mr-auto inline-flex cursor-pointer items-center gap-2 text-cb-body-sm text-cb-text">
                  <Checkbox
                    checked={addToCurrentView}
                    onCheckedChange={(checked) => setAddToCurrentView(checked)}
                  />
                  {t('templateBuilder.addToCurrentViewLabel', { name: activeCustomViewName })}
                </label>
              ) : null}
              <div className="ml-auto flex items-center gap-2">
                <Button
                  type="button"
                  variant="text"
                  className="px-4"
                  disabled={saving}
                  onClick={requestClose}
                >
                  {t('actions.cancel')}
                </Button>
                <Button type="submit" className="px-5" disabled={saving}>
                  {saving ? t('actions.saving') : t('actions.save')}
                </Button>
              </div>
            </DrawerFooter>
          </form>
        </DrawerContent>
      </Drawer>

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
              variant="text"
              className="px-4"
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
              className="px-4"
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
