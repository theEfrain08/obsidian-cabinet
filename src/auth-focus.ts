import type { CabinetStore } from './store'
import type { SystemAuthProvider } from './system-auth'

// macOS gives its authentication sheet focus. All visible values must still be
// cleared immediately. Only the request that opened the sheet may resume.
export function captureAuthFocus(store: CabinetStore, owner: HTMLElement | null) {
  const initial = store.getState().blurCounter
  const doc = owner?.ownerDocument
  let returned = false
  const foreground = () =>
    !!owner &&
    owner.isConnected &&
    owner.ownerDocument === doc &&
    !doc.hidden &&
    doc.hasFocus() &&
    (typeof owner.checkVisibility !== 'function' || owner.checkVisibility())

  return {
    isCurrent: () => {
      const now = store.getState().blurCounter
      return now === initial || (returned && now === initial + 1 && foreground())
    },
    watchPrompt: () => {
      const win = doc?.defaultView
      if (!win || !foreground() || store.getState().blurCounter !== initial) return undefined
      let blurred = false
      const onBlur = () => {
        blurred = !doc.hidden && !doc.hasFocus()
      }
      const onFocus = () => {
        if (blurred && foreground()) returned = true
      }
      win.addEventListener('blur', onBlur)
      win.addEventListener('focus', onFocus)
      return () => {
        win.removeEventListener('blur', onBlur)
        win.removeEventListener('focus', onFocus)
        returned = returned && foreground()
      }
    }
  }
}

export type AuthFocus = ReturnType<typeof captureAuthFocus>

export function withAuthFocus(provider: SystemAuthProvider, focus?: AuthFocus): SystemAuthProvider {
  if (!focus) return provider
  return {
    getCapability: provider.getCapability,
    authenticate: async (...args) => {
      const stop = focus.watchPrompt()
      try {
        return await provider.authenticate(...args)
      } finally {
        stop?.()
      }
    }
  }
}
