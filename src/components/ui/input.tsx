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
        'h-9 w-full min-w-0 rounded-cb-control border border-solid border-cb-control-edge bg-cb-surface px-3 text-cb-body-lg text-cb-ink transition-colors outline-none placeholder:text-cb-faint hover:border-cb-control-edge-hover disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive',
        className
      )}
      {...props}
    />
  )
}
