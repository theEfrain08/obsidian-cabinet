import { AnimateIcon } from '@animate-ui/react/icons'
import { Tabs as TabsPrimitive } from '@animate-ui/react/primitives/base-ui/tabs'
import { useScrollFade } from '@animate-ui/react/primitives/effects/scroll-fade'
import { createContext, useCallback, useContext, useRef } from 'react'

import { cn } from '@/components/ui/cn'

type TabsVariant = 'pill' | 'line'

const TabsVariantContext = createContext<TabsVariant>('pill')

export const Tabs = TabsPrimitive.Root

export function TabsList({
  variant = 'pill',
  className,
  ref,
  ...props
}: TabsPrimitive.List.Props & { readonly variant?: TabsVariant }) {
  const localRef = useRef<HTMLDivElement | null>(null)
  useScrollFade(localRef, {
    orientation: 'horizontal',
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
    <TabsVariantContext value={variant}>
      <TabsPrimitive.List
        ref={setRef}
        data-slot="tabs-list"
        data-variant={variant}
        className={cn(
          'cb-view-tabs-list inline-flex w-fit max-w-full scroll-px-6 flex-nowrap items-center overflow-x-auto',
          variant === 'line'
            ? 'gap-6 cb-compact:gap-4'
            : 'gap-0.5 rounded-cb-tab-list border border-solid border-cb-line bg-cb-rail p-1',
          className
        )}
        {...props}
      />
    </TabsVariantContext>
  )
}

export function TabsTrigger({
  animateIcon = false,
  className,
  ...props
}: TabsPrimitive.Tab.Props & { readonly animateIcon?: boolean }) {
  const variant = useContext(TabsVariantContext)
  const tab = (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        'inline-flex shrink-0 items-center justify-center font-cb-body whitespace-nowrap text-cb-label transition-colors outline-none hover:text-cb-ink disabled:pointer-events-none disabled:opacity-50 data-active:font-cb-heading data-active:text-cb-ink',
        variant === 'line'
          ? 'relative h-[38px] gap-1 px-1 pb-0.5 text-cb-title-sm tracking-[-0.01em] [--cb-focus-offset:-2px] after:pointer-events-none after:absolute after:inset-x-0.5 after:bottom-0 after:border-b-2 after:border-solid after:border-transparent after:content-[""] data-active:after:border-cb-accent cb-compact:h-[36px] cb-compact:text-cb-body-lg [&_svg:not([class*="size-"])]:size-3.5'
          : 'h-[32px] gap-1.5 rounded-cb-tab px-3.5 text-cb-body data-active:bg-cb-rail-active data-active:shadow-cb-segment cb-compact:px-2.5 [&_svg]:size-3.5 cb-compact:[&_svg]:hidden',
        className
      )}
      {...props}
    />
  )
  return animateIcon ? (
    <AnimateIcon animateOnHover asChild>
      {tab}
    </AnimateIcon>
  ) : (
    tab
  )
}

export function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn('min-h-0 flex-1 outline-none', className)}
      {...props}
    />
  )
}
