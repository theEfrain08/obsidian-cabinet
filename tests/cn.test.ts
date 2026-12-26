import { describe, expect, it } from 'vitest'

import { cn } from '@/components/ui/cn'

describe('Cabinet utility overrides', () => {
  it('keeps the font size and color independent when either changes', () => {
    expect(cn('text-cb-body-lg text-cb-ink', 'text-cb-caption')).toBe('text-cb-ink text-cb-caption')
    expect(cn('text-sm text-cb-label', 'text-cb-title-sm text-cb-danger')).toBe(
      'text-cb-title-sm text-cb-danger'
    )
  })

  it('applies compact badge dimensions without losing the variant color', () => {
    expect(cn('h-cb-badge-lg text-cb-caption text-cb-warn', 'h-cb-badge-md text-cb-badge')).toBe(
      'text-cb-warn h-cb-badge-md text-cb-badge'
    )
  })

  it('lets component callers override dimensions and radii within the same variant', () => {
    expect(
      cn('h-9 min-w-0 rounded-cb-control', 'h-cb-control-sm min-w-cb-field rounded-cb-toolbar')
    ).toBe('h-cb-control-sm min-w-cb-field rounded-cb-toolbar')
    expect(cn('max-w-full cb-compact:max-w-none', 'max-w-cb-content')).toBe(
      'cb-compact:max-w-none max-w-cb-content'
    )
  })
})
