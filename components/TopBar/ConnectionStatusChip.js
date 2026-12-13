import React, { useState, useSyncExternalStore } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import Icon from '../Icon'
import styles, { colors } from '../styles/global'
import AppPopover from '../UIComponents/ModalShell/AppPopover'
import ConnectionStatusModal from './ConnectionStatusModal'
import {
    CONNECTION_HEALTH_LIVE,
    CONNECTION_HEALTH_OFFLINE,
    CONNECTION_HEALTH_RECONNECTING,
    CONNECTION_HEALTH_SLOW,
    CONNECTION_HEALTH_STALE,
} from '../../utils/connectionHealth'
import { translate } from '../../i18n/TranslationService'
import { themed } from '../../Themes/colorMode'
import { getSafeAreaInsets } from '../../utils/safeAreaInsets'
import { getOptimisticSession, OPTIMISTIC_PENDING, subscribeOptimisticSession } from '../../utils/optimisticSession'

/**
 * The visible half of connection health (PT-4660).
 *
 * Renders NOTHING while the connection is live, which is the overwhelming majority
 * of the time — a status indicator that is always on screen is one nobody reads,
 * and the app should not spend permanent top-bar real estate telling the user that
 * everything is normal. It appears only when the app has something honest to say.
 *
 * Tapping it opens the explanation and the manual reconnect, so the user never has
 * to reload the page to recover — a reload costs every open editor, scroll position
 * and modal in the session.
 *
 * Two placements: inline in the desktop header, or `overlay`: a pill floating over
 * the top of the content (phones, tablets, loading screens). The overlay used to be a
 * row of its own above the content, which pushed the whole list down whenever the
 * connection was slow and back up when it recovered. Floating, it reports the same
 * state without moving anything the user is looking at or about to tap.
 * `safeAreaTop` adds the device's top inset, for screens with no header above them.
 */
export const CONNECTION_CHIP_PRESENTATION = {
    [CONNECTION_HEALTH_SLOW]: {
        icon: 'clock',
        color: colors.UtilityYellow200,
        label: 'Slow loading',
    },
    [CONNECTION_HEALTH_RECONNECTING]: {
        icon: 'refresh-cw',
        color: colors.UtilityYellow200,
        label: 'Reconnecting',
    },
    [CONNECTION_HEALTH_STALE]: {
        icon: 'alert-triangle',
        color: colors.UtilityYellow200,
        label: 'Not up to date',
    },
    [CONNECTION_HEALTH_OFFLINE]: {
        icon: 'cloud-off',
        color: colors.UtilityRed200,
        label: 'Offline',
    },
}

// While an optimistic boot waits for Firebase Auth the app shows this device's last state: say
// so quietly. Not tappable: there is nothing to decide, it ends by itself.
export const SYNCING_PRESENTATION = { icon: 'refresh-cw', color: colors.Text03, label: 'Syncing' }

const isOptimisticSessionPending = () => getOptimisticSession().status === OPTIMISTIC_PENDING

export default function ConnectionStatusChip({ overlay = false, safeAreaTop = false }) {
    const connectionHealth = useSelector(state => state.connectionHealth)
    const syncing = useSyncExternalStore(subscribeOptimisticSession, isOptimisticSessionPending)
    const [isOpen, setIsOpen] = useState(false)

    const presentation = CONNECTION_CHIP_PRESENTATION[connectionHealth]
    const wrap = chip =>
        overlay ? (
            <View
                pointerEvents={'box-none'}
                style={[localStyles.overlayContainer, safeAreaTop && { top: OVERLAY_TOP + getSafeAreaInsets().top }]}
                testID={'connection-status-overlay'}
            >
                {chip}
            </View>
        ) : (
            chip
        )

    // Live (and any unknown future state) is silent by design.
    if (!presentation || connectionHealth === CONNECTION_HEALTH_LIVE) {
        if (!syncing) return null
        return wrap(
            <View
                style={[localStyles.chip, overlay && localStyles.overlayChip]}
                accessibilityLabel={translate(SYNCING_PRESENTATION.label)}
                testID={'connection-status-chip-syncing'}
            >
                <Icon name={SYNCING_PRESENTATION.icon} size={20} color={SYNCING_PRESENTATION.color} />
                <Text style={[localStyles.label, { color: SYNCING_PRESENTATION.color }]} numberOfLines={1}>
                    {translate(SYNCING_PRESENTATION.label)}
                </Text>
            </View>
        )
    }

    const chip = (
        <AppPopover
            isOpen={isOpen}
            onClickOutside={() => setIsOpen(false)}
            align={'end'}
            position={['bottom', 'left']}
            content={<ConnectionStatusModal connectionHealth={connectionHealth} closeModal={() => setIsOpen(false)} />}
        >
            <TouchableOpacity
                style={[localStyles.chip, overlay && localStyles.overlayChip]}
                onPress={() => setIsOpen(open => !open)}
                accessibilityLabel={translate(presentation.label)}
                testID={`connection-status-chip-${connectionHealth}`}
            >
                <Icon name={presentation.icon} size={20} color={presentation.color} />
                {/* Always labelled. An icon-only variant used to be guarded here for the
                    in-header case on small screens, but that branch was unreachable — the
                    header only ever renders the chip at sizes that have room for the label
                    (see `showConnectionChipBelowHeader`), and every other placement is the
                    stacked one, which has a full row to itself. */}
                <Text style={[localStyles.label, { color: presentation.color }]} numberOfLines={1}>
                    {translate(presentation.label)}
                </Text>
            </TouchableOpacity>
        </AppPopover>
    )

    return wrap(chip)
}

const OVERLAY_TOP = 12

const localStyles = StyleSheet.create({
    chip: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        height: 28,
        paddingHorizontal: 8,
        borderRadius: 14,
        marginLeft: 16,
        backgroundColor: colors.Grey300,
    },
    label: {
        ...styles.subtitle2,
        marginLeft: 6,
    },
    overlayChip: {
        alignSelf: 'center',
        marginLeft: 0,
        height: 32,
        paddingHorizontal: 12,
        borderRadius: 16,
        boxShadow: themed.PopupShadow,
    },
    overlayContainer: {
        position: 'absolute',
        top: OVERLAY_TOP,
        left: 0,
        right: 0,
        alignItems: 'center',
        paddingHorizontal: 16,
        zIndex: 20,
    },
})
