import React, { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import styles, { colors } from '../styles/global'
import { MODAL_RADIUS } from '../styles/modals'
import Icon from '../Icon'
import AppPopover from '../UIComponents/ModalShell/AppPopover'
import { useModalShellContentMaxHeight, useModalShellPresentation } from '../UIComponents/ModalShell/ModalShellContext'
import { SHEET_COLUMN_CLOSE } from '../UIComponents/ModalShell/SheetStatusColumn'
import { StatusColumnSlotsContext } from '../TopBar/StatusColumn/DetailViewStatusColumn'
import ArtifactPreview from './ArtifactPreview'
import ArtifactCommentsPopup from './ArtifactCommentsPopup'
import { getArtifactKindIcon } from './artifactPresentation'
import { useArtifact } from './useArtifacts'
import { getArtifactPublicUrl, getArtifactUrl } from '../../utils/backends/Artifacts/artifactsFirestore'
import { translate } from '../../i18n/TranslationService'
import { popoverToTop, popoverToTopContainerStyle } from '../../utils/HelperFunctions'
import { getSafeAreaModalMaxHeight } from '../../utils/modalSafeArea'
import { protectModalDismissFromClickThrough } from '../../utils/popupDismissGuard'
import useEscapeKey from '../../hooks/useEscapeKey'
import useFloatPopupLock from '../../hooks/useFloatPopupLock'
import useModalSizing from '../../hooks/useModalSizing'
import { themed } from '../../Themes/colorMode'

const HEADER_HEIGHT = 48
const CARD_PADDING = 16
// A frame's size is its content box (ArtifactPreview): its two border lines come on top.
const FRAME_BORDERS = 2

function HeaderButton({ testID, icon, label, onPress }) {
    return (
        <TouchableOpacity
            testID={testID}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={label}
            style={localStyles.headerButton}
        >
            <Icon name={icon} size={20} color={colors.Text03} />
        </TouchableOpacity>
    )
}

function ArtifactPopupContent({ projectId, artifactId, onClose, onOpenChat, onCommentsOpenChange }) {
    const artifact = useArtifact(projectId, artifactId)
    const { width, windowHeight } = useModalSizing({ size: 'L' })
    const inSheet = useModalShellPresentation() === 'sheet'
    const sheetHeight = useModalShellContentMaxHeight()
    // iPhone Duo: the sheet's × stands in the status-bar column, so the header needs none.
    const closeInColumn = !!useContext(StatusColumnSlotsContext)?.nodes?.[SHEET_COLUMN_CLOSE]
    // All the room there is, like the comment popup in a sheet, so nothing moves while it loads.
    const height = (inSheet && sheetHeight) || getSafeAreaModalMaxHeight(windowHeight, 64)
    const bodyHeight = Math.max(height - HEADER_HEIGHT - (inSheet ? 0 : CARD_PADDING), 0)

    // The artifact view's "Open full screen" (AT-2888): the public link, else the internal address.
    const openFullScreen = () => {
        const url = getArtifactPublicUrl(artifact) || getArtifactUrl(projectId, artifact)
        if (Platform.OS === 'web' && url) window.open(url, '_blank', 'noopener,noreferrer')
    }

    const closeFromButton = event => {
        protectModalDismissFromClickThrough(event)
        onClose()
    }

    return (
        <View testID="artifact-popup" style={[localStyles.card, inSheet ? localStyles.inSheet : { width }, { height }]}>
            <View style={localStyles.header}>
                <Icon name={artifact ? getArtifactKindIcon(artifact.kind) : 'layers'} size={18} color={colors.Text03} />
                <Text style={localStyles.title} numberOfLines={1} testID="artifact-popup-title">
                    {artifact?.title || translate('Artifact')}
                </Text>
                {!!artifact?.isPrivate && <Icon name="lock" size={14} color={colors.Text03} />}
                {!!artifact && (
                    <>
                        <HeaderButton
                            testID="artifact-popup-full-screen"
                            icon="external-link"
                            label={translate('Open full screen')}
                            onPress={openFullScreen}
                        />
                        <ArtifactCommentsPopup
                            projectId={projectId}
                            artifact={artifact}
                            onOpenChat={onOpenChat}
                            onOpenChange={onCommentsOpenChange}
                            renderTrigger={({ open }) => (
                                <HeaderButton
                                    testID="artifact-popup-comments"
                                    icon="message-circle"
                                    label={translate('Comments')}
                                    onPress={open}
                                />
                            )}
                        />
                    </>
                )}
                {!closeInColumn && (
                    <HeaderButton
                        testID="artifact-popup-close"
                        icon="x"
                        label={translate('Close')}
                        onPress={closeFromButton}
                    />
                )}
            </View>
            {artifact ? (
                // An HTML page grows to its natural height and this scrolls, as in the artifact view.
                <ScrollView
                    style={{ height: bodyHeight }}
                    contentContainerStyle={{ paddingRight: FRAME_BORDERS }}
                    testID="artifact-popup-body"
                >
                    <ArtifactPreview
                        projectId={projectId}
                        artifact={artifact}
                        height={Math.max(bodyHeight - FRAME_BORDERS, 0)}
                        autoHeight
                    />
                </ScrollView>
            ) : (
                <Text style={localStyles.message} testID="artifact-popup-message">
                    {translate(artifact === null ? 'Artifact not found' : 'Loading artifact')}
                </Text>
            )}
        </View>
    )
}

/**
 * AT-3373: an artifact in a popup over the current view. Opened from an artifact's activity card in
 * Assistant Mode on a phone, so the conversation behind it keeps its place. Same shell, placement and
 * dismissal as the comment popup those cards open for a task chat (TaskChatPopup): a bottom sheet on
 * phones. It shows the artifact; its details, updates and versions stay in the artifact view.
 *
 * @param {object} props
 * @param {string} props.projectId
 * @param {string} props.artifactId
 * @param {() => void} props.onClose called once the popup should disappear
 * @param {(path: string) => void} [props.onOpenChat] opens the artifact's full chat from its comments
 */
export default function ArtifactPopup({ projectId, artifactId, onClose, onOpenChat }) {
    const popupLock = useFloatPopupLock()
    const closedRef = useRef(false)
    // While the comments are open on top, a click outside or Escape belongs to them.
    const [commentsOpen, setCommentsOpen] = useState(false)

    useEffect(() => {
        popupLock.acquire()
        return () => popupLock.release()
    }, [])

    const onCommentsOpenChange = useCallback(isOpen => {
        // The click or key that closed the comments is still on its way to the listeners of this popup.
        if (isOpen) setCommentsOpen(true)
        else setTimeout(() => setCommentsOpen(false))
    }, [])

    const close = useCallback(() => {
        if (closedRef.current || commentsOpen) return
        closedRef.current = true
        // Let the closing click finish before the popup unmounts, so it never reaches the chat below.
        setTimeout(onClose)
    }, [onClose, commentsOpen])

    // Disabled it lets the key through to the comments; it would swallow it otherwise.
    useEscapeKey(close, { enabled: !commentsOpen })

    return (
        <AppPopover
            content={
                <ArtifactPopupContent
                    projectId={projectId}
                    artifactId={artifactId}
                    onClose={close}
                    onOpenChat={onOpenChat}
                    onCommentsOpenChange={onCommentsOpenChange}
                />
            }
            onClickOutside={close}
            isOpen={true}
            position={['bottom', 'left', 'right', 'top']}
            padding={4}
            align={'end'}
            disableReposition={true}
            disableTargetPositionListener={true}
            contentLocation={popoverToTop}
            containerStyle={popoverToTopContainerStyle}
        >
            <View testID="artifact-popup-anchor" pointerEvents="none" style={{ width: 0, height: 0 }} />
        </AppPopover>
    )
}

const localStyles = StyleSheet.create({
    card: {
        paddingHorizontal: CARD_PADDING,
        paddingBottom: CARD_PADDING,
        borderRadius: MODAL_RADIUS,
        backgroundColor: colors.Secondary400,
        boxShadow: themed.PopupShadow,
    },
    // The sheet brings its own card, padding and shadow.
    inSheet: {
        width: '100%',
        paddingHorizontal: 0,
        paddingBottom: 0,
        borderRadius: 0,
        boxShadow: 'none',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        height: HEADER_HEIGHT,
    },
    title: {
        ...styles.subtitle1,
        color: '#ffffff',
        flex: 1,
        minWidth: 0,
        marginHorizontal: 8,
    },
    headerButton: {
        width: 36,
        height: 36,
        borderRadius: 4,
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: 8,
        backgroundColor: colors.Secondary300,
    },
    message: {
        ...styles.body2,
        color: colors.Text03,
        paddingVertical: 24,
        textAlign: 'center',
    },
})
