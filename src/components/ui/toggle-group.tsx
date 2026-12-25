import { Toggle } from '@animate-ui/react/primitives/base-ui/toggle'
import { ToggleGroup as ToggleGroupPrimitive } from '@animate-ui/react/primitives/base-ui/toggle-group'
import { createContext, useContext } from 'react'

import { cn } from '@/components/ui/cn'

type ToggleGroupVariant = 'chips' | 'segmented'

const ToggleGroupVariantContext = createContext<ToggleGroupVariant>('chips')

export function ToggleGroup<Value extends string = string>({
  variant = 'chips',
  className,
  ...props
}: ToggleGroupPrimitive.Props<Value> & { readonly variant?: ToggleGroupVariant }) {
  return (
    <ToggleGroupVariantContext value={variant}>
      <ToggleGroupPrimitive
        data-slot="toggle-group"
        data-variant={variant}
        className={cn(
          variant === 'segmented'
            ? 'inline-flex items-center gap-0.5 rounded-cb-control border border-solid border-cb-line bg-cb-subtle p-0.5'
            : 'flex flex-wrap items-center gap-1.5',
          className
        )}
        {...props}
      />
    </ToggleGroupVariantContext>
  )
}

export function ToggleGroupItem<Value extends string = string>({
  className,
  ...props
}: Toggle.Props<Value>) {
  const variant = useContext(ToggleGroupVariantContext)
  return (
    <Toggle
      data-slot="toggle-group-item"
      className={cn(
        variant === 'segmented'
          ? 'inline-flex h-[26px] shrink-0 items-center justify-center gap-1 rounded-[5px] px-2.5 text-[12px] font-cb-body whitespace-nowrap text-cb-label transition-colors outline-none hover:text-cb-ink disabled:pointer-events-none disabled:opacity-50 data-pressed:bg-cb-bg data-pressed:text-cb-ink data-pressed:shadow-cb-segment'
          : 'inline-flex h-[30px] shrink-0 items-center justify-center gap-1.5 rounded-cb-pill border border-solid border-cb-control-edge bg-cb-surface px-3 text-[12.5px] font-cb-body whitespace-nowrap text-cb-text transition-colors outline-none hover:border-cb-control-edge-hover hover:text-cb-ink disabled:pointer-events-none disabled:opacity-50 data-pressed:border-cb-accent/50 data-pressed:bg-cb-soft data-pressed:text-cb-accent',
        className
      )}
      {...props}
    />
  )
}
