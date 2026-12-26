import { IconWrapper, getVariants, useAnimateIconContext } from '@animate-ui/react/icons'
import type { IconProps } from '@animate-ui/react/icons'
import { motion } from 'motion/react'
import type { Variants } from 'motion/react'

type Columns3Props = IconProps<keyof typeof animations>

const animations = {
  default: {
    frame: {},
    divider1: {
      initial: { x: 0 },
      animate: {
        x: [0, 1.5, 0],
        transition: { duration: 0.45, ease: 'easeInOut' }
      }
    },
    divider2: {
      initial: { x: 0 },
      animate: {
        x: [0, -1.5, 0],
        transition: { duration: 0.45, ease: 'easeInOut' }
      }
    }
  } satisfies Record<string, Variants>
} as const

function IconComponent({ size, ...props }: Columns3Props) {
  const { controls } = useAnimateIconContext()
  const variants = getVariants(animations)

  return (
    <motion.svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <motion.rect
        width={18}
        height={18}
        x={3}
        y={3}
        rx={2}
        variants={variants.frame}
        initial="initial"
        animate={controls}
      />
      <motion.path d="M9 3v18" variants={variants.divider1} initial="initial" animate={controls} />
      <motion.path d="M15 3v18" variants={variants.divider2} initial="initial" animate={controls} />
    </motion.svg>
  )
}

function Columns3(props: Columns3Props) {
  return <IconWrapper icon={IconComponent} {...props} />
}

export { Columns3 }
