import React, { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'

import { PreparingUpdateCard } from '../UIComponents/FloatModals/ShellUpdateNotice'
import { colors } from '../styles/global'
import { abandonShellUpdateSwitch, SHELL_UPDATE_FIRESTORE_SHUTDOWN_MS } from '../../utils/shellOtaUpdater'

// The longest wait for Firestore, plus time for the switch or the reload itself.
export const SHELL_UPDATE_STUCK_MS = SHELL_UPDATE_FIRESTORE_SHUTDOWN_MS + 10000

/**
 * AT-3384: what the error boundary shows instead of the crash page when the switch to a new iOS
 * bundle pulled Firestore away from a mounting component. The app below is gone, and so is the page
 * in a moment. If it is not, `onStuck` brings the crash page with its working Reload.
 */
export default function ShellUpdateScreen({ onStuck }) {
    useEffect(() => {
        const timer = setTimeout(() => {
            abandonShellUpdateSwitch()
            onStuck()
        }, SHELL_UPDATE_STUCK_MS)
        return () => clearTimeout(timer)
    }, [])

    return (
        <View style={localStyles.screen} testID="shell-update-screen">
            <PreparingUpdateCard />
        </View>
    )
}

const localStyles = StyleSheet.create({
    screen: {
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        backgroundColor: colors.Surface,
    },
})
