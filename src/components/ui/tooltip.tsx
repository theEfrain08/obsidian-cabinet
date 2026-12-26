import { Tooltip as TooltipPrimitive } from '@animate-ui/react/primitives/base-ui/tooltip'

import { cn } from '@/components/ui/cn'

const TOOLTIP_DELAY_MS = 300

export function TooltipProvider({
  delay = TOOLTIP_DELAY_MS,
  ...props
}: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider delay={delay} {...props} />
}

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
  sideOffset = 8,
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
        arrowPadding={8}
        className={cn(!container && 'cb-root', 'pointer-events-none z-(--cb-z-popover)')}
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            'relative max-w-[320px] origin-(--transform-origin) rounded-lg border border-solid border-cb-line bg-cb-bg px-2.5 py-1.5 text-cb-caption-lg leading-snug text-cb-ink shadow-cb-pop outline-none',
            className
          )}
          {...props}
        >
          <TooltipPrimitive.Arrow className="size-2 rotate-45 rounded-[1.5px] border-solid border-cb-line bg-cb-bg data-[side=bottom]:top-[-5px] data-[side=bottom]:border-t data-[side=bottom]:border-l data-[side=left]:right-[-5px] data-[side=left]:border-t data-[side=left]:border-r data-[side=right]:left-[-5px] data-[side=right]:border-b data-[side=right]:border-l data-[side=top]:bottom-[-5px] data-[side=top]:border-r data-[side=top]:border-b" />
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  )
}
