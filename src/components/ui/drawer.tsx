import { AnimateIcon } from '@animate-ui/react/icons'
import { Drawer as DrawerPrimitive } from '@animate-ui/react/primitives/base-ui/drawer'
import { useScrollFade } from '@animate-ui/react/primitives/effects/scroll-fade'
import { useCallback, useRef } from 'react'
import type { ComponentProps } from 'react'

import { X } from '@/components/animate-ui/icons'
import { cn } from '@/components/ui/cn'

export function Drawer(props: DrawerPrimitive.Root.Props) {
  return <DrawerPrimitive.Root swipeDirection="right" {...props} />
}

export interface DrawerContentProps extends DrawerPrimitive.Popup.Props {
  readonly container?: HTMLElement | null
  readonly closeLabel: string
  readonly maxWidthClassName?: string
  readonly showCloseButton?: boolean
}

export function DrawerContent({
  container,
  closeLabel,
  maxWidthClassName,
  showCloseButton = true,
  className,
  children,
  ...props
}: DrawerContentProps) {
  return (
    <DrawerPrimitive.Portal container={container ?? undefined}>
      <DrawerPrimitive.Backdrop
        data-slot="drawer-backdrop"
        className={cn(
          !container && 'cb-root',
          'pointer-events-auto fixed inset-0 z-(--cb-z-dialog) bg-cb-backdrop'
        )}
      />
      <DrawerPrimitive.Viewport
        data-slot="drawer-viewport"
        className={cn(
          !container && 'cb-root',
          'pointer-events-none fixed inset-0 z-(--cb-z-dialog) flex justify-end overflow-hidden'
        )}
      >
        <DrawerPrimitive.Popup
          data-slot="drawer-content"
          className={cn(
            'pointer-events-auto relative flex h-full w-full max-w-[600px] flex-col overflow-hidden border-l border-solid border-cb-line bg-cb-bg text-cb-text shadow-cb-pop outline-none',
            maxWidthClassName,
            className
          )}
          {...props}
        >
          <DrawerPrimitive.Content className="flex min-h-0 flex-1 flex-col">
            {children}
          </DrawerPrimitive.Content>
          {showCloseButton ? (
            <AnimateIcon animateOnHover asChild>
              <DrawerPrimitive.Close
                aria-label={closeLabel}
                className="absolute top-3.5 right-3.5 inline-flex size-7 items-center justify-center rounded-cb-item text-cb-label transition-colors hover:bg-cb-subtle hover:text-cb-ink"
              >
                <X className="size-4" aria-hidden="true" />
              </DrawerPrimitive.Close>
            </AnimateIcon>
          ) : null}
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPrimitive.Portal>
  )
}

export function DrawerHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="drawer-header"
      className={cn(
        'flex shrink-0 flex-col gap-1 border-b border-solid border-cb-line px-5 py-4 pr-12',
        className
      )}
      {...props}
    />
  )
}

export function DrawerTitle({ className, ...props }: DrawerPrimitive.Title.Props) {
  return (
    <DrawerPrimitive.Title
      data-slot="drawer-title"
      className={cn(
        'text-cb-title-lg leading-snug font-cb-heading tracking-[-0.01em] text-cb-ink',
        className
      )}
      {...props}
    />
  )
}

export function DrawerDescription({ className, ...props }: DrawerPrimitive.Description.Props) {
  return (
    <DrawerPrimitive.Description
      data-slot="drawer-description"
      className={cn('text-cb-body-sm leading-relaxed text-cb-label', className)}
      {...props}
    />
  )
}

export function DrawerBody({ className, ref, ...props }: ComponentProps<'div'>) {
  const localRef = useRef<HTMLDivElement | null>(null)
  useScrollFade(localRef, {
    orientation: 'vertical',
    size: 24,
    shrink: 0,
    blur: 0
  })

  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      localRef.current = node
      if (typeof ref === 'function') {
        ref(node)
      } else if (ref) {
        ref.current = node
      }
    },
    [ref]
  )

  return (
    <div
      ref={setRef}
      data-slot="drawer-body"
      className={cn(
        'cb-scroll cb-scroll-stable min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4',
        className
      )}
      {...props}
    />
  )
}

export function DrawerFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-solid border-cb-line bg-cb-surface px-5 py-3',
        className
      )}
      {...props}
    />
  )
}
