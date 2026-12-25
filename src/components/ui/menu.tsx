import { Menu as MenuPrimitive } from '@animate-ui/react/primitives/base-ui/menu'
import type { ComponentProps } from 'react'

import { cn } from '@/components/ui/cn'

export function Menu(props: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root modal={false} {...props} />
}

export const MenuTrigger = MenuPrimitive.Trigger
export const MenuGroup = MenuPrimitive.Group

export interface MenuContentProps extends MenuPrimitive.Popup.Props {
  readonly container?: HTMLElement | null
  readonly align?: 'start' | 'center' | 'end'
  readonly side?: 'top' | 'bottom' | 'left' | 'right'
  readonly sideOffset?: number
}

export function MenuContent({
  container,
  align = 'end',
  side = 'bottom',
  sideOffset = 5,
  className,
  children,
  ...props
}: MenuContentProps) {
  return (
    <MenuPrimitive.Portal container={container ?? undefined}>
      <MenuPrimitive.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        className={cn(!container && 'cb-root', 'pointer-events-auto z-(--cb-z-popover)')}
      >
        <MenuPrimitive.Popup
          data-slot="menu-content"
          className={cn(
            'min-w-[172px] rounded-cb-panel border border-solid border-cb-line bg-cb-bg p-1 text-cb-text shadow-cb-pop outline-none',
            className
          )}
          {...props}
        >
          {children}
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  )
}

export const MENU_ITEM_CLASS =
  'relative z-0 flex min-h-8 cursor-pointer items-center gap-2 rounded-cb-item px-2.5 text-[13px] text-cb-text outline-none select-none data-highlighted:bg-cb-soft data-highlighted:text-cb-accent data-disabled:pointer-events-none data-disabled:opacity-45 [&_svg]:size-[15px] [&_svg]:shrink-0'

export function MenuItem({
  className,
  variant = 'default',
  ...props
}: MenuPrimitive.Item.Props & { readonly variant?: 'default' | 'destructive' }) {
  return (
    <MenuPrimitive.Item
      data-slot="menu-item"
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

export function MenuSeparator({ className, ...props }: ComponentProps<'div'>) {
  return (
    <MenuPrimitive.Separator
      data-slot="menu-separator"
      className={cn('my-1 h-px bg-cb-line', className)}
      {...props}
    />
  )
}

export function MenuGroupLabel({ className, ...props }: MenuPrimitive.GroupLabel.Props) {
  return (
    <MenuPrimitive.GroupLabel
      data-slot="menu-group-label"
      className={cn('px-2.5 py-1 text-[11px] font-cb-body text-cb-faint', className)}
      {...props}
    />
  )
}
