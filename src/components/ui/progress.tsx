import { Progress as ProgressPrimitive } from '@animate-ui/react/primitives/base-ui/progress'

import { cn } from '@/components/ui/cn'

export function Progress({
  value,
  max = 100,
  className,
  indicatorClassName,
  ...props
}: ProgressPrimitive.Root.Props & { readonly indicatorClassName?: string }) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={value}
      max={max}
      className={cn('w-full', className)}
      {...props}
    >
      <ProgressPrimitive.Track className="h-1.5 w-full overflow-hidden rounded-cb-pill bg-cb-tag">
        <ProgressPrimitive.Indicator
          className={cn('h-full rounded-cb-pill bg-cb-accent', indicatorClassName)}
        />
      </ProgressPrimitive.Track>
    </ProgressPrimitive.Root>
  )
}
