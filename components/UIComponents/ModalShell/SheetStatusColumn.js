import React from 'react'
import { createPortal } from 'react-dom'
import { Animated, StyleSheet, TouchableOpacity } from 'react-native'

import Icon from '../../Icon'
import { colors } from '../../styles/global'
import { MODAL_Z_CONTENT } from '../../styles/modals'
import { FLOATING_ACTION_SIZE, FLOATING_ACTION_STACK_GAP, getFloatingActionBottom } from '../floatingActionLayout'
import {
    STATUS_COLUMN_BUTTON_SIZE,
    getStatusColumnCapsuleWidth,
    getStatusColumnRight,
    getStatusColumnTop,
    hasStatusColumn,
} from '../../TopBar/StatusColumn/statusColumnLayout'
import {
    HIDDEN_SLOT_STYLE,
    StatusColumnIconButton,
    StatusColumnSlotsContext,
    useStatusColumnSlots,
} from '../../TopBar/StatusColumn/DetailViewStatusColumn'
import { translate } from '../../../i18n/TranslationService'
import { getLayoutHeightWithoutKeyboard } from '../../../utils/virtualKeyboard'
import useStatusColumn from '../../TopBar/StatusColumn/useStatusColumn'
import '../../TopBar/StatusColumn/statusColumn.css'

// iPhone Duo (2026-12-14, Karsten approved the mockup: "Ja, so bauen"): on the outer display a bottom
// sheet leaves the status-bar column free, as the list and detail views use it for their buttons. The
// card ends at the column's edge; the column shows the page under the scrim, and holds
// - the sheet's close button in a glass capsule right below the Wi-Fi ring (`close` slot). A popup's
//   own CloseButton moves there (FollowUp/CloseButton.js); a popup without one gets a plain ×, which
//   closes the sheet like a tap on the scrim. It stays in view with the keyboard up, beside the sheet.
// - the popup's primary action where the "+" sits (`primary` slot), e.g. Add task's "add" (✓). With the
//   keyboard up it rides just above it.
// Nothing changes where there is no column.

export const SHEET_COLUMN_CLOSE = 'close'
export const SHEET_COLUMN_PRIMARY = 'primary'

export function useSheetStatusColumn({ safeAreaInsets, isOpen }) {
    // The open sheet claims the column like a bar (useStatusColumn), so the list's or the detail view's
    // capsules give way while it is up and come back as it closes.
    const claim = useStatusColumn({ enabled: !!isOpen })
    const active = hasStatusColumn(safeAreaInsets?.right)
    // Through the exit animation the sheet keeps its layout and buttons; they fade with it.
    const showButtons = active && (claim.owner || !isOpen)
    const slots = useStatusColumnSlots({ active: showButtons, buttonSize: STATUS_COLUMN_BUTTON_SIZE })
    return { active, showButtons, safeAreaInsets, ...slots }
}

export default function SheetStatusColumn({ column, progress, isExiting, keyboardInset, onClose, children }) {
    const content = (
        <StatusColumnSlotsContext.Provider value={column.value}>{children}</StatusColumnSlotsContext.Provider>
    )
    // One shape in every state: switching between "content" and "buttons + content" would remount the
    // sheet, and its Animated views detaching stops the open animation at opacity 0.
    if (!column.showButtons || typeof document === 'undefined') {
        return (
            <>
                {null}
                {content}
            </>
        )
    }

    const insetRight = column.safeAreaInsets.right
    const buttonSize = STATUS_COLUMN_BUTTON_SIZE
    const layer = [{ opacity: progress, zIndex: MODAL_Z_CONTENT + 1 }, isExiting && localStyles.noPointer]
    const primaryBottom =
        keyboardInset > 0
            ? keyboardInset + FLOATING_ACTION_STACK_GAP
            : getFloatingActionBottom(column.safeAreaInsets.bottom || 0)

    return (
        <>
            {createPortal(
                <>
                    <Animated.View
                        testID="sheet-status-column-close"
                        style={[
                            localStyles.fixed,
                            {
                                top: getStatusColumnTop(window.innerWidth, getLayoutHeightWithoutKeyboard()),
                                right: getStatusColumnRight(insetRight, buttonSize),
                                width: getStatusColumnCapsuleWidth(buttonSize),
                            },
                            layer,
                        ]}
                    >
                        <div
                            className="status-column-capsule"
                            style={{ '--status-column-button-size': `${buttonSize}px` }}
                        >
                            <div ref={column.setNode(SHEET_COLUMN_CLOSE)} className="status-column-detail-back" />
                            {!column.filled[SHEET_COLUMN_CLOSE] && (
                                <StatusColumnIconButton
                                    icon="x"
                                    size={buttonSize}
                                    onPress={onClose}
                                    testID="sheet-status-column-close-button"
                                    accessibilityLabel={translate('Close')}
                                />
                            )}
                        </div>
                    </Animated.View>
                    <Animated.View
                        testID="sheet-status-column-primary"
                        style={[
                            localStyles.fixed,
                            {
                                bottom: primaryBottom,
                                right: (insetRight - FLOATING_ACTION_SIZE) / 2,
                                width: FLOATING_ACTION_SIZE,
                            },
                            layer,
                            !column.filled[SHEET_COLUMN_PRIMARY] && HIDDEN_SLOT_STYLE,
                        ]}
                    >
                        <div ref={column.setNode(SHEET_COLUMN_PRIMARY)} />
                    </Animated.View>
                </>,
                document.body
            )}
            {content}
        </>
    )
}

/** The popup's primary action in the column: the round blue button where the "+" sits. */
export function SheetColumnPrimaryButton({ icon, onPress, disabled, testID, accessibilityLabel }) {
    return (
        <TouchableOpacity
            style={[localStyles.primary, disabled && localStyles.primaryDisabled]}
            onPress={onPress}
            disabled={disabled}
            testID={testID}
            accessibilityLabel={accessibilityLabel}
        >
            <Icon name={icon} size={24} color={'#ffffff'} />
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    fixed: {
        position: 'fixed',
    },
    noPointer: {
        pointerEvents: 'none',
    },
    primary: {
        width: FLOATING_ACTION_SIZE,
        height: FLOATING_ACTION_SIZE,
        borderRadius: FLOATING_ACTION_SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.Primary100,
        boxShadow: '0px 6px 18px rgba(4, 20, 47, 0.24)',
    },
    primaryDisabled: {
        opacity: 0.5,
    },
})
