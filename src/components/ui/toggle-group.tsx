import { Toggle } from '@animate-ui/react/primitives/base-ui/toggle'
import { ToggleGroup as ToggleGroupPrimitive } from '@animate-ui/react/primitives/base-ui/toggle-group'

import { cn } from '@/components/ui/cn'

export function ToggleGroup<Value extends string = string>({
  className,
  ...props
}: ToggleGroupPrimitive.Props<Value>) {
  return (
    <ToggleGroupPrimitive
      data-slot="toggle-group"
      className={cn('flex flex-wrap items-center gap-1.5', className)}
      {...props}
    />
  )
}

export function ToggleGroupItem<Value extends string = string>({
  className,
  ...props
}: Toggle.Props<Value>) {
  return (
    <Toggle
      data-slot="toggle-group-item"
      className={cn(
        'inline-flex h-[30px] shrink-0 items-center justify-center gap-1.5 rounded-cb-pill border border-solid border-cb-control-edge bg-cb-surface px-3 text-[12.5px] font-cb-body whitespace-nowrap text-cb-text transition-colors outline-none hover:border-cb-control-edge-hover hover:text-cb-ink focus-visible:border-cb-accent disabled:pointer-events-none disabled:opacity-50 data-pressed:border-cb-accent/50 data-pressed:bg-cb-soft data-pressed:text-cb-accent',
        className
      )}
      {...props}
    />
  )
}
