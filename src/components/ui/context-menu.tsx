import { ContextMenu as ContextMenuPrimitive } from '@animate-ui/react/primitives/base-ui/context-menu'
import type { ComponentProps } from 'react'

import { cn } from '@/components/ui/cn'
import { MENU_ITEM_CLASS } from '@/components/ui/menu'

export const ContextMenu = ContextMenuPrimitive.Root
export const ContextMenuTrigger = ContextMenuPrimitive.Trigger

export interface ContextMenuContentProps extends ContextMenuPrimitive.Popup.Props {
  readonly container?: HTMLElement | null
}

export function ContextMenuContent({
  container,
  className,
  children,
  ...props
}: ContextMenuContentProps) {
  return (
    <ContextMenuPrimitive.Portal container={container ?? undefined}>
      <ContextMenuPrimitive.Positioner
        className={cn(!container && 'cb-root', 'pointer-events-auto z-(--cb-z-popover)')}
      >
        <ContextMenuPrimitive.Popup
          data-slot="context-menu-content"
          className={cn(
            'min-w-[176px] rounded-cb-panel border border-solid border-cb-line bg-cb-bg p-1 text-cb-text shadow-cb-pop outline-none',
            className
          )}
          {...props}
        >
          {children}
        </ContextMenuPrimitive.Popup>
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPrimitive.Portal>
  )
}

export function ContextMenuItem({
  className,
  variant = 'default',
  ...props
}: ContextMenuPrimitive.Item.Props & { readonly variant?: 'default' | 'destructive' }) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      className={cn(
        MENU_ITEM_CLASS,
        variant === 'destructive' &&
          'text-cb-danger data-highlighted:bg-cb-danger-bg data-highlighted:text-cb-danger',
        className
      )}
      {...props}
    />
  )
}

export function ContextMenuSeparator({ className, ...props }: ComponentProps<'div'>) {
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn('my-1 h-px bg-cb-line', className)}
      {...props}
    />
  )
}
