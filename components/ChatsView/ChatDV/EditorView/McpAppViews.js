import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import { colors } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'
import { setAppModelContext, clearAppModelContext } from '../../../../utils/annaAppModelContext'
import {
    buildMcpAppDocument,
    createMcpAppHost,
    grantedMcpAppPermissions,
    MCP_APP_FRAME_SANDBOX,
    mcpAppToolData,
} from './mcpAppHost'
import { MCP_SANDBOX_PROXY_FRAME_SANDBOX, mcpSandboxTarget, resolveMcpSandboxConfig } from './mcpAppSandbox'
import {
    hideMcpAppInline,
    rememberStartsFullscreen,
    showMcpAppInline,
    START_PHASE_MS,
    startsFullscreen,
    useMcpAppInlineViews,
} from './mcpAppPlacement'
import { getOpenMcpAppView, openMcpAppView, subscribeMcpAppView } from './mcpAppModalStore'
import AnnaAppPaneContext from '../../../Anna/AnnaAppPaneContext'
import { openInAnnaAppPane, useAnnaAppPaneState } from '../../../Anna/annaAppPaneBridge'

// Required lazily like the other cards under a message: a static import of the backend pulls the
// redux store and the Firebase client into every suite that renders a chat message.
const mcpAppBackend = () => require('../../../../utils/backends/Assistants/mcpAppViews')

// A view recorded this recently belongs to the answer that is arriving now and shows by itself; an
// older one (scrolling back, reopening the chat) only offers to show.
const FRESH_VIEW_MS = 2 * 60 * 1000
// An inline view grows with its content (`ui/notifications/size-changed`) up to this height.
export const INLINE_MAX_HEIGHT = 480
const INLINE_START_HEIGHT = 120
// The sandbox proxy must report itself ready this soon, or the view says it cannot be shown.
const PROXY_READY_TIMEOUT_MS = 15000
// A view's resource, so moving it between the chat and the pane does not ask its server again.
const RESOURCE_CACHE_MS = 10 * 60 * 1000
const RESOURCE_CACHE_SIZE = 20
const resourceCache = new Map()

function loadResource(viewId) {
    const cached = resourceCache.get(viewId)
    if (cached && Date.now() - cached.at < RESOURCE_CACHE_MS) return cached.promise
    let promise
    try {
        promise = Promise.resolve(mcpAppBackend().loadMcpAppResource(viewId))
    } catch (error) {
        promise = Promise.reject(error)
    }
    resourceCache.set(viewId, { promise, at: Date.now() })
    // A failure is never kept: the next try (a reconnect) asks again.
    promise.catch(() => resourceCache.get(viewId)?.promise === promise && resourceCache.delete(viewId))
    while (resourceCache.size > RESOURCE_CACHE_SIZE) resourceCache.delete(resourceCache.keys().next().value)
    return promise
}

export const resetMcpAppResourceCache = () => resourceCache.clear()

/** Which app a view shows: the same server's same `ui://` resource is one app, whatever the tool. */
export const mcpAppKey = view =>
    view?.serverId && view?.resourceUri ? `${view.serverId}|${view.resourceUri}` : view?.viewId

/**
 * The newest view of each app, in the order the apps first appeared. A run that calls the same
 * app's tool again (judy_show with another filter) supersedes its earlier view instead of adding a
 * second card for the same app. Expects views sorted by `createdAt`, as watchMcpAppViews delivers.
 */
export function latestViewPerApp(views) {
    const byApp = new Map()
    for (const view of views) byApp.set(mcpAppKey(view), view)
    return [...byApp.values()]
}

function sandboxTargetFor(resource) {
    try {
        const projectId = mcpAppBackend().getMcpSandboxProjectId?.()
        return mcpSandboxTarget(resolveMcpSandboxConfig({ projectId }), resource?.sandbox)
    } catch (_) {
        return null
    }
}

/**
 * One MCP Apps view (e.g. Judy) in a sandboxed frame: inline under its answer (`placement:
 * 'inline'`, display mode `inline`), or filling Anna's right pane or the embed window (`'pane'`,
 * display mode `fullscreen`). Which one is decided by mcpAppPlacement.js.
 *
 * The frame is the MCP Apps sandbox proxy on an origin of its own when it is switched on
 * (mcpAppSandbox.js, hosting/mcp-sandbox/), else the server's HTML written into `srcdoc` with no
 * `allow-same-origin`. Either way the view cannot reach the app's storage or session, its own CSP
 * (from `_meta.ui.csp`) limits what it may load, it talks to this host over postMessage
 * (mcpAppHost.js), and every server call goes through `mcpAppSecondGen`.
 *
 * Its tool data comes live from the view's document: the arguments while the model writes them,
 * then the input, then the result or a cancellation (AT-3209).
 *
 * Moves: inline, a request for fullscreen calls `onExpand({ atStart })` (`atStart`: within
 * START_PHASE_MS of the handshake, or the view declared no inline mode); unless `stayInline`, where
 * a start-phase request is answered `inline`. In the pane, a request for inline calls
 * `onShowInline()`, or without it `onClose()` and the view stays fullscreen. A move tells the view
 * `ui/resource-teardown` and waits for its answer first.
 */
export function McpAppFrame({
    view,
    language,
    onClose,
    onShowInline,
    onExpand,
    onSize,
    onLoaded,
    onDeclaredModes,
    controlRef,
    placement = 'pane',
    stayInline = false,
    frameHeight,
}) {
    const frameRef = useRef(null)
    const hostRef = useRef(null)
    const tornDown = useRef(false)
    const [resource, setResource] = useState(null)
    const [liveView, setLiveView] = useState(null)
    const [proxyReady, setProxyReady] = useState(false)
    // { message, details } of a failed load; details.reason 'server_disconnected' offers a reconnect.
    const [failure, setFailure] = useState(null)
    // Bumped after a successful reconnect, to load the view once more. Never on a timer: a server that
    // still cannot be reached stays an error the person can see, not a retry loop.
    const [loadAttempt, setLoadAttempt] = useState(0)
    // Read through refs so a new callback each render does not rebuild the host mid-session.
    const callbacks = useRef({})
    callbacks.current = { onClose, onShowInline, onExpand, onSize, onLoaded, onDeclaredModes, stayInline }
    const inline = placement === 'inline'

    useEffect(() => {
        let cancelled = false
        setResource(null)
        setFailure(null)
        loadResource(view.viewId)
            .then(result => {
                if (cancelled) return
                setResource(result)
                callbacks.current.onLoaded?.(result)
            })
            .catch(
                error =>
                    !cancelled &&
                    setFailure({
                        message: error?.message || translate('mcp_app_failed'),
                        details: error?.details || null,
                    })
            )
        return () => {
            cancelled = true
        }
    }, [view.viewId, loadAttempt])

    useEffect(() => mcpAppBackend().watchMcpAppView?.(view.viewId, setLiveView), [view.viewId])

    const toolData = useMemo(() => mcpAppToolData(liveView || resource || view), [liveView, resource, view])
    const toolDataRef = useRef(toolData)
    toolDataRef.current = toolData
    useEffect(() => hostRef.current?.update(toolData), [toolData])

    const sandboxTarget = useMemo(() => (resource ? sandboxTargetFor(resource) : null), [resource])
    const permissions = useMemo(() => grantedMcpAppPermissions(resource?.permissions), [resource])

    useEffect(() => {
        if (!resource) return undefined
        tornDown.current = false
        const displayMode = inline ? 'inline' : 'fullscreen'
        // A move: the view hears `ui/resource-teardown` first, then the frame goes.
        const moveAfterTeardown = (move, reason) =>
            setTimeout(async () => {
                if (tornDown.current) return
                await hostRef.current?.teardown(reason)
                tornDown.current = true
                move()
            }, 0)
        const decide = (mode, { sinceInitializedMs }) => {
            const atStart = sinceInitializedMs < START_PHASE_MS
            if (inline) {
                if (mode !== 'fullscreen' || !callbacks.current.onExpand) return 'inline'
                if (atStart && callbacks.current.stayInline) return 'inline'
                moveAfterTeardown(() => callbacks.current.onExpand?.({ atStart }), 'expand')
                return 'fullscreen'
            }
            if (mode !== 'inline') return 'fullscreen'
            if (callbacks.current.onShowInline) {
                moveAfterTeardown(() => callbacks.current.onShowInline?.(), 'show in chat')
                return 'inline'
            }
            // Without a place in the chat: the pane closes, and reopened the view is still fullscreen.
            callbacks.current.onClose?.()
            return 'fullscreen'
        }
        const host = createMcpAppHost({
            getFrameWindow: () => frameRef.current?.contentWindow || null,
            frameOrigin: sandboxTarget?.origin || null,
            sandboxResource: sandboxTarget
                ? {
                      html: resource.html,
                      csp: resource.csp || {},
                      permissions,
                      sandbox: sandboxTarget.viewSandbox,
                  }
                : null,
            onSandboxReady: () => setProxyReady(true),
            toolName: resource.toolName,
            toolData: toolDataRef.current,
            language,
            callTool: (name, args) => mcpAppBackend().callMcpAppTool(view.viewId, name, args),
            onSize: height => callbacks.current.onSize?.(height),
            onDisplayMode: decide,
            getDisplayMode: () => displayMode,
            getContainerDimensions: () => {
                const frame = frameRef.current
                const width = Math.round(frame?.clientWidth || 0)
                if (inline) return width ? { width, maxHeight: INLINE_MAX_HEIGHT } : { maxHeight: INLINE_MAX_HEIGHT }
                const height = Math.round(frame?.clientHeight || 0)
                return width && height ? { width, height } : undefined
            },
            onAppCapabilities: ({ availableDisplayModes }) => {
                callbacks.current.onDeclaredModes?.(availableDisplayModes)
                // Declared fullscreen but not inline: it belongs in the pane from the start.
                const modes = availableDisplayModes
                if (inline && modes && !modes.includes('inline') && modes.includes('fullscreen')) {
                    moveAfterTeardown(() => callbacks.current.onExpand?.({ atStart: true }), 'expand')
                }
            },
            onModelContext: value => setAppModelContext(view.viewId, value),
            availableDisplayModes: ['inline', 'fullscreen'],
        })
        hostRef.current = host
        if (controlRef) {
            controlRef.current = {
                // The header's Expand: the view hears the teardown, then it moves.
                teardownThen: move => moveAfterTeardown(move, 'expand'),
            }
        }
        window.addEventListener('message', host.onMessage)
        // A container that changes size (a phone turned, the pane resized) is the view's to know.
        let observer = null
        let lastSize = ''
        if (typeof ResizeObserver !== 'undefined' && frameRef.current) {
            observer = new ResizeObserver(() => {
                const frame = frameRef.current
                const size = inline ? `${frame?.clientWidth}` : `${frame?.clientWidth}x${frame?.clientHeight}`
                if (size === lastSize) return
                lastSize = size
                host.contextChanged()
            })
            observer.observe(frameRef.current)
        }
        return () => {
            observer?.disconnect()
            window.removeEventListener('message', host.onMessage)
            host.dispose()
            if (hostRef.current === host) hostRef.current = null
            clearAppModelContext(view.viewId)
        }
    }, [resource, sandboxTarget, permissions, view.viewId, language, inline, controlRef])

    // Closing without a move (the pane's X, the chat scrolled away): the view still hears the
    // teardown, before the frame leaves the page (a layout cleanup runs while it is still there).
    useLayoutEffect(
        () => () => {
            if (!tornDown.current) hostRef.current?.teardown('closed')
        },
        []
    )

    // A proxy that never reports itself ready (the site is down, or blocked) is said so, not waited for.
    useEffect(() => setProxyReady(false), [sandboxTarget])
    useEffect(() => {
        if (!sandboxTarget || proxyReady) return undefined
        const timer = setTimeout(
            () => setFailure(current => current || { message: translate('mcp_app_sandbox_unreachable') }),
            PROXY_READY_TIMEOUT_MS
        )
        return () => clearTimeout(timer)
    }, [sandboxTarget, proxyReady])

    const srcDocument = useMemo(
        () => (resource && !sandboxTarget ? buildMcpAppDocument(resource.html, resource.csp) : ''),
        [resource, sandboxTarget]
    )

    if (failure) {
        if (failure.details?.reason === 'server_disconnected') {
            return (
                <McpAppDisconnected
                    view={view}
                    details={failure.details}
                    onReconnected={() => setLoadAttempt(attempt => attempt + 1)}
                />
            )
        }
        return <Text style={styles.failed}>{failure.message}</Text>
    }
    if (!resource) return <Text style={styles.loading}>{translate('mcp_app_loading')}</Text>
    const frameStyle = inline
        ? { width: '100%', height: frameHeight || INLINE_START_HEIGHT, border: 'none', display: 'block' }
        : { width: '100%', height: '100%', flex: 1, border: 'none' }
    const title = view.appName || view.serverLabel || view.toolName
    if (sandboxTarget) {
        return (
            <iframe
                key={sandboxTarget.origin}
                ref={frameRef}
                data-testid="mcp-app-frame"
                title={title}
                src={`${sandboxTarget.origin}/`}
                sandbox={MCP_SANDBOX_PROXY_FRAME_SANDBOX}
                allow={permissions.clipboardWrite ? 'clipboard-write' : undefined}
                referrerPolicy="no-referrer"
                style={{ ...frameStyle, background: 'transparent' }}
            />
        )
    }
    return (
        <iframe
            ref={frameRef}
            data-testid="mcp-app-frame"
            title={title}
            srcDoc={srcDocument}
            sandbox={MCP_APP_FRAME_SANDBOX}
            referrerPolicy="no-referrer"
            style={{ ...frameStyle, background: 'transparent' }}
        />
    )
}

const DISCONNECTED_HINTS = {
    needs_credentials: 'mcp_app_reconnect_in_settings',
    unknown_server: 'mcp_app_reconnect_in_settings',
    not_allowed: 'mcp_app_reconnect_ask_owner',
}

/**
 * A view whose server was removed from its assistant (AT-2952). It says so in words and, where the
 * server needs no stored secret, connects it again with one click and then loads the view. Never on
 * its own: removing a server is a deliberate choice, so only the person's click undoes it.
 */
export function McpAppDisconnected({ view, details, onReconnected }) {
    const [state, setState] = useState({ busy: false, error: '' })
    const busyRef = useRef(false)
    const app = details?.appName || view.appName || details?.serverLabel || view.serverLabel || view.toolName
    const assistant = details?.assistantName || translate('mcp_app_the_assistant')

    const reconnect = () => {
        // One request per click, and none while one is running: a double click must not connect twice.
        if (busyRef.current) return
        busyRef.current = true
        setState({ busy: true, error: '' })
        mcpAppBackend()
            .reconnectMcpApp(view.viewId)
            .then(() => {
                busyRef.current = false
                setState({ busy: false, error: '' })
                onReconnected()
            })
            .catch(error => {
                busyRef.current = false
                setState({ busy: false, error: error?.message || translate('mcp_app_reconnect_failed') })
            })
    }

    return (
        <View style={styles.disconnected} data-testid="mcp-app-disconnected">
            <Text style={styles.disconnectedTitle}>{translate('mcp_app_disconnected', { app, assistant })}</Text>
            {details?.canReconnect ? (
                <TouchableOpacity
                    onPress={reconnect}
                    disabled={state.busy}
                    accessibilityRole="button"
                    style={[styles.reconnectButton, state.busy && styles.reconnectButtonBusy]}
                >
                    <Text style={styles.reconnectButtonText}>
                        {translate(state.busy ? 'mcp_app_reconnecting' : 'mcp_app_reconnect', { assistant })}
                    </Text>
                </TouchableOpacity>
            ) : (
                <Text style={styles.disconnectedHint}>
                    {translate(DISCONNECTED_HINTS[details?.reconnectBlocker] || 'mcp_app_reconnect_in_settings', {
                        app,
                        assistant,
                    })}
                </Text>
            )}
            {!!state.error && <Text style={styles.failed}>{state.error}</Text>}
        </View>
    )
}

/**
 * Outside Anna's chat the views open in the app-wide embed window instead of a pane, unless
 * assistant mode is on (a chat in the Alldone workspace): then they open in its right pane too
 * (AT-2951).
 */
function useEmbedWindow() {
    const [openView, setOpenView] = useState(getOpenMcpAppView)
    const inAssistantMode = useAnnaAppPaneState() === 'active'
    useEffect(() => subscribeMcpAppView(setOpenView), [])
    return useMemo(
        () => ({
            open: (view, options) => {
                if (!(inAssistantMode && openInAnnaAppPane(view, options))) openMcpAppView(view)
            },
            selectedViewId: openView?.viewId || null,
            embed: true,
        }),
        [openView, inAssistantMode]
    )
}

// Shown in the pane or the embed window: mounted there, so never inline at the same time.
const isHostedElsewhere = (target, viewId) => target.selectedViewId === viewId || !!target.hostedViewIds?.has(viewId)

/** The line under the answer that (re)shows the view. */
function McpAppCard({ view, target, onShow }) {
    const open = target.selectedViewId === view.viewId
    return (
        <View style={styles.card}>
            <Text style={styles.cardTitle} numberOfLines={1}>
                {view.appName || view.serverLabel || view.toolName}
            </Text>
            {open ? (
                <Text style={styles.cardState}>
                    {translate(target.embed ? 'mcp_app_open' : 'mcp_app_open_on_right')}
                </Text>
            ) : (
                <TouchableOpacity onPress={onShow} accessibilityRole="button">
                    <Text style={styles.cardAction}>{translate('mcp_app_show')}</Text>
                </TouchableOpacity>
            )}
        </View>
    )
}

/**
 * A view inline under its answer: a header with the app's name, Expand (to the pane or the embed
 * window) and Hide, and the frame, as tall as the view reports up to INLINE_MAX_HEIGHT.
 */
function McpAppInlineView({ view, target, placement }) {
    const language = useSelector(state => state.loggedUser.language)
    const [height, setHeight] = useState(INLINE_START_HEIGHT)
    const [prefersBorder, setPrefersBorder] = useState(null)
    const [canExpand, setCanExpand] = useState(true)
    const control = useRef(null)

    const expand = ({ atStart = false } = {}) => {
        if (atStart) rememberStartsFullscreen(mcpAppKey(view))
        hideMcpAppInline(view.viewId)
        if (atStart && placement.auto) target.open(view, { auto: true })
        else target.open(view)
    }
    const expandByHand = () => (control.current ? control.current.teardownThen(() => expand()) : expand())

    return (
        <View
            style={[styles.inline, prefersBorder === false && styles.inlineBare]}
            testID="mcp-app-inline"
            data-testid="mcp-app-inline"
        >
            <View style={styles.inlineHeader}>
                <Text style={styles.cardTitle} numberOfLines={1}>
                    {view.appName || view.serverLabel || view.toolName}
                </Text>
                {canExpand && (
                    <TouchableOpacity onPress={expandByHand} accessibilityRole="button" style={styles.headerButton}>
                        <Text style={styles.cardAction}>{translate('mcp_app_expand')}</Text>
                    </TouchableOpacity>
                )}
                <TouchableOpacity
                    onPress={() => hideMcpAppInline(view.viewId)}
                    accessibilityRole="button"
                    style={styles.headerButton}
                >
                    <Text style={styles.headerAction}>{translate('mcp_app_hide')}</Text>
                </TouchableOpacity>
            </View>
            <McpAppFrame
                view={view}
                language={language}
                placement="inline"
                stayInline={placement.stayInline}
                frameHeight={height}
                controlRef={control}
                onExpand={expand}
                onSize={reported => setHeight(Math.min(INLINE_MAX_HEIGHT, Math.max(40, Math.ceil(reported))))}
                onLoaded={resource => setPrefersBorder(resource?.prefersBorder ?? null)}
                onDeclaredModes={modes => setCanExpand(!modes || modes.includes('fullscreen'))}
            />
        </View>
    )
}

/**
 * Every MCP Apps view a run recorded under this assistant answer, for the person it acted for. A view
 * shows inline under the answer or in Anna's right pane (AnnaAppPaneContext), outside the assistant
 * shell in the embed window (McpAppModal); mcpAppPlacement.js holds the rule. A fresh view shows by
 * itself; an older one (scrolled back) is a card that shows it on a tap.
 */
export default function McpAppViews({ commentId }) {
    const userId = useSelector(state => state.loggedUser.uid)
    const pane = useContext(AnnaAppPaneContext)
    const embedWindow = useEmbedWindow()
    const target = pane || embedWindow
    const [allViews, setViews] = useState([])
    const views = useMemo(() => latestViewPerApp(allViews), [allViews])
    const inlineViews = useMcpAppInlineViews()
    const handled = useRef(new Set())

    useEffect(() => {
        if (!commentId || !userId) return undefined
        return mcpAppBackend().watchMcpAppViews(commentId, userId, setViews)
    }, [commentId, userId])

    // The place a view shows when nobody chose one: the pane for an app that starts fullscreen on
    // this device, else inline (it moves itself to the pane if it turns out to want that).
    const show = (view, options) => {
        if (isHostedElsewhere(target, view.viewId) || startsFullscreen(mcpAppKey(view))) {
            if (options) target.open(view, options)
            else target.open(view)
        } else showMcpAppInline(view.viewId, { auto: !!options?.auto })
    }

    // A view that arrives with the answer shows once by itself; the user can hide or move it. This
    // runs while the answer is still being written (MessageItemBody keeps it mounted then), so
    // "fresh" is measured close to the tool call that recorded the view.
    useEffect(() => {
        for (const view of views) {
            if (handled.current.has(view.viewId)) continue
            handled.current.add(view.viewId)
            if (Date.now() - (Number(view.createdAt) || 0) >= FRESH_VIEW_MS) continue
            if (inlineViews.has(view.viewId)) continue
            show(view, { auto: true })
        }
        // `show` reads the current target; the effect runs for new views only.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [views, target])

    if (views.length === 0) return null
    return (
        <View style={styles.list}>
            {views.map(view =>
                inlineViews.has(view.viewId) && !isHostedElsewhere(target, view.viewId) ? (
                    <McpAppInlineView
                        key={view.viewId}
                        view={view}
                        target={target}
                        placement={inlineViews.get(view.viewId)}
                    />
                ) : (
                    <McpAppCard key={view.viewId} view={view} target={target} onShow={() => show(view)} />
                )
            )}
        </View>
    )
}

const styles = StyleSheet.create({
    list: { marginTop: 8 },
    loading: { margin: 16, color: colors.Text03, fontSize: 13 },
    failed: { margin: 16, color: colors.UtilityRed200, fontSize: 13 },
    disconnected: { margin: 16, alignItems: 'flex-start' },
    disconnectedTitle: { color: colors.Text01, fontSize: 14, marginBottom: 12 },
    disconnectedHint: { color: colors.Text03, fontSize: 13 },
    reconnectButton: {
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: colors.Primary100,
    },
    reconnectButtonBusy: { opacity: 0.6 },
    reconnectButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
    card: {
        marginTop: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.Grey300,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    cardTitle: { flex: 1, color: colors.Text01, fontSize: 14, fontWeight: '600', marginRight: 12 },
    cardState: { color: colors.Text03, fontSize: 13 },
    cardAction: { color: colors.Primary100, fontSize: 13, fontWeight: '600' },
    inline: {
        marginTop: 8,
        width: '100%',
        maxWidth: '100%',
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: colors.Surface,
        overflow: 'hidden',
    },
    // The view asked for no border and background of the host's (`prefersBorder: false`).
    inlineBare: { borderWidth: 0, backgroundColor: 'transparent' },
    inlineHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 12,
        paddingRight: 4,
        minHeight: 36,
        borderBottomWidth: 1,
        borderBottomColor: colors.Grey300,
    },
    headerButton: { paddingHorizontal: 8, paddingVertical: 8 },
    headerAction: { color: colors.Text03, fontSize: 13 },
})
