import { ScrollFade } from '@animate-ui/react/primitives/effects/scroll-fade'
import {
  ReducedMotionConfig,
  useMotionTokens,
  useShouldReduceMotion
} from '@animate-ui/react/utils/motion'
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Hash,
  Plus,
  Tag,
  ToggleRight,
  Type,
  X
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ArrowLeft, Filter } from '@/components/animate-ui/icons'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Input } from '@/components/ui/input'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SlidingCount } from '@/components/ui/sliding-count'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useListStagger } from '@/components/ui/use-list-stagger'

import { OptionIconView } from './OptionIconView'
import { findMatchingOption } from './records'
import type { ParsedRecord, SchemaConfig } from './records'
import {
  EMPTY_TABLE_FILTER_STATE,
  SYSTEM_COL_TEMPLATE,
  collectColumnFilterOptions,
  getFilterOperatorsForKind,
  isFilterRuleActive
} from './views'
import type {
  ColumnFilterOperator,
  ColumnFilterRule,
  FilterFieldKind,
  TableFilterState
} from './views'

export interface ViewFilterFieldOption {
  readonly fieldId: string
  readonly label: string
  readonly scopeHint: string
  readonly kind: FilterFieldKind
  readonly listId?: string
}

const FILTER_ROW_CLASS =
  'relative z-1 flex min-h-8.5 w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 text-left text-cb-body text-cb-text transition-colors outline-none select-none hover:text-cb-accent focus-visible:bg-cb-accent/15 focus-visible:text-cb-accent [&_svg]:size-[15px] [&_svg]:shrink-0'

interface HoverRowRect {
  readonly top: number
  readonly height: number
}

function GlidingListSurface({ rect }: { readonly rect: HoverRowRect | null }) {
  const motionTokens = useMotionTokens()
  const reduce = useShouldReduceMotion()
  const moveTransition = reduce ? motionTokens.transition.instant : motionTokens.spring.highlight
  return (
    <AnimatePresence initial={false}>
      {rect ? (
        <motion.div
          key="row-highlight"
          aria-hidden="true"
          initial={{ opacity: 0, y: rect.top, height: rect.height }}
          animate={{
            opacity: 1,
            y: rect.top,
            height: rect.height,
            transition: {
              opacity: motionTokens.transition.color,
              y: moveTransition,
              height: moveTransition
            }
          }}
          exit={{ opacity: 0, transition: motionTokens.transition.color }}
          className="pointer-events-none absolute inset-x-0 top-0 z-0 rounded-lg bg-cb-accent/15"
        />
      ) : null}
    </AnimatePresence>
  )
}

interface ClearableFilterInputProps {
  readonly value: string
  readonly placeholder: string
  readonly ariaLabel?: string
  readonly clearAriaLabel: string
  readonly inputMode?: 'decimal'
  readonly className?: string
  readonly onChange: (nextValue: string) => void
  readonly onClear: () => void
  readonly onEnter?: () => void
}

function ClearableFilterInput({
  value,
  placeholder,
  ariaLabel,
  clearAriaLabel,
  inputMode,
  className,
  onChange,
  onClear,
  onEnter
}: ClearableFilterInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  return (
    <div className="relative flex items-center">
      <Input
        ref={inputRef}
        type="text"
        inputMode={inputMode}
        value={value}
        aria-label={ariaLabel}
        placeholder={placeholder}
        className={cn('h-8 text-cb-caption-lg', value.length > 0 && 'pr-8', className)}
        onChange={(evt) => onChange(evt.currentTarget.value)}
        onKeyDown={
          onEnter
            ? (evt) => {
                if (evt.key === 'Enter') onEnter()
              }
            : undefined
        }
      />
      {value.length > 0 ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="absolute right-1 text-cb-faint hover:text-cb-ink"
          aria-label={clearAriaLabel}
          onClick={() => {
            onClear()
            inputRef.current?.focus()
          }}
        >
          <X aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  )
}

let nextFilterRuleSeq = 0

function createFilterRuleId(): string {
  nextFilterRuleSeq += 1
  return `fr_${nextFilterRuleSeq}`
}

function toLocalIsoDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const OPERATOR_LABEL_KEYS = {
  in: 'workbench.table.filterOpIn',
  not_in: 'workbench.table.filterOpNotIn',
  is_true: 'workbench.table.filterOpIsTrue',
  is_false: 'workbench.table.filterOpIsFalse',
  contains: 'workbench.table.filterOpContains',
  not_contains: 'workbench.table.filterOpNotContains',
  eq: 'workbench.table.filterOpEq',
  empty: 'workbench.table.filterOpEmpty',
  not_empty: 'workbench.table.filterOpNotEmpty',
  before: 'workbench.table.filterOpBefore',
  after: 'workbench.table.filterOpAfter',
  gte: 'workbench.table.filterOpGte',
  lte: 'workbench.table.filterOpLte',
  eq_num: 'workbench.table.filterOpEqNum'
} as const satisfies Record<ColumnFilterOperator, string>

const KIND_HINT_KEYS = {
  system: 'workbench.table.filterKindMulti',
  platform: 'workbench.table.filterKindMulti',
  choice: 'workbench.table.filterKindMulti',
  boolean: 'workbench.table.filterKindBoolean',
  date: 'workbench.table.filterKindDate',
  number: 'workbench.table.filterKindNumber',
  text: 'workbench.table.filterKindText',
  email: 'workbench.table.filterKindText',
  url: 'workbench.table.filterKindText',
  phone: 'workbench.table.filterKindText',
  password: 'workbench.table.filterKindText',
  totp: 'workbench.table.filterKindText'
} as const satisfies Record<FilterFieldKind, string>

function getOperatorLabelKey(operator: ColumnFilterOperator) {
  return OPERATOR_LABEL_KEYS[operator]
}

function getKindHintKey(kind: FilterFieldKind) {
  return KIND_HINT_KEYS[kind]
}

function FilterKindIcon({
  kind,
  className = 'size-3.5 shrink-0 text-cb-faint'
}: {
  readonly kind: FilterFieldKind
  readonly className?: string
}) {
  switch (kind) {
    case 'system':
    case 'platform':
    case 'choice':
      return <Tag className={className} aria-hidden="true" />
    case 'boolean':
      return <ToggleRight className={className} aria-hidden="true" />
    case 'date':
      return <Calendar className={className} aria-hidden="true" />
    case 'number':
      return <Hash className={className} aria-hidden="true" />
    default:
      return <Type className={className} aria-hidden="true" />
  }
}

function formatOptionDisplayLabel(schema: SchemaConfig, fieldId: string, rawValue: string): string {
  if (fieldId === SYSTEM_COL_TEMPLATE) {
    return Object.hasOwn(schema.templates, rawValue)
      ? (schema.templates[rawValue]?.name ?? rawValue)
      : rawValue
  }
  return rawValue
}

function isMultiSelectKind(kind: FilterFieldKind): boolean {
  return kind === 'system' || kind === 'platform' || kind === 'choice'
}

function updateRuleInState(
  state: TableFilterState,
  ruleId: string,
  updater: (rule: ColumnFilterRule) => ColumnFilterRule
): TableFilterState {
  return {
    ...state,
    rules: state.rules.map((item) => (item.id === ruleId ? updater(item) : item))
  }
}

function removeRuleFromState(state: TableFilterState, ruleId: string): TableFilterState {
  const nextRules = state.rules.filter((item) => item.id !== ruleId)
  return nextRules.length === 0 ? EMPTY_TABLE_FILTER_STATE : { ...state, rules: nextRules }
}

function pruneInactiveDraftRules(state: TableFilterState): TableFilterState {
  const active = state.rules.filter(isFilterRuleActive)
  if (active.length === state.rules.length) return state
  return active.length === 0 ? EMPTY_TABLE_FILTER_STATE : { ...state, rules: active }
}

interface FilterRuleValueEditorProps {
  readonly schema: SchemaConfig
  readonly records: readonly ParsedRecord[]
  readonly field: ViewFilterFieldOption
  readonly rule: ColumnFilterRule
  readonly iconAssetsById: Readonly<Record<string, string>>
  readonly onUpdateRule: (updater: (rule: ColumnFilterRule) => ColumnFilterRule) => void
  readonly onBack?: () => void
  readonly onDone?: () => void
}

function FilterRuleValueEditor({
  schema,
  records,
  field,
  rule,
  iconAssetsById,
  onUpdateRule,
  onBack,
  onDone
}: FilterRuleValueEditorProps) {
  const { t } = useTranslation()
  const motionTokens = useMotionTokens()
  const reduce = useShouldReduceMotion()
  const [optionSearch, setOptionSearch] = useState('')
  const [hoveredOptionRect, setHoveredOptionRect] = useState<HoverRowRect | null>(null)

  const operators = getFilterOperatorsForKind(field.kind)
  const activeSpec =
    operators.find((spec) => spec.operator === rule.operator) ?? operators[0] ?? null
  const multiSelect = isMultiSelectKind(field.kind)
  const optionListRef = useListStagger(multiSelect && Boolean(activeSpec?.needsValue))

  const baseOptions = useMemo(
    () => (multiSelect ? collectColumnFilterOptions(schema, records, field.fieldId) : []),
    [multiSelect, schema, records, field.fieldId]
  )

  const collectedOptions = useMemo(() => {
    if (!multiSelect) return []
    const present = new Set(baseOptions.map((opt) => opt.value))
    const extras = rule.values
      .filter((val) => !present.has(val))
      .map((value) => ({ value, count: 0 }))
    return extras.length > 0 ? [...baseOptions, ...extras] : baseOptions
  }, [multiSelect, baseOptions, rule.values])

  const filteredOptions = useMemo(() => {
    if (!multiSelect) return []
    const term = optionSearch.trim().toLowerCase()
    if (term.length === 0) return collectedOptions
    return collectedOptions.filter((opt) =>
      formatOptionDisplayLabel(schema, field.fieldId, opt.value).toLowerCase().includes(term)
    )
  }, [multiSelect, optionSearch, collectedOptions, schema, field.fieldId])

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex min-h-6 min-w-0 items-center gap-1.5 border-b border-solid border-cb-line/80 pb-2">
        {onBack ? (
          <Button
            animateIcon
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('workbench.table.filterBackAria')}
            onClick={onBack}
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
          </Button>
        ) : null}
        <FilterKindIcon kind={field.kind} />
        <span className="truncate text-cb-caption-lg font-cb-heading text-cb-ink">
          {field.label}
        </span>
        {field.scopeHint ? (
          <span className="shrink-0 text-cb-caption text-cb-faint">· {field.scopeHint}</span>
        ) : null}
      </div>

      <ToggleGroup<ColumnFilterOperator>
        multiple={false}
        value={[rule.operator]}
        className="gap-1"
        onValueChange={(nextValues) => {
          const nextOp = nextValues[0]
          if (nextOp) {
            onUpdateRule((curr) => ({ ...curr, operator: nextOp }))
          }
        }}
      >
        {operators.map((spec) => (
          <ToggleGroupItem
            key={spec.operator}
            value={spec.operator}
            className="h-6.5 rounded-md px-2 text-cb-caption font-medium"
          >
            {t(getOperatorLabelKey(spec.operator))}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {activeSpec && !activeSpec.needsValue ? (
        <p className="py-1 text-cb-caption text-cb-label">
          {t('workbench.table.filterNoValueNeeded', {
            field: field.label,
            operator: t(getOperatorLabelKey(activeSpec.operator))
          })}
        </p>
      ) : multiSelect ? (
        <div className="flex flex-col gap-1.5">
          {collectedOptions.length > 5 ? (
            <ClearableFilterInput
              value={optionSearch}
              placeholder={t('workbench.table.filterValueSearchPlaceholder')}
              clearAriaLabel={t('actions.clearSearch')}
              onChange={(nextVal) => {
                setOptionSearch(nextVal)
                setHoveredOptionRect(null)
              }}
              onClear={() => {
                setOptionSearch('')
                setHoveredOptionRect(null)
              }}
            />
          ) : null}
          {filteredOptions.length === 0 ? (
            <p className="py-3 text-center text-cb-caption text-cb-faint">
              {t('workbench.table.filterNoOptions')}
            </p>
          ) : (
            <ScrollFade
              key={field.fieldId}
              ref={optionListRef}
              orientation="vertical"
              size={24}
              shrink={0}
              blur={0}
              className="cb-scroll relative flex max-h-[196px] flex-col gap-0.5"
              onMouseLeave={() => setHoveredOptionRect(null)}
            >
              <GlidingListSurface rect={hoveredOptionRect} />
              {filteredOptions.map((opt) => {
                const isSelected = rule.values.includes(opt.value)
                const displayLabel = formatOptionDisplayLabel(schema, field.fieldId, opt.value)
                const matchedOpt =
                  field.kind === 'platform'
                    ? findMatchingOption(schema, field.listId, opt.value)
                    : undefined
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-stagger-row=""
                    aria-pressed={isSelected}
                    className={cn(FILTER_ROW_CLASS, isSelected && 'bg-cb-soft/85 text-cb-accent')}
                    onMouseEnter={(evt) => {
                      const el = evt.currentTarget
                      if (el.offsetHeight > 0) {
                        setHoveredOptionRect({ top: el.offsetTop, height: el.offsetHeight })
                      }
                    }}
                    onClick={() => {
                      onUpdateRule((curr) => {
                        const nextValues = curr.values.includes(opt.value)
                          ? curr.values.filter((item) => item !== opt.value)
                          : [...curr.values, opt.value]
                        return { ...curr, values: nextValues }
                      })
                    }}
                  >
                    <span className="inline-flex min-w-0 items-center gap-2 truncate">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'relative inline-flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-solid transition-colors',
                          isSelected
                            ? 'border-cb-action bg-cb-action text-cb-on'
                            : 'border-cb-outline bg-cb-bg'
                        )}
                      >
                        <AnimatePresence initial={false}>
                          {isSelected ? (
                            <motion.span
                              key="check"
                              initial={{
                                opacity: 0,
                                scale: reduce ? 1 : motionTokens.scale.icon,
                                filter: motionTokens.blur.icon
                              }}
                              animate={{
                                opacity: 1,
                                scale: 1,
                                filter: 'blur(0px)',
                                transition: motionTokens.spring.checkPop,
                                transitionEnd: { filter: 'none' }
                              }}
                              exit={{
                                opacity: 0,
                                scale: reduce ? 1 : motionTokens.scale.icon,
                                filter: motionTokens.blur.icon,
                                transition: motionTokens.transition.popOut
                              }}
                              className="inline-flex items-center justify-center"
                            >
                              <Check className="size-3" strokeWidth={2.6} />
                            </motion.span>
                          ) : null}
                        </AnimatePresence>
                      </span>
                      {field.kind === 'platform' ? (
                        <OptionIconView
                          icon={matchedOpt?.icon}
                          iconAssetsById={iconAssetsById}
                          fallbackText={opt.value}
                          className="size-4"
                        />
                      ) : null}
                      <span className="truncate">{displayLabel}</span>
                    </span>
                    <span
                      aria-hidden="true"
                      className="shrink-0 font-cb-mono text-cb-caption text-cb-faint tabular-nums"
                    >
                      {opt.count}
                    </span>
                  </button>
                )
              })}
            </ScrollFade>
          )}
        </div>
      ) : field.kind === 'date' ? (
        <div className="flex flex-col gap-2">
          <Input
            type="date"
            value={rule.value}
            aria-label={field.label}
            className="h-8 text-cb-caption-lg"
            onChange={(evt) => {
              const nextVal = evt.currentTarget.value
              onUpdateRule((curr) => ({ ...curr, value: nextVal }))
            }}
            onKeyDown={(evt) => {
              if (evt.key === 'Enter') onDone?.()
            }}
          />
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => {
                const today = toLocalIsoDate(new Date())
                onUpdateRule((curr) => ({ ...curr, value: today }))
              }}
            >
              {t('workbench.table.filterToday')}
            </Button>
          </div>
        </div>
      ) : field.kind === 'number' ? (
        <ClearableFilterInput
          inputMode="decimal"
          value={rule.value}
          ariaLabel={field.label}
          placeholder={t('workbench.table.filterNumberPlaceholder')}
          clearAriaLabel={t('workbench.table.filterClearInputAria')}
          className="font-cb-mono"
          onChange={(nextVal) => onUpdateRule((curr) => ({ ...curr, value: nextVal }))}
          onClear={() => onUpdateRule((curr) => ({ ...curr, value: '' }))}
          {...(onDone ? { onEnter: onDone } : {})}
        />
      ) : (
        <ClearableFilterInput
          value={rule.value}
          ariaLabel={field.label}
          placeholder={t('workbench.table.filterTextPlaceholder')}
          clearAriaLabel={t('workbench.table.filterClearInputAria')}
          onChange={(nextVal) => onUpdateRule((curr) => ({ ...curr, value: nextVal }))}
          onClear={() => onUpdateRule((curr) => ({ ...curr, value: '' }))}
          {...(onDone ? { onEnter: onDone } : {})}
        />
      )}
    </div>
  )
}

interface TableFilterTriggerProps {
  readonly schema: SchemaConfig
  readonly records: readonly ParsedRecord[]
  readonly fields: readonly ViewFilterFieldOption[]
  readonly filters: TableFilterState
  readonly iconAssetsById: Readonly<Record<string, string>>
  readonly portalContainer: HTMLElement | null
  readonly variant?: 'toolbar' | 'inline'
  readonly onChangeFilters: (
    next: TableFilterState | ((prev: TableFilterState) => TableFilterState)
  ) => void
}

export function TableFilterTrigger({
  schema,
  records,
  fields,
  filters,
  iconAssetsById,
  portalContainer,
  variant = 'toolbar',
  onChangeFilters
}: TableFilterTriggerProps) {
  const { t } = useTranslation()
  const motionTokens = useMotionTokens()
  const reduce = useShouldReduceMotion()
  const [open, setOpen] = useState(false)
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null)
  const [stepSwapped, setStepSwapped] = useState(false)
  const [fieldSearch, setFieldSearch] = useState('')
  const [hoveredFieldRect, setHoveredFieldRect] = useState<HoverRowRect | null>(null)

  const activeRuleCount = useMemo(
    () => filters.rules.filter(isFilterRuleActive).length,
    [filters.rules]
  )

  const activeFieldIds = useMemo(() => {
    const ids = new Set<string>()
    for (const rule of filters.rules) {
      if (isFilterRuleActive(rule)) ids.add(rule.fieldId)
    }
    return ids
  }, [filters.rules])

  const fieldById = useMemo(() => new Map(fields.map((col) => [col.fieldId, col])), [fields])

  const editingRule = useMemo(
    () =>
      editingRuleId !== null
        ? (filters.rules.find((item) => item.id === editingRuleId) ?? null)
        : null,
    [editingRuleId, filters.rules]
  )
  const editingField = editingRule ? (fieldById.get(editingRule.fieldId) ?? null) : null

  const normalizedFieldSearch = fieldSearch.trim().toLowerCase()
  const matchedFields = useMemo(() => {
    if (normalizedFieldSearch.length === 0) return fields
    return fields.filter(
      (col) =>
        col.label.toLowerCase().includes(normalizedFieldSearch) ||
        col.scopeHint.toLowerCase().includes(normalizedFieldSearch)
    )
  }, [fields, normalizedFieldSearch])

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) {
      setEditingRuleId(null)
      setStepSwapped(false)
      setFieldSearch('')
      setHoveredFieldRect(null)
      onChangeFilters(pruneInactiveDraftRules)
    }
  }

  const handlePickField = (col: ViewFilterFieldOption) => {
    const defaultOp = getFilterOperatorsForKind(col.kind)[0]?.operator
    if (!defaultOp) return
    const ruleId = createFilterRuleId()
    const draft: ColumnFilterRule = {
      id: ruleId,
      fieldId: col.fieldId,
      operator: defaultOp,
      values: [],
      value: ''
    }
    onChangeFilters((prev) => ({
      ...prev,
      rules: [...prev.rules, draft]
    }))
    setStepSwapped(true)
    setEditingRuleId(ruleId)
    setFieldSearch('')
    setHoveredFieldRect(null)
  }

  const handleBackToFields = () => {
    const currentId = editingRuleId
    setStepSwapped(true)
    setEditingRuleId(null)
    setHoveredFieldRect(null)
    if (currentId !== null) {
      onChangeFilters((prev) => {
        const target = prev.rules.find((item) => item.id === currentId)
        if (target && !isFilterRuleActive(target)) {
          return removeRuleFromState(prev, currentId)
        }
        return prev
      })
    }
  }

  const stepShift = reduce ? 0 : motionTokens.shift.tabs
  const stepKey = editingRule && editingField ? `value:${editingRule.id}` : 'fields'
  const fieldListRef = useListStagger(open && !(editingRule && editingField))

  return (
    <ReducedMotionConfig>
      <Popover open={open} onOpenChange={handleOpenChange}>
        {variant === 'toolbar' ? (
          <PopoverTrigger
            render={
              <Button
                animateIcon
                variant="outline"
                size="lg"
                className={cn(
                  'rounded-cb-toolbar px-3 text-cb-body',
                  (activeRuleCount > 0 || open) &&
                    'border-cb-accent/35 bg-cb-soft text-cb-accent hover:bg-cb-soft hover:text-cb-accent'
                )}
              />
            }
          >
            <Filter className="size-3.5" aria-hidden="true" />
            <span>{t('actions.filter')}</span>
            {activeRuleCount > 0 ? (
              <SlidingCount
                value={activeRuleCount}
                className="ml-0.5 h-cb-badge-sm min-w-cb-badge-sm rounded-cb-pill bg-primary px-1 font-cb-mono text-cb-badge-sm text-primary-foreground"
              />
            ) : null}
          </PopoverTrigger>
        ) : (
          <PopoverTrigger
            render={
              <Button
                variant="outline"
                size="xs"
                className="h-7 rounded-lg border-dashed border-cb-control-edge px-2 text-cb-caption text-cb-label hover:border-cb-control-edge-hover hover:text-cb-ink"
              />
            }
          >
            <Plus className="size-3" aria-hidden="true" />
            <span>{t('workbench.table.filterAddRule')}</span>
          </PopoverTrigger>
        )}
        <PopoverContent align="start" container={portalContainer} className="w-[308px]">
          {records.length === 0 ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-cb-caption-lg font-cb-heading text-cb-ink">
                {t('workbench.table.filterTitle')}
              </span>
              <p className="text-cb-caption text-cb-label">
                {t('workbench.table.filterEmptyRecords')}
              </p>
            </div>
          ) : editingRule && editingField ? (
            <motion.div
              key={stepKey}
              initial={stepSwapped ? { opacity: 0, x: stepShift } : false}
              animate={{
                opacity: 1,
                x: 0,
                transition: motionTokens.transition.panelIn
              }}
              className="w-full"
            >
              <FilterRuleValueEditor
                schema={schema}
                records={records}
                field={editingField}
                rule={editingRule}
                iconAssetsById={iconAssetsById}
                onBack={handleBackToFields}
                onDone={() => handleOpenChange(false)}
                onUpdateRule={(updater) =>
                  onChangeFilters((prev) => updateRuleInState(prev, editingRule.id, updater))
                }
              />
            </motion.div>
          ) : (
            <motion.div
              key="fields"
              initial={stepSwapped ? { opacity: 0, x: -stepShift } : false}
              animate={{
                opacity: 1,
                x: 0,
                transition: motionTokens.transition.panelIn
              }}
              className="flex w-full flex-col gap-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-cb-caption-lg font-cb-heading text-cb-ink">
                  {t('workbench.table.filterTitle')}
                </span>
                {activeRuleCount > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => onChangeFilters(EMPTY_TABLE_FILTER_STATE)}
                  >
                    {t('workbench.table.filterClearCount', { count: activeRuleCount })}
                  </Button>
                ) : null}
              </div>

              {fields.length > 5 ? (
                <ClearableFilterInput
                  value={fieldSearch}
                  placeholder={t('workbench.table.filterFieldSearchPlaceholder')}
                  clearAriaLabel={t('actions.clearSearch')}
                  onChange={(nextVal) => {
                    setFieldSearch(nextVal)
                    setHoveredFieldRect(null)
                  }}
                  onClear={() => {
                    setFieldSearch('')
                    setHoveredFieldRect(null)
                  }}
                />
              ) : null}

              {matchedFields.length === 0 ? (
                <p className="py-3 text-center text-cb-caption text-cb-faint">
                  {t('workbench.table.filterNoFields')}
                </p>
              ) : (
                <ScrollFade
                  ref={fieldListRef}
                  orientation="vertical"
                  size={28}
                  shrink={0}
                  blur={0}
                  className="cb-scroll relative flex max-h-[268px] flex-col gap-0.5"
                  onMouseLeave={() => setHoveredFieldRect(null)}
                >
                  <GlidingListSurface rect={hoveredFieldRect} />
                  {matchedFields.map((col) => {
                    const hasActive = activeFieldIds.has(col.fieldId)
                    return (
                      <button
                        key={col.fieldId}
                        type="button"
                        data-stagger-row=""
                        className={FILTER_ROW_CLASS}
                        onMouseEnter={(evt) => {
                          const el = evt.currentTarget
                          if (el.offsetHeight > 0) {
                            setHoveredFieldRect({ top: el.offsetTop, height: el.offsetHeight })
                          }
                        }}
                        onClick={() => handlePickField(col)}
                      >
                        <span className="inline-flex min-w-0 items-center gap-2 truncate">
                          <FilterKindIcon kind={col.kind} />
                          <span className="truncate">{col.label}</span>
                          {col.scopeHint ? (
                            <span className="shrink-0 text-cb-caption text-cb-faint">
                              · {col.scopeHint}
                            </span>
                          ) : null}
                        </span>
                        <span
                          aria-hidden="true"
                          className="inline-flex shrink-0 items-center gap-1.5 text-cb-caption text-cb-faint"
                        >
                          {hasActive ? (
                            <span className="size-1.5 rounded-cb-pill bg-cb-accent" />
                          ) : null}
                          <span>{t(getKindHintKey(col.kind))}</span>
                          <ChevronRight className="size-3.5 opacity-60" />
                        </span>
                      </button>
                    )
                  })}
                </ScrollFade>
              )}
            </motion.div>
          )}
        </PopoverContent>
      </Popover>
    </ReducedMotionConfig>
  )
}

interface FilterRulePillProps {
  readonly schema: SchemaConfig
  readonly records: readonly ParsedRecord[]
  readonly field: ViewFilterFieldOption
  readonly rule: ColumnFilterRule
  readonly iconAssetsById: Readonly<Record<string, string>>
  readonly portalContainer: HTMLElement | null
  readonly onPinChange: (pinned: boolean) => void
  readonly onUpdateRule: (updater: (rule: ColumnFilterRule) => ColumnFilterRule) => void
  readonly onRemoveRule: () => void
}

function FilterRulePill({
  schema,
  records,
  field,
  rule,
  iconAssetsById,
  portalContainer,
  onPinChange,
  onUpdateRule,
  onRemoveRule
}: FilterRulePillProps) {
  const { t } = useTranslation()
  const motionTokens = useMotionTokens()
  const reduce = useShouldReduceMotion()
  const [opOpen, setOpOpen] = useState(false)
  const [valOpen, setValOpen] = useState(false)
  const skipOpCloseCleanupRef = useRef(false)

  const operators = getFilterOperatorsForKind(field.kind)
  const activeSpec =
    operators.find((spec) => spec.operator === rule.operator) ?? operators[0] ?? null
  const multiSelect = isMultiSelectKind(field.kind)

  let valueSummary = ''
  if (activeSpec?.needsValue) {
    if (multiSelect) {
      const first = rule.values[0]
      if (first === undefined) {
        valueSummary = t('workbench.table.filterSelectValuesPlaceholder')
      } else {
        const firstLabel = formatOptionDisplayLabel(schema, field.fieldId, first)
        valueSummary =
          rule.values.length === 1
            ? firstLabel
            : t('workbench.table.filterValuesMore', {
                first: firstLabel,
                rest: rule.values.length - 1
              })
      }
    } else {
      const trimmed = rule.value.trim()
      valueSummary = trimmed.length > 0 ? trimmed : t('workbench.table.filterEnterValuePlaceholder')
    }
  }

  const hasValue = isFilterRuleActive(rule)
  const tapScale = reduce ? undefined : { scale: motionTokens.scale.press }

  const handleOpOpenChange = (nextOpen: boolean) => {
    setOpOpen(nextOpen)
    if (nextOpen) {
      skipOpCloseCleanupRef.current = false
      onPinChange(true)
      return
    }
    if (skipOpCloseCleanupRef.current) {
      skipOpCloseCleanupRef.current = false
      return
    }
    if (!valOpen) {
      onPinChange(false)
      if (!isFilterRuleActive(rule)) onRemoveRule()
    }
  }

  const handleValOpenChange = (nextOpen: boolean) => {
    setValOpen(nextOpen)
    if (nextOpen) {
      onPinChange(true)
    } else if (!opOpen) {
      onPinChange(false)
      if (!isFilterRuleActive(rule)) onRemoveRule()
    }
  }

  return (
    <motion.div
      layout="position"
      data-slot="filter-pill"
      initial={{
        opacity: 0,
        scale: reduce ? 1 : motionTokens.scale.action,
        filter: motionTokens.blur.icon
      }}
      animate={{
        opacity: 1,
        scale: 1,
        filter: 'blur(0px)',
        transition: {
          ...motionTokens.spring.pop,
          layout: motionTokens.spring.reflow
        },
        transitionEnd: { filter: 'none' }
      }}
      exit={{
        opacity: 0,
        scale: reduce ? 1 : motionTokens.scale.action,
        filter: motionTokens.blur.icon,
        transition: motionTokens.transition.popOut
      }}
      className="inline-flex h-7 max-w-full items-stretch overflow-hidden rounded-lg border border-solid border-cb-accent/30 bg-cb-bg text-cb-caption shadow-cb-secondary"
    >
      <span className="inline-flex items-center gap-1.5 bg-cb-subtle/80 px-2 font-medium text-cb-label">
        <FilterKindIcon kind={field.kind} className="size-3 shrink-0 text-cb-faint" />
        <span className="max-w-[116px] truncate">{field.label}</span>
      </span>

      <Menu open={opOpen} onOpenChange={handleOpOpenChange}>
        <MenuTrigger
          aria-label={t('workbench.table.filterEditOperatorAria', { field: field.label })}
          render={
            <motion.button
              type="button"
              whileTap={tapScale}
              transition={motionTokens.spring.press}
              className="group/filter-op inline-flex cursor-pointer items-center gap-0.5 border-l border-solid border-cb-line bg-transparent px-2 text-cb-label transition-colors outline-none hover:bg-cb-soft hover:text-cb-accent data-popup-open:bg-cb-soft data-popup-open:text-cb-accent"
            />
          }
        >
          <span>{t(getOperatorLabelKey(rule.operator))}</span>
          <ChevronDown
            className="size-3 opacity-65 transition-transform duration-200 group-data-popup-open/filter-op:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </MenuTrigger>
        <MenuContent align="start" container={portalContainer} className="w-[184px]">
          <div className="px-2.5 py-1 text-cb-caption font-medium text-cb-faint">
            {t('workbench.table.filterOperatorMenuTitle')}
          </div>
          {operators.map((spec) => {
            const isCurrent = spec.operator === rule.operator
            return (
              <MenuItem
                key={spec.operator}
                className={cn('justify-between', isCurrent && 'bg-cb-soft text-cb-accent')}
                onClick={() => {
                  const updated: ColumnFilterRule = { ...rule, operator: spec.operator }
                  skipOpCloseCleanupRef.current = true
                  onUpdateRule((curr) => ({ ...curr, operator: spec.operator }))
                  setOpOpen(false)
                  if (spec.needsValue && !isFilterRuleActive(updated)) {
                    onPinChange(true)
                    setValOpen(true)
                  } else {
                    onPinChange(false)
                  }
                }}
              >
                <span>{t(getOperatorLabelKey(spec.operator))}</span>
                {isCurrent ? <Check className="size-3.5 shrink-0" aria-hidden="true" /> : null}
              </MenuItem>
            )
          })}
        </MenuContent>
      </Menu>

      {activeSpec?.needsValue ? (
        <Popover open={valOpen} onOpenChange={handleValOpenChange}>
          <PopoverTrigger
            aria-label={t('workbench.table.filterEditValueAria', { field: field.label })}
            render={
              <motion.button
                type="button"
                whileTap={tapScale}
                transition={motionTokens.spring.press}
                className={cn(
                  'inline-flex max-w-[168px] cursor-pointer items-center border-l border-solid border-cb-line bg-transparent px-2 font-medium transition-colors outline-none hover:bg-cb-soft data-popup-open:bg-cb-soft',
                  hasValue ? 'text-cb-accent' : 'text-cb-faint'
                )}
              />
            }
          >
            <span className="truncate">{valueSummary}</span>
          </PopoverTrigger>
          <PopoverContent align="start" container={portalContainer} className="w-[308px]">
            <FilterRuleValueEditor
              schema={schema}
              records={records}
              field={field}
              rule={rule}
              iconAssetsById={iconAssetsById}
              onDone={() => handleValOpenChange(false)}
              onUpdateRule={onUpdateRule}
            />
          </PopoverContent>
        </Popover>
      ) : null}

      <motion.button
        type="button"
        whileTap={tapScale}
        transition={motionTokens.spring.press}
        aria-label={t('workbench.table.filterRemoveRuleAria', { field: field.label })}
        className="inline-flex cursor-pointer items-center justify-center border-l border-solid border-cb-line bg-transparent px-1.5 text-cb-label transition-colors outline-none hover:bg-cb-danger-bg hover:text-cb-danger"
        onClick={onRemoveRule}
      >
        <X className="size-3" aria-hidden="true" />
      </motion.button>
    </motion.div>
  )
}

interface TableFilterPillsProps {
  readonly schema: SchemaConfig
  readonly records: readonly ParsedRecord[]
  readonly fields: readonly ViewFilterFieldOption[]
  readonly filters: TableFilterState
  readonly iconAssetsById: Readonly<Record<string, string>>
  readonly portalContainer: HTMLElement | null
  readonly onChangeFilters: (
    next: TableFilterState | ((prev: TableFilterState) => TableFilterState)
  ) => void
}

export function TableFilterPills({
  schema,
  records,
  fields,
  filters,
  iconAssetsById,
  portalContainer,
  onChangeFilters
}: TableFilterPillsProps) {
  const { t } = useTranslation()
  const motionTokens = useMotionTokens()
  const [pinnedRuleId, setPinnedRuleId] = useState<string | null>(null)

  const fieldById = useMemo(() => new Map(fields.map((col) => [col.fieldId, col])), [fields])

  const visibleRules = useMemo(
    () => filters.rules.filter((rule) => isFilterRuleActive(rule) || rule.id === pinnedRuleId),
    [filters.rules, pinnedRuleId]
  )

  return (
    <ReducedMotionConfig>
      <AnimatePresence initial={false}>
        {visibleRules.length > 0 ? (
          <motion.div
            key="filter-pills-row"
            initial={{
              height: 0,
              opacity: 0,
              overflow: 'hidden',
              filter: motionTokens.blur.disclosure
            }}
            animate={{
              height: 'auto',
              opacity: 1,
              filter: 'blur(0px)',
              transition: motionTokens.transition.disclosure,
              transitionEnd: { filter: 'none', overflow: 'visible' }
            }}
            exit={{
              height: 0,
              opacity: 0,
              overflow: 'hidden',
              filter: motionTokens.blur.disclosure,
              transition: motionTokens.transition.popOut
            }}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {visibleRules.length > 1 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  aria-label={t('workbench.table.filterCombinatorAria')}
                  className="h-7 rounded-lg border-cb-control-edge px-2 text-cb-caption text-cb-label"
                  onClick={() =>
                    onChangeFilters((prev) => ({
                      ...prev,
                      combinator: prev.combinator === 'and' ? 'or' : 'and'
                    }))
                  }
                >
                  <span>
                    {filters.combinator === 'and'
                      ? t('workbench.table.filterCombinatorAnd')
                      : t('workbench.table.filterCombinatorOr')}
                  </span>
                  <ChevronDown className="size-3 opacity-65" aria-hidden="true" />
                </Button>
              ) : null}

              <AnimatePresence mode="popLayout">
                {visibleRules.map((rule) => {
                  const resolvedField: ViewFilterFieldOption = fieldById.get(rule.fieldId) ?? {
                    fieldId: rule.fieldId,
                    label:
                      rule.fieldId === SYSTEM_COL_TEMPLATE
                        ? t('workbench.table.templateColumn')
                        : (schema.fields[rule.fieldId]?.name ?? rule.fieldId),
                    scopeHint: '',
                    kind:
                      rule.fieldId === SYSTEM_COL_TEMPLATE
                        ? 'system'
                        : (schema.fields[rule.fieldId]?.kind ?? 'text')
                  }
                  return (
                    <FilterRulePill
                      key={rule.id}
                      schema={schema}
                      records={records}
                      field={resolvedField}
                      rule={rule}
                      iconAssetsById={iconAssetsById}
                      portalContainer={portalContainer}
                      onPinChange={(pinned) =>
                        setPinnedRuleId((curr) =>
                          pinned ? rule.id : curr === rule.id ? null : curr
                        )
                      }
                      onUpdateRule={(updater) =>
                        onChangeFilters((prev) => updateRuleInState(prev, rule.id, updater))
                      }
                      onRemoveRule={() => {
                        setPinnedRuleId((curr) => (curr === rule.id ? null : curr))
                        onChangeFilters((prev) => removeRuleFromState(prev, rule.id))
                      }}
                    />
                  )
                })}
              </AnimatePresence>

              <TableFilterTrigger
                schema={schema}
                records={records}
                fields={fields}
                filters={filters}
                iconAssetsById={iconAssetsById}
                portalContainer={portalContainer}
                variant="inline"
                onChangeFilters={onChangeFilters}
              />

              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-7 text-cb-label"
                onClick={() => {
                  setPinnedRuleId(null)
                  onChangeFilters(EMPTY_TABLE_FILTER_STATE)
                }}
              >
                {t('actions.clearFilters')}
              </Button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </ReducedMotionConfig>
  )
}
