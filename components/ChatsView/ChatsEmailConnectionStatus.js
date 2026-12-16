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
import { getSafeAreaEdgeOffsets } from '../../utils/modalSafeArea'
import {
    FLOATING_ACTION_STACK_GAP,
    FLOATING_ACTION_VIEWPORT_GAP,
    getFloatingActionBottom,
} from '../UIComponents/floatingActionLayout'
import { useUndoActionBarHeight } from '../Undo/undoActionBarOccupancy'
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
const DESKTOP_EDGE_GAP = FLOATING_ACTION_VIEWPORT_GAP
const DESKTOP_MAX_WIDTH = 400
const COMPACT_DESKTOP_MAX_WIDTH = 280
const CLOSE_HIT_SLOP = { top: 8, right: 8, bottom: 8, left: 8 }

export default function ChatsEmailConnectionStatus() {
    const loggedUser = useSelector(state => state.loggedUser)
    const [windowWidth] = useWindowSize()
    const undoBarHeight = useUndoActionBarHeight()
    const connections = listEmailConnections(loggedUser)
    const connectionIds = connections.map(connection => connection.connectionId)
    const connectionIdsKey = [...connectionIds].sort().join(',')
    const { healthByConnectionId } = useConnectionHealth(connectionIds)
    const [dismissed, setDismissed] = useState(null)
    const [expanded, setExpanded] = useState(false)

    useEffect(() => {
        setDismissed(null)
        setExpanded(false)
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
        setExpanded(false)
    }, [reconnectRequired])

    useEscapeKey(dismiss, { enabled: visible && expanded })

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
    const { bottom: safeAreaBottom } = getSafeAreaEdgeOffsets()
    // MainViewsContainer pins this in CustomScrollView.fixedChildren outside the
    // scrolling content, so absolute bottom-left positioning stays sticky while
    // scrolling and lifts cleanly above UndoActionBar whenever Undo is visible.
    const bottom =
        undoBarHeight > 0
            ? getFloatingActionBottom(safeAreaBottom) + undoBarHeight + FLOATING_ACTION_STACK_GAP
            : edgeGap + safeAreaBottom
    const overlayPosition = {
        left: edgeGap,
        right: edgeGap,
        bottom,
        alignItems: 'flex-start',
    }

    return (
        <View style={[localStyles.overlay, overlayPosition]} testID="chats-email-connection-status-overlay">
            {expanded ? (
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
                                    SettingsHelper.processURLSettingsTab(
                                        NavigationService,
                                        DV_TAB_SETTINGS_INTEGRATIONS
                                    )
                                }}
                            >
                                {settingsLabel}
                            </Text>
                        </View>
                    </View>
                    <View style={localStyles.cardActions}>
                        <TouchableOpacity
                            style={localStyles.actionButton}
                            onPress={() => setExpanded(false)}
                            hitSlop={CLOSE_HIT_SLOP}
                            accessibilityRole="button"
                            accessibilityLabel={translate('Show less')}
                            testID="chats-email-connection-status-collapse"
                        >
                            <Icon name="chevron-down" size={16} color={colors.Text03} />
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={localStyles.actionButton}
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
            ) : (
                <View
                    style={[
                        localStyles.compactPill,
                        !mobile && localStyles.compactPillDesktop,
                        isError ? localStyles.cardError : localStyles.cardDefault,
                    ]}
                    testID="chats-email-connection-status"
                    accessibilityLiveRegion="polite"
                >
                    <TouchableOpacity
                        style={localStyles.compactTrigger}
                        onPress={() => setExpanded(true)}
                        accessibilityRole="button"
                        accessibilityLabel={fullMessage}
                        testID="chats-email-connection-status-compact"
                    >
                        <View style={localStyles.compactIconSlot}>
                            {checking ? (
                                <ActivityIndicator size="small" color={colors.Primary100} />
                            ) : (
                                <Icon name="alert-circle" size={16} color={iconColor} />
                            )}
                        </View>
                        <Text
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            style={[styles.caption1, localStyles.compactLabel, { color: titleColor }]}
                        >
                            {message}
                        </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={localStyles.compactCloseButton}
                        onPress={dismiss}
                        hitSlop={CLOSE_HIT_SLOP}
                        accessibilityRole="button"
                        accessibilityLabel={translate('Close')}
                        testID="chats-email-connection-status-close"
                    >
                        <Icon name="x" size={14} color={colors.Text03} />
                    </TouchableOpacity>
                </View>
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    overlay: {
        position: 'absolute',
        pointerEvents: 'box-none',
        zIndex: OVERLAY_Z_INDEX,
        ...Platform.select({
            web: {
                transitionProperty: 'bottom',
                transitionDuration: '180ms',
                transitionTimingFunction: 'ease-out',
            },
        }),
    },
    compactPill: {
        maxWidth: '100%',
        minHeight: 32,
        pointerEvents: 'auto',
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 16,
        borderWidth: 1,
        paddingLeft: 10,
        paddingRight: 6,
        paddingVertical: 4,
        ...Platform.select({
            web: {
                boxShadow: themed.PopupShadow,
            },
        }),
        elevation: 6,
    },
    compactPillDesktop: {
        maxWidth: COMPACT_DESKTOP_MAX_WIDTH,
    },
    compactTrigger: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 1,
        minWidth: 0,
    },
    compactIconSlot: {
        width: 18,
        height: 18,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 6,
        flexShrink: 0,
    },
    compactLabel: {
        flexShrink: 1,
        minWidth: 0,
    },
    compactCloseButton: {
        width: 22,
        height: 22,
        marginLeft: 6,
        borderRadius: 11,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    card: {
        width: '100%',
        pointerEvents: 'auto',
        borderRadius: 8,
        borderWidth: 1,
        paddingVertical: 12,
        paddingLeft: 14,
        paddingRight: 68,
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
    cardActions: {
        position: 'absolute',
        top: 8,
        right: 8,
        zIndex: 1,
        flexDirection: 'row',
        alignItems: 'center',
    },
    actionButton: {
        width: 26,
        height: 26,
        borderRadius: 4,
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: 2,
    },
})
