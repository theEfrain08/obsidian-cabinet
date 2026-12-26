import { AnimateIcon } from '@animate-ui/react/icons'
import { Button as ButtonPrimitive } from '@animate-ui/react/primitives/buttons/button'
import type { ButtonProps } from '@animate-ui/react/primitives/buttons/button'
import { useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import { cva } from 'class-variance-authority'
import type { VariantProps } from 'class-variance-authority'

import { cn } from '@/components/ui/cn'

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-cb-btn border border-solid border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-colors outline-none select-none disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          'border-transparent bg-cb-action-gradient text-cb-on shadow-cb-action hover:shadow-(--cb-action-hover-shadow) hover:brightness-110',
        outline:
          'border-cb-line bg-cb-bg text-cb-text shadow-cb-secondary hover:bg-cb-btn-hover hover:text-cb-ink aria-expanded:bg-cb-btn-hover aria-expanded:text-cb-ink data-popup-open:bg-cb-btn-hover data-popup-open:text-cb-ink',
        secondary:
          'bg-cb-tag text-cb-text hover:bg-[color-mix(in_srgb,var(--cb-accent)_9%,var(--cb-tag))] hover:text-cb-ink aria-expanded:bg-[color-mix(in_srgb,var(--cb-accent)_9%,var(--cb-tag))] aria-expanded:text-cb-ink data-popup-open:bg-[color-mix(in_srgb,var(--cb-accent)_9%,var(--cb-tag))] data-popup-open:text-cb-ink',
        ghost:
          'hover:bg-cb-ghost-hover hover:text-cb-ink aria-expanded:bg-cb-ghost-hover aria-expanded:text-cb-ink data-popup-open:bg-cb-ghost-hover data-popup-open:text-cb-ink',
        text: 'bg-transparent text-cb-label hover:bg-transparent hover:text-cb-accent',
        destructive: 'bg-destructive/10 text-destructive hover:bg-destructive/20',
        link: 'text-primary underline-offset-4 hover:underline'
      },
      size: {
        default:
          'h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        icon: 'size-8',
        'icon-xs':
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        'icon-sm':
          'size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg',
        'icon-lg': 'size-9'
      }
    },
    defaultVariants: {
      variant: 'default',
      size: 'default'
    }
  }
)

function Button({
  className,
  variant = 'default',
  size = 'default',
  animateIcon = false,
  ...props
}: ButtonProps & VariantProps<typeof buttonVariants> & { readonly animateIcon?: boolean }) {
  const reduce = useShouldReduceMotion()
  const button = (
    <ButtonPrimitive
      type="button"
      {...(reduce ? {} : { animate: { transform: 'scale(1)' } })}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
  return animateIcon ? (
    <AnimateIcon animateOnHover asChild>
      {button}
    </AnimateIcon>
  ) : (
    button
  )
}

export { Button, buttonVariants }
