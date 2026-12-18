import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { StyleSheet, TouchableOpacity } from 'react-native'

import Icon from '../../Icon'
import { colors } from '../../styles/global'
import StatusColumnBar, { StatusColumnGroup } from './StatusColumnBar'
import useStatusColumn from './useStatusColumn'
import { InStatusColumnSlotContext } from './statusColumnSlotContext'

// iPhone Duo (2026-12-14, Karsten: "Bei Popups und Detail Views sollten wir die Seitenleiste auf dem
// iPhone Duo auch besser nutzen"): in a detail view the status-bar column holds the view's own bar
// buttons, as the list views' top bar does (TopBarMobile). One capsule takes the back button right
// below the Wi-Fi ring, the next the header's actions (copy link, the assistant, more …). The title and
// the tags get the whole width of the header.
//
// A header wraps itself in <DetailViewStatusColumn> and puts its back button and actions in
// <StatusColumnSlot>s. Without a column (every other screen, and the inner display's landscape strip
// until it is designed) a slot renders its content in place, as before. The detail view claims the
// column like a top bar (useStatusColumn); when it goes, the list's bar takes over again.

export const DETAIL_COLUMN_BACK = 'back'
export const DETAIL_COLUMN_ACTIONS = 'actions'
export const DETAIL_COLUMN_PRIMARY = 'detail-primary'

// The nearest column frame whose slots content may move into: a detail view's, or a bottom sheet's
// (BottomSheet: its close button and primary action). A frame without a column provides null, so a
// slot inside it renders in place even within a detail view that has one.
export const StatusColumnSlotsContext = createContext(null)
const DetailColumnContext = StatusColumnSlotsContext

/**
 * The slot bookkeeping of a column frame: one DOM node per slot to portal into (`setNode(slot)` is its
 * ref), and which slots have content (`filled`), so an empty capsule can stay hidden. `value` goes into
 * StatusColumnSlotsContext; it is null while `active` is false.
 */
export function useStatusColumnSlots({ active, buttonSize }) {
    const [nodes, setNodes] = useState({})
    const [filled, setFilled] = useState({})

    // One stable ref callback per slot: a new one each render would detach and re-attach the node.
    const refCallbacks = useRef({})
    const setNode = slot => {
        if (!refCallbacks.current[slot]) {
            refCallbacks.current[slot] = node =>
                setNodes(current => (current[slot] === node ? current : { ...current, [slot]: node }))
        }
        return refCallbacks.current[slot]
    }
    const markFilled = useCallback(
        (slot, isFilled) =>
            setFilled(current => (!!current[slot] === isFilled ? current : { ...current, [slot]: isFilled })),
        []
    )
    // Stable while nothing changes: a sheet hands it on to its popup's content (AppPopover).
    const value = useMemo(
        () => (active ? { buttonSize, nodes, setFilled: markFilled } : null),
        [active, buttonSize, nodes, markFilled]
    )
    return { value, setNode, filled }
}

export default function DetailViewStatusColumn({ enabled = true, withPrimary = false, actionCount = 4, children }) {
    const column = useStatusColumn({
        enabled,
        withPrimary,
        groups: [{ buttons: 1 }, { buttons: actionCount }],
        // AT-3322 follow-up: in the closed Duo's left column the detail view keeps its header row, but
        // the list's navigation rail behind it gives way, as it does to the detail view on the right.
        leftColumn: 'yield',
    })
    // The capsules stay mounted, only hidden, while another owner holds the column. A header button
    // that opens a bottom sheet (the ⋯, the assistant) on the outer display hands the column to that
    // sheet (SheetStatusColumn); unmounting the capsules then unmounted the button, whose sheet closed
    // at once, so the buttons seemed to do nothing (2026-12-14).
    const { value, setNode, filled } = useStatusColumnSlots({
        active: column.inColumn,
        buttonSize: column.buttonSize,
    })

    return (
        <DetailColumnContext.Provider value={value}>
            {column.inColumn && (
                <StatusColumnBar
                    top={column.top}
                    right={column.right}
                    buttonSize={column.buttonSize}
                    maxHeight={column.maxHeight}
                    hidden={!column.owner}
                >
                    {[DETAIL_COLUMN_BACK, DETAIL_COLUMN_ACTIONS].map(slot => (
                        // Kept mounted while empty (the slot portals into it), hidden until filled.
                        <div
                            key={slot}
                            style={filled[slot] ? undefined : HIDDEN_SLOT_STYLE}
                            data-testid={`status-column-${slot}`}
                        >
                            <StatusColumnGroup>
                                <div ref={setNode(slot)} className={`status-column-detail-${slot}`} />
                            </StatusColumnGroup>
                        </div>
                    ))}
                    {column.primary && (
                        <div
                            ref={setNode(DETAIL_COLUMN_PRIMARY)}
                            data-testid="status-column-primary"
                            style={{
                                position: 'fixed',
                                pointerEvents: 'auto',
                                ...column.primary,
                                ...(!filled[DETAIL_COLUMN_PRIMARY] && HIDDEN_SLOT_STYLE),
                            }}
                        />
                    )}
                </StatusColumnBar>
            )}
            {children}
        </DetailColumnContext.Provider>
    )
}

export const HIDDEN_SLOT_STYLE = { display: 'none' }

/**
 * Puts its content in the nearest column frame's capsule `slot` where there is one, else in place.
 * `children` may be a function of the column's button size (undefined in place), for a button that
 * draws itself differently in the column (the back buttons, via StatusColumnIconButton).
 */
export function StatusColumnSlot({ slot, children }) {
    const column = useContext(DetailColumnContext)
    const node = column?.nodes?.[slot]
    const setFilled = column?.setFilled
    const inColumn = !!node

    useLayoutEffect(() => {
        if (!inColumn || !setFilled) return undefined
        setFilled(slot, true)
        return () => setFilled(slot, false)
    }, [inColumn, slot])

    const content = typeof children === 'function' ? children(inColumn ? column.buttonSize : undefined) : children
    if (!inColumn) return content
    return createPortal(
        <InStatusColumnSlotContext.Provider value={true}>{content}</InStatusColumnSlotContext.Provider>,
        node
    )
}

/** Whether the header's slots are drawn in the column (the header can then drop their room). */
export const useDetailViewInColumn = () => !!useContext(DetailColumnContext)

/** A round icon button of the column's size. */
export function StatusColumnIconButton({
    icon,
    size,
    onPress,
    testID,
    accessibilityLabel,
    color = colors.Text03,
    disabled = false,
}) {
    return (
        <TouchableOpacity
            style={[
                localStyles.button,
                { width: size, height: size, borderRadius: size / 2 },
                disabled && localStyles.disabled,
            ]}
            onPress={onPress}
            disabled={disabled}
            testID={testID}
            accessibilityLabel={accessibilityLabel}
        >
            <Icon name={icon} size={24} color={color} />
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    button: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    disabled: {
        opacity: 0.4,
    },
})
