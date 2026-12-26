import {
  blur,
  ease,
  toCssTiming,
  useShouldReduceMotion,
  useTempoTransition
} from '@animate-ui/react/utils/motion'
import { useLayoutEffect, useRef, useState } from 'react'

const STAGGER_BASE = {
  duration: 0.3,
  ease: [ease.soft[0], ease.soft[1], ease.soft[2], ease.soft[3]] as [
    number,
    number,
    number,
    number
  ],
  delay: 0.033
}

const STAGGER_SHIFT_PX = 8
const STAGGER_CALM_ROWS = 10
const STAGGER_ROW_SELECTOR = '[data-stagger-row]'

function holdScrollX(root: HTMLElement): () => void {
  const saved = new Map<Element, number>([[root, root.scrollLeft]])
  for (const el of root.querySelectorAll('*')) {
    if (el.scrollLeft !== 0) saved.set(el, el.scrollLeft)
  }
  const onScroll = (event: Event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const prevLeft = saved.get(target)
    if (prevLeft !== undefined && target.scrollLeft !== prevLeft) {
      target.scrollLeft = prevLeft
    }
  }
  root.addEventListener('scroll', onScroll, true)
  return () => root.removeEventListener('scroll', onScroll, true)
}

/**
 * Applies Animate UI's Combobox/Menu Web-Animations row stagger to `[data-stagger-row]` descendants
 * whenever a list expands (`active` becomes true), without re-triggering on typing/filtering or
 * item toggles.
 */
export function useListStagger(active = true): (node: HTMLElement | null) => void {
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const reduce = useShouldReduceMotion()
  const transition = useTempoTransition(STAGGER_BASE)
  const timingRef = useRef({
    ...toCssTiming(transition),
    step: transition.delay * 1000
  })

  useLayoutEffect(() => {
    timingRef.current = {
      ...toCssTiming(transition),
      step: transition.delay * 1000
    }
  })

  useLayoutEffect(() => {
    if (!active || reduce || !container) return undefined
    const rows = Array.from(container.querySelectorAll<HTMLElement>(STAGGER_ROW_SELECTOR))
    const first = rows[0]
    if (!first || typeof first.animate !== 'function') return undefined

    const { duration, easing, step: baseStep } = timingRef.current
    const shift = getComputedStyle(first).direction === 'rtl' ? -STAGGER_SHIFT_PX : STAGGER_SHIFT_PX
    const step =
      rows.length > STAGGER_CALM_ROWS
        ? baseStep * Math.sqrt(STAGGER_CALM_ROWS / rows.length)
        : baseStep

    const releaseScrollX = holdScrollX(container)
    const animations = rows.map((row, index) =>
      row.animate(
        [
          {
            opacity: 0,
            filter: blur.surface,
            translate: `${shift}px 0`
          },
          {
            filter: 'blur(0px)',
            translate: '0 0'
          }
        ],
        {
          duration,
          easing,
          delay: index * step,
          fill: 'backwards'
        }
      )
    )

    void Promise.all(animations.map((anim) => anim.finished)).then(releaseScrollX, releaseScrollX)

    return () => {
      for (const anim of animations) {
        anim.finish()
      }
      releaseScrollX()
    }
  }, [container, active, reduce])

  return setContainer
}
