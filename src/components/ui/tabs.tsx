import { Tabs as TabsPrimitive } from '@animate-ui/react/primitives/base-ui/tabs'

import { cn } from '@/components/ui/cn'

export const Tabs = TabsPrimitive.Root

export function TabsList({ className, ...props }: TabsPrimitive.List.Props) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        'inline-flex w-fit flex-wrap items-center gap-1 rounded-cb-control border border-solid border-cb-line bg-cb-subtle p-1',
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
        'inline-flex h-[30px] shrink-0 items-center justify-center gap-1.5 rounded-cb-item px-3 text-[12.5px] font-cb-body whitespace-nowrap text-cb-label transition-colors outline-none hover:text-cb-ink focus-visible:border-cb-accent disabled:pointer-events-none disabled:opacity-50 data-active:bg-cb-bg data-active:text-cb-ink data-active:shadow-cb-segment',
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
