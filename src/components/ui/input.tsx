import type { ComponentProps } from 'react'

import { cn } from '@/components/ui/cn'

export type InputProps = ComponentProps<'input'>

export function Input({
  className,
  type = 'text',
  autoComplete = 'off',
  spellCheck = false,
  autoCorrect = 'off',
  ...props
}: InputProps) {
  return (
    <input
      data-slot="input"
      type={type}
      autoComplete={autoComplete}
      spellCheck={spellCheck}
      autoCorrect={autoCorrect}
      className={cn(
        'h-[38px] w-full min-w-0 rounded-cb-control border border-solid border-cb-control-edge bg-cb-surface px-3 text-[13.5px] text-cb-ink shadow-cb-input transition-colors outline-none placeholder:text-cb-faint hover:border-cb-control-edge-hover focus-visible:border-cb-accent disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20',
        className
      )}
      {...props}
    />
  )
}
