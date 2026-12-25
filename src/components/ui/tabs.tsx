import { Tabs as TabsPrimitive } from '@animate-ui/react/primitives/base-ui/tabs'
import { useScrollFade } from '@animate-ui/react/primitives/effects/scroll-fade'
import { useCallback, useRef } from 'react'

import { cn } from '@/components/ui/cn'

export const Tabs = TabsPrimitive.Root

export function TabsList({ className, ...props }: TabsPrimitive.List.Props) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        'cb-view-tabs-list inline-flex w-fit max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-cb-control border border-solid border-cb-line bg-cb-subtle p-1',
        className
      )}
      {...props}
    />
  )
}

export function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        'inline-flex h-[30px] shrink-0 items-center justify-center gap-1.5 rounded-cb-item px-3 text-[13px] font-cb-body whitespace-nowrap text-cb-label transition-colors outline-none hover:text-cb-ink disabled:pointer-events-none disabled:opacity-50 data-active:bg-cb-bg data-active:text-cb-ink data-active:shadow-cb-segment cb-compact:px-2 [&_svg]:size-3.5 cb-compact:[&_svg]:hidden',
        className
      )}
      {...props}
    />
  )
}

export function UnderlineTabsList({ className, ref, ...props }: TabsPrimitive.List.Props) {
  const localRef = useRef<HTMLDivElement | null>(null)
  useScrollFade(localRef, {
    orientation: 'horizontal',
    size: 28,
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
    <TabsPrimitive.List
      ref={setRef}
      data-slot="underline-tabs-list"
      className={cn(
        'cb-view-tabs-list flex flex-nowrap items-center gap-1 overflow-x-auto',
        className
      )}
      {...props}
    />
  )
}

export function UnderlineTabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="underline-tabs-trigger"
      className={cn(
        'relative inline-flex h-[40px] shrink-0 items-center justify-center gap-1.5 border-b-2 border-solid border-transparent px-3 text-[13px] font-cb-body whitespace-nowrap text-cb-label outline-offset-[-3px] transition-colors hover:text-cb-ink disabled:pointer-events-none disabled:opacity-50 data-active:border-cb-accent data-active:text-cb-accent',
        className
      )}
      {...props}
    />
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
