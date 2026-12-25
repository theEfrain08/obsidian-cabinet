import HappyDomAnimation from 'happy-dom/lib/animation/Animation.js'
import elements from 'happy-dom/lib/config/HTMLElementConfig.js'
import type Event from 'happy-dom/lib/event/Event.js'
import * as PropertySymbol from 'happy-dom/lib/PropertySymbol.js'

// happy-dom 21 treats <search> as HTMLUnknownElement. Like <section>, it uses
// the standard HTMLElement interface and allows flow content.
if (typeof document !== 'undefined' && elements.section && !elements.search) {
  elements.search = { ...elements.section }
}

// happy-dom 21 invokes Animation.onfinish unbound (this === undefined), which crashes
// motion-dom's WAAPI pooled finish handler. Bind `this` to the Animation instance.
const rawOnFinishListeners = new WeakMap<
  HappyDomAnimation,
  ((this: HappyDomAnimation, event: Event) => void) | null
>()

Object.defineProperty(HappyDomAnimation.prototype, 'onfinish', {
  configurable: true,
  enumerable: true,
  get(this: HappyDomAnimation) {
    return rawOnFinishListeners.get(this) ?? null
  },
  set(this: HappyDomAnimation, value: ((this: HappyDomAnimation, event: Event) => void) | null) {
    rawOnFinishListeners.set(this, value)
    this[PropertySymbol.propertyEventListeners].set(
      'onfinish',
      typeof value === 'function' ? (event: Event) => value.call(this, event) : null
    )
  }
})

// motion-dom@15.0.3 cancels pooled WAAPI animations without awaiting animation.finished;
// mark finished handled before cancel() rejects it so Node/Vitest does not emit AbortError.
// oxlint-disable-next-line typescript/unbound-method
const originalCancel = HappyDomAnimation.prototype.cancel
HappyDomAnimation.prototype.cancel = function (this: HappyDomAnimation) {
  void this.finished.catch(() => {})
  return originalCancel.call(this)
}
