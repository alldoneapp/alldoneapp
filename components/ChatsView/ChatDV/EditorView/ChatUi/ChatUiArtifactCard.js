import React, { useEffect, useRef, useState } from 'react'
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import { colors } from '../../../../styles/global'
import Icon from '../../../../Icon'
import { translate } from '../../../../../i18n/TranslationService'
import { useArtifactPreviewLive, useSeenOnScreen } from './chatArtifactPreviews'

/**
 * An artifact in a chat answer (AT-3209, docs/claude/artifacts.md "Artifacts in chats"): the
 * ObjectCard with `objectType: 'artifact'`, attached by the server when an assistant created or
 * changed the artifact in this chat, or chosen by the model with show_ui.
 *
 * Everything is read with the VIEWER's own access, never taken from the card: a reader of the chat
 * who may not read the artifact sees "not available", and the frame's address (which carries the
 * artifact's serve secret) only ever comes from the artifact document the viewer could read. The
 * card pins the version its call wrote, so an old answer keeps showing what it talked about; when
 * the artifact has changed since, a line says so and opens the current one.
 *
 * Previews are expensive (a frame per card running a page), so a frame mounts only once the card
 * comes near the screen, and only the newest few cards keep one (chatArtifactPreviews.js); older
 * cards are a one-line row with "Show preview".
 */

export const ARTIFACT_CARD_PREVIEW_HEIGHT = 320
export const ARTIFACT_CARD_EXPANDED_HEIGHT = 640

// The ids go into a Firestore path and an app route: exactly one segment each.
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/

// Lazy for the same reason as ChatUiObjectCard: tests that render a message need no Firebase client,
// and a chat message does not pull the artifact viewer into its module graph until it shows one.
const artifactsBackend = () => require('../../../../../utils/backends/Artifacts/artifactsFirestore')
const ArtifactPreviewView = props => {
    const ArtifactPreview = require('../../../../ArtifactsView/ArtifactPreview').default
    return <ArtifactPreview {...props} />
}

export const getArtifactCardPath = (projectId, artifactId) =>
    ID_PATTERN.test(projectId || '') && ID_PATTERN.test(artifactId || '')
        ? `/projects/${projectId}/artifacts/${artifactId}`
        : null

// The in-app address, behind the reader's own sign-in. Never the serve URL: that is a capability.
const getArtifactCardUrl = path => {
    if (!path) return ''
    const { getAppLinkOrigin } = require('../../../../../utils/LinkingHelper')
    const { getSafeNavigationUrl } = require('../../../../../utils/safeUrl')
    return getSafeNavigationUrl(`${getAppLinkOrigin()}${path}`)
}

const openInApp = path => {
    const URLTrigger = require('../../../../../URLSystem/URLTrigger').default
    const NavigationService = require('../../../../../utils/NavigationService').default
    URLTrigger.processUrl(NavigationService, path)
}

// `undefined` while loading, `null` when missing or not readable. Live (a listener) while the card
// shows a preview, so its title and "changed since" follow the artifact; a row reads it once. Nothing
// is read while `live` is still `null` (not yet known whether the card is among the newest).
function useChatArtifact(projectId, artifactId, live) {
    const key = `${projectId}/${artifactId}`
    const [state, setState] = useState({ key: null, artifact: undefined })

    useEffect(() => {
        let active = true
        const set = artifact => active && setState({ key, artifact: artifact || null })
        const stop = () => {
            active = false
        }
        if (!getArtifactCardPath(projectId, artifactId)) {
            set(null)
            return stop
        }
        if (live === null) return stop
        if (live) {
            let unsubscribe = null
            try {
                unsubscribe = artifactsBackend().watchArtifact(projectId, artifactId, set, () => set(null))
            } catch (_) {
                set(null)
            }
            return () => {
                active = false
                if (typeof unsubscribe === 'function') unsubscribe()
            }
        }
        Promise.resolve()
            .then(() => artifactsBackend().getArtifactData(projectId, artifactId))
            .then(set, () => set(null))
        return stop
    }, [projectId, artifactId, live])

    return state.key === key ? state.artifact : undefined
}

// Versions never change, so one read per version serves every card that pins it.
const versionReads = new Map()
function readPinnedVersion(projectId, artifactId, versionId) {
    const key = `${projectId}/${artifactId}/${versionId}`
    if (!versionReads.has(key)) {
        const read = Promise.resolve()
            .then(() => artifactsBackend().getArtifactVersion(projectId, artifactId, versionId))
            .catch(() => null)
            .then(version => {
                // A failed read is tried again by the next card, not remembered.
                if (!version) versionReads.delete(key)
                return version || null
            })
        versionReads.set(key, read)
    }
    return versionReads.get(key)
}

export const resetPinnedVersionReadsForTests = () => versionReads.clear()

// `null` without a pin; otherwise `undefined` while loading, then the version or `null`.
function usePinnedVersion(projectId, artifactId, versionId, enabled) {
    const key = `${projectId}/${artifactId}/${versionId}`
    const [state, setState] = useState({ key: null, version: undefined })

    useEffect(() => {
        if (!enabled || !versionId) return undefined
        let active = true
        readPinnedVersion(projectId, artifactId, versionId).then(version => active && setState({ key, version }))
        return () => {
            active = false
        }
    }, [projectId, artifactId, versionId, enabled])

    if (!versionId) return null
    return state.key === key ? state.version : undefined
}

// Opens the artifact inside the app. On the web it is a real link: inside Anna's shell the shell's
// click handler takes it first and opens it in the right-hand pane (AnnaShell `interceptLink`, the
// path is an Anna navigation path); everywhere else the app's router opens it. A modified click
// (new tab, new window) is left to the browser.
function OpenLink({ path, label, testID, style, children }) {
    if (Platform.OS !== 'web') {
        return (
            <TouchableOpacity
                onPress={() => openInApp(path)}
                style={style}
                accessibilityRole="link"
                accessibilityLabel={label}
                testID={testID}
            >
                {children}
            </TouchableOpacity>
        )
    }
    const onClick = event => {
        if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
        )
            return
        event.preventDefault()
        openInApp(path)
    }
    return (
        <a
            href={getArtifactCardUrl(path) || path}
            onClick={onClick}
            aria-label={label}
            data-testid={testID}
            style={{ ...webStyles.link, ...style }}
        >
            {children}
        </a>
    )
}

// The artifact on its own in a browser tab, exactly as the artifact view's "Open full screen"
// (ArtifactDetail.js, AT-2888): its public link on artifacts.alldone.app, else serveArtifact's own
// address. Both are other origins than the app's, so an installed app (PWA) hands them to the browser
// and nothing brings them back into the app window. A link to the app's own address did open another
// app window, even through the AT-2345 bounce, whose redirect lands back in the app's scope (Karsten,
// 2026-12-03). Opened on press, never rendered as an href: the serve address carries the artifact's
// serve secret, and a link would let it be copied.
function FullScreenButton({ projectId, artifact }) {
    if (Platform.OS !== 'web') return null
    const label = translate('Open full screen')
    const openFullScreen = () => {
        const { getArtifactPublicUrl, getArtifactUrl } = artifactsBackend()
        const url = getArtifactPublicUrl(artifact) || getArtifactUrl(projectId, artifact)
        if (url) window.open(url, '_blank', 'noopener,noreferrer')
    }
    return (
        <span title={label} style={webStyles.tooltip}>
            <TouchableOpacity
                onPress={openFullScreen}
                style={styles.iconButton}
                accessibilityRole="button"
                accessibilityLabel={label}
                testID="chat-ui-artifact-new-tab"
            >
                <Icon name="external-link" size={16} color={colors.Text03} />
            </TouchableOpacity>
        </span>
    )
}

function MutedRow({ text, testID }) {
    return (
        <View style={[styles.row, styles.muted]} testID={testID}>
            <Icon name="layers" size={16} color={colors.Text03} />
            <Text style={styles.mutedText}>{text}</Text>
        </View>
    )
}

// What the frame shows: the pinned version's entry file once it is known. While that version is
// still being read the frame waits, unless the pin is the current version anyway. A version that
// cannot be read falls back to the current one.
function resolvePreview(artifact, pinnedVersionId, version) {
    if (!pinnedVersionId || version === null) return { artifact, versionId: null }
    if (version)
        return {
            artifact: { ...artifact, entryPath: version.entryPath || artifact.entryPath },
            versionId: pinnedVersionId,
        }
    return pinnedVersionId === artifact.currentVersionId
        ? { artifact, versionId: pinnedVersionId }
        : { artifact: null, versionId: pinnedVersionId }
}

export default function ChatUiArtifactCard({ projectId, artifactId, versionId = null, cardCreatedAt = 0 }) {
    const path = getArtifactCardPath(projectId, artifactId)
    const pinnedVersionId = typeof versionId === 'string' && ID_PATTERN.test(versionId) ? versionId : null
    const newest = useArtifactPreviewLive(cardCreatedAt)
    const [askedForPreview, setAskedForPreview] = useState(false)
    const [expanded, setExpanded] = useState(false)
    // `null` until the card knows whether it is among the newest (chatArtifactPreviews.js).
    const live = askedForPreview ? true : newest
    const artifact = useChatArtifact(projectId, artifactId, live)
    const version = usePinnedVersion(projectId, artifactId, pinnedVersionId, live === true && !!artifact)
    const previewSlot = useRef(null)
    const onScreen = useSeenOnScreen(previewSlot, live === true && !!artifact)

    if (!path) return null
    if (artifact === undefined)
        return <MutedRow text={translate('Loading artifact')} testID="chat-ui-artifact-loading" />
    if (artifact === null)
        return <MutedRow text={translate('Artifact not available')} testID="chat-ui-object-unavailable" />

    const title = artifact.title || translate('Artifact')
    const open = (
        <OpenLink path={path} label={title} testID="chat-ui-artifact-open">
            <Text style={styles.action}>{translate('chat_ui_open_object')}</Text>
        </OpenLink>
    )

    if (!live) {
        return (
            <View style={styles.row} testID="chat-ui-artifact-row">
                <Icon name="layers" size={16} color={colors.Text03} />
                <Text style={styles.title} numberOfLines={1}>
                    {title}
                </Text>
                <TouchableOpacity
                    onPress={() => setAskedForPreview(true)}
                    accessibilityRole="button"
                    testID="chat-ui-artifact-show-preview"
                >
                    <Text style={styles.action}>{translate('Artifact show preview')}</Text>
                </TouchableOpacity>
                {open}
            </View>
        )
    }

    const preview = resolvePreview(artifact, pinnedVersionId, version)
    const changedSince =
        !!pinnedVersionId && !!artifact.currentVersionId && artifact.currentVersionId !== pinnedVersionId
    const versionLabel = version?.versionNumber ? translate('Artifact version', { number: version.versionNumber }) : ''
    const toggleLabel = translate(expanded ? 'Artifact collapse preview' : 'Artifact expand preview')

    return (
        <View style={styles.card} testID="chat-ui-artifact-card">
            <View style={styles.header}>
                <Icon name="layers" size={16} color={colors.Text03} />
                <Text style={styles.title} numberOfLines={1}>
                    {title}
                </Text>
                {!!versionLabel && <Text style={styles.version}>{versionLabel}</Text>}
                <TouchableOpacity
                    onPress={() => setExpanded(!expanded)}
                    style={styles.iconButton}
                    accessibilityRole="button"
                    accessibilityLabel={toggleLabel}
                    accessibilityState={{ expanded }}
                    testID="chat-ui-artifact-expand"
                >
                    <Icon name={expanded ? 'minimize-2' : 'maximize-2'} size={16} color={colors.Text03} />
                </TouchableOpacity>
                <FullScreenButton projectId={projectId} artifact={artifact} />
                {open}
            </View>
            <View
                ref={previewSlot}
                style={[styles.preview, !expanded && styles.previewClipped]}
                testID="chat-ui-artifact-preview"
            >
                {onScreen && preview.artifact ? (
                    <ArtifactPreviewView
                        projectId={projectId}
                        artifact={preview.artifact}
                        versionId={preview.versionId}
                        height={expanded ? ARTIFACT_CARD_EXPANDED_HEIGHT : ARTIFACT_CARD_PREVIEW_HEIGHT}
                        autoHeight={expanded}
                    />
                ) : (
                    <View style={styles.placeholder} testID="chat-ui-artifact-placeholder">
                        <Text style={styles.mutedText}>{translate('Loading artifact')}</Text>
                    </View>
                )}
            </View>
            {changedSince && (
                <View style={styles.hint} testID="chat-ui-artifact-changed">
                    <Text style={styles.hintText}>{translate('Artifact changed since')}</Text>
                    <OpenLink path={path} label={title} testID="chat-ui-artifact-open-latest">
                        <Text style={styles.action}>{translate('Artifact open latest')}</Text>
                    </OpenLink>
                </View>
            )}
        </View>
    )
}

const webStyles = {
    link: {
        display: 'flex',
        alignItems: 'center',
        textDecoration: 'none',
        cursor: 'pointer',
    },
    tooltip: {
        display: 'flex',
        alignItems: 'center',
    },
}

const styles = StyleSheet.create({
    card: {
        width: '100%',
        padding: 8,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: colors.Surface,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: colors.Surface,
    },
    muted: {
        opacity: 0.7,
    },
    mutedText: {
        marginLeft: 8,
        color: colors.Text03,
        fontSize: 13,
    },
    title: {
        flex: 1,
        marginLeft: 8,
        color: colors.Text01,
        fontSize: 14,
        fontWeight: '500',
    },
    version: {
        marginLeft: 8,
        color: colors.Text03,
        fontSize: 12,
    },
    iconButton: {
        marginLeft: 12,
    },
    action: {
        marginLeft: 12,
        color: colors.Primary100,
        fontSize: 13,
    },
    preview: {
        marginTop: 8,
    },
    previewClipped: {
        maxHeight: ARTIFACT_CARD_PREVIEW_HEIGHT + 24,
        overflow: 'hidden',
    },
    placeholder: {
        height: ARTIFACT_CARD_PREVIEW_HEIGHT,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 6,
        borderWidth: 1,
        borderColor: colors.Grey300,
    },
    hint: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        marginTop: 6,
    },
    hintText: {
        color: colors.Text03,
        fontSize: 12,
    },
})
