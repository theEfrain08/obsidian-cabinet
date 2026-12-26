import { AnimateIcon } from '@animate-ui/react/icons'
import { Dialog as DialogPrimitive } from '@animate-ui/react/primitives/base-ui/dialog'
import { useScrollFade } from '@animate-ui/react/primitives/effects/scroll-fade'
import { useCallback, useRef } from 'react'
import type { ComponentProps } from 'react'

import { X } from '@/components/animate-ui/icons'
import { cn } from '@/components/ui/cn'

export const Dialog = DialogPrimitive.Root

interface DialogContentProps extends DialogPrimitive.Popup.Props {
  readonly container?: HTMLElement | null
  readonly closeLabel: string
  readonly maxWidthClassName?: string
  readonly showCloseButton?: boolean
}

export function DialogContent({
  container,
  closeLabel,
  maxWidthClassName,
  showCloseButton = true,
  className,
  children,
  ...props
}: DialogContentProps) {
  return (
    <DialogPrimitive.Portal container={container ?? undefined}>
      <DialogPrimitive.Backdrop
        data-slot="dialog-backdrop"
        className={cn(
          !container && 'cb-root',
          'pointer-events-auto fixed inset-0 z-(--cb-z-dialog) bg-cb-backdrop'
        )}
      />
      <DialogPrimitive.Viewport
        data-slot="dialog-viewport"
        className={cn(
          !container && 'cb-root',
          'pointer-events-none fixed inset-0 z-(--cb-z-dialog) flex items-center justify-center p-4'
        )}
      >
        <DialogPrimitive.Popup
          data-slot="dialog-content"
          className={cn(
            'pointer-events-auto relative flex max-h-[85vh] w-full max-w-[460px] flex-col overflow-hidden rounded-cb border border-solid border-cb-line bg-cb-bg text-cb-text shadow-cb-pop outline-none',
            maxWidthClassName,
            className
          )}
          {...props}
        >
          {children}
          {showCloseButton ? (
            <AnimateIcon animateOnHover asChild>
              <DialogPrimitive.Close
                aria-label={closeLabel}
                className="absolute top-3.5 right-3.5 inline-flex size-7 items-center justify-center rounded-cb-item text-cb-label transition-colors hover:bg-cb-subtle hover:text-cb-ink"
              >
                <X className="size-4" aria-hidden="true" />
              </DialogPrimitive.Close>
            </AnimateIcon>
          ) : null}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Viewport>
    </DialogPrimitive.Portal>
  )
}

export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex shrink-0 flex-col gap-1 pt-5 pr-12 pb-3 pl-5', className)}
      {...props}
    />
  )
}

export function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        'text-cb-title leading-snug font-cb-heading tracking-[-0.01em] text-cb-ink',
        className
      )}
      {...props}
    />
  )
}

export function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-cb-body-sm leading-relaxed text-cb-label', className)}
      {...props}
    />
  )
}

export function DialogBody({ className, ref, ...props }: ComponentProps<'div'>) {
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
      data-slot="dialog-body"
      className={cn(
        'cb-scroll cb-scroll-stable min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1 pb-4',
        className
      )}
      {...props}
    />
  )
}

export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-solid border-cb-line bg-cb-subtle/70 px-5 py-3',
        className
      )}
      {...props}
    />
  )
}
