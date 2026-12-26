import { AnimateIcon } from '@animate-ui/react/icons'
import { CopyButton, CopyButtonIcon } from '@animate-ui/react/primitives/buttons/copy'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'

import { Check, Copy } from '@/components/animate-ui/icons'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'

export interface SecureCopyButtonProps {
  readonly onCopy: () => Promise<boolean>
  readonly disabled?: boolean
  readonly ariaLabel?: string
  readonly label?: ReactNode
  readonly copiedLabel?: ReactNode
  readonly variant?: 'ghost' | 'outline' | 'secondary'
  readonly size?: 'icon-xs' | 'icon-sm' | 'xs' | 'sm'
  readonly className?: string
}

/**
 * Controlled Animate UI CopyButton that NEVER receives raw secret strings. Clipboard writes and
 * Obsidian window authorization stay in `onCopy`.
 */
export function SecureCopyButton({
  onCopy,
  disabled,
  ariaLabel,
  label,
  copiedLabel,
  variant = 'ghost',
  size = label ? 'xs' : 'icon-sm',
  className
}: SecureCopyButtonProps) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return undefined
    const timer = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])

  return (
    <AnimateIcon animateOnHover asChild>
      <CopyButton
        type="button"
        content=""
        copied={copied}
        disabled={disabled}
        aria-label={ariaLabel}
        className={cn(buttonVariants({ variant, size }), className)}
        onClick={(event) => {
          event.preventDefault()
          void (async () => {
            const ok = await onCopy()
            if (ok) setCopied(true)
          })()
        }}
      >
        <CopyButtonIcon
          aria-hidden="true"
          icon={<Copy className="size-3.5" />}
          copiedIcon={<Check animate className="size-3.5 text-cb-good" />}
        />
        {label ? <span>{copied && copiedLabel ? copiedLabel : label}</span> : null}
      </CopyButton>
    </AnimateIcon>
  )
}
