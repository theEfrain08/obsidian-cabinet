import { AnimateUIProvider } from '@animate-ui/react/provider'
import type { ReactNode } from 'react'

import { TooltipProvider } from '@/components/ui/tooltip'

const CABINET_MOTION_TEMPO = 0.85

export function CabinetMotionProvider({ children }: { readonly children: ReactNode }) {
  return (
    <AnimateUIProvider tempo={CABINET_MOTION_TEMPO} reducedMotion="user">
      <TooltipProvider>{children}</TooltipProvider>
    </AnimateUIProvider>
  )
}
