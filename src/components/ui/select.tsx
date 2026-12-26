import { Select as Base } from '@animate-ui/react/primitives/base-ui/select'
import { Check, ChevronDown } from 'lucide-react'
import { createContext, useContext } from 'react'
import type { AriaAttributes, ReactNode, Ref } from 'react'
import { useTranslation } from 'react-i18next'

import { cn } from './cn'

export const SelectPortal = createContext<HTMLElement | null>(null)

interface SelectItemOption {
  readonly value: string
  readonly label: string
  readonly leading?: ReactNode
  readonly trailing?: ReactNode
}

interface SelectProps extends AriaAttributes {
  readonly id?: string
  readonly ref?: Ref<HTMLButtonElement>
  readonly className?: string
  readonly disabled?: boolean
  readonly sensitive?: boolean
  readonly items: readonly SelectItemOption[]
  readonly value: string
  readonly onValueChange: (value: string) => void
}

type ChoiceProps = Omit<SelectProps, 'value' | 'onValueChange'> & {
  readonly multiple: boolean
  readonly value: readonly string[]
  readonly onValueChange: (value: string[]) => void
}

export function ChoiceSelect({ multiple, value, onValueChange, ...props }: ChoiceProps) {
  return multiple ? (
    <Picker {...props} multiple value={value} onValueChange={onValueChange} />
  ) : (
    <Select {...props} value={value[0] ?? ''} onValueChange={(v) => onValueChange(v ? [v] : [])} />
  )
}

export function Select(props: SelectProps) {
  return <Picker {...props} multiple={false} />
}

function Picker({
  items,
  className,
  sensitive,
  disabled,
  id,
  ref,
  ...props
}: (SelectProps & { multiple: false }) | (ChoiceProps & { multiple: true })) {
  const container = useContext(SelectPortal)
  const { t } = useTranslation()
  const { multiple, value, onValueChange, ...aria } = props
  const findItem = (v: string) => items.find((item) => item.value === v)
  const label = (v: string) => findItem(v)?.label ?? v
  const activeItem = !multiple ? findItem(value) : undefined
  const text = multiple ? value.map(label).join(', ') : label(value)
  const baseItems = items.map((item) => ({ value: item.value, label: item.label }))

  return (
    <Base.Root<string, boolean>
      items={baseItems}
      disabled={disabled || items.length === 0}
      multiple={multiple}
      value={value}
      modal={false}
      onValueChange={(next) => {
        if (multiple && Array.isArray(next)) onValueChange(next)
        else if (!multiple && typeof next === 'string') onValueChange(next)
      }}
    >
      <Base.Trigger
        {...aria}
        ref={ref}
        id={id}
        type="button"
        data-slot="select"
        className={cn(
          'group/select inline-flex h-9 max-w-full min-w-0 items-center justify-between gap-2 rounded-cb-control border border-solid border-cb-control-edge bg-cb-bg px-2.5 text-left text-cb-body text-cb-ink transition-colors outline-none hover:border-cb-control-edge-hover disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive data-popup-open:border-cb-control-edge-focus',
          className
        )}
      >
        {!sensitive && activeItem?.leading ? (
          <span className="inline-flex shrink-0 items-center">{activeItem.leading}</span>
        ) : null}
        {/* Value transitions clone the outgoing text. Sensitive drafts must clear immediately. */}
        {sensitive ? (
          <span className="min-w-0 flex-1 truncate">{text || t('common.none')}</span>
        ) : (
          <Base.Value className="min-w-0 flex-1 truncate">{text || t('common.none')}</Base.Value>
        )}
        <ChevronDown
          className="size-3.5 shrink-0 text-cb-label transition-transform duration-200 group-data-popup-open/select:rotate-180 motion-reduce:transition-none"
          aria-hidden="true"
        />
      </Base.Trigger>
      <Base.Portal container={container ?? undefined}>
        <Base.Positioner
          align="start"
          alignItemWithTrigger={false}
          sideOffset={5}
          className={cn(
            !container && 'cb-root cb-select-portal',
            'pointer-events-auto z-(--cb-z-popover)'
          )}
        >
          <Base.Popup
            data-slot="select-popup"
            className="min-w-(--anchor-width) overflow-hidden rounded-cb-panel border border-solid border-cb-line bg-cb-bg text-cb-ink shadow-cb-pop outline-none"
          >
            <Base.List className="cb-scroll max-h-[min(320px,var(--available-height))] max-w-[min(90vw,max(360px,var(--anchor-width)))] overflow-y-auto overscroll-contain p-1.5 outline-none">
              {items.map((item) => (
                <Base.Item
                  key={item.value}
                  value={item.value}
                  label={item.label}
                  data-value={item.value}
                  className="relative flex min-h-8 cursor-pointer items-center gap-2 rounded-cb-item px-2.5 py-1.5 text-cb-body outline-none select-none data-highlighted:bg-cb-soft data-selected:font-cb-body data-selected:text-cb-accent"
                >
                  {item.leading ? (
                    <span className="inline-flex shrink-0 items-center">{item.leading}</span>
                  ) : null}
                  <Base.ItemText className="min-w-0 flex-1 wrap-anywhere">
                    {item.label}
                  </Base.ItemText>
                  {item.trailing ? (
                    <span className="inline-flex shrink-0 items-center text-cb-label">
                      {item.trailing}
                    </span>
                  ) : null}
                  <Base.ItemIndicator className="inline-flex shrink-0">
                    <Check className="size-3.5 shrink-0" aria-hidden="true" />
                  </Base.ItemIndicator>
                </Base.Item>
              ))}
            </Base.List>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  )
}
