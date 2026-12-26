import { AnimateIcon } from '@animate-ui/react/icons'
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
        className={cn(
          !container && 'cb-root',
          'pointer-events-auto isolate z-(--cb-z-popover) outline-none'
        )}
      >
        <ContextMenuPrimitive.Popup
          data-slot="context-menu-content"
          className={cn(
            'relative min-w-cb-menu origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-xl border border-solid border-cb-line/80 bg-cb-bg/75 p-1.5 text-cb-text shadow-cb-pop outline-none before:pointer-events-none before:absolute before:inset-0 before:-z-2 before:rounded-[inherit] before:backdrop-blur-2xl before:backdrop-saturate-150 data-closed:overflow-hidden',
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
    <AnimateIcon animateOnHover asChild>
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
    </AnimateIcon>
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
