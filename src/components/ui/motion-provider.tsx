import { AnimateUIProvider } from '@animate-ui/react/provider'
import type { ReactNode } from 'react'

export const CABINET_MOTION_TEMPO = 0.85

export function CabinetMotionProvider({ children }: { readonly children: ReactNode }) {
  return (
    <AnimateUIProvider tempo={CABINET_MOTION_TEMPO} reducedMotion="user">
      {children}
    </AnimateUIProvider>
  )
}
