import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'

import { FLOATING_ACTION_STACK_GAP } from '../../UIComponents/floatingActionLayout'
import useWindowSize from '../../../utils/useWindowSize'
import useVirtualKeyboardVisible from '../../../hooks/useVirtualKeyboardVisible'
import useVirtualKeyboardInset from '../../../hooks/useVirtualKeyboardInset'
import { getSafeAreaInsets } from '../../../utils/safeAreaInsets'
import { getLayoutHeightWithoutKeyboard } from '../../../utils/virtualKeyboard'
import '../../../utils/nativeStatusColumn'
import {
    getNativeStatusColumnTop,
    getStatusColumnBottomLimit,
    getStatusColumnMinTop,
    getStatusColumnRight,
    STATUS_COLUMN_BUTTON_SIZES,
    STATUS_COLUMN_PRIMARY_SIZE,
    getStatusColumnTop,
    getStatusRowGeometry,
    hasStatusColumn,
    hasStatusRow,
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
 *
 * `allowRow` (AT-3318): the top bars only. Where the status bar is a strip across the top instead (the
 * iPhone Duo's inner display in portrait, hasStatusRow), the same claim draws the buttons in one row
 * there: `row` is true and `left`/`width` describe the room between the screen's left edge and the
 * clock. Detail views and sheets keep their own rows there, so they leave `allowRow` off.
 *
 * `rowIfClipped` (AT-3322): the phone top bar only. Where its capsules would need a scrolling column
 * (not even at 32px with Gold in the ⋯ panel), it stays out of the column and keeps its own row.
 */
export default function useStatusColumn({
    enabled = true,
    groups = [],
    collapsibleGold = false,
    withPrimary = false,
    allowRow = false,
    rowIfClipped = false,
} = {}) {
    useWindowSize()
    const nativeTop = useSyncExternalStore(subscribeNativeTop, getNativeStatusColumnTop, () => null)
    const insets = typeof window === 'undefined' ? null : getSafeAreaInsets()
    const inRow = enabled && allowRow && !!insets && hasStatusRow(insets)
    const wantsColumn = inRow || (enabled && !!insets && hasStatusColumn(insets.right))
    const keyboardVisible = useVirtualKeyboardVisible()
    const keyboardInset = useVirtualKeyboardInset(wantsColumn && !inRow && keyboardVisible)
    const layout =
        wantsColumn && !inRow
            ? resolveColumn({ insets, nativeTop, keyboardInset, keyboardVisible, groups, collapsibleGold, withPrimary })
            : null
    // AT-3322: a top bar whose buttons would only fit a clipped, scrolling column keeps its row
    // instead, so its navigation never disappears. Not while typing: the keyboard only shortens the
    // column for a moment, and a row appearing under the caret would move the field.
    const clipped = rowIfClipped && !!layout && layout.maxHeight != null && !keyboardVisible
    const inColumn = wantsColumn && !clipped
    const owner = useColumnClaim(inColumn)
    if (!inColumn) return { inColumn: false, owner: false }
    // The row sits in the status bar's own strip, above everything the keyboard can cover, and has
    // room for every button at the full touch size, Gold included.
    if (inRow) {
        const row = getStatusRowGeometry(insets, window.innerWidth)
        return {
            inColumn: true,
            row: true,
            owner,
            top: row.top,
            left: row.left,
            right: row.right,
            width: row.width,
            height: row.height,
            buttonSize: STATUS_COLUMN_BUTTON_SIZES[0],
            goldInMore: false,
            maxHeight: null,
            primary: null,
        }
    }
    return {
        inColumn: true,
        row: false,
        owner,
        top: layout.top,
        buttonSize: layout.buttonSize,
        goldInMore: layout.goldInMore,
        maxHeight: layout.maxHeight,
        primary: layout.primary,
        right: getStatusColumnRight(insets.right, layout.buttonSize),
    }
}

// The column's geometry for this screen: where the capsules start, their size, and the Send slot.
const resolveColumn = ({ insets, nativeTop, keyboardInset, keyboardVisible, groups, collapsibleGold, withPrimary }) => {
    const layoutHeight = getLayoutHeightWithoutKeyboard()
    const top = getStatusColumnTop(window.innerWidth, layoutHeight, nativeTop)
    // Send sits above the app-wide "+" when reading, and above the keyboard when typing.
    const bottomLimit = getStatusColumnBottomLimit(
        window.innerHeight - keyboardInset,
        window.innerWidth,
        keyboardVisible
    )
    const primaryTop = bottomLimit - STATUS_COLUMN_PRIMARY_SIZE
    // Keep at least one navigation button reachable if a Live Activity shortens the column.
    const showPrimary = withPrimary && primaryTop - top >= STATUS_COLUMN_PRIMARY_SIZE + FLOATING_ACTION_STACK_GAP
    const resolved = resolveStatusColumnLayout({
        groups,
        top,
        // Short landscape on the outer display: the capsules may start higher rather than scroll.
        minTop: getStatusColumnMinTop(window.innerWidth, layoutHeight, nativeTop),
        bottomLimit: showPrimary ? primaryTop - FLOATING_ACTION_STACK_GAP : bottomLimit,
        collapsibleGold,
    })
    return {
        ...resolved,
        primary: showPrimary
            ? { bottom: window.innerHeight - bottomLimit, right: getStatusColumnRight(insets.right) }
            : null,
    }
}
