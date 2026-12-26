import { AnimateIcon } from '@animate-ui/react/icons'
import { Menu as MenuPrimitive } from '@animate-ui/react/primitives/base-ui/menu'
import { AnimateUIProvider } from '@animate-ui/react/provider'

import { cn } from '@/components/ui/cn'

export function Menu(props: MenuPrimitive.Root.Props) {
  return (
    <AnimateUIProvider tempo={1}>
      <MenuPrimitive.Root modal={false} {...props} />
    </AnimateUIProvider>
  )
}

export function MenuTrigger({
  animateIcon = false,
  ...props
}: MenuPrimitive.Trigger.Props & { readonly animateIcon?: boolean }) {
  const trigger = <MenuPrimitive.Trigger {...props} />
  return animateIcon ? (
    <AnimateIcon animateOnHover asChild>
      {trigger}
    </AnimateIcon>
  ) : (
    trigger
  )
}

export interface MenuContentProps extends MenuPrimitive.Popup.Props {
  readonly container?: HTMLElement | null
  readonly anchor?: MenuPrimitive.Positioner.Props['anchor']
  readonly align?: 'start' | 'center' | 'end'
  readonly side?: 'top' | 'bottom' | 'left' | 'right'
  readonly sideOffset?: number
}

export function MenuContent({
  container,
  anchor,
  align = 'end',
  side = 'bottom',
  sideOffset = 6,
  className,
  children,
  ...props
}: MenuContentProps) {
  return (
    <MenuPrimitive.Portal container={container ?? undefined}>
      <MenuPrimitive.Positioner
        anchor={anchor}
        side={side}
        align={align}
        sideOffset={sideOffset}
        className={cn(
          !container && 'cb-root',
          'pointer-events-auto isolate z-(--cb-z-popover) outline-none'
        )}
      >
        <MenuPrimitive.Popup
          data-slot="menu-content"
          className={cn(
            'relative max-h-(--available-height) min-w-cb-menu origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-xl border border-solid border-cb-line/80 bg-cb-bg/75 p-1.5 text-cb-text shadow-cb-pop outline-none before:pointer-events-none before:absolute before:inset-0 before:-z-2 before:rounded-[inherit] before:backdrop-blur-2xl before:backdrop-saturate-150 data-closed:overflow-hidden',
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
  'relative flex min-h-8.5 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-cb-body text-cb-text outline-none select-none data-highlighted:bg-cb-accent/15 data-highlighted:text-cb-accent data-disabled:pointer-events-none data-disabled:opacity-45 [&_svg]:size-[15px] [&_svg]:shrink-0'

export function MenuItem({
  className,
  variant = 'default',
  ...props
}: MenuPrimitive.Item.Props & { readonly variant?: 'default' | 'destructive' }) {
  return (
    <AnimateIcon animateOnHover asChild>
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
    </AnimateIcon>
  )
}
