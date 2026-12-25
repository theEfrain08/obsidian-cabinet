import { AlertDialog as AlertDialogPrimitive } from '@animate-ui/react/primitives/base-ui/alert-dialog'
import type { ComponentProps } from 'react'

import { cn } from '@/components/ui/cn'

export const AlertDialog = AlertDialogPrimitive.Root
export const AlertDialogClose = AlertDialogPrimitive.Close

export interface AlertDialogContentProps extends AlertDialogPrimitive.Popup.Props {
  readonly container?: HTMLElement | null
  readonly maxWidthClassName?: string
}

export function AlertDialogContent({
  container,
  maxWidthClassName,
  className,
  children,
  ...props
}: AlertDialogContentProps) {
  return (
    <AlertDialogPrimitive.Portal container={container ?? undefined}>
      <AlertDialogPrimitive.Backdrop
        data-slot="alert-dialog-backdrop"
        className={cn(
          !container && 'cb-root',
          'pointer-events-auto fixed inset-0 z-(--cb-z-dialog) bg-cb-backdrop'
        )}
      />
      <AlertDialogPrimitive.Viewport
        data-slot="alert-dialog-viewport"
        className={cn(
          !container && 'cb-root',
          'pointer-events-none fixed inset-0 z-(--cb-z-dialog) flex items-center justify-center p-4'
        )}
      >
        <AlertDialogPrimitive.Popup
          data-slot="alert-dialog-content"
          className={cn(
            'pointer-events-auto relative flex max-h-[85vh] w-full max-w-[460px] flex-col overflow-hidden rounded-cb border border-solid border-cb-line bg-cb-bg text-cb-text shadow-cb-pop outline-none',
            maxWidthClassName,
            className
          )}
          {...props}
        >
          {children}
        </AlertDialogPrimitive.Popup>
      </AlertDialogPrimitive.Viewport>
    </AlertDialogPrimitive.Portal>
  )
}

export function AlertDialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn('flex flex-col gap-1.5 px-5 pt-5 pb-3', className)}
      {...props}
    />
  )
}

export function AlertDialogTitle({ className, ...props }: AlertDialogPrimitive.Title.Props) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn(
        'text-[16px] leading-snug font-cb-heading tracking-[-0.01em] text-cb-ink',
        className
      )}
      {...props}
    />
  )
}

export function AlertDialogDescription({
  className,
  ...props
}: AlertDialogPrimitive.Description.Props) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn('text-[13.5px] leading-relaxed text-cb-label', className)}
      {...props}
    />
  )
}

export function AlertDialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        'mt-2 flex flex-wrap items-center justify-end gap-2 border-t border-solid border-cb-line bg-cb-subtle/70 px-5 py-3',
        className
      )}
      {...props}
    />
  )
}
