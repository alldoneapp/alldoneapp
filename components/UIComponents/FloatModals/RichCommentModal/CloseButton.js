import React, { useContext, useEffect } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'

import { colors } from '../../../styles/global'
import Icon from '../../../Icon'
import { translate } from '../../../../i18n/TranslationService'
import {
    StatusColumnIconButton,
    StatusColumnSlot,
    StatusColumnSlotsContext,
} from '../../../TopBar/StatusColumn/DetailViewStatusColumn'
import { SHEET_COLUMN_CLOSE, SHEET_COLUMN_OPEN } from '../../ModalShell/SheetStatusColumn'
import { protectModalDismissFromClickThrough } from '../../../../utils/popupDismissGuard'

export default function CloseButton({ closeModal, comments, openChat, top = 0, right = 0 }) {
    const onKeyDown = event => {
        const { key } = event

        if (key === 'Escape') {
            closeModal(event)
        }
    }

    useEffect(() => {
        document.addEventListener('keydown', onKeyDown)
        return () => {
            document.removeEventListener('keydown', onKeyDown)
        }
    })

    const closeFromButton = event => {
        protectModalDismissFromClickThrough(event)
        closeModal(comments && comments.length > 0 ? event : false)
    }

    const column = useContext(StatusColumnSlotsContext)
    if (column?.nodes?.[SHEET_COLUMN_OPEN]) {
        return (
            <>
                <StatusColumnSlot slot={SHEET_COLUMN_CLOSE}>
                    {size => (
                        <StatusColumnIconButton
                            icon="x"
                            size={size}
                            testID="comment-popup-close"
                            onPress={closeFromButton}
                            accessibilityLabel={translate('Close')}
                        />
                    )}
                </StatusColumnSlot>
                {openChat && (
                    <StatusColumnSlot slot={SHEET_COLUMN_OPEN}>
                        {size => (
                            <StatusColumnIconButton
                                icon="maximize-2"
                                size={size}
                                testID="comment-popup-open-chat"
                                onPress={openChat}
                                accessibilityLabel={translate('Open chat')}
                            />
                        )}
                    </StatusColumnSlot>
                )}
            </>
        )
    }

    return (
        <View style={[localStyles.closeContainer, { top, right }]}>
            {openChat && (
                <TouchableOpacity
                    accessibilityLabel={'open-chat'}
                    style={[localStyles.closeButton, localStyles.openChatButton]}
                    onPress={openChat}
                >
                    <Icon accessibilityLabel={'open-chat'} name="maximize-2" size={20} color={colors.Text03} />
                </TouchableOpacity>
            )}
            <TouchableOpacity
                disabled={!comments}
                accessibilityLabel={'social-text-block'}
                style={localStyles.closeButton}
                onPress={closeFromButton}
            >
                <Icon accessibilityLabel={'social-text-block'} name="x" size={24} color={colors.Text03} />
            </TouchableOpacity>
        </View>
    )
}

const localStyles = StyleSheet.create({
    closeContainer: {
        position: 'absolute',
        top: 0,
        right: 0,
        flexDirection: 'row',
        alignItems: 'center',
    },
    closeButton: {
        alignItems: 'center',
        justifyContent: 'center',
        width: 28,
        height: 28,
        borderRadius: 4,
        backgroundColor: colors.Secondary300,
    },
    openChatButton: {
        marginRight: 8,
    },
})
