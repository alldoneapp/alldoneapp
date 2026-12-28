import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import Spinner from '../Spinner'
import styles, { colors } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import { isPreparingShellUpdate, subscribeShellUpdatePreparation } from '../../../utils/shellOtaUpdater'

// An idle app switches within ~300ms; a notice for that would only flash.
export const SHELL_UPDATE_NOTICE_DELAY_MS = 400

export const PreparingUpdateCard = () => (
    <View style={localStyles.card} role="status" aria-live="polite" testID="shell-update-notice">
        <Spinner containerSize={24} spinnerSize={16} containerColor={colors.Grey200} />
        <Text style={[styles.subtitle1, localStyles.text]}>{translate('Preparing update')}</Text>
    </View>
)

/**
 * iOS shell: shown between the tap on Reload and the switch to the new version, which waits for
 * Firestore to stop (utils/shellOtaUpdater.js). It covers the app because Firestore is already
 * shutting down: a change made now could not be saved.
 */
export default function ShellUpdateNotice() {
    const preparing = useSyncExternalStore(
        subscribeShellUpdatePreparation,
        isPreparingShellUpdate,
        isPreparingShellUpdate
    )
    const [visible, setVisible] = useState(false)

    useEffect(() => {
        if (!preparing) {
            setVisible(false)
            return
        }
        const timer = setTimeout(() => setVisible(true), SHELL_UPDATE_NOTICE_DELAY_MS)
        return () => clearTimeout(timer)
    }, [preparing])

    if (!preparing) return null

    return (
        <View style={[localStyles.cover, visible && localStyles.dimmed]} testID="shell-update-cover">
            {visible && <PreparingUpdateCard />}
        </View>
    )
}

const localStyles = StyleSheet.create({
    cover: {
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 1000001,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
    },
    dimmed: {
        backgroundColor: 'rgba(9, 30, 66, 0.4)',
    },
    card: {
        flexDirection: 'row',
        alignItems: 'center',
        maxWidth: 320,
        paddingVertical: 16,
        paddingHorizontal: 20,
        borderRadius: 8,
        backgroundColor: colors.SurfaceRaised,
        boxShadow: '0px 16px 24px rgba(0,0,0,0.04), 0px 8px 16px rgba(0,0,0,0.04)',
    },
    text: {
        flexShrink: 1,
        marginLeft: 12,
        color: colors.Text01,
    },
})
