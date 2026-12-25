import { Toast as ToastPrimitive } from '@animate-ui/react/primitives/base-ui/toast'
import { AlertCircle, AlertTriangle, CheckCircle2, X } from 'lucide-react'
import type { ReactNode } from 'react'

import { cn } from '@/components/ui/cn'

export const createToastManager = ToastPrimitive.createToastManager
export const useToastManager = ToastPrimitive.useToastManager

export type CabinetToastTone = 'good' | 'warn' | 'danger'

export function CabinetToastViewport({
  container,
  closeLabel
}: {
  readonly container?: HTMLElement | null
  readonly closeLabel: string
}) {
  const { toasts } = ToastPrimitive.useToastManager()

  return (
    <ToastPrimitive.Portal container={container ?? undefined}>
      <ToastPrimitive.Viewport
        data-slot="toast-viewport"
        className={cn(
          !container && 'cb-root',
          'pointer-events-none fixed right-4 bottom-4 z-(--cb-z-toast) flex w-[min(360px,calc(100vw-32px))] flex-col gap-2 outline-none'
        )}
      >
        {toasts.map((toast) => {
          const tone: CabinetToastTone =
            toast.type === 'danger' ? 'danger' : toast.type === 'warn' ? 'warn' : 'good'
          const icon: ReactNode =
            tone === 'danger' ? (
              <AlertCircle className="size-4 text-cb-danger" aria-hidden="true" />
            ) : tone === 'warn' ? (
              <AlertTriangle className="size-4 text-cb-warn" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="size-4 text-cb-good" aria-hidden="true" />
            )

          return (
            <ToastPrimitive.Root
              key={toast.id}
              toast={toast}
              render={(props) => {
                const { role: _ignoredRole, ...rest } = props
                return <div {...rest} />
              }}
              swipeDirection={['right', 'down']}
              className={cn(
                'pointer-events-auto relative overflow-hidden rounded-cb-panel border border-solid bg-cb-bg text-cb-ink shadow-cb-pop select-none',
                tone === 'danger'
                  ? 'border-cb-danger/35'
                  : tone === 'warn'
                    ? 'border-cb-warn/35'
                    : 'border-cb-line'
              )}
            >
              <ToastPrimitive.Content className="flex items-center gap-2.5 px-3.5 py-2.5 text-[12.5px]">
                <span data-slot="toast-icon" className="inline-flex shrink-0 items-center">
                  {icon}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  {toast.title ? (
                    <ToastPrimitive.Title className="font-cb-body text-cb-ink">
                      {toast.title}
                    </ToastPrimitive.Title>
                  ) : null}
                  {toast.description ? (
                    <ToastPrimitive.Description className="text-[12px] text-cb-label">
                      {toast.description}
                    </ToastPrimitive.Description>
                  ) : null}
                </div>
                <ToastPrimitive.Close
                  aria-label={closeLabel}
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-cb-item text-cb-label transition-colors hover:bg-cb-subtle hover:text-cb-ink"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </ToastPrimitive.Close>
              </ToastPrimitive.Content>
            </ToastPrimitive.Root>
          )
        })}
      </ToastPrimitive.Viewport>
    </ToastPrimitive.Portal>
  )
}

export const ToastProvider = ToastPrimitive.Provider
