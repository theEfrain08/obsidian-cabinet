import { SlidingNumber } from '@animate-ui/react/primitives/texts/sliding-number'
import { spring, useShouldReduceMotion, useTempoTransition } from '@animate-ui/react/utils/motion'
import { useAnimate } from 'motion/react'
import { useEffect, useRef } from 'react'

import { cn } from '@/components/ui/cn'

export interface SlidingCountProps {
  readonly value: number
  readonly total?: number
  readonly bumpOnIncrease?: boolean
  readonly className?: string
}

export function SlidingCount({
  value,
  total,
  bumpOnIncrease = true,
  className
}: SlidingCountProps) {
  const [scope, animate] = useAnimate<HTMLSpanElement>()
  const reduce = useShouldReduceMotion()
  const bump = useTempoTransition(spring.bounce)
  const previousRef = useRef(value)

  useEffect(() => {
    const grew = value > previousRef.current
    previousRef.current = value
    if (grew && bumpOnIncrease && !reduce && scope.current) {
      void animate(scope.current, { scale: [1.15, 1] }, bump)
    }
  }, [value, bumpOnIncrease, reduce, animate, scope, bump])

  return (
    <span
      ref={scope}
      className={cn('inline-flex items-center justify-center tabular-nums', className)}
    >
      <SlidingNumber number={value} initiallyStable />
      {total !== undefined ? (
        <>
          <span>{' / '}</span>
          <SlidingNumber number={total} initiallyStable />
        </>
      ) : null}
    </span>
  )
}
