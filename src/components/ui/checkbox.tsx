import { Checkbox as Primitive } from '@animate-ui/react/primitives/base-ui/checkbox'
import { Check } from 'lucide-react'

export function Checkbox(props: Primitive.Root.Props) {
  return (
    <Primitive.Root
      data-slot="checkbox"
      className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-solid border-cb-outline bg-cb-bg text-cb-on transition-colors outline-none hover:border-cb-control-edge-hover data-checked:border-cb-action data-checked:bg-cb-action data-disabled:opacity-50"
      {...props}
    >
      <Primitive.Indicator className="inline-flex">
        <Check className="size-3.5" strokeWidth={2.6} aria-hidden="true" />
      </Primitive.Indicator>
    </Primitive.Root>
  )
}
