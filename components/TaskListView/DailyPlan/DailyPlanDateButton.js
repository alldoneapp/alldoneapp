import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Text, TouchableOpacity } from 'react-native'

import AppPopover from '../../UIComponents/ModalShell/AppPopover'
import DueDateModal from '../../UIComponents/FloatModals/DueDateModal/DueDateModal'
import useEscapeKey from '../../../hooks/useEscapeKey'
import { translate } from '../../../i18n/TranslationService'
import { getDestinationDate } from '../../../utils/dailyPlan/dailyPlanModel'
import useModalSizing from '../../../hooks/useModalSizing'
import { MODAL_BACKDROP_COLOR, MODAL_Z_CONTENT } from '../../styles/modals'
import { planStyles as s } from './dailyPlanStyles'
import { getDestinationDateText, getDestinationLabel } from './dailyPlanText'

// The dialog (WorkspaceModal) paints at 9999: above a popover without a z-index and above the veil of a sheet.
const POPUP_LAYER = { zIndex: MODAL_Z_CONTENT }

// Between the dialog and the popup: a click beside the popup closes only the popup, whatever it hits. The dialog's
// own buttons keep their click from the popover's listener on window.
function ClickCatcher({ onClose }) {
    const { isSheet } = useModalSizing()
    if (typeof document === 'undefined') return null
    return createPortal(
        <div
            data-testid="daily-plan-date-veil"
            onClick={onClose}
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: MODAL_Z_CONTENT - 1,
                backgroundColor: isSheet ? MODAL_BACKDROP_COLOR : undefined,
            }}
        />,
        document.body
    )
}

// Mounted only while the popup is open, so Escape closes the popup and not the whole dialog.
function EscapeCloses({ onClose }) {
    useEscapeKey(onClose)
    return null
}

/**
 * The date a task moves to. A tap opens the app's postpone popup, which only reports the choice (`onPick`): the task
 * is written when the step is applied. The popup therefore gets a draft: without an id "Auto postpone" keeps its
 * date local too, and the date marked in it is the one shown here. An observed task gets no tabs, because the
 * plan only ever moves the observer's own date.
 */
export default function DailyPlanDateButton({ row, onPick, nowMs }) {
    const { candidate, destinationKey } = row
    const [open, setOpen] = useState(false)
    const closing = useRef(null)
    useEffect(() => () => clearTimeout(closing.current), [])

    const close = () => setOpen(false)
    // As in DueDateButton: the click that closes the popup must not reach what is below it.
    const delayClose = () => {
        clearTimeout(closing.current)
        closing.current = setTimeout(close)
    }
    const button = (
        <TouchableOpacity
            testID={`daily-plan-postpone-date-${row.key}`}
            style={s.smallChip}
            onPress={() => setOpen(true)}
            accessibilityLabel={translate('dailyPlan change date')}
        >
            <Text style={s.smallChipText}>
                {getDestinationDateText(destinationKey, nowMs) || getDestinationLabel(destinationKey, nowMs)}
            </Text>
        </TouchableOpacity>
    )
    if (!open) return button
    const draft = {
        ...candidate.task,
        id: undefined,
        isObservedTask: false,
        dueDate: getDestinationDate(destinationKey, nowMs),
    }
    const pick = dueDate => onPick(row, dueDate)
    return (
        <>
            <ClickCatcher onClose={delayClose} />
            <AppPopover
                isOpen={true}
                containerStyle={POPUP_LAYER}
                position={['bottom', 'top', 'left']}
                align="end"
                padding={4}
                onClickOutside={delayClose}
                content={
                    <>
                        <EscapeCloses onClose={close} />
                        <DueDateModal
                            task={draft}
                            projectId={candidate.projectId}
                            inEditTask={true}
                            closePopover={close}
                            delayClosePopover={delayClose}
                            saveDueDateBeforeSaveTask={(task, dueDate) => pick(dueDate)}
                            setToBacklogBeforeSaveTask={() => pick(Number.MAX_SAFE_INTEGER)}
                        />
                    </>
                }
            >
                {button}
            </AppPopover>
        </>
    )
}
