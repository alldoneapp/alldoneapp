/**
 * Where an MCP Apps view runs (AT-3209): in the app's own srcdoc frame, or in the MCP Apps
 * sandbox proxy on an origin that is never the app's (SEP-1865 "Sandbox proxy";
 * hosting/mcp-sandbox/). Pure configuration and checks, no I/O.
 *
 * Two proxy modes:
 * - shared: one origin for all servers (`sharedOrigin`, a Firebase Hosting site on web.app). The view
 *   runs in the proxy's nested frame on an opaque origin: no storage, nothing shared between servers.
 * - per server: `perServerOrigin` is a template like `https://{hash}.example-sandbox.app`, where
 *   `{hash}` is the server's label (the first 32 hex characters of the SHA-256 of its URL's origin,
 *   functions/MCP/mcpAppViews.js#mcpSandboxOriginHash). The view then runs on that origin with its
 *   own storage, apart from every other server. A server's `_meta.ui.domain` is honoured only when it
 *   names exactly that host: a server cannot pick another server's origin, or any other.
 *
 * Both deployments use the shared origin since 3 Dec 2026 (hosting/mcp-sandbox/README.md). Outside
 * production a browser can set the proxy for itself: `localStorage['alldone.mcpSandbox'] =
 * '{"enabled":true,"sharedOrigin":"https://…"}'`.
 */

// `appOrigins` are the app's own origins in that deployment, exactly the `frame-ancestors` of its
// proxy site (hosting/mcp-sandbox/firebase.json; mcpAppSandbox.test.js pins that they agree). The
// app uses the proxy only on one of them: anywhere else the site would refuse to load, so the view
// keeps the app's own srcdoc frame there instead of failing. That covers the iOS shell
// (`capacitor://localhost`, whose WKWebView has not been tried with the proxy) and any app domain added
// later without its sandbox entry. The domains are the hosting sites' custom domains (Firebase Hosting
// API, 3 Dec 2026): my. and anna.alldone.app for production, mystaging.alldone.app for staging; the
// local app runs as alldonestaging, over HTTPS (`npm run dev`) or plain HTTP (in-app browser).
export const MCP_SANDBOX_SETTINGS = {
    // On since 2026-12-03, when both sites served the proxy (hosting/mcp-sandbox/README.md).
    alldonealeph: {
        enabled: true,
        sharedOrigin: 'https://alldone-mcp-sandbox.web.app',
        perServerOrigin: null,
        appOrigins: [
            'https://my.alldone.app',
            'https://anna.alldone.app',
            'https://alldonealeph.web.app',
            'https://alldonealeph.firebaseapp.com',
        ],
    },
    alldonestaging: {
        enabled: true,
        sharedOrigin: 'https://alldonestaging-mcp-sandbox.web.app',
        perServerOrigin: null,
        appOrigins: [
            'https://alldonestaging.web.app',
            'https://alldonestaging.firebaseapp.com',
            'https://mystaging.alldone.app',
            'https://localhost:19006',
            'http://localhost:19006',
        ],
    },
}
const PRODUCTION_PROJECT_ID = 'alldonealeph'
export const MCP_SANDBOX_OVERRIDE_KEY = 'alldone.mcpSandbox'

// The proxy frame itself: scripts and its own origin (spec), and what the view inside may need
// (forms, links that open a tab). A nested frame never gets more than its parent frame has.
export const MCP_SANDBOX_PROXY_FRAME_SANDBOX =
    'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox'
// The view inside the proxy; the proxy adds `allow-same-origin` itself, and only on a server's own
// origin (hosting/mcp-sandbox/public/proxy.js#innerSandbox).
export const MCP_SANDBOX_VIEW_SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox'
export const MCP_SANDBOX_VIEW_SANDBOX_OWN_ORIGIN = `${MCP_SANDBOX_VIEW_SANDBOX} allow-same-origin`

// The app's own registrable domain: a sandbox under it would share the app's cookies (cookie tossing).
const APP_DOMAINS = ['alldone.app']
const SERVER_LABEL = /^[a-f0-9]{32}$/

const isLocalHost = hostname => hostname === 'localhost' || hostname.endsWith('.localhost')

/**
 * An origin the proxy may run on: https (http only on localhost, for the browser test and local
 * development outside production), with no path, never the app's own host or domain.
 */
export function isAcceptableSandboxOrigin(value, { appHostname = '', production = true } = {}) {
    let url
    try {
        url = new URL(value)
    } catch (_) {
        return false
    }
    if (url.origin !== value) return false
    const { hostname, protocol } = url
    if (protocol !== 'https:' && !(protocol === 'http:' && !production && isLocalHost(hostname))) return false
    if (appHostname && hostname === appHostname) return false
    return !APP_DOMAINS.some(domain => hostname === domain || hostname.endsWith(`.${domain}`))
}

const readOverride = storage => {
    try {
        const value = JSON.parse(storage?.getItem(MCP_SANDBOX_OVERRIDE_KEY) || 'null')
        return value && typeof value === 'object' ? value : null
    } catch (_) {
        return null
    }
}

/**
 * The sandbox settings of this deployment, from the Firebase project id; outside production a
 * browser's own override wins. Unknown projects (the emulator) have the proxy off.
 */
export function resolveMcpSandboxConfig({ projectId, storage = defaultStorage() } = {}) {
    const base = MCP_SANDBOX_SETTINGS[projectId] || { enabled: false, sharedOrigin: null, perServerOrigin: null }
    if (projectId === PRODUCTION_PROJECT_ID) return { ...base, production: true }
    const override = readOverride(storage)
    if (!override) return { ...base, production: false }
    // A browser's own override (tests, local setups) is not held to the site's `appOrigins`.
    return {
        enabled: override.enabled === true,
        sharedOrigin: typeof override.sharedOrigin === 'string' ? override.sharedOrigin : base.sharedOrigin,
        perServerOrigin: typeof override.perServerOrigin === 'string' ? override.perServerOrigin : base.perServerOrigin,
        production: false,
    }
}

function defaultStorage() {
    try {
        return typeof window !== 'undefined' ? window.localStorage : null
    } catch (_) {
        return null
    }
}

/**
 * Where this view runs: `{ origin, perServer, viewSandbox }` for the proxy, or null for the app's own
 * srcdoc frame (proxy off, the app on an origin its site does not admit, or settings unusable).
 * `resourceSandbox` is the resource answer's `sandbox` (`{ originHash, requestedDomain }`).
 */
export function mcpSandboxTarget(
    config,
    resourceSandbox,
    { appHostname = currentHostname(), appOrigin = currentOrigin() } = {}
) {
    if (!config?.enabled) return null
    if (Array.isArray(config.appOrigins) && !config.appOrigins.includes(appOrigin)) return null
    const production = config.production !== false
    const label = resourceSandbox?.originHash
    if (config.perServerOrigin && SERVER_LABEL.test(String(label || ''))) {
        const origin = String(config.perServerOrigin).replace('{hash}', label)
        if (isAcceptableSandboxOrigin(origin, { appHostname, production })) {
            return { origin, perServer: true, viewSandbox: MCP_SANDBOX_VIEW_SANDBOX_OWN_ORIGIN }
        }
    }
    if (config.sharedOrigin && isAcceptableSandboxOrigin(config.sharedOrigin, { appHostname, production })) {
        return { origin: config.sharedOrigin, perServer: false, viewSandbox: MCP_SANDBOX_VIEW_SANDBOX }
    }
    return null
}

/**
 * Whether a server's `_meta.ui.domain` was honoured: only its own per-server host is. Anything else
 * is ignored (the view still runs, on the origin this host chose); the answer is for logs and tests.
 */
export function requestedDomainHonoured(target, requestedDomain) {
    if (!target?.perServer || !requestedDomain) return false
    try {
        return new URL(target.origin).hostname === String(requestedDomain).toLowerCase()
    } catch (_) {
        return false
    }
}

function currentOrigin() {
    try {
        return typeof window !== 'undefined' ? window.location.origin : ''
    } catch (_) {
        return ''
    }
}

function currentHostname() {
    try {
        return typeof window !== 'undefined' ? window.location.hostname : ''
    } catch (_) {
        return ''
    }
}
