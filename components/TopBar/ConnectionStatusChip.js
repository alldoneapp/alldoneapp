import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import Icon from '../Icon'
import styles, { colors } from '../styles/global'
import AppPopover from '../UIComponents/ModalShell/AppPopover'
import ConnectionStatusModal from './ConnectionStatusModal'
import {
    CONNECTION_HEALTH_OFFLINE,
    CONNECTION_HEALTH_RECONNECTING,
    CONNECTION_HEALTH_SLOW,
    CONNECTION_HEALTH_STALE,
} from '../../utils/connectionHealth'
import { translate } from '../../i18n/TranslationService'
import { themed } from '../../Themes/colorMode'
import { getSafeAreaInsets } from '../../utils/safeAreaInsets'
import useConnectionChipStatus from './useConnectionChipStatus'
import useConnectionOverlayPlacement from './useConnectionOverlayPlacement'
import { CONNECTION_OVERLAY_TOP, CONNECTION_OVERLAY_HEIGHT } from './connectionChipPlacement'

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
 * state without moving anything the user is looking at or about to tap. It lies on the page's
 * header line, in the free room between the title and the buttons.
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

const ChipLabel = ({ label, color }) => (
    <Text style={[localStyles.label, { color }]} numberOfLines={1} dataSet={{ connectionLabel: 'true' }}>
        {translate(label)}
    </Text>
)

export default function ConnectionStatusChip({ overlay = false, safeAreaTop = false }) {
    const status = useConnectionChipStatus()
    const [isOpen, setIsOpen] = useState(false)
    const presentation = status === 'syncing' ? SYNCING_PRESENTATION : CONNECTION_CHIP_PRESENTATION[status]
    const label = presentation?.label || (status === 'auth' ? SYNCING_PRESENTATION.label : null)
    const { overlayRef, placement } = useConnectionOverlayPlacement({
        enabled: overlay && !safeAreaTop && !!label,
        label: label && translate(label),
    })
    const compact = overlay && !!placement?.compact
    const chipStyle = [
        localStyles.chip,
        overlay && localStyles.overlayChip,
        placement && localStyles.placedChip,
        compact && localStyles.compactChip,
    ]
    useEffect(() => setIsOpen(false), [status])
    const wrap = chip =>
        overlay ? (
            <View
                ref={overlayRef}
                pointerEvents={'box-none'}
                style={[
                    localStyles.overlayContainer,
                    safeAreaTop && { top: CONNECTION_OVERLAY_TOP + getSafeAreaInsets().top },
                    placement && {
                        top: placement.top,
                        paddingHorizontal: 0,
                        paddingLeft: placement.left,
                        alignItems: 'flex-start',
                    },
                ]}
                testID={'connection-status-overlay'}
            >
                {chip}
            </View>
        ) : (
            chip
        )

    // Live (and any unknown future state) is silent by design.
    if (!presentation) {
        if (status !== 'auth') return null
        return wrap(
            <View
                style={chipStyle}
                accessibilityLabel={translate(SYNCING_PRESENTATION.label)}
                testID={'connection-status-chip-syncing'}
            >
                <Icon name={SYNCING_PRESENTATION.icon} size={20} color={SYNCING_PRESENTATION.color} />
                {!compact && <ChipLabel {...SYNCING_PRESENTATION} />}
            </View>
        )
    }

    const chip = (
        <AppPopover
            isOpen={isOpen}
            onClickOutside={() => setIsOpen(false)}
            align={'end'}
            position={['bottom', 'left']}
            content={<ConnectionStatusModal connectionHealth={status} closeModal={() => setIsOpen(false)} />}
        >
            <TouchableOpacity
                style={chipStyle}
                onPress={() => setIsOpen(open => !open)}
                accessibilityLabel={translate(presentation.label)}
                testID={`connection-status-chip-${status}`}
            >
                <Icon name={presentation.icon} size={20} color={presentation.color} />
                {/* Without its label only on a header line that has no room for it. */}
                {!compact && <ChipLabel {...presentation} />}
            </TouchableOpacity>
        </AppPopover>
    )

    return wrap(chip)
}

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
        height: CONNECTION_OVERLAY_HEIGHT,
        paddingHorizontal: 12,
        borderRadius: 16,
        boxShadow: themed.PopupShadow,
    },
    placedChip: {
        alignSelf: 'flex-start',
    },
    compactChip: {
        width: CONNECTION_OVERLAY_HEIGHT,
        paddingHorizontal: 0,
    },
    overlayContainer: {
        position: 'absolute',
        top: CONNECTION_OVERLAY_TOP,
        left: 0,
        right: 0,
        alignItems: 'center',
        paddingHorizontal: 16,
        zIndex: 20,
    },
})
