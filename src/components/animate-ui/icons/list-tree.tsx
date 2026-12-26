import { IconWrapper, getVariants, useAnimateIconContext } from '@animate-ui/react/icons'
import type { IconProps } from '@animate-ui/react/icons'
import { motion } from 'motion/react'
import type { Variants } from 'motion/react'

type ListTreeProps = IconProps<keyof typeof animations>

const animations = {
  default: {
    row1: {
      initial: { x: 0 },
      animate: {
        x: [0, 1.5, 0],
        transition: { duration: 0.4, ease: 'easeInOut' }
      }
    },
    row2: {
      initial: { x: 0 },
      animate: {
        x: [0, 1.5, 0],
        transition: { duration: 0.4, delay: 0.07, ease: 'easeInOut' }
      }
    },
    row3: {
      initial: { x: 0 },
      animate: {
        x: [0, 1.5, 0],
        transition: { duration: 0.4, delay: 0.14, ease: 'easeInOut' }
      }
    },
    branch1: {},
    branch2: {}
  } satisfies Record<string, Variants>
} as const

function IconComponent({ size, ...props }: ListTreeProps) {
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
      <motion.path d="M8 5h13" variants={variants.row1} initial="initial" animate={controls} />
      <motion.path d="M13 12h8" variants={variants.row2} initial="initial" animate={controls} />
      <motion.path d="M13 19h8" variants={variants.row3} initial="initial" animate={controls} />
      <motion.path
        d="M3 10a2 2 0 0 0 2 2h3"
        variants={variants.branch1}
        initial="initial"
        animate={controls}
      />
      <motion.path
        d="M3 5v12a2 2 0 0 0 2 2h3"
        variants={variants.branch2}
        initial="initial"
        animate={controls}
      />
    </motion.svg>
  )
}

function ListTree(props: ListTreeProps) {
  return <IconWrapper icon={IconComponent} {...props} />
}

export { ListTree }
