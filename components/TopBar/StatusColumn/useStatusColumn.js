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
    getNativeStatusRowSystemWidth,
    getStatusColumnBottomLimit,
    getStatusColumnMinTop,
    getStatusColumnRight,
    STATUS_COLUMN_BUTTON_SIZES,
    STATUS_COLUMN_PRIMARY_SIZE,
    getStatusColumnTop,
    getStatusRowGeometry,
    getStatusRowMinWidth,
    hasLeftStatusColumn,
    hasStatusColumn,
    hasStatusRow,
    STATUS_COLUMN_TOP_LEFT_COLUMN,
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
 * (not even at 32px with Gold in the ⋯ panel), it stays out of the column and keeps its own row. The
 * same where a Live Activity leaves the strip across the top too narrow for its buttons (AT-3377).
 *
 * `leftColumn` (AT-3322 follow-up): the closed Duo turned 180° in landscape has its empty inset on the
 * left (hasLeftStatusColumn). `'draw'` (the phone top bar) puts the capsules there, mirrored
 * (`side: 'left'`, `left` instead of `right`). `'yield'` (a detail view) keeps its own row but still
 * claims the column while it is up, so the list's bar behind it gives way, as it does on the right.
 * Without it a bar ignores a left inset. The native column top is the right column's
 * (StatusColumnInsetObserver.swift measures only `.right`) and may still hold the value from before a
 * 180° turn, so the left column never reads it.
 */
export default function useStatusColumn({
    enabled = true,
    groups = [],
    collapsibleGold = false,
    withPrimary = false,
    allowRow = false,
    rowIfClipped = false,
    leftColumn = false,
} = {}) {
    useWindowSize()
    const nativeTop = useSyncExternalStore(subscribeNativeTop, getNativeStatusColumnTop, () => null)
    const nativeRowWidth = useSyncExternalStore(subscribeNativeTop, getNativeStatusRowSystemWidth, () => null)
    const insets = typeof window === 'undefined' ? null : getSafeAreaInsets()
    const inRightColumn = enabled && !!insets && hasStatusColumn(insets.right)
    const inRow = enabled && allowRow && !!insets && hasStatusRow(insets)
    const inLeftColumn = enabled && !!leftColumn && !!insets && !inRow && hasLeftStatusColumn(insets)
    const drawsLeft = inLeftColumn && leftColumn === 'draw'
    const wantsColumn = inRow || inRightColumn || inLeftColumn
    const side = drawsLeft ? 'left' : 'right'
    const keyboardVisible = useVirtualKeyboardVisible()
    const keyboardInset = useVirtualKeyboardInset((inRightColumn || drawsLeft) && keyboardVisible)
    const layout =
        inRightColumn || drawsLeft
            ? resolveColumn({
                  insets,
                  side,
                  nativeTop: drawsLeft ? null : nativeTop,
                  keyboardInset,
                  keyboardVisible,
                  groups,
                  collapsibleGold,
                  withPrimary,
              })
            : null
    // AT-3322: a top bar whose buttons would only fit a clipped, scrolling column keeps its row
    // instead, so its navigation never disappears. Not while typing: the keyboard only shortens the
    // column for a moment, and a row appearing under the caret would move the field.
    const row = inRow ? getStatusRowGeometry(insets, window.innerWidth, undefined, nativeRowWidth) : null
    const clipped =
        rowIfClipped &&
        (row ? row.width < getStatusRowMinWidth(groups) : !!layout && layout.maxHeight != null && !keyboardVisible)
    const claims = wantsColumn && !clipped
    const owner = useColumnClaim(claims)
    // A yielding claimer holds the left column without drawing in it: it keeps its own row.
    if (!claims || (inLeftColumn && !drawsLeft)) return { inColumn: false, owner: false }
    // The row sits in the status bar's own strip, above everything the keyboard can cover, and has
    // room for every button at the full touch size, Gold included.
    if (row) {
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
    const edge = getStatusColumnRight(side === 'left' ? insets.left : insets.right, layout.buttonSize)
    return {
        inColumn: true,
        row: false,
        side,
        owner,
        top: layout.top,
        buttonSize: layout.buttonSize,
        goldInMore: layout.goldInMore,
        maxHeight: layout.maxHeight,
        primary: layout.primary,
        ...(side === 'left' ? { left: edge } : { right: edge }),
    }
}

// The column's geometry for this screen: where the capsules start, their size, and the Send slot.
const resolveColumn = ({
    insets,
    side,
    nativeTop,
    keyboardInset,
    keyboardVisible,
    groups,
    collapsibleGold,
    withPrimary,
}) => {
    const layoutHeight = getLayoutHeightWithoutKeyboard()
    const left = side === 'left'
    const top = left ? STATUS_COLUMN_TOP_LEFT_COLUMN : getStatusColumnTop(window.innerWidth, layoutHeight, nativeTop)
    // Send sits above the app-wide "+" when reading, and above the keyboard when typing.
    const bottomLimit = getStatusColumnBottomLimit(
        window.innerHeight - keyboardInset,
        window.innerWidth,
        keyboardVisible,
        side
    )
    const primaryTop = bottomLimit - STATUS_COLUMN_PRIMARY_SIZE
    // Keep at least one navigation button reachable if a Live Activity shortens the column.
    const showPrimary = withPrimary && primaryTop - top >= STATUS_COLUMN_PRIMARY_SIZE + FLOATING_ACTION_STACK_GAP
    const resolved = resolveStatusColumnLayout({
        groups,
        top,
        // Short landscape on the outer display: the capsules may start higher rather than scroll.
        minTop: left ? top : getStatusColumnMinTop(window.innerWidth, layoutHeight, nativeTop),
        bottomLimit: showPrimary ? primaryTop - FLOATING_ACTION_STACK_GAP : bottomLimit,
        collapsibleGold,
    })
    return {
        ...resolved,
        primary: showPrimary
            ? {
                  bottom: window.innerHeight - bottomLimit,
                  ...(left
                      ? { left: getStatusColumnRight(insets.left) }
                      : { right: getStatusColumnRight(insets.right) }),
              }
            : null,
    }
}
