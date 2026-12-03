/**
 * The host side of MCP Apps (SEP-1865, io.modelcontextprotocol/ui, protocol 2026-01-26) for a view
 * framed in the chat: JSON-RPC 2.0 over postMessage. The view side for alldone.team is
 * `src/mcp-apps/bridge.ts` there. Pure functions and a small state machine, so the protocol is
 * testable without a frame.
 */

import { colors } from '../../../styles/global'
import {
    COLOR_MODE_DARK,
    COLOR_MODE_LIGHT,
    getColorMode,
    resolveColor,
    subscribeColorMode,
    themed,
} from '../../../../Themes/colorMode'

export const MCP_APPS_PROTOCOL_VERSION = '2026-01-26'
// The app's own srcdoc frame, used while the sandbox proxy is off (mcpAppSandbox.js). No
// allow-same-origin: the view runs on an opaque origin and cannot touch the app's storage.
export const MCP_APP_FRAME_SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox'

const HOST_INFO = { name: 'Alldone', version: '1.0.0' }
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024

// The MCP Apps standard style variables (spec "Theming", McpUiStyleVariableKey), as
// [light, dark] pairs. A palette token is resolved for each mode: the frame cannot read the app's
// `var(--ad-…)` properties, so a token must never reach it unresolved. Danger, success and warning
// text have no token that reads on the dark surface, so their dark values are the accents, red
// lightened; each status text keeps 4.5:1 on the surface and on its own tint in both modes (pinned
// by mcpAppHost.test.js).
const STYLE_COLOR_PAIRS = {
    '--color-background-primary': [colors.Surface, colors.Surface],
    '--color-background-secondary': [colors.Grey200, colors.Grey200],
    '--color-background-tertiary': [colors.Grey300, colors.Grey300],
    '--color-background-inverse': [colors.Text01, colors.Text01],
    '--color-background-ghost': ['transparent', 'transparent'],
    '--color-background-info': [colors.UtilityBlue100, colors.UtilityBlue100],
    '--color-background-danger': [colors.UtilityRed100, colors.UtilityRed100],
    '--color-background-success': [colors.UtilityGreen100, colors.UtilityGreen100],
    '--color-background-warning': [colors.UtilityYellow100, colors.UtilityYellow100],
    '--color-background-disabled': [colors.Grey200, colors.Grey200],

    '--color-text-primary': [colors.Text01, colors.Text01],
    '--color-text-secondary': [colors.Text02, colors.Text02],
    '--color-text-tertiary': [colors.Text03, colors.Text03],
    '--color-text-inverse': [colors.Surface, colors.Surface],
    '--color-text-info': [themed.AccentText, themed.AccentText],
    '--color-text-danger': [colors.UtilityRed300, '#FF6B6B'],
    '--color-text-success': [colors.Green400, colors.UtilityGreen200],
    '--color-text-warning': [colors.Yellow400, colors.UtilityYellow200],
    '--color-text-disabled': [colors.Text04, colors.Text04],
    '--color-text-ghost': [colors.Text03, colors.Text03],

    '--color-border-primary': [colors.Grey400, colors.Grey400],
    '--color-border-secondary': [colors.Grey300, colors.Grey300],
    '--color-border-tertiary': [colors.Grey200, colors.Grey200],
    '--color-border-inverse': [colors.Text02, colors.Text02],
    '--color-border-ghost': ['transparent', 'transparent'],
    '--color-border-info': [colors.UtilityBlue150, colors.UtilityBlue150],
    '--color-border-danger': [colors.UtilityRed150, colors.UtilityRed150],
    '--color-border-success': [colors.UtilityGreen150, colors.UtilityGreen150],
    '--color-border-warning': [colors.UtilityYellow150, colors.UtilityYellow150],
    '--color-border-disabled': [colors.Grey300, colors.Grey300],

    '--color-ring-primary': [colors.Primary100, colors.Primary100],
    '--color-ring-secondary': [colors.Grey400, colors.Grey400],
    '--color-ring-inverse': [colors.Surface, colors.Surface],
    '--color-ring-info': [themed.AccentText, themed.AccentText],
    '--color-ring-danger': [colors.UtilityRed300, '#FF6B6B'],
    '--color-ring-success': [colors.Green400, colors.UtilityGreen200],
    '--color-ring-warning': [colors.Yellow400, colors.UtilityYellow200],
}

// The app's own Roboto is loaded into the app page only; the frame's CSP admits no font from it, so
// the view gets Roboto where the device has it and the system font otherwise.
const STYLE_PLAIN_VALUES = {
    '--font-sans': 'Roboto, system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif',
    '--font-mono': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    '--border-radius-xs': '2px',
    '--border-radius-sm': '4px',
    '--border-radius-md': '8px',
    '--border-radius-lg': '12px',
    '--border-radius-xl': '16px',
    '--border-radius-full': '9999px',
    '--border-width-regular': '1px',
}

/** Whether this browser (and so the frame, which runs in it) understands CSS `light-dark()`. */
export const supportsLightDark = () => {
    try {
        return typeof CSS !== 'undefined' && !!CSS.supports?.('color', 'light-dark(#000, #fff)')
    } catch (_) {
        return false
    }
}

/**
 * `hostContext.styles.variables` for the given theme. Colors are `light-dark(light, dark)` as the
 * spec recommends, so they follow the `color-scheme` the view sets from `theme` (and match the canvas
 * the browser paints behind a view that ignores the theme). A browser without `light-dark()` would
 * drop every color, so there the values are the concrete colors of `theme`.
 */
export function mcpAppStyleVariables(theme, { lightDark = supportsLightDark() } = {}) {
    const variables = {}
    Object.entries(STYLE_COLOR_PAIRS).forEach(([name, [lightValue, darkValue]]) => {
        const light = resolveColor(lightValue, COLOR_MODE_LIGHT)
        const dark = resolveColor(darkValue, COLOR_MODE_DARK)
        if (light === dark) variables[name] = light
        else if (lightDark) variables[name] = `light-dark(${light}, ${dark})`
        else variables[name] = theme === COLOR_MODE_DARK ? dark : light
    })
    return { ...variables, ...STYLE_PLAIN_VALUES }
}

const normalizeTheme = theme => (theme === COLOR_MODE_DARK ? COLOR_MODE_DARK : COLOR_MODE_LIGHT)

// A domain from the resource's CSP: an https origin or wildcard host (wss too where a connection
// may go), nothing that could close the directive or add a keyword. The sandbox proxy
// (hosting/mcp-sandbox/public/proxy.js) builds the same policy; mcpAppSandbox.test.js keeps the two
// in step.
const SOURCE_PATTERN = /^(https|wss):\/\/(\*\.)?[a-z0-9.-]+(:\d+)?$/i
const sources = (list, schemes = ['https']) =>
    Array.isArray(list)
        ? list.filter(
              value =>
                  typeof value === 'string' &&
                  SOURCE_PATTERN.test(value) &&
                  schemes.includes(value.split(':')[0].toLowerCase())
          )
        : []

/** `_meta.ui.csp` as this host approves it: only the domains it would put into the policy. */
export function approvedMcpAppCsp(csp) {
    return {
        connectDomains: sources(csp?.connectDomains, ['https', 'wss']),
        resourceDomains: sources(csp?.resourceDomains),
        frameDomains: sources(csp?.frameDomains),
        baseUriDomains: sources(csp?.baseUriDomains),
    }
}

/**
 * The Content-Security-Policy the view runs under, from `_meta.ui.csp` (spec "Sandbox proxy" 5: the
 * declared domains, `frame-src 'none'` and `base-uri 'self'` unless declared, `object-src 'none'`).
 * The page that frames it adds its own policy on top (the app's, or the sandbox proxy's envelope).
 */
export function buildMcpAppCsp(csp) {
    const { connectDomains, resourceDomains, frameDomains, baseUriDomains } = approvedMcpAppCsp(csp)
    const join = (base, extra) => [...base, ...extra].join(' ')
    return [
        "default-src 'none'",
        `script-src ${join(["'unsafe-inline'"], resourceDomains)}`,
        `style-src ${join(["'unsafe-inline'"], resourceDomains)}`,
        `img-src ${join(['data:', 'blob:'], resourceDomains)}`,
        `font-src ${join(['data:'], resourceDomains)}`,
        `media-src ${join(['data:', 'blob:'], resourceDomains)}`,
        `connect-src ${connectDomains.length ? connectDomains.join(' ') : "'none'"}`,
        `frame-src ${frameDomains.length ? frameDomains.join(' ') : "'none'"}`,
        "object-src 'none'",
        `base-uri ${baseUriDomains.length ? baseUriDomains.join(' ') : "'self'"}`,
        "form-action 'none'",
    ].join('; ')
}

/** The view's HTML with its CSP as the first thing in <head>. */
export function buildMcpAppDocument(html, csp) {
    const meta = `<meta http-equiv="Content-Security-Policy" content="${buildMcpAppCsp(csp).replace(/"/g, '&quot;')}">`
    const text = String(html || '')
    if (/<head[^>]*>/i.test(text)) return text.replace(/<head[^>]*>/i, match => `${match}${meta}`)
    if (/<html[^>]*>/i.test(text)) return text.replace(/<html[^>]*>/i, match => `${match}<head>${meta}</head>`)
    return `<!doctype html><html><head>${meta}</head><body>${text}</body></html>`
}

const isHttpUrl = value => {
    try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:'
    } catch (_) {
        return false
    }
}

function downloadResource(contents) {
    const resource = Array.isArray(contents) ? contents[0]?.resource : null
    if (!resource || typeof resource.blob !== 'string') return false
    const binary = atob(resource.blob)
    if (binary.length > MAX_DOWNLOAD_BYTES) return false
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: resource.mimeType || 'application/octet-stream' }))
    const link = document.createElement('a')
    link.href = url
    link.download = decodeURIComponent(
        String(resource.uri || 'download')
            .split('/')
            .pop() || 'download'
    )
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
    return true
}

const DISPLAY_MODES = ['inline', 'fullscreen', 'pip']
const readModes = value => (Array.isArray(value) ? DISPLAY_MODES.filter(mode => value.includes(mode)) : null)
// What the host grants of `_meta.ui.permissions`: writing to the clipboard only. Camera, microphone
// and location would need the person's consent per app, which this host does not ask for yet.
const GRANTED_PERMISSIONS = ['clipboardWrite']
export const grantedMcpAppPermissions = permissions =>
    Object.fromEntries(GRANTED_PERMISSIONS.filter(name => permissions?.[name]).map(name => [name, {}]))

const TEARDOWN_TIMEOUT_MS = 1000
const freshDelivery = () => ({ partialKey: null, input: false, result: false, cancelled: false })

/**
 * The tool data a view is shown, from its document (functions/MCP/mcpAppViews.js): the arguments
 * while the model writes them (`status: 'streaming'`), the complete arguments (`running`), the
 * result (no status) or a cancellation. A view recorded before AT-3209 has no status and is complete.
 */
export const mcpAppToolData = view => ({
    status: typeof view?.status === 'string' ? view.status : null,
    partialArguments:
        view?.partialArguments && typeof view.partialArguments === 'object' ? view.partialArguments : null,
    toolArguments: view?.toolArguments && typeof view.toolArguments === 'object' ? view.toolArguments : null,
    toolResult: view?.toolResult || null,
    cancelReason: typeof view?.cancelReason === 'string' ? view.cancelReason : null,
})

/**
 * One view's host. `onMessage` takes window message events and answers only the view's own frame:
 * the frame's window and, with `frameOrigin` (the sandbox proxy, mcpAppSandbox.js), only messages
 * from that origin; the host's own messages then go to that origin only. Without `frameOrigin` the
 * frame is the srcdoc frame on an opaque origin, which no target but '*' reaches.
 *
 * With `sandboxResource` the frame is the sandbox proxy: when it reports
 * `ui/notifications/sandbox-proxy-ready` it is handed the view's HTML (`sandbox-resource-ready`).
 *
 * Nothing reaches the view before it reports `ui/notifications/initialized` (spec). Then it gets its
 * tool data (`update`): `tool-input-partial` while the model writes the arguments, `tool-input` once,
 * `tool-result` once, or `tool-cancelled`. The theme is the app's resolved light/dark mode; a change
 * after the handshake is sent as `ui/notifications/host-context-changed`.
 *
 * `onDisplayMode(mode, { sinceInitializedMs })` decides a `ui/request-display-mode` and returns the
 * resulting mode; a mode the view did not declare in `appCapabilities.availableDisplayModes` is never
 * granted. `onAppCapabilities` gets what the view declared in `ui/initialize`.
 */
export function createMcpAppHost({
    getFrameWindow,
    frameOrigin = null,
    sandboxResource = null,
    onSandboxReady = () => {},
    toolName,
    toolArguments,
    toolResult,
    toolData,
    language,
    callTool,
    onSize,
    onDisplayMode,
    getDisplayMode,
    getContainerDimensions = () => undefined,
    onAppCapabilities = () => {},
    onModelContext = () => {},
    availableDisplayModes = ['inline', 'fullscreen'],
    openUrl = url => window.open(url, '_blank', 'noopener,noreferrer'),
    download = downloadResource,
    getTheme = getColorMode,
    subscribeTheme = subscribeColorMode,
    lightDark = supportsLightDark(),
    now = () => Date.now(),
}) {
    let disposed = false
    // The theme the view was last told, once the handshake has told it one.
    let sentTheme = null
    let initializedAt = null
    let declaredModes = null
    let data = toolData || mcpAppToolData({ toolArguments: toolArguments || {}, toolResult })
    let delivered = freshDelivery()
    let nextRequestId = 1
    const pending = new Map()

    const targetOrigin = frameOrigin || '*'
    const send = message => {
        const frame = getFrameWindow()
        if (frame && !disposed) frame.postMessage({ jsonrpc: '2.0', ...message }, targetOrigin)
    }
    const respond = (id, result) => send({ id, result })
    const fail = (id, code, message) => send({ id, error: { code, message } })
    const notify = (method, params) => {
        if (initializedAt !== null) send({ method, params })
    }

    const themeContext = theme => ({ theme, styles: { variables: mcpAppStyleVariables(theme, { lightDark }) } })
    const containerDimensions = () => {
        const dimensions = getContainerDimensions()
        return dimensions && typeof dimensions === 'object' ? { containerDimensions: dimensions } : {}
    }

    const hostContext = () => ({
        toolInfo: { tool: { name: toolName } },
        ...themeContext(normalizeTheme(getTheme())),
        displayMode: getDisplayMode(),
        availableDisplayModes,
        ...containerDimensions(),
        locale: ['de', 'es'].includes(String(language || '').split(/[-_]/)[0])
            ? String(language).split(/[-_]/)[0]
            : 'en',
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        platform: 'web',
    })

    // The tool data the view has not been told yet, in the order the spec requires.
    function deliverToolData() {
        if (initializedAt === null || disposed) return
        const { status, partialArguments, cancelReason } = data
        const argumentsComplete = status !== 'streaming' && !(status === 'cancelled' && !data.toolArguments)
        if (!delivered.input && status === 'streaming' && partialArguments) {
            const key = JSON.stringify(partialArguments)
            if (key !== delivered.partialKey) {
                delivered.partialKey = key
                notify('ui/notifications/tool-input-partial', { arguments: partialArguments })
            }
        }
        if (!delivered.input && argumentsComplete) {
            delivered.input = true
            notify('ui/notifications/tool-input', { arguments: data.toolArguments || {} })
        }
        if (delivered.input && !delivered.result && !delivered.cancelled && !status && data.toolResult) {
            delivered.result = true
            notify('ui/notifications/tool-result', data.toolResult)
        }
        if (status === 'cancelled' && !delivered.result && !delivered.cancelled) {
            delivered.cancelled = true
            notify('ui/notifications/tool-cancelled', { reason: cancelReason || '' })
        }
    }

    // Before the handshake there is nobody to tell: `ui/initialize` reads the theme when it is asked.
    const unsubscribeTheme = subscribeTheme(() => {
        const theme = normalizeTheme(getTheme())
        if (disposed || initializedAt === null || theme === sentTheme) return
        sentTheme = theme
        notify('ui/notifications/host-context-changed', themeContext(theme))
    })

    async function handleRequest(id, method, params) {
        switch (method) {
            case 'ui/initialize': {
                declaredModes = readModes(params?.appCapabilities?.availableDisplayModes)
                onAppCapabilities({ availableDisplayModes: declaredModes })
                const context = hostContext()
                sentTheme = context.theme
                return respond(id, {
                    protocolVersion: MCP_APPS_PROTOCOL_VERSION,
                    hostInfo: HOST_INFO,
                    hostCapabilities: {
                        openLinks: {},
                        serverTools: {},
                        downloadFile: {},
                        updateModelContext: {},
                        ...(sandboxResource
                            ? {
                                  sandbox: {
                                      permissions: sandboxResource.permissions || {},
                                      csp: approvedMcpAppCsp(sandboxResource.csp),
                                  },
                              }
                            : {}),
                    },
                    hostContext: context,
                })
            }
            case 'tools/call':
                try {
                    const name = typeof params?.name === 'string' ? params.name : ''
                    return respond(id, await callTool(name, params?.arguments || {}))
                } catch (error) {
                    return fail(id, -32000, error?.message || 'The tool call failed.')
                }
            case 'ui/open-link':
                if (!isHttpUrl(params?.url)) return respond(id, { isError: true })
                openUrl(params.url)
                return respond(id, {})
            case 'ui/request-display-mode': {
                const current = getDisplayMode()
                const mode = params?.mode
                const allowed = availableDisplayModes.includes(mode) && (!declaredModes || declaredModes.includes(mode))
                if (!allowed || mode === current) return respond(id, { mode: current })
                const sinceInitializedMs = initializedAt === null ? 0 : now() - initializedAt
                const result = await onDisplayMode(mode, { sinceInitializedMs })
                return respond(id, { mode: DISPLAY_MODES.includes(result) ? result : current })
            }
            case 'ui/update-model-context':
                // AT-2955: the app's own description of what it shows. Handed to the host, which keeps
                // it as untrusted, app-reported reference data for the assistant's next turn. Each
                // update replaces the previous one; an empty one clears it.
                onModelContext({
                    content: Array.isArray(params?.content) ? params.content : undefined,
                    structuredContent:
                        params?.structuredContent && typeof params.structuredContent === 'object'
                            ? params.structuredContent
                            : undefined,
                })
                return respond(id, {})
            case 'ui/download-file':
                return respond(id, download(params?.contents) ? {} : { isError: true })
            case 'ping':
                return respond(id, {})
            default:
                return fail(id, -32601, `Method not found: ${method}`)
        }
    }

    function onMessage(event) {
        const frame = getFrameWindow()
        if (disposed || !frame || event.source !== frame) return
        if (frameOrigin && event.origin !== frameOrigin) return
        const message = event.data
        if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') return
        if (typeof message.method !== 'string') {
            // A response to the host's own request (`ui/resource-teardown`).
            pending.get(message.id)?.()
            return
        }
        if (message.method === 'ui/notifications/sandbox-proxy-ready') {
            if (!sandboxResource) return
            // A (re)loaded proxy holds a new view: it is told everything again after its handshake.
            initializedAt = null
            delivered = freshDelivery()
            send({ method: 'ui/notifications/sandbox-resource-ready', params: sandboxResource })
            onSandboxReady()
            return
        }
        if (message.method.startsWith('ui/notifications/sandbox-')) return
        if (message.id !== undefined) return void handleRequest(message.id, message.method, message.params || {})
        if (message.method === 'ui/notifications/initialized') {
            if (initializedAt !== null) return
            initializedAt = now()
            deliverToolData()
            // A theme change between `ui/initialize` and now.
            const theme = normalizeTheme(getTheme())
            if (sentTheme !== null && theme !== sentTheme) {
                sentTheme = theme
                notify('ui/notifications/host-context-changed', themeContext(theme))
            }
        } else if (message.method === 'ui/notifications/size-changed') {
            const height = Number(message.params?.height)
            if (Number.isFinite(height) && height > 0) onSize(height)
        }
    }

    return {
        onMessage,
        /** New tool data from the view's document; the view hears what it has not heard yet. */
        update(nextData) {
            if (nextData) data = nextData
            deliverToolData()
        },
        /** The view now shows in another mode or another container size. */
        contextChanged() {
            notify('ui/notifications/host-context-changed', {
                displayMode: getDisplayMode(),
                availableDisplayModes,
                ...containerDimensions(),
            })
        },
        /** What the view declared it supports (`ui/initialize`), or null while it has not said. */
        getDeclaredModes: () => declaredModes,
        /**
         * Tells the view it is about to go (spec: before every teardown) and waits for its answer, at
         * most `timeoutMs`. A view that never finished its handshake is not asked.
         */
        teardown(reason = '', timeoutMs = TEARDOWN_TIMEOUT_MS) {
            if (disposed || initializedAt === null) return Promise.resolve()
            const id = `alldone-teardown-${nextRequestId++}`
            return new Promise(resolve => {
                let timer = null
                const settle = () => {
                    clearTimeout(timer)
                    pending.delete(id)
                    resolve()
                }
                timer = setTimeout(settle, timeoutMs)
                pending.set(id, settle)
                send({ id, method: 'ui/resource-teardown', params: { reason } })
            })
        },
        dispose: () => {
            disposed = true
            pending.forEach(settle => settle())
            unsubscribeTheme?.()
        },
    }
}
