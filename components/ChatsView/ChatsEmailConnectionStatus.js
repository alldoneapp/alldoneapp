import React, { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import Icon from '../Icon'
import styles, { colors } from '../styles/global'
import { MODAL_EDGE_GAP, MODAL_SHEET_BREAKPOINT } from '../styles/modals'
import { themed } from '../../Themes/colorMode'
import { translate } from '../../i18n/TranslationService'
import { listEmailConnections } from '../../utils/IntegrationProviders'
import NavigationService from '../../utils/NavigationService'
import SettingsHelper from '../SettingsView/SettingsHelper'
import URLsSettings, { URL_SETTINGS_INTEGRATIONS } from '../../URLSystem/Settings/URLsSettings'
import { DV_TAB_SETTINGS_INTEGRATIONS } from '../../utils/TabNavigationConstants'
import { showConnectionChipBelowHeader } from '../TopBar/connectionChipPlacement'
import useWindowSize from '../../utils/useWindowSize'
import useEscapeKey from '../../hooks/useEscapeKey'
import { useEmailCheckCadence } from './useEmailCheckCadence'
import {
    HEALTH_CHECKING,
    HEALTH_RECONNECT_REQUIRED,
    HEALTH_UNKNOWN,
    useConnectionHealth,
} from '../SettingsView/Integrations/useConnectionHealth'

const OVERLAY_Z_INDEX = 9000
const OVERLAY_TOP = 12
const OVERLAY_TOP_BELOW_CONNECTION_CHIP = 52
const DESKTOP_EDGE_GAP = 24
const DESKTOP_MAX_WIDTH = 440
const CLOSE_HIT_SLOP = { top: 8, right: 8, bottom: 8, left: 8 }

export default function ChatsEmailConnectionStatus() {
    const loggedUser = useSelector(state => state.loggedUser)
    const chipBelowHeader = useSelector(showConnectionChipBelowHeader)
    const connectionHealth = useSelector(state => state.connectionHealth)
    const [windowWidth] = useWindowSize()
    const connections = listEmailConnections(loggedUser)
    const connectionIds = connections.map(connection => connection.connectionId)
    const connectionIdsKey = [...connectionIds].sort().join(',')
    const { healthByConnectionId } = useConnectionHealth(connectionIds)
    const [dismissed, setDismissed] = useState(null)

    useEffect(() => {
        setDismissed(null)
    }, [connectionIdsKey])

    const statuses = connectionIds.map(id => healthByConnectionId[id]?.status)
    // The first render precedes the hook's effect, so a missing result is also pending.
    const checking = statuses.some(status => !status || status === HEALTH_CHECKING)
    const reconnectRequired =
        connections.some(connection => connection.authInvalid === true) || statuses.includes(HEALTH_RECONNECT_REQUIRED)
    const unknown = statuses.includes(HEALTH_UNKNOWN)
    const hasStatus = connections.length > 0 && (checking || reconnectRequired || unknown)
    // Dismissing while checking hides the progress popup (and an uncertain finish),
    // while still surfacing a newly discovered reconnect_required problem unless that
    // state was already active when the user closed it.
    const isDismissed = dismissed !== null && (!reconnectRequired || dismissed.reconnectRequired)
    const visible = hasStatus && !isDismissed
    const cadences = useEmailCheckCadence(loggedUser, visible ? connections : [])

    const dismiss = useCallback(() => {
        setDismissed({ reconnectRequired })
    }, [reconnectRequired])

    useEscapeKey(dismiss, { enabled: visible })

    // Once every account is verified (or the user closes the popup), the overlay
    // disappears; a failed request never looks "connected".
    if (!visible) return null

    const isError = reconnectRequired && !checking
    const message = checking
        ? translate('Checking email connections')
        : reconnectRequired
          ? translate('Reconnect email in Settings > Integrations')
          : translate('Could not verify email connections')
    const iconColor = isError ? colors.UtilityRed200 : colors.Text03
    const titleColor = isError ? colors.UtilityRed200 : colors.Text01
    const detailColor = isError ? colors.Text02 : colors.Text03
    const cadenceMessages = connections.map((connection, index) => {
        const cadence = cadences[index]
        const broken =
            connection.authInvalid ||
            healthByConnectionId[connection.connectionId]?.status === HEALTH_RECONNECT_REQUIRED
        const key = broken
            ? 'Background email checks paused until reconnect'
            : {
                  enabled: 'Background email checks every minutes',
                  disabled: 'Background email checks disabled',
                  unconfigured: 'Background email checks not configured',
                  loading: 'Loading background email check settings',
                  unknown: 'Background email check settings unavailable',
                  unsupported: 'Background email checks unsupported',
                  premium_required: 'Background email checks require Premium',
              }[cadence.status]
        const text = translate(key, { minutes: cadence.minutes })
        return connections.length > 1 ? `${connection.email}: ${text}` : text
    })
    const settingsLabel = `${translate('Settings')} → ${translate('Integrations')}`
    const fullMessage = [message, ...cadenceMessages, settingsLabel].join(' · ')

    const mobile = windowWidth > 0 && windowWidth < MODAL_SHEET_BREAKPOINT
    const edgeGap = mobile ? MODAL_EDGE_GAP : DESKTOP_EDGE_GAP
    const hasTopConnectionChip = Boolean(chipBelowHeader && connectionHealth && connectionHealth !== 'live')
    // MainViewsContainer pins this in CustomScrollView.fixedChildren outside the
    // scrolling content, so absolute top positioning stays sticky while scrolling
    // and never overlaps the bottom UndoActionBar notification.
    const overlayPosition = {
        top: hasTopConnectionChip ? OVERLAY_TOP_BELOW_CONNECTION_CHIP : OVERLAY_TOP,
        left: edgeGap,
        right: edgeGap,
        alignItems: 'center',
    }

    return (
        <View style={[localStyles.overlay, overlayPosition]} testID="chats-email-connection-status-overlay">
            <View
                style={[
                    localStyles.card,
                    !mobile && localStyles.cardDesktop,
                    isError ? localStyles.cardError : localStyles.cardDefault,
                ]}
                testID="chats-email-connection-status"
                accessibilityLabel={fullMessage}
                accessibilityLiveRegion="polite"
            >
                <View style={localStyles.contentRow}>
                    <View style={localStyles.iconSlot}>
                        {checking ? (
                            <ActivityIndicator size="small" color={colors.Primary100} />
                        ) : (
                            <Icon name="alert-circle" size={18} color={iconColor} />
                        )}
                    </View>
                    <View style={localStyles.textColumn}>
                        <Text style={[styles.subtitle2, localStyles.title, { color: titleColor }]}>{message}</Text>
                        {cadenceMessages.map((cadenceMessage, index) => (
                            <Text
                                key={connections[index].connectionId}
                                style={[styles.caption1, localStyles.detail, { color: detailColor }]}
                            >
                                {cadenceMessage}
                            </Text>
                        ))}
                        <Text
                            style={[styles.caption1, localStyles.link]}
                            accessibilityRole="link"
                            href={`/${URLsSettings.getPath(URL_SETTINGS_INTEGRATIONS)}`}
                            onPress={event => {
                                if (event?.metaKey || event?.ctrlKey || event?.shiftKey || event?.altKey) return
                                event?.preventDefault?.()
                                SettingsHelper.processURLSettingsTab(NavigationService, DV_TAB_SETTINGS_INTEGRATIONS)
                            }}
                        >
                            {settingsLabel}
                        </Text>
                    </View>
                </View>
                <TouchableOpacity
                    style={localStyles.closeButton}
                    onPress={dismiss}
                    hitSlop={CLOSE_HIT_SLOP}
                    accessibilityRole="button"
                    accessibilityLabel={translate('Close')}
                    testID="chats-email-connection-status-close"
                >
                    <Icon name="x" size={18} color={colors.Text03} />
                </TouchableOpacity>
            </View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    overlay: {
        position: 'absolute',
        pointerEvents: 'box-none',
        zIndex: OVERLAY_Z_INDEX,
    },
    card: {
        width: '100%',
        pointerEvents: 'auto',
        borderRadius: 8,
        borderWidth: 1,
        paddingVertical: 12,
        paddingLeft: 14,
        paddingRight: 40,
        ...Platform.select({
            web: {
                boxShadow: themed.PopupShadow,
            },
        }),
        elevation: 6,
    },
    cardDesktop: {
        maxWidth: DESKTOP_MAX_WIDTH,
    },
    cardDefault: {
        backgroundColor: colors.SurfaceRaised,
        borderColor: colors.Grey300,
    },
    cardError: {
        backgroundColor: colors.UtilityRed100,
        borderColor: colors.UtilityRed150,
    },
    contentRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
    },
    iconSlot: {
        width: 20,
        height: 22,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 10,
        flexShrink: 0,
    },
    textColumn: {
        flex: 1,
        minWidth: 0,
    },
    title: {
        ...Platform.select({
            web: {
                overflowWrap: 'anywhere',
                wordBreak: 'break-word',
            },
        }),
    },
    detail: {
        marginTop: 4,
        ...Platform.select({
            web: {
                overflowWrap: 'anywhere',
                wordBreak: 'break-word',
            },
        }),
    },
    link: {
        marginTop: 6,
        alignSelf: 'flex-start',
        color: colors.Primary100,
        textDecorationLine: 'underline',
    },
    closeButton: {
        position: 'absolute',
        top: 8,
        right: 8,
        zIndex: 1,
        width: 28,
        height: 28,
        borderRadius: 4,
        alignItems: 'center',
        justifyContent: 'center',
    },
})
