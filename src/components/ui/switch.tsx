import { Switch as SwitchPrimitive } from '@base-ui/react/switch'

import { cn } from '@/components/ui/cn'

export type SwitchProps = SwitchPrimitive.Root.Props

export function Switch({ className, ...props }: SwitchProps) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'group/switch relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-cb-pill border border-solid border-cb-control-edge bg-cb-tag p-0.5 transition-colors outline-none select-none hover:border-cb-control-edge-hover focus-visible:border-cb-accent focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:border-transparent data-checked:bg-cb-action data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-disabled:opacity-50',
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-4 translate-x-0 rounded-cb-pill bg-cb-on shadow-cb-segment transition-transform data-checked:translate-x-4"
      />
    </SwitchPrimitive.Root>
  )
}
