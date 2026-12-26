import { IconWrapper, getVariants, useAnimateIconContext } from '@animate-ui/react/icons'
import type { IconProps } from '@animate-ui/react/icons'
import { motion } from 'motion/react'
import type { Variants } from 'motion/react'

type FilterProps = IconProps<keyof typeof animations>

const animations = {
  default: {
    group: {
      initial: { rotate: 0 },
      animate: {
        rotate: [0, -8, 6, -3, 0],
        transformOrigin: 'top center',
        transition: { duration: 0.55, ease: 'easeInOut' }
      }
    },
    funnel: {}
  } satisfies Record<string, Variants>
} as const

function IconComponent({ size, ...props }: FilterProps) {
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
      variants={variants.group}
      initial="initial"
      animate={controls}
      {...props}
    >
      <motion.path
        d="M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z"
        variants={variants.funnel}
        initial="initial"
        animate={controls}
      />
    </motion.svg>
  )
}

function Filter(props: FilterProps) {
  return <IconWrapper icon={IconComponent} {...props} />
}

export { Filter }
