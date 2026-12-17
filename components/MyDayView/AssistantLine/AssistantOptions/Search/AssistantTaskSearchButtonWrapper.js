import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity } from 'react-native'
import { useDispatch } from 'react-redux'

import AppPopover from '../../../../UIComponents/ModalShell/AppPopover'
import AssistantTaskSearchModal from './AssistantTaskSearchModal'
import Icon from '../../../../Icon'
import styles, { colors } from '../../../../styles/global'
import { hideFloatPopup, showFloatPopup } from '../../../../../redux/actions'
import { translate } from '../../../../../i18n/TranslationService'

/**
 * "Templates" in the assistant line's toolbar: the single way into the pre-configured tasks of
 * every assistant in every project. It replaced the row of per-assistant task chips, the
 * Search pill and the More toggle. The tasks of the assistant the line is talking to are listed
 * first (`preferredAssistantId` / `preferredProjectId`).
 *
 * The Anna composer reuses it beside its + (AT-3032). There the button sits at the bottom of the
 * chat pane, so it passes `position` (open upwards) and `getPopoverViewport`: without one the
 * popover is constrained to the global workspace viewport and would jump into the workspace pane.
 * It also passes `originConversation` (its own chat), so a template's new task is announced there
 * (AT-3082), and since AT-3153 `onRunTemplate` / `onPasteTemplate`: the chat then posts the picked
 * template as the user's message itself (see AssistantTaskSearchModal).
 */
const DEFAULT_POSITION = ['bottom', 'top', 'left', 'right']

export default function AssistantTaskSearchButtonWrapper({
    preferredAssistantId,
    preferredProjectId,
    compact,
    position = DEFAULT_POSITION,
    getPopoverViewport,
    originConversation = null,
    onRunTemplate = null,
    onPasteTemplate = null,
}) {
    const dispatch = useDispatch()
    const [isOpen, setIsOpen] = useState(false)
    const [hovered, setHovered] = useState(false)
    const isUnmountedRef = useRef(false)

    useEffect(() => {
        return () => {
            isUnmountedRef.current = true
            dispatch(hideFloatPopup())
        }
    }, [])

    const safeSetIsOpen = value => {
        if (!isUnmountedRef.current) setIsOpen(value)
    }

    const openModal = () => {
        safeSetIsOpen(true)
        dispatch(showFloatPopup())
    }

    const closeModal = () => {
        safeSetIsOpen(false)
        dispatch(hideFloatPopup())
    }

    const label = translate('Templates')

    return (
        <AppPopover
            // The modal queries assistant tasks across every project. Keep it
            // out of the closed popover tree instead of relying on every
            // popover presenter to suppress closed content.
            content={
                isOpen ? (
                    <AssistantTaskSearchModal
                        closeModal={closeModal}
                        preferredAssistantId={preferredAssistantId}
                        preferredProjectId={preferredProjectId}
                        originConversation={originConversation}
                        onRunTemplate={onRunTemplate}
                        onPasteTemplate={onPasteTemplate}
                    />
                ) : null
            }
            align={'start'}
            position={position}
            getViewport={getPopoverViewport}
            onClickOutside={closeModal}
            isOpen={isOpen}
            contentLocation={null}
            disableReposition
        >
            <TouchableOpacity
                style={[localStyles.button, hovered && localStyles.buttonHovered, compact && localStyles.buttonCompact]}
                onPress={openModal}
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                accessibilityRole={'button'}
                accessibilityLabel={label}
                accessibilityState={{ expanded: isOpen }}
                testID="assistant-task-search-button"
            >
                <Icon name="bookmark" size={16} color={hovered ? colors.Text02 : colors.Text03} />
                {!compact && (
                    <Text style={[styles.body2, localStyles.text, hovered && localStyles.textHovered]}>{label}</Text>
                )}
            </TouchableOpacity>
        </AppPopover>
    )
}

const localStyles = StyleSheet.create({
    button: {
        flexDirection: 'row',
        alignItems: 'center',
        height: 32,
        paddingLeft: 8,
        paddingRight: 8,
        borderRadius: 16,
    },
    buttonHovered: {
        backgroundColor: colors.Grey200,
    },
    buttonCompact: {
        width: 36,
        height: 36,
        paddingLeft: 0,
        paddingRight: 0,
        borderRadius: 18,
        justifyContent: 'center',
    },
    text: {
        color: colors.Text03,
        fontSize: 13,
        marginLeft: 6,
    },
    textHovered: {
        color: colors.Text02,
    },
})
