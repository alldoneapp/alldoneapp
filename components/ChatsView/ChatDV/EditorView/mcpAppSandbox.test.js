/**
 * @jest-environment jsdom
 */
import fs from 'fs'
import path from 'path'

import { buildMcpAppCsp, buildMcpAppDocument } from './mcpAppHost'
import {
    isAcceptableSandboxOrigin,
    MCP_SANDBOX_PROXY_FRAME_SANDBOX,
    MCP_SANDBOX_SETTINGS,
    MCP_SANDBOX_VIEW_SANDBOX,
    mcpSandboxTarget,
    requestedDomainHonoured,
    resolveMcpSandboxConfig,
} from './mcpAppSandbox'

const REPO = path.join(__dirname, '../../../..')
const SANDBOX_DIR = path.join(REPO, 'hosting/mcp-sandbox')
const proxy = require(path.join(SANDBOX_DIR, 'public/proxy.js'))
const HASH = '0123456789abcdef0123456789abcdef'

const storageWith = value => ({ getItem: () => (value === undefined ? null : JSON.stringify(value)) })

describe('which origin a view runs on', () => {
    test('production and staging run views in their proxy (since 2026-12-03)', () => {
        expect(MCP_SANDBOX_SETTINGS.alldonealeph.enabled).toBe(true)
        const config = resolveMcpSandboxConfig({ projectId: 'alldonealeph', storage: storageWith() })
        for (const appOrigin of ['https://my.alldone.app', 'https://anna.alldone.app']) {
            expect(
                mcpSandboxTarget(config, { originHash: HASH }, { appHostname: new URL(appOrigin).hostname, appOrigin })
            ).toMatchObject({ origin: 'https://alldone-mcp-sandbox.web.app', perServer: false })
        }
        // The iOS shell keeps the app's own frame.
        expect(mcpSandboxTarget(config, { originHash: HASH }, { appOrigin: 'capacitor://localhost' })).toBeNull()

        expect(MCP_SANDBOX_SETTINGS.alldonestaging.enabled).toBe(true)
        const staging = resolveMcpSandboxConfig({ projectId: 'alldonestaging', storage: storageWith() })
        for (const appOrigin of ['https://alldonestaging.web.app', 'https://mystaging.alldone.app']) {
            expect(
                mcpSandboxTarget(staging, { originHash: HASH }, { appHostname: new URL(appOrigin).hostname, appOrigin })
            ).toMatchObject({ origin: 'https://alldonestaging-mcp-sandbox.web.app', perServer: false })
        }
    })

    test('on an origin its site does not admit, the app keeps its own frame instead of a broken one', () => {
        const staging = resolveMcpSandboxConfig({ projectId: 'alldonestaging', storage: storageWith() })
        // The iOS shell (Capacitor) and an app domain added without its sandbox entry.
        for (const appOrigin of ['capacitor://localhost', 'https://new.alldone.app', 'http://localhost:3000']) {
            expect(mcpSandboxTarget(staging, { originHash: HASH }, { appOrigin })).toBeNull()
        }
        // A browser's own override is its own choice and not held to the list.
        const override = resolveMcpSandboxConfig({
            projectId: 'alldonestaging',
            storage: storageWith({ enabled: true, sharedOrigin: 'https://alldonestaging-mcp-sandbox.web.app' }),
        })
        expect(mcpSandboxTarget(override, null, { appOrigin: 'capacitor://localhost' })).toMatchObject({
            origin: 'https://alldonestaging-mcp-sandbox.web.app',
        })
    })

    test('a browser may switch the proxy on for itself outside production only', () => {
        const override = { enabled: true, sharedOrigin: 'https://evil.example' }
        // Production ignores it: its own settings, whatever the browser says.
        expect(resolveMcpSandboxConfig({ projectId: 'alldonealeph', storage: storageWith(override) })).toEqual({
            ...MCP_SANDBOX_SETTINGS.alldonealeph,
            production: true,
        })
        expect(
            resolveMcpSandboxConfig({ projectId: 'alldonealeph', storage: storageWith({ enabled: false }) }).enabled
        ).toBe(true)
        expect(resolveMcpSandboxConfig({ projectId: 'alldonestaging', storage: storageWith(override) })).toMatchObject({
            enabled: true,
            sharedOrigin: 'https://evil.example',
            production: false,
        })
        expect(resolveMcpSandboxConfig({ projectId: 'demo-emulator', storage: storageWith() }).enabled).toBe(false)
    })

    test('shared: one origin, the view opaque; per server: the server’s own origin with its storage', () => {
        const shared = { enabled: true, sharedOrigin: 'https://alldone-mcp-sandbox.web.app', production: true }
        expect(mcpSandboxTarget(shared, { originHash: HASH }, { appHostname: 'my.alldone.app' })).toEqual({
            origin: 'https://alldone-mcp-sandbox.web.app',
            perServer: false,
            viewSandbox: MCP_SANDBOX_VIEW_SANDBOX,
        })
        const perServer = { ...shared, perServerOrigin: 'https://{hash}.mcp-sandbox.example' }
        const target = mcpSandboxTarget(perServer, { originHash: HASH }, { appHostname: 'my.alldone.app' })
        expect(target).toEqual({
            origin: `https://${HASH}.mcp-sandbox.example`,
            perServer: true,
            viewSandbox: `${MCP_SANDBOX_VIEW_SANDBOX} allow-same-origin`,
        })
        // No valid label: the shared origin, never a guessed one.
        expect(mcpSandboxTarget(perServer, { originHash: '../x' }).origin).toBe('https://alldone-mcp-sandbox.web.app')
    })

    test('never the app’s own host or domain, never plain http outside local development', () => {
        const options = { appHostname: 'my.alldone.app', production: true }
        expect(isAcceptableSandboxOrigin('https://alldone-mcp-sandbox.web.app', options)).toBe(true)
        expect(isAcceptableSandboxOrigin('https://my.alldone.app', options)).toBe(false)
        expect(isAcceptableSandboxOrigin('https://sandbox.alldone.app', options)).toBe(false)
        expect(isAcceptableSandboxOrigin('https://alldone.app', options)).toBe(false)
        expect(isAcceptableSandboxOrigin('https://x.example/path', options)).toBe(false)
        expect(isAcceptableSandboxOrigin('http://x.localhost:9000', options)).toBe(false)
        expect(isAcceptableSandboxOrigin('http://x.localhost:9000', { production: false })).toBe(true)
        expect(isAcceptableSandboxOrigin('http://evil.example', { production: false })).toBe(false)
        expect(isAcceptableSandboxOrigin('javascript:alert(1)', { production: false })).toBe(false)
        const onAppDomain = { enabled: true, sharedOrigin: 'https://sandbox.alldone.app', production: true }
        expect(mcpSandboxTarget(onAppDomain, {})).toBeNull()
    })

    test('a server’s requested domain counts only when it is its own per-server host', () => {
        const target = { origin: `https://${HASH}.mcp-sandbox.example`, perServer: true }
        expect(requestedDomainHonoured(target, `${HASH}.MCP-sandbox.example`)).toBe(true)
        expect(requestedDomainHonoured(target, `${'b'.repeat(32)}.mcp-sandbox.example`)).toBe(false)
        expect(requestedDomainHonoured({ ...target, perServer: false }, `${HASH}.mcp-sandbox.example`)).toBe(false)
    })
})

describe('the sandbox proxy (hosting/mcp-sandbox)', () => {
    test.each([
        [null],
        [{}],
        [
            {
                connectDomains: [
                    'https://api.example.com',
                    'wss://live.example.com',
                    "https://x; script-src 'unsafe-eval'",
                ],
            },
        ],
        [{ resourceDomains: ['https://cdn.example.com', 'http://plain.example', 'wss://x.example'] }],
        [{ frameDomains: ['https://*.youtube.com'], baseUriDomains: ['https://base.example.com'] }],
    ])('builds exactly the view CSP the app builds (%j)', csp => {
        expect(proxy.buildViewCsp(csp)).toBe(buildMcpAppCsp(csp))
        const html = '<!doctype html><html><head><title>x</title></head><body>"quoted"</body></html>'
        expect(proxy.buildViewDocument(html, csp)).toBe(buildMcpAppDocument(html, csp))
        expect(proxy.buildViewDocument('<p>bare</p>', csp)).toBe(buildMcpAppDocument('<p>bare</p>', csp))
    })

    test('gives the view its own origin only on a server’s own host, and never more than the app allows', () => {
        const everything = `${MCP_SANDBOX_VIEW_SANDBOX} allow-same-origin allow-top-navigation allow-modals`
        expect(proxy.innerSandbox(everything, 'alldone-mcp-sandbox.web.app')).toBe(MCP_SANDBOX_VIEW_SANDBOX)
        expect(proxy.innerSandbox(everything, `${HASH}.mcp-sandbox.example`)).toBe(
            `${MCP_SANDBOX_VIEW_SANDBOX} allow-same-origin`
        )
        expect(proxy.innerSandbox('allow-forms', 'x.example')).toBe('allow-scripts allow-forms')
        expect(proxy.innerSandbox(undefined, 'x.example')).toBe(MCP_SANDBOX_VIEW_SANDBOX)
        // The proxy frame carries every flag the view may get, so the nested frame can have them.
        for (const flag of `${MCP_SANDBOX_VIEW_SANDBOX} allow-same-origin`.split(' ')) {
            expect(MCP_SANDBOX_PROXY_FRAME_SANDBOX.split(' ')).toContain(flag)
        }
        expect(MCP_SANDBOX_PROXY_FRAME_SANDBOX).not.toContain('allow-top-navigation')
        expect(proxy.allowAttribute({ clipboardWrite: {}, camera: {} })).toBe('camera; clipboard-write')
        expect(proxy.allowAttribute(null)).toBe('')
    })

    function startProxy({ hostname = 'alldone-mcp-sandbox.web.app' } = {}) {
        const listeners = []
        const parent = { postMessage: jest.fn() }
        const win = {
            document,
            parent,
            location: { hostname, ancestorOrigins: ['https://my.alldone.app'] },
            addEventListener: (type, listener) => listeners.push(listener),
        }
        proxy.start(win)
        const dispatch = (source, origin, data) => listeners.forEach(listener => listener({ source, origin, data }))
        const inner = () => document.body.querySelector('iframe')
        return { parent, dispatch, inner }
    }
    afterEach(() => document.body.querySelectorAll('iframe').forEach(frame => frame.remove()))

    test('loads one view from its parent and relays only between the two of them', () => {
        const { parent, dispatch, inner } = startProxy()
        expect(parent.postMessage).toHaveBeenCalledWith(
            { jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} },
            'https://my.alldone.app'
        )
        // Nobody but the parent hands it a view.
        dispatch({}, 'https://my.alldone.app', {
            jsonrpc: '2.0',
            method: 'ui/notifications/sandbox-resource-ready',
            params: { html: 'evil' },
        })
        expect(inner()).toBeNull()
        dispatch(parent, 'https://my.alldone.app', {
            jsonrpc: '2.0',
            method: 'ui/notifications/sandbox-resource-ready',
            params: {
                html: '<p>view</p>',
                csp: { connectDomains: ['https://api.example.com'] },
                sandbox: 'allow-scripts allow-same-origin',
            },
        })
        const frame = inner()
        expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
        expect(frame.getAttribute('srcdoc')).toBe(
            buildMcpAppDocument('<p>view</p>', { connectDomains: ['https://api.example.com'] })
        )
        const toView = jest.fn()
        frame.contentWindow.postMessage = toView

        // A second resource never replaces the first.
        dispatch(parent, 'https://my.alldone.app', {
            jsonrpc: '2.0',
            method: 'ui/notifications/sandbox-resource-ready',
            params: { html: 'second' },
        })
        expect(document.body.querySelectorAll('iframe')).toHaveLength(1)

        parent.postMessage.mockClear()
        const request = { jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: {} }
        dispatch(frame.contentWindow, 'null', request)
        expect(parent.postMessage).toHaveBeenCalledWith(request, 'https://my.alldone.app')
        const answer = { jsonrpc: '2.0', id: 1, result: {} }
        dispatch(parent, 'https://my.alldone.app', answer)
        expect(toView).toHaveBeenCalledWith(answer, '*')

        // Reserved methods are not relayed, other windows and origins are not heard.
        dispatch(frame.contentWindow, 'null', { jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready' })
        dispatch({}, 'null', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: {} })
        dispatch(parent, 'https://evil.example', { jsonrpc: '2.0', id: 3, result: {} })
        dispatch(frame.contentWindow, 'null', 'not json-rpc')
        expect(parent.postMessage).toHaveBeenCalledTimes(1)
        expect(toView).toHaveBeenCalledTimes(1)
    })

    test('on a server’s own host the view keeps its origin', () => {
        const { parent, dispatch, inner } = startProxy({ hostname: `${HASH}.mcp-sandbox.example` })
        dispatch(parent, 'https://my.alldone.app', {
            jsonrpc: '2.0',
            method: 'ui/notifications/sandbox-resource-ready',
            params: { html: '<p>view</p>', sandbox: `${MCP_SANDBOX_VIEW_SANDBOX} allow-same-origin` },
        })
        expect(inner().getAttribute('sandbox')).toBe(`${MCP_SANDBOX_VIEW_SANDBOX} allow-same-origin`)
    })

    test('its site is framed only by the app, and its policy admits every view policy', () => {
        const config = JSON.parse(fs.readFileSync(path.join(SANDBOX_DIR, 'firebase.json'), 'utf8'))
        const rc = JSON.parse(fs.readFileSync(path.join(SANDBOX_DIR, '.firebaserc'), 'utf8'))
        const header = (site, key) =>
            site.headers[0].headers.find(entry => entry.key.toLowerCase() === key.toLowerCase())?.value
        const [production, staging] = ['mcp-sandbox', 'mcp-sandbox-staging'].map(target =>
            config.hosting.find(site => site.target === target)
        )
        const ancestors = site =>
            header(site, 'Content-Security-Policy')
                .match(/frame-ancestors ([^;]+)/)[1]
                .split(' ')
        // Each site admits exactly the app origins the app uses the proxy on, and no other deployment's.
        expect(ancestors(production)).toEqual(MCP_SANDBOX_SETTINGS.alldonealeph.appOrigins)
        expect(ancestors(staging)).toEqual(MCP_SANDBOX_SETTINGS.alldonestaging.appOrigins)
        expect(ancestors(production)).toEqual(
            expect.arrayContaining(['https://my.alldone.app', 'https://anna.alldone.app'])
        )
        expect(ancestors(staging)).not.toContain('https://my.alldone.app')
        expect(ancestors(production).some(origin => origin.startsWith('http:'))).toBe(false)
        for (const site of [production, staging]) {
            const policy = header(site, 'Content-Security-Policy')
            expect(policy).toContain("object-src 'none'")
            expect(policy).toMatch(/script-src 'self' 'unsafe-inline' https:/)
            expect(policy).toMatch(/connect-src https: wss:/)
            expect(header(site, 'X-Frame-Options')).toBeUndefined()
            expect(header(site, 'X-Content-Type-Options')).toBe('nosniff')
            // No function rewrites: the site serves two static files and robots.txt.
            expect(site.rewrites).toBeUndefined()
        }
        // The app's settings name the sites the targets deploy to.
        expect(rc.targets.alldonealeph.hosting['mcp-sandbox']).toEqual(['alldone-mcp-sandbox'])
        expect(rc.targets.alldonestaging.hosting['mcp-sandbox-staging']).toEqual(['alldonestaging-mcp-sandbox'])
        expect(MCP_SANDBOX_SETTINGS.alldonealeph.sharedOrigin).toBe('https://alldone-mcp-sandbox.web.app')
        expect(MCP_SANDBOX_SETTINGS.alldonestaging.sharedOrigin).toBe('https://alldonestaging-mcp-sandbox.web.app')
    })
})
