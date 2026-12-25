import {
  Building,
  Cloud,
  Code,
  Cpu,
  CreditCard,
  Database,
  Globe,
  Key,
  Lock,
  Mail,
  Server,
  Shield,
  Smartphone,
  Terminal
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import type { OptionIcon } from './records'

export const BUILTIN_ICON_IDS = [
  'globe',
  'cloud',
  'server',
  'key',
  'shield',
  'mail',
  'code',
  'database',
  'terminal',
  'smartphone',
  'lock',
  'credit-card',
  'building',
  'cpu'
] as const

export type BuiltinIconId = (typeof BUILTIN_ICON_IDS)[number]

const BUILTIN_ICON_MAP: Readonly<Record<string, LucideIcon>> = {
  globe: Globe,
  cloud: Cloud,
  server: Server,
  key: Key,
  shield: Shield,
  mail: Mail,
  code: Code,
  database: Database,
  terminal: Terminal,
  smartphone: Smartphone,
  lock: Lock,
  'credit-card': CreditCard,
  building: Building,
  cpu: Cpu
}

export const OPTION_COLOR_KEYS = ['orange', 'blue', 'green', 'red', 'purple', 'teal'] as const

export type OptionColorKey = (typeof OPTION_COLOR_KEYS)[number]

export const OPTION_COLOR_CHIP_CLASSES: Readonly<Record<string, string>> = {
  orange: 'data-pressed:border-cb-warn/50 data-pressed:bg-cb-warn-bg data-pressed:text-cb-warn',
  blue: 'data-pressed:border-cb-info/50 data-pressed:bg-cb-info-bg data-pressed:text-cb-info',
  green: 'data-pressed:border-cb-good/50 data-pressed:bg-cb-good-bg data-pressed:text-cb-good',
  red: 'data-pressed:border-cb-danger/50 data-pressed:bg-cb-danger-bg data-pressed:text-cb-danger',
  purple:
    'data-pressed:border-cb-purple/50 data-pressed:bg-cb-purple-bg data-pressed:text-cb-purple',
  teal: 'data-pressed:border-cb-teal/50 data-pressed:bg-cb-teal-bg data-pressed:text-cb-teal'
}

export const OPTION_COLOR_BADGE_CLASSES: Readonly<Record<string, string>> = {
  orange: 'border-cb-warn/30 bg-cb-warn-bg text-cb-warn',
  blue: 'border-cb-info/30 bg-cb-info-bg text-cb-info',
  green: 'border-cb-good/30 bg-cb-good-bg text-cb-good',
  red: 'border-cb-danger/30 bg-cb-danger-bg text-cb-danger',
  purple: 'border-cb-purple/30 bg-cb-purple-bg text-cb-purple',
  teal: 'border-cb-teal/30 bg-cb-teal-bg text-cb-teal'
}

export interface OptionIconViewProps {
  readonly icon?: OptionIcon | undefined
  readonly iconAssetsById?: Readonly<Record<string, string>> | undefined
  readonly fallbackText?: string | undefined
  readonly className?: string | undefined
}

export function OptionIconView({
  icon,
  iconAssetsById,
  fallbackText,
  className
}: OptionIconViewProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const fallbackChar = fallbackText?.trim().slice(0, 1) || ''

  if (icon?.kind === 'builtin') {
    const IconComp = Object.hasOwn(BUILTIN_ICON_MAP, icon.id)
      ? BUILTIN_ICON_MAP[icon.id]
      : undefined
    if (IconComp) {
      return (
        <span
          className={cn(
            'inline-flex size-5 shrink-0 items-center justify-center rounded-cb-badge bg-cb-tag text-cb-accent',
            className
          )}
          aria-hidden="true"
        >
          <IconComp className="size-3.5" />
        </span>
      )
    }
  }

  if (icon?.kind === 'text') {
    const text = icon.text.trim()
    if (text.length > 0) {
      return (
        <span
          className={cn(
            'inline-flex size-5 shrink-0 items-center justify-center rounded-cb-badge bg-cb-soft px-0.5 text-[11px] font-cb-heading text-cb-accent',
            className
          )}
          aria-hidden="true"
        >
          {text.slice(0, 2)}
        </span>
      )
    }
  }

  if (icon?.kind === 'asset' && iconAssetsById && Object.hasOwn(iconAssetsById, icon.id)) {
    const dataUrl = iconAssetsById[icon.id]
    if (dataUrl && dataUrl !== failedSrc) {
      return (
        <img
          src={dataUrl}
          alt=""
          aria-hidden="true"
          className={cn('size-5 shrink-0 rounded-cb-badge object-cover', className)}
          onError={() => setFailedSrc(dataUrl)}
        />
      )
    }
  }

  if (fallbackChar.length > 0) {
    return (
      <span
        className={cn(
          'inline-flex size-5 shrink-0 items-center justify-center rounded-cb-badge bg-cb-tag text-[11px] font-cb-heading text-cb-label',
          className
        )}
        aria-hidden="true"
      >
        {fallbackChar}
      </span>
    )
  }

  return (
    <span
      className={cn(
        'inline-flex size-5 shrink-0 items-center justify-center rounded-cb-badge bg-cb-tag text-cb-faint',
        className
      )}
      aria-hidden="true"
    >
      <Globe className="size-3.5" />
    </span>
  )
}
