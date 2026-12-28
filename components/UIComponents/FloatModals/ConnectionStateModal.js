import React, { useEffect } from 'react'
import { View, Text, StyleSheet, Platform } from 'react-native'

import styles, { colors } from '../../styles/global'
import Icon from '../../Icon'
import CloseButton from '../../FollowUp/CloseButton'
import { translate } from '../../../i18n/TranslationService'

const TEXTS = {
    online: ['Alldone is online', 'Alldone is online again, all functionalities are available'],
    offline: [
        'Alldone is offline',
        'You can keep working with the data available on this device. Your changes will sync when Alldone is back online.',
    ],
    notesUnsynced: [
        'A note is not synced yet',
        'Your latest changes to it are saved on this device. Alldone keeps trying to sync them.',
    ],
}

export default function ConnectionStateModal({ connectionState, closeModal }) {
    const isOnline = connectionState === 'online'
    const [title, description] = TEXTS[connectionState]

    useEffect(() => {
        if (connectionState === 'online') {
            const MILLISECONDS_THAT_THE_MODAL_IS_VISIBLE = 5000
            const timeOut = setTimeout(() => {
                closeModal()
            }, MILLISECONDS_THAT_THE_MODAL_IS_VISIBLE)
            return () => {
                clearTimeout(timeOut)
            }
        }
    }, [connectionState])

    return (
        <View style={[localstyles.container, isOnline ? localstyles.containerOnline : localstyles.containerOffline]}>
            <View style={localstyles.titleContainer}>
                <Icon
                    name={isOnline ? 'cloud' : 'cloud-off'}
                    size={24}
                    color={isOnline ? colors.UtilityGreen300 : colors.UtilityRed300}
                />
                <Text style={[localstyles.title, isOnline ? localstyles.titleOnline : localstyles.titleOffline]}>
                    {translate(title)}
                </Text>
            </View>
            <Text style={localstyles.description}>{translate(description)}</Text>
            <CloseButton style={localstyles.closeButton} close={closeModal} />
        </View>
    )
}

const localstyles = StyleSheet.create({
    // Pure card: ConnectionStateToast (the single mount) owns the on-screen
    // position; fixed height is gone so longer translations don't clip.
    container: {
        borderRadius: 4,
        paddingVertical: 16,
        paddingLeft: 16,
        paddingRight: 8,
        width: '100%',
        maxWidth: 320,
        minHeight: 88,
        ...Platform.select({
            web: {
                boxShadow: `${0}px ${16}px ${24}px rgba(0,0,0,0.08), ${0}px ${8}px ${16}px rgba(0, 0, 0, 0.08)`,
            },
        }),
    },
    containerOffline: {
        backgroundColor: colors.UtilityRed112,
    },
    containerOnline: {
        backgroundColor: colors.UtilityGreen112,
    },
    titleContainer: {
        flexDirection: 'row',
    },
    title: {
        marginLeft: 10,
        ...styles.title7,
    },
    titleOffline: {
        color: colors.UtilityRed300,
    },
    titleOnline: {
        color: colors.Green300,
    },
    description: {
        ...styles.body2,
        color: colors.Text02,
    },
    closeButton: {
        top: 8,
        right: 8,
    },
})
