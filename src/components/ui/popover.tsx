import { AnimateIcon } from '@animate-ui/react/icons'
import { Popover as PopoverPrimitive } from '@animate-ui/react/primitives/base-ui/popover'

import { cn } from '@/components/ui/cn'

export const Popover = PopoverPrimitive.Root

export function PopoverTrigger({
  animateIcon = false,
  ...props
}: PopoverPrimitive.Trigger.Props & { readonly animateIcon?: boolean }) {
  const trigger = <PopoverPrimitive.Trigger {...props} />
  return animateIcon ? (
    <AnimateIcon animateOnHover asChild>
      {trigger}
    </AnimateIcon>
  ) : (
    trigger
  )
}

export interface PopoverContentProps extends PopoverPrimitive.Popup.Props {
  readonly container?: HTMLElement | null
  readonly align?: 'start' | 'center' | 'end'
  readonly side?: 'top' | 'bottom' | 'left' | 'right'
  readonly sideOffset?: number
}

export function PopoverContent({
  container,
  align = 'end',
  side = 'bottom',
  sideOffset = 6,
  className,
  children,
  ...props
}: PopoverContentProps) {
  return (
    <PopoverPrimitive.Portal container={container ?? undefined}>
      <PopoverPrimitive.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        className={cn(!container && 'cb-root', 'pointer-events-auto z-(--cb-z-popover)')}
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          className={cn(
            'min-w-[220px] rounded-cb-panel border border-solid border-cb-line bg-cb-bg p-3 text-cb-text shadow-cb-pop outline-none',
            className
          )}
          {...props}
        >
          {children}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  )
}
