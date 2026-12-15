import { useSyncExternalStore } from 'react'
import { isKeyboardInsetOpen, measureKeyboardInset } from '../utils/virtualKeyboard'

const getOpenKeyboardInset = () => {
    const inset = measureKeyboardInset()
    return isKeyboardInsetOpen(inset) ? inset : 0
}

const subscribe = listener => {
    const viewport = typeof window !== 'undefined' && window.visualViewport
    if (!viewport) return () => {}
    viewport.addEventListener('resize', listener)
    viewport.addEventListener('scroll', listener)
    return () => {
        viewport.removeEventListener('resize', listener)
        viewport.removeEventListener('scroll', listener)
    }
}

const zero = () => 0
const skip = () => () => {}

// The portion of the layout viewport covered by an overlay keyboard. When iOS
// shrinks the window itself the inset stays zero even while the keyboard is up.
export default function useVirtualKeyboardInset(enabled = true) {
    return useSyncExternalStore(enabled ? subscribe : skip, enabled ? getOpenKeyboardInset : zero, zero)
}
