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
// No allow-same-origin: the view runs on an opaque origin and cannot touch the app's storage.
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

// A domain from the resource's CSP: an https origin or wildcard host, nothing that could close the
// directive or add a keyword.
const isSafeSource = value => typeof value === 'string' && /^https:\/\/(\*\.)?[a-z0-9.-]+(:\d+)?$/i.test(value)
const sources = list => (Array.isArray(list) ? list.filter(isSafeSource) : [])

/** The Content-Security-Policy the view runs under, from `_meta.ui.csp` (the parent page's applies too). */
export function buildMcpAppCsp(csp) {
    const resource = sources(csp?.resourceDomains)
    const connect = sources(csp?.connectDomains)
    const frames = sources(csp?.frameDomains)
    const join = (base, extra) => [...base, ...extra].join(' ')
    return [
        "default-src 'none'",
        `script-src ${join(["'unsafe-inline'"], resource)}`,
        `style-src ${join(["'unsafe-inline'"], resource)}`,
        `img-src ${join(['data:', 'blob:'], resource)}`,
        `font-src ${join(['data:'], resource)}`,
        `media-src ${join(['data:', 'blob:'], resource)}`,
        `connect-src ${connect.length ? connect.join(' ') : "'none'"}`,
        `frame-src ${frames.length ? frames.join(' ') : "'none'"}`,
        "base-uri 'none'",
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

/**
 * One view's host. `onMessage` takes window message events and answers only the view's own frame.
 * The tool input and result the view was opened with are sent once it reports itself initialized.
 * The theme is the app's resolved light/dark mode (Auto follows the device); when it changes after
 * the handshake the view gets `ui/notifications/host-context-changed` with the new theme and styles.
 */
export function createMcpAppHost({
    getFrameWindow,
    toolName,
    toolArguments,
    toolResult,
    language,
    callTool,
    onSize,
    onDisplayMode,
    getDisplayMode,
    onModelContext = () => {},
    availableDisplayModes = ['inline', 'fullscreen'],
    openUrl = url => window.open(url, '_blank', 'noopener,noreferrer'),
    download = downloadResource,
    getTheme = getColorMode,
    subscribeTheme = subscribeColorMode,
    lightDark = supportsLightDark(),
}) {
    let disposed = false
    // The theme the view was last told, once the handshake has told it one.
    let sentTheme = null
    const send = message => {
        const frame = getFrameWindow()
        // The frame is on an opaque origin, so '*' is the only target that reaches it; what is sent
        // is the view's own tool data, which it already has the right to see.
        if (frame && !disposed) frame.postMessage({ jsonrpc: '2.0', ...message }, '*')
    }
    const respond = (id, result) => send({ id, result })
    const fail = (id, code, message) => send({ id, error: { code, message } })

    const themeContext = theme => ({ theme, styles: { variables: mcpAppStyleVariables(theme, { lightDark }) } })

    const hostContext = () => ({
        toolInfo: { tool: { name: toolName } },
        ...themeContext(normalizeTheme(getTheme())),
        displayMode: getDisplayMode(),
        availableDisplayModes,
        locale: ['de', 'es'].includes(String(language || '').split(/[-_]/)[0])
            ? String(language).split(/[-_]/)[0]
            : 'en',
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        platform: 'web',
    })

    // Before the handshake there is nobody to tell: `ui/initialize` reads the theme when it is asked.
    const unsubscribeTheme = subscribeTheme(() => {
        const theme = normalizeTheme(getTheme())
        if (disposed || sentTheme === null || theme === sentTheme) return
        sentTheme = theme
        send({ method: 'ui/notifications/host-context-changed', params: themeContext(theme) })
    })

    async function handleRequest(id, method, params) {
        switch (method) {
            case 'ui/initialize': {
                const context = hostContext()
                sentTheme = context.theme
                return respond(id, {
                    protocolVersion: MCP_APPS_PROTOCOL_VERSION,
                    hostInfo: HOST_INFO,
                    hostCapabilities: { openLinks: {}, serverTools: {}, downloadFile: {}, updateModelContext: {} },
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
            case 'ui/request-display-mode':
                return respond(id, { mode: onDisplayMode(params?.mode === 'fullscreen' ? 'fullscreen' : 'inline') })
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
        const message = event.data
        if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string')
            return
        if (message.id !== undefined) return void handleRequest(message.id, message.method, message.params || {})
        if (message.method === 'ui/notifications/initialized') {
            send({ method: 'ui/notifications/tool-input', params: { arguments: toolArguments || {} } })
            if (toolResult) send({ method: 'ui/notifications/tool-result', params: toolResult })
        } else if (message.method === 'ui/notifications/size-changed') {
            const height = Number(message.params?.height)
            if (Number.isFinite(height) && height > 0) onSize(height)
        }
    }

    return {
        onMessage,
        dispose: () => {
            disposed = true
            unsubscribeTheme?.()
        },
    }
}
