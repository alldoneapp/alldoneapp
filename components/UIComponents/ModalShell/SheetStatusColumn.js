import React from 'react'
import { createPortal } from 'react-dom'
import { Animated, StyleSheet, TouchableOpacity } from 'react-native'

import Icon from '../../Icon'
import { colors } from '../../styles/global'
import { MODAL_Z_CONTENT } from '../../styles/modals'
import {
    FLOATING_ACTION_SIZE,
    FLOATING_ACTION_STACK_GAP,
    getInsetColumnFloatingActionBottom,
} from '../floatingActionLayout'
import {
    STATUS_COLUMN_BUTTON_SIZE,
    STATUS_COLUMN_GROUP_GAP,
    STATUS_COLUMN_PRIMARY_SIZE,
    getStatusColumnCapsuleWidth,
    getStatusColumnRight,
    resolveStatusColumnLayout,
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

// The primary ✓ is a round button as wide as the × capsule: the × button plus the capsule's chrome.
export const SHEET_COLUMN_PRIMARY_SIZE = STATUS_COLUMN_PRIMARY_SIZE

export const SHEET_COLUMN_CLOSE = 'close'
export const SHEET_COLUMN_OPEN = 'open'
export const SHEET_COLUMN_ARCHIVE = 'archive'
export const SHEET_COLUMN_PRIMARY = 'primary'
// A capsule under the close button for the popup's own actions, hidden while empty: the comment
// popup's workflow step buttons (CommentPopupWorkflowControls).
export const SHEET_COLUMN_ACTIONS = 'actions'

// A plain DOM style (a div): the close capsule with the actions capsule under it.
const CAPSULE_STACK_STYLE = { display: 'flex', flexDirection: 'column', gap: STATUS_COLUMN_GROUP_GAP }

export function useSheetStatusColumn({ safeAreaInsets, isOpen, keyboardInset = 0 }) {
    // The open sheet claims the column like a bar (useStatusColumn), so the list's or the detail view's
    // capsules give way while it is up and come back as it closes.
    const claim = useStatusColumn({ enabled: !!isOpen })
    const active = hasStatusColumn(safeAreaInsets?.right)
    // Through the exit animation the sheet keeps its layout and buttons; they fade with it.
    const showButtons = active && (claim.owner || !isOpen)
    const slots = useStatusColumnSlots({ active: showButtons, buttonSize: STATUS_COLUMN_BUTTON_SIZE })
    // Keep navigation and actions in separate capsules. The actions can include up to three
    // workflow controls in addition to the email action. A resized viewport already excludes
    // the keyboard, whereas an overlay keyboard still needs its inset subtracted.
    const top = showButtons ? getStatusColumnTop(window.innerWidth, getLayoutHeightWithoutKeyboard()) : 0
    const groups = [{ buttons: slots.filled[SHEET_COLUMN_OPEN] ? 2 : 1 }]
    const actions = (slots.filled[SHEET_COLUMN_ARCHIVE] ? 1 : 0) + (slots.filled[SHEET_COLUMN_ACTIONS] ? 3 : 0)
    if (actions) groups.push({ buttons: actions })
    const { buttonSize, maxHeight } = showButtons
        ? resolveStatusColumnLayout({
              groups,
              top,
              bottomLimit: window.innerHeight - keyboardInset - FLOATING_ACTION_STACK_GAP,
          })
        : {}
    const value = React.useMemo(() => slots.value && { ...slots.value, buttonSize }, [slots.value, buttonSize])
    return { active, showButtons, safeAreaInsets, ...slots, value, top, maxHeight }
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
    const { buttonSize } = column.value
    const layer = [{ opacity: progress, zIndex: MODAL_Z_CONTENT + 1 }, isExiting && localStyles.noPointer]
    const layoutHeight = getLayoutHeightWithoutKeyboard()
    const primaryBottom =
        keyboardInset > 0
            ? keyboardInset + FLOATING_ACTION_STACK_GAP
            : // Centred where the "+" is centred, which is larger.
              getInsetColumnFloatingActionBottom(window.innerWidth, layoutHeight) +
              (FLOATING_ACTION_SIZE - SHEET_COLUMN_PRIMARY_SIZE) / 2

    return (
        <>
            {createPortal(
                <>
                    <Animated.View
                        testID="sheet-status-column-close"
                        style={[
                            localStyles.fixed,
                            {
                                top: column.top,
                                right: getStatusColumnRight(insetRight, buttonSize),
                                width: getStatusColumnCapsuleWidth(buttonSize),
                            },
                            layer,
                        ]}
                    >
                        <div
                            className={column.maxHeight != null ? 'status-column-bar-scrollable' : undefined}
                            style={{
                                ...CAPSULE_STACK_STYLE,
                                maxHeight: column.maxHeight,
                                marginLeft: column.maxHeight != null ? -12 : 0,
                            }}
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
                                <div
                                    ref={column.setNode(SHEET_COLUMN_OPEN)}
                                    className="status-column-detail-actions"
                                    style={column.filled[SHEET_COLUMN_OPEN] ? undefined : HIDDEN_SLOT_STYLE}
                                />
                            </div>
                            <div
                                data-testid="sheet-status-column-actions"
                                className="status-column-capsule"
                                style={{
                                    '--status-column-button-size': `${buttonSize}px`,
                                    ...(column.filled[SHEET_COLUMN_ACTIONS] || column.filled[SHEET_COLUMN_ARCHIVE]
                                        ? null
                                        : HIDDEN_SLOT_STYLE),
                                }}
                            >
                                <div
                                    ref={column.setNode(SHEET_COLUMN_ARCHIVE)}
                                    className="status-column-detail-actions"
                                    style={column.filled[SHEET_COLUMN_ARCHIVE] ? undefined : HIDDEN_SLOT_STYLE}
                                />
                                <div
                                    style={column.filled[SHEET_COLUMN_ACTIONS] ? undefined : HIDDEN_SLOT_STYLE}
                                    ref={column.setNode(SHEET_COLUMN_ACTIONS)}
                                    className="status-column-detail-actions"
                                />
                            </div>
                        </div>
                    </Animated.View>
                    <Animated.View
                        testID="sheet-status-column-primary"
                        style={[
                            localStyles.fixed,
                            {
                                bottom: primaryBottom,
                                // Same width and centre line as the × capsule above it. The ✓ used to be
                                // the "+"'s 56px and centred in the inset (42 from the edge), 6px right of
                                // the × and the system glyphs (Karsten: "dont have same size and are not
                                // aligned", 2026-12-14).
                                right: getStatusColumnRight(insetRight, STATUS_COLUMN_BUTTON_SIZE),
                                width: SHEET_COLUMN_PRIMARY_SIZE,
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
            <Icon name={icon} size={22} color={'#ffffff'} />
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
        width: SHEET_COLUMN_PRIMARY_SIZE,
        height: SHEET_COLUMN_PRIMARY_SIZE,
        borderRadius: SHEET_COLUMN_PRIMARY_SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.Primary100,
        boxShadow: '0px 6px 18px rgba(4, 20, 47, 0.24)',
    },
    primaryDisabled: {
        opacity: 0.5,
    },
})
