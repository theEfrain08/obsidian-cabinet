import { clsx } from 'clsx'
import type { ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

const isCabinetToken = (value: string) => value === 'cb' || value.startsWith('cb-')

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      // Only size names belong here. Other text-cb-* utilities set the color.
      text: [(value: string) => /^cb-(badge|caption|body|title)(-sm|-lg)?$/.test(value)],
      radius: [isCabinetToken],
      container: [isCabinetToken],
      spacing: [isCabinetToken]
    }
  }
})

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
