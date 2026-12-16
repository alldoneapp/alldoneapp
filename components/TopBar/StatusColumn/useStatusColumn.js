import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'

import useWindowSize from '../../../utils/useWindowSize'
import useVirtualKeyboardVisible from '../../../hooks/useVirtualKeyboardVisible'
import useVirtualKeyboardInset from '../../../hooks/useVirtualKeyboardInset'
import { getSafeAreaInsets } from '../../../utils/safeAreaInsets'
import { getLayoutHeightWithoutKeyboard } from '../../../utils/virtualKeyboard'
import '../../../utils/nativeStatusColumn'
import {
    getNativeStatusColumnTop,
    getStatusColumnBottomLimit,
    getStatusColumnRight,
    getStatusColumnTop,
    hasStatusColumn,
    resolveStatusColumnLayout,
    STATUS_COLUMN_TOP_CHANGE_EVENT,
} from './statusColumnLayout'

// The column holds one set of bar buttons. More than one bar can be mounted at once: on a phone,
// AnnaShell shows Alldone's phone bar above the chat while Alldone's own (hidden behind the chat) stays
// mounted. The bar mounted last is the one in front, so the latest claim owns the column; when it goes,
// the one before it takes over again.
let claims = []
const listeners = new Set()
const emit = () => listeners.forEach(listener => listener())
const subscribe = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}
const getOwner = () => claims[claims.length - 1] ?? null

export const resetStatusColumnClaims = () => {
    claims = []
    emit()
}

const useColumnClaim = wanted => {
    const token = useRef(null)
    if (token.current === null) token.current = {}
    useLayoutEffect(() => {
        if (!wanted) return undefined
        const claim = token.current
        claims = [...claims, claim]
        emit()
        return () => {
            claims = claims.filter(entry => entry !== claim)
            emit()
        }
    }, [wanted])
    const owner = useSyncExternalStore(subscribe, getOwner, getOwner)
    return wanted && owner === token.current
}

const subscribeNativeTop = listener => {
    if (typeof window === 'undefined') return () => {}
    window.addEventListener(STATUS_COLUMN_TOP_CHANGE_EVENT, listener)
    return () => window.removeEventListener(STATUS_COLUMN_TOP_CHANGE_EVENT, listener)
}

/**
 * Whether this bar's buttons belong in the status-bar column (statusColumnLayout.js), and where it is.
 * `inColumn` is true for every bar that should give up its row; `owner` only for the one that draws
 * the buttons there. `groups` describes its capsules (getStatusColumnHeight) and picks the button size
 * that fits above the "+". Re-renders on resize and orientation changes (useWindowSize), which move
 * or remove the column (a fold, a 180° turn), and when the native iOS shell reports a new occlusion
 * top (e.g. a Live Activity appearing or ending in the column).
 */
export default function useStatusColumn({ enabled = true, groups = [], collapsibleGold = false } = {}) {
    useWindowSize()
    const nativeTop = useSyncExternalStore(subscribeNativeTop, getNativeStatusColumnTop, () => null)
    const insets = typeof window === 'undefined' ? null : getSafeAreaInsets()
    const inColumn = enabled && !!insets && hasStatusColumn(insets.right)
    const owner = useColumnClaim(inColumn)
    const keyboardVisible = useVirtualKeyboardVisible()
    const keyboardInset = useVirtualKeyboardInset(inColumn && keyboardVisible)
    if (!inColumn) return { inColumn: false, owner: false }
    const top = getStatusColumnTop(window.innerWidth, getLayoutHeightWithoutKeyboard(), nativeTop)
    const { buttonSize, goldInMore, maxHeight } = resolveStatusColumnLayout({
        groups,
        top,
        bottomLimit: getStatusColumnBottomLimit(window.innerHeight - keyboardInset, window.innerWidth, keyboardVisible),
        collapsibleGold,
    })
    return {
        inColumn: true,
        owner,
        top,
        buttonSize,
        goldInMore,
        maxHeight,
        right: getStatusColumnRight(insets.right, buttonSize),
    }
}
