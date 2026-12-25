import { Tooltip as TooltipPrimitive } from '@animate-ui/react/primitives/base-ui/tooltip'

import { cn } from '@/components/ui/cn'

export const TooltipProvider = TooltipPrimitive.Provider
export const Tooltip = TooltipPrimitive.Root
export const TooltipTrigger = TooltipPrimitive.Trigger

export interface TooltipContentProps extends TooltipPrimitive.Popup.Props {
  readonly container?: HTMLElement | null
  readonly side?: 'top' | 'bottom' | 'left' | 'right'
  readonly align?: 'start' | 'center' | 'end'
  readonly sideOffset?: number
}

export function TooltipContent({
  container,
  side = 'bottom',
  align = 'center',
  sideOffset = 6,
  className,
  children,
  ...props
}: TooltipContentProps) {
  return (
    <TooltipPrimitive.Portal container={container ?? undefined}>
      <TooltipPrimitive.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        className={cn(!container && 'cb-root', 'pointer-events-auto z-(--cb-z-popover)')}
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            'max-w-[320px] rounded-cb-item border border-solid border-cb-outline bg-cb-bg px-3 py-2 text-[12px] leading-relaxed text-cb-ink shadow-cb-pop outline-none',
            className
          )}
          {...props}
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  )
}
