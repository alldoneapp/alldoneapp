/**
 * The MCP Apps sandbox proxy (SEP-1865 2026-01-26, "Sandbox proxy"; AT-3209).
 *
 * This page is framed by the Alldone app on an origin of its own (never the app's) and holds one MCP
 * Apps view in a nested frame. It does three things and nothing else:
 *
 * 1. It tells the app `ui/notifications/sandbox-proxy-ready`, and takes the view's raw HTML from the
 *    app's `ui/notifications/sandbox-resource-ready` (once per page load).
 * 2. It renders that HTML in a nested `srcdoc` frame under the view's own CSP (built here from the
 *    resource's `_meta.ui.csp`, exactly as the app builds it for its own frame: mcpAppHost.js), with
 *    the inner sandbox flags this page allows. `allow-same-origin` is granted only on a server's own
 *    origin (`{32 hex}.{sandbox domain}`): there the view keeps storage that belongs to its server
 *    alone. On a shared origin the view runs on an opaque origin and has no storage at all, so no two
 *    servers ever share any.
 * 3. It relays JSON-RPC messages between the app and the view, in both directions, except the
 *    reserved `ui/notifications/sandbox-*` methods. It accepts the app's messages only from its parent
 *    window (which the `frame-ancestors` header limits to the app's origins), and the view's only from
 *    the nested frame's window. Every other window (another view, a popup, a sibling frame) is ignored.
 *
 * It creates no requests of its own and holds no token: every server call the view makes goes from
 * the app through `mcpAppSecondGen`, as before.
 *
 * Plain ES5 without modules, so the static site needs no build. Jest loads the same file through
 * `module.exports` (components/ChatsView/ChatDV/EditorView/mcpAppSandbox.test.js).
 */
;(function (root) {
    'use strict'

    var SANDBOX_METHOD_PREFIX = 'ui/notifications/sandbox-'
    var INNER_FLAGS = ['allow-scripts', 'allow-forms', 'allow-popups', 'allow-popups-to-escape-sandbox']
    // A server's own origin: its label is the first 32 hex characters of the SHA-256 of the server
    // URL's origin (functions/MCP/mcpAppViews.js#mcpSandboxOriginHash).
    var SERVER_ORIGIN_HOST = /^[a-f0-9]{32}\./
    var PERMISSION_FEATURES = {
        camera: 'camera',
        microphone: 'microphone',
        geolocation: 'geolocation',
        clipboardWrite: 'clipboard-write',
    }
    var SOURCE_PATTERN = /^(https|wss):\/\/(\*\.)?[a-z0-9.-]+(:\d+)?$/i

    function sources(list, schemes) {
        if (!Array.isArray(list)) return []
        var allowed = schemes || ['https']
        return list.filter(function (value) {
            return (
                typeof value === 'string' &&
                SOURCE_PATTERN.test(value) &&
                allowed.indexOf(value.split(':')[0].toLowerCase()) >= 0
            )
        })
    }

    /** The view's CSP; the same policy as buildMcpAppCsp in the app's mcpAppHost.js. */
    function buildViewCsp(csp) {
        var connect = sources(csp && csp.connectDomains, ['https', 'wss'])
        var resource = sources(csp && csp.resourceDomains)
        var frames = sources(csp && csp.frameDomains)
        var base = sources(csp && csp.baseUriDomains)
        var join = function (first, extra) {
            return first.concat(extra).join(' ')
        }
        return [
            "default-src 'none'",
            'script-src ' + join(["'unsafe-inline'"], resource),
            'style-src ' + join(["'unsafe-inline'"], resource),
            'img-src ' + join(['data:', 'blob:'], resource),
            'font-src ' + join(['data:'], resource),
            'media-src ' + join(['data:', 'blob:'], resource),
            'connect-src ' + (connect.length ? connect.join(' ') : "'none'"),
            'frame-src ' + (frames.length ? frames.join(' ') : "'none'"),
            "object-src 'none'",
            'base-uri ' + (base.length ? base.join(' ') : "'self'"),
            "form-action 'none'",
        ].join('; ')
    }

    /** The view's HTML with its CSP as the first thing in <head>; the same as buildMcpAppDocument. */
    function buildViewDocument(html, csp) {
        var meta =
            '<meta http-equiv="Content-Security-Policy" content="' + buildViewCsp(csp).replace(/"/g, '&quot;') + '">'
        var text = String(html || '')
        if (/<head[^>]*>/i.test(text)) {
            return text.replace(/<head[^>]*>/i, function (match) {
                return match + meta
            })
        }
        if (/<html[^>]*>/i.test(text)) {
            return text.replace(/<html[^>]*>/i, function (match) {
                return match + '<head>' + meta + '</head>'
            })
        }
        return '<!doctype html><html><head>' + meta + '</head><body>' + text + '</body></html>'
    }

    /**
     * The inner frame's sandbox: the flags the app asked for that this page allows, always with
     * scripts, and `allow-same-origin` only on a server's own origin.
     */
    function innerSandbox(requested, hostname) {
        var allowed = INNER_FLAGS.slice()
        if (SERVER_ORIGIN_HOST.test(String(hostname || ''))) allowed.push('allow-same-origin')
        var asked = typeof requested === 'string' ? requested.split(/\s+/) : INNER_FLAGS
        var flags = asked.filter(function (flag, index) {
            return allowed.indexOf(flag) >= 0 && asked.indexOf(flag) === index
        })
        if (flags.indexOf('allow-scripts') < 0) flags.unshift('allow-scripts')
        return flags.join(' ')
    }

    /** The inner frame's `allow` attribute (Permission Policy) for the permissions the app granted. */
    function allowAttribute(permissions) {
        if (!permissions || typeof permissions !== 'object') return ''
        return Object.keys(PERMISSION_FEATURES)
            .filter(function (name) {
                return !!permissions[name]
            })
            .map(function (name) {
                return PERMISSION_FEATURES[name]
            })
            .join('; ')
    }

    var isRelayable = function (data) {
        return (
            !!data &&
            typeof data === 'object' &&
            data.jsonrpc === '2.0' &&
            !(typeof data.method === 'string' && data.method.indexOf(SANDBOX_METHOD_PREFIX) === 0)
        )
    }

    /** Runs the proxy in `win`, framed by the app. */
    function start(win) {
        var doc = win.document
        var parent = win.parent
        if (!parent || parent === win) {
            doc.body.textContent = 'This page shows apps inside Alldone and does nothing on its own.'
            return
        }
        // The app's origin, from its `sandbox-resource-ready`; every later message to the app goes there.
        var hostOrigin = null
        var inner = null

        var ancestorOrigin = function () {
            var origins = win.location.ancestorOrigins
            return origins && origins.length ? origins[0] : '*'
        }

        function load(params) {
            inner = doc.createElement('iframe')
            inner.setAttribute('sandbox', innerSandbox(params.sandbox, win.location.hostname))
            var allow = allowAttribute(params.permissions)
            if (allow) inner.setAttribute('allow', allow)
            inner.setAttribute('referrerpolicy', 'no-referrer')
            inner.setAttribute('title', 'App')
            inner.srcdoc = buildViewDocument(params.html, params.csp)
            doc.body.appendChild(inner)
        }

        win.addEventListener('message', function (event) {
            var data = event.data
            if (event.source === parent) {
                if (!data || typeof data !== 'object' || data.jsonrpc !== '2.0') return
                if (hostOrigin !== null && event.origin !== hostOrigin) return
                if (data.method === 'ui/notifications/sandbox-resource-ready') {
                    // One view per page load: a second resource never replaces the first.
                    if (inner) return
                    hostOrigin = event.origin
                    load(data.params || {})
                    return
                }
                if (!inner || !isRelayable(data)) return
                // The inner frame is opaque (or this page's own origin): '*' is the only target that
                // reaches an opaque frame, and what goes there is the view's own data.
                inner.contentWindow.postMessage(data, '*')
                return
            }
            if (inner && event.source === inner.contentWindow) {
                if (!isRelayable(data) || hostOrigin === null) return
                parent.postMessage(data, hostOrigin)
            }
            // Anything else (another view, a popup, a sibling or nested frame) is not part of this view.
        })

        parent.postMessage(
            { jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} },
            ancestorOrigin()
        )
    }

    var api = {
        buildViewCsp: buildViewCsp,
        buildViewDocument: buildViewDocument,
        innerSandbox: innerSandbox,
        allowAttribute: allowAttribute,
        start: start,
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = api
    else start(root)
})(typeof window !== 'undefined' ? window : this)
