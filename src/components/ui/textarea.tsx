import type { ComponentProps } from 'react'

import { cn } from '@/components/ui/cn'

export type TextareaProps = ComponentProps<'textarea'>

export function Textarea({
  className,
  autoComplete = 'off',
  spellCheck = false,
  ...props
}: TextareaProps) {
  return (
    <textarea
      data-slot="textarea"
      autoComplete={autoComplete}
      spellCheck={spellCheck}
      className={cn(
        'min-h-[84px] w-full min-w-0 resize-y rounded-cb-control border border-solid border-cb-control-edge bg-cb-surface px-3 py-2 text-[13.5px] leading-[1.45] text-cb-ink shadow-cb-input transition-colors outline-none placeholder:text-cb-faint hover:border-cb-control-edge-hover focus-visible:border-cb-accent disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20',
        className
      )}
      {...props}
    />
  )
}
