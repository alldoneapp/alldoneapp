/**
 * @jest-environment jsdom
 */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

let mockViews = []
// A project without a sandbox entry (the emulator's): views run in the app's own srcdoc frame.
let mockProjectId = 'demo-emulator'
const mockWatchers = {}
const mockLoadResource = jest.fn(() => new Promise(() => {}))
const mockReconnect = jest.fn()
jest.mock('react-redux', () => ({
    useSelector: selector => selector({ loggedUser: { uid: 'me', language: 'de' } }),
}))
jest.mock('../../../../utils/backends/Assistants/mcpAppViews', () => ({
    watchMcpAppViews: (_commentId, _userId, callback) => {
        callback(mockViews)
        return () => {}
    },
    watchMcpAppView: (viewId, callback) => {
        mockWatchers[viewId] = callback
        return () => delete mockWatchers[viewId]
    },
    getMcpSandboxProjectId: () => mockProjectId,
    loadMcpAppResource: (...args) => mockLoadResource(...args),
    callMcpAppTool: jest.fn(),
    reconnectMcpApp: (...args) => mockReconnect(...args),
}))
jest.mock('../../../../i18n/TranslationService', () => ({ translate: key => key }))

const McpAppViews = require('./McpAppViews').default
const { resetMcpAppResourceCache, INLINE_MAX_HEIGHT } = require('./McpAppViews')
const placement = require('./mcpAppPlacement')
const AnnaAppPaneContext = require('../../../Anna/AnnaAppPaneContext').default

const JUDY_APP = 'alldone_team|ui://judy'
const view = (viewId, ageMs) => ({
    viewId,
    appName: 'Judy Job',
    serverLabel: 'alldone.team',
    toolName: 'judy_show',
    createdAt: Date.now() - ageMs,
})
const judy = (viewId, ageMs) => ({ ...view(viewId, ageMs), serverId: 'alldone_team', resourceUri: 'ui://judy' })
const resource = overrides => ({ html: '<p>Judy</p>', csp: null, toolName: 'judy_show', ...overrides })

// The frame's window as the host sees it: what the host sends, and messages "from the view".
function frameOf(container, { answerTeardown = true } = {}) {
    const frame = container.querySelector('iframe')
    const frameWindow = frame.contentWindow
    const sent = []
    frameWindow.postMessage = (message, targetOrigin) => {
        sent.push({ message, targetOrigin })
        // The view answers the host's teardown request, as a well-behaved view does.
        if (answerTeardown && message.method === 'ui/resource-teardown') {
            setTimeout(() => fromView({ jsonrpc: '2.0', id: message.id, result: {} }), 0)
        }
    }
    const fromView = (data, origin = '') =>
        window.dispatchEvent(new MessageEvent('message', { source: frameWindow, origin, data }))
    const messages = () => sent.map(entry => entry.message)
    return { frame, frameWindow, sent, messages, fromView }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

async function handshake(fromView, modes = ['inline', 'fullscreen']) {
    await act(async () =>
        fromView({
            jsonrpc: '2.0',
            id: 1,
            method: 'ui/initialize',
            params: { appCapabilities: { availableDisplayModes: modes } },
        })
    )
    await act(async () => fromView({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} }))
}

function mount() {
    global.IS_REACT_ACT_ENVIRONMENT = true
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    return { container, root }
}

let container
let root
beforeEach(() => {
    ;({ container, root } = mount())
    window.localStorage.clear()
    placement.resetMcpAppPlacement()
    resetMcpAppResourceCache()
    mockLoadResource.mockReset()
    mockLoadResource.mockImplementation(() => new Promise(() => {}))
    mockReconnect.mockReset()
    mockProjectId = 'demo-emulator'
})
afterEach(() => {
    act(() => root.unmount())
    container.remove()
    delete global.IS_REACT_ACT_ENVIRONMENT
    jest.restoreAllMocks()
})

const renderUnder = (pane, ui = <McpAppViews commentId="comment-1" />) =>
    act(() => root.render(pane ? <AnnaAppPaneContext.Provider value={pane}>{ui}</AnnaAppPaneContext.Provider> : ui))
const button = label => [...container.querySelectorAll('[role="button"]')].find(node => node.textContent === label)

describe('MCP Apps views under an answer (AT-3209)', () => {
    test('a view that arrives with the answer shows inline under it; an older one is a card', () => {
        mockViews = [view('fresh', 1000), view('old', 60 * 60 * 1000)]
        const pane = { open: jest.fn(), selectedViewId: null }
        renderUnder(pane)
        expect(pane.open).not.toHaveBeenCalled()
        expect(container.querySelectorAll('[data-testid="mcp-app-inline"]')).toHaveLength(1)
        expect(mockLoadResource).toHaveBeenCalledTimes(1)
        expect(mockLoadResource).toHaveBeenCalledWith('fresh')
        expect(container.textContent).toContain('mcp_app_expand')
        // The scrolled-back view opens nothing by itself.
        expect(container.textContent).toContain('mcp_app_show')
    })

    test('an app this device knows to start fullscreen (Judy) opens on the right, the chat keeps a card', () => {
        placement.rememberStartsFullscreen(JUDY_APP)
        mockViews = [view('old', 60 * 60 * 1000), judy('fresh', 1000)]
        const pane = { open: jest.fn(), selectedViewId: 'fresh' }
        renderUnder(pane)
        expect(pane.open).toHaveBeenCalledTimes(1)
        expect(pane.open).toHaveBeenCalledWith(expect.objectContaining({ viewId: 'fresh' }), { auto: true })
        expect(container.textContent).toContain('mcp_app_open_on_right')
        expect(container.querySelector('iframe')).toBeNull()
        expect(mockLoadResource).not.toHaveBeenCalled()
    })

    test('the card of an older view shows it on a tap: inline, or on the right for a fullscreen app', () => {
        mockViews = [view('old', 60 * 60 * 1000)]
        const pane = { open: jest.fn(), selectedViewId: null }
        renderUnder(pane)
        expect(container.querySelector('iframe')).toBeNull()
        act(() => button('mcp_app_show').click())
        expect(pane.open).not.toHaveBeenCalled()
        expect(container.querySelectorAll('[data-testid="mcp-app-inline"]')).toHaveLength(1)

        act(() => root.unmount())
        ;({ container, root } = mount())
        placement.rememberStartsFullscreen(JUDY_APP)
        mockViews = [judy('judy-old', 60 * 60 * 1000)]
        renderUnder(pane)
        act(() => button('mcp_app_show').click())
        expect(pane.open).toHaveBeenCalledWith(expect.objectContaining({ viewId: 'judy-old' }))
    })

    test('a second view of the same app under one answer replaces the first: one place, the newest', () => {
        // 2026-11-03: judy_show ran twice in one run (dermatology, then all specialties).
        placement.rememberStartsFullscreen(JUDY_APP)
        mockViews = [judy('first', 50 * 1000), judy('second', 1000)]
        const pane = { open: jest.fn(), selectedViewId: 'second' }
        renderUnder(pane)
        expect(pane.open).toHaveBeenCalledTimes(1)
        expect(pane.open).toHaveBeenCalledWith(expect.objectContaining({ viewId: 'second' }), { auto: true })
        expect(container.textContent.match(/Judy Job/g)).toHaveLength(1)
    })

    test('views of different apps under one answer each keep their place', () => {
        mockViews = [
            { ...view('judy', 1000), serverId: 'alldone_team', resourceUri: 'ui://judy' },
            { ...view('story', 1000), appName: 'Story Builder', serverId: 'alldone_team', resourceUri: 'ui://story' },
        ]
        renderUnder({ open: jest.fn(), selectedViewId: null })
        expect(container.textContent).toContain('Judy Job')
        expect(container.textContent).toContain('Story Builder')
        expect(container.querySelectorAll('[data-testid="mcp-app-inline"]')).toHaveLength(2)
    })

    test('a view the pane holds (shown or not) is a card in the chat, never a second frame', () => {
        mockViews = [view('fresh', 1000)]
        placement.showMcpAppInline('fresh')
        renderUnder({ open: jest.fn(), selectedViewId: null, hostedViewIds: new Set(['fresh']) })
        expect(container.querySelector('iframe')).toBeNull()
        expect(container.textContent).toContain('mcp_app_show')
    })

    test('outside the assistant shell an app that starts fullscreen opens in the embed window', () => {
        const store = require('./mcpAppModalStore')
        store.closeMcpAppView()
        placement.rememberStartsFullscreen(JUDY_APP)
        mockViews = [judy('fresh', 1000)]
        renderUnder(null)
        expect(store.getOpenMcpAppView()).toMatchObject({ viewId: 'fresh' })
        expect(container.querySelector('iframe')).toBeNull()
        expect(container.textContent).toContain('mcp_app_open')
        act(() => store.closeMcpAppView())
        expect(container.textContent).toContain('mcp_app_show')
    })

    test('an inline view that asks for fullscreen right at its start moves to the pane, remembered for its app', async () => {
        mockLoadResource.mockImplementation(async () => resource())
        mockViews = [judy('fresh', 1000)]
        const pane = { open: jest.fn(), selectedViewId: null }
        await act(async () => renderUnder(pane))
        const { fromView, messages } = frameOf(container)
        await handshake(fromView)
        await act(async () =>
            fromView({ jsonrpc: '2.0', id: 2, method: 'ui/request-display-mode', params: { mode: 'fullscreen' } })
        )
        expect(messages()).toContainEqual({ jsonrpc: '2.0', id: 2, result: { mode: 'fullscreen' } })
        await act(async () => wait(10))
        // It heard the teardown before it went.
        expect(messages().some(message => message.method === 'ui/resource-teardown')).toBe(true)
        expect(pane.open).toHaveBeenCalledWith(expect.objectContaining({ viewId: 'fresh' }), { auto: true })
        expect(placement.startsFullscreen(JUDY_APP)).toBe(true)
        expect(placement.getMcpAppInlineViews().has('fresh')).toBe(false)
    })

    test('a later request for fullscreen moves it too, without remembering the app', async () => {
        const realNow = Date.now
        let offset = 0
        jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset)
        mockLoadResource.mockImplementation(async () => resource())
        mockViews = [judy('fresh', 1000)]
        const pane = { open: jest.fn(), selectedViewId: null }
        await act(async () => renderUnder(pane))
        const { fromView } = frameOf(container)
        await handshake(fromView)
        offset = placement.START_PHASE_MS + 1000
        await act(async () =>
            fromView({ jsonrpc: '2.0', id: 2, method: 'ui/request-display-mode', params: { mode: 'fullscreen' } })
        )
        await act(async () => wait(10))
        expect(pane.open).toHaveBeenCalledWith(expect.objectContaining({ viewId: 'fresh' }))
        expect(placement.startsFullscreen(JUDY_APP)).toBe(false)
    })

    test('brought back from the pane, it stays inline: its start request for fullscreen is answered inline', async () => {
        mockLoadResource.mockImplementation(async () => resource())
        mockViews = [judy('back', 60 * 60 * 1000)]
        placement.showMcpAppInline('back', { stayInline: true })
        const pane = { open: jest.fn(), selectedViewId: null }
        await act(async () => renderUnder(pane))
        const { fromView, messages } = frameOf(container)
        await handshake(fromView)
        await act(async () =>
            fromView({ jsonrpc: '2.0', id: 2, method: 'ui/request-display-mode', params: { mode: 'fullscreen' } })
        )
        await act(async () => wait(10))
        expect(messages()).toContainEqual({ jsonrpc: '2.0', id: 2, result: { mode: 'inline' } })
        expect(pane.open).not.toHaveBeenCalled()
        expect(container.querySelector('[data-testid="mcp-app-inline"]')).not.toBeNull()
    })

    test('a view that declares no inline mode goes to the pane at once', async () => {
        mockLoadResource.mockImplementation(async () => resource())
        mockViews = [judy('fresh', 1000)]
        const pane = { open: jest.fn(), selectedViewId: null }
        await act(async () => renderUnder(pane))
        const { fromView } = frameOf(container)
        await handshake(fromView, ['fullscreen'])
        await act(async () => wait(10))
        expect(pane.open).toHaveBeenCalledWith(expect.objectContaining({ viewId: 'fresh' }), { auto: true })
        expect(placement.startsFullscreen(JUDY_APP)).toBe(true)
    })

    test('Expand moves it to the pane after its teardown, Hide turns it back into a card', async () => {
        mockLoadResource.mockImplementation(async () => resource())
        mockViews = [view('a', 1000)]
        const pane = { open: jest.fn(), selectedViewId: null }
        await act(async () => renderUnder(pane))
        const { fromView, messages } = frameOf(container)
        await handshake(fromView)
        await act(async () => button('mcp_app_expand').click())
        await act(async () => wait(10))
        expect(messages().some(message => message.method === 'ui/resource-teardown')).toBe(true)
        expect(pane.open).toHaveBeenCalledWith(expect.objectContaining({ viewId: 'a' }))

        placement.showMcpAppInline('a')
        await act(async () => wait(0))
        await act(async () => button('mcp_app_hide').click())
        expect(container.querySelector('iframe')).toBeNull()
        expect(container.textContent).toContain('mcp_app_show')
    })

    test('a view that declares no fullscreen offers no Expand', async () => {
        mockLoadResource.mockImplementation(async () => resource())
        mockViews = [view('a', 1000)]
        await act(async () => renderUnder({ open: jest.fn(), selectedViewId: null }))
        const { fromView } = frameOf(container)
        await handshake(fromView, ['inline'])
        expect(button('mcp_app_expand')).toBeUndefined()
        expect(button('mcp_app_hide')).toBeTruthy()
    })

    test('grows with the size the view reports, up to the inline maximum', async () => {
        mockLoadResource.mockImplementation(async () => resource())
        mockViews = [view('a', 1000)]
        await act(async () => renderUnder({ open: jest.fn(), selectedViewId: null }))
        const { frame, fromView, messages } = frameOf(container)
        await handshake(fromView)
        expect(messages()[0].result.hostContext).toMatchObject({
            displayMode: 'inline',
            containerDimensions: { maxHeight: INLINE_MAX_HEIGHT },
        })
        await act(async () =>
            fromView({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { width: 300, height: 260 } })
        )
        expect(frame.style.height).toBe('260px')
        await act(async () =>
            fromView({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { width: 300, height: 2000 } })
        )
        expect(frame.style.height).toBe(`${INLINE_MAX_HEIGHT}px`)
    })
})

describe('the frame a view runs in', () => {
    // Judy's collapse button ("Show in chat") asks the host for the inline display mode.
    test.each([
        ['inline', 1],
        ['fullscreen', 0],
    ])('in a pane without a place in the chat, a request for %s mode closes it %i time(s)', async (mode, closes) => {
        const { McpAppFrame } = require('./McpAppViews')
        mockLoadResource.mockImplementation(async () => resource())
        const onClose = jest.fn()
        await act(async () => root.render(<McpAppFrame view={view('v1', 0)} language="de" onClose={onClose} />))
        const { fromView, messages } = frameOf(container)
        await act(async () => fromView({ jsonrpc: '2.0', id: 7, method: 'ui/request-display-mode', params: { mode } }))
        expect(onClose).toHaveBeenCalledTimes(closes)
        expect(messages()).toEqual([{ jsonrpc: '2.0', id: 7, result: { mode: 'fullscreen' } }])
    })

    test('in a pane with a place in the chat, a request for inline moves it there after its teardown', async () => {
        const { McpAppFrame } = require('./McpAppViews')
        mockLoadResource.mockImplementation(async () => resource())
        const onClose = jest.fn()
        const onShowInline = jest.fn()
        await act(async () =>
            root.render(
                <McpAppFrame view={view('v1', 0)} language="de" onClose={onClose} onShowInline={onShowInline} />
            )
        )
        const { fromView, messages } = frameOf(container)
        await handshake(fromView)
        expect(messages()[0].result.hostContext.displayMode).toBe('fullscreen')
        await act(async () =>
            fromView({ jsonrpc: '2.0', id: 7, method: 'ui/request-display-mode', params: { mode: 'inline' } })
        )
        expect(messages()).toContainEqual({ jsonrpc: '2.0', id: 7, result: { mode: 'inline' } })
        await act(async () => wait(10))
        expect(onShowInline).toHaveBeenCalledTimes(1)
        expect(onClose).not.toHaveBeenCalled()
    })

    test('tells the view the arguments while the model writes them, then the input and the result', async () => {
        const { McpAppFrame } = require('./McpAppViews')
        const streaming = { ...view('v1', 0), status: 'streaming', partialArguments: {} }
        mockLoadResource.mockImplementation(async () =>
            resource({ status: 'streaming', partialArguments: { view: 'mat' }, toolArguments: {}, toolResult: null })
        )
        await act(async () => root.render(<McpAppFrame view={streaming} language="de" />))
        const { fromView, messages } = frameOf(container)
        await handshake(fromView)
        await act(async () => mockWatchers.v1({ ...streaming, partialArguments: { view: 'matches' } }))
        await act(async () =>
            mockWatchers.v1({
                ...streaming,
                status: 'running',
                toolArguments: { view: 'matches' },
                partialArguments: null,
            })
        )
        await act(async () =>
            mockWatchers.v1({ ...view('v1', 0), toolArguments: { view: 'matches' }, toolResult: { content: [] } })
        )
        expect(
            messages()
                .filter(message => message.method?.startsWith('ui/notifications/tool-'))
                .map(message => [message.method, message.params])
        ).toEqual([
            ['ui/notifications/tool-input-partial', { arguments: { view: 'mat' } }],
            ['ui/notifications/tool-input-partial', { arguments: { view: 'matches' } }],
            ['ui/notifications/tool-input', { arguments: { view: 'matches' } }],
            ['ui/notifications/tool-result', { content: [] }],
        ])
    })

    describe('through the sandbox proxy (AT-3209)', () => {
        const SANDBOX = 'https://alldonestaging-mcp-sandbox.web.app'
        const enableProxy = settings =>
            window.localStorage.setItem('alldone.mcpSandbox', JSON.stringify({ enabled: true, ...settings }))

        test('on staging, an app origin its site does not admit keeps the app’s own frame', async () => {
            // jsdom runs on http://localhost, which the staging site does not admit (only port 19006).
            const { McpAppFrame } = require('./McpAppViews')
            mockProjectId = 'alldonestaging'
            mockLoadResource.mockImplementation(async () => resource())
            await act(async () => root.render(<McpAppFrame view={view('v1', 0)} language="de" />))
            const frame = container.querySelector('iframe')
            expect(frame.getAttribute('src')).toBeNull()
            expect(frame.getAttribute('srcdoc')).toBeTruthy()
        })

        test('loads the proxy on its own origin and hands it the view only when it is ready', async () => {
            const { McpAppFrame } = require('./McpAppViews')
            enableProxy({ sharedOrigin: SANDBOX })
            mockLoadResource.mockImplementation(async () =>
                resource({ csp: { connectDomains: ['https://api.example.com'] }, permissions: { camera: {} } })
            )
            await act(async () => root.render(<McpAppFrame view={view('v1', 0)} language="de" />))
            const { frame, fromView, sent } = frameOf(container)
            expect(frame.getAttribute('src')).toBe(`${SANDBOX}/`)
            expect(frame.getAttribute('sandbox')).toBe(
                'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox'
            )
            expect(frame.getAttribute('srcdoc')).toBeNull()
            expect(frame.getAttribute('allow')).toBeNull()

            // The right window, but not the proxy's origin: ignored.
            await act(async () =>
                fromView({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} }, 'https://x.y')
            )
            expect(sent).toEqual([])
            await act(async () =>
                fromView({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} }, SANDBOX)
            )
            expect(sent).toEqual([
                {
                    targetOrigin: SANDBOX,
                    message: {
                        jsonrpc: '2.0',
                        method: 'ui/notifications/sandbox-resource-ready',
                        params: {
                            html: '<p>Judy</p>',
                            csp: { connectDomains: ['https://api.example.com'] },
                            permissions: {},
                            sandbox: 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox',
                        },
                    },
                },
            ])
        })

        test('a server gets its own origin where the deployment has them', async () => {
            const { McpAppFrame } = require('./McpAppViews')
            const hash = 'a'.repeat(32)
            enableProxy({ sharedOrigin: SANDBOX, perServerOrigin: 'https://{hash}.mcp-sandbox.example' })
            mockLoadResource.mockImplementation(async () => resource({ sandbox: { originHash: hash } }))
            await act(async () => root.render(<McpAppFrame view={view('v1', 0)} language="de" />))
            expect(container.querySelector('iframe').getAttribute('src')).toBe(`https://${hash}.mcp-sandbox.example/`)
        })

        test('production ignores a browser’s own switch: the proxy follows the deployment only', async () => {
            const { McpAppFrame } = require('./McpAppViews')
            mockProjectId = 'alldonealeph'
            enableProxy({ sharedOrigin: 'https://evil.example' })
            mockLoadResource.mockImplementation(async () => resource())
            await act(async () => root.render(<McpAppFrame view={view('v1', 0)} language="de" />))
            expect(container.querySelector('iframe').getAttribute('src')).toBeNull()
            expect(container.querySelector('iframe').getAttribute('srcdoc')).toContain('<p>Judy</p>')
        })

        test('a proxy that never answers is said so', async () => {
            jest.useFakeTimers()
            try {
                const { McpAppFrame } = require('./McpAppViews')
                enableProxy({ sharedOrigin: SANDBOX })
                mockLoadResource.mockImplementation(async () => resource())
                await act(async () => root.render(<McpAppFrame view={view('v1', 0)} language="de" />))
                await act(async () => jest.advanceTimersByTime(15000))
                expect(container.textContent).toContain('mcp_app_sandbox_unreachable')
                expect(container.querySelector('iframe')).toBeNull()
            } finally {
                jest.useRealTimers()
            }
        })
    })

    describe('when its server was removed from the assistant (AT-2952)', () => {
        const disconnected = details =>
            Object.assign(new Error('This app is no longer connected to the assistant.'), {
                code: 'functions/failed-precondition',
                details: {
                    reason: 'server_disconnected',
                    appName: 'Judy Job',
                    serverLabel: 'alldone.team',
                    assistantName: 'Anna Alldone',
                    canReconnect: true,
                    reconnectBlocker: null,
                    ...details,
                },
            })
        const reconnectButton = () =>
            [...container.querySelectorAll('[role="button"]')].find(node =>
                node.textContent.includes('mcp_app_reconnect')
            )

        test('says so and connects it again with one click, then loads the view', async () => {
            const { McpAppFrame } = require('./McpAppViews')
            mockLoadResource
                .mockImplementationOnce(async () => {
                    throw disconnected()
                })
                .mockImplementationOnce(async () => resource())
            let resolveReconnect
            mockReconnect.mockImplementation(() => new Promise(resolve => (resolveReconnect = resolve)))
            await act(async () => root.render(<McpAppFrame view={view('v1', 0)} language="de" />))

            expect(container.textContent).toContain('mcp_app_disconnected')
            expect(container.textContent).not.toContain('This app is no longer connected')
            expect(container.querySelector('iframe')).toBeNull()
            // Nothing reconnects by itself.
            expect(mockReconnect).not.toHaveBeenCalled()

            await act(async () => reconnectButton().click())
            await act(async () => reconnectButton().click())
            expect(mockReconnect).toHaveBeenCalledTimes(1)
            expect(mockReconnect).toHaveBeenCalledWith('v1')
            expect(mockLoadResource).toHaveBeenCalledTimes(1)

            await act(async () => resolveReconnect({ reconnected: true }))
            expect(mockLoadResource).toHaveBeenCalledTimes(2)
            expect(container.querySelector('iframe')).not.toBeNull()
        })

        test('a reconnect that fails says so and loads nothing again', async () => {
            const { McpAppFrame } = require('./McpAppViews')
            mockLoadResource.mockImplementation(async () => {
                throw disconnected()
            })
            mockReconnect.mockImplementation(async () => {
                throw new Error('Could not connect to the MCP server: timeout')
            })
            await act(async () => root.render(<McpAppFrame view={view('v1', 0)} language="de" />))
            await act(async () => reconnectButton().click())
            expect(container.textContent).toContain('Could not connect to the MCP server: timeout')
            expect(mockLoadResource).toHaveBeenCalledTimes(1)
            expect(reconnectButton()).toBeTruthy()
        })

        test('where one click cannot do it, explains where to reconnect and offers no button', async () => {
            const { McpAppFrame } = require('./McpAppViews')
            mockLoadResource.mockImplementation(async () => {
                throw disconnected({ canReconnect: false, reconnectBlocker: 'needs_credentials' })
            })
            await act(async () => root.render(<McpAppFrame view={view('v1', 0)} language="de" />))
            expect(container.textContent).toContain('mcp_app_reconnect_in_settings')
            expect(reconnectButton()).toBeUndefined()
        })

        test('any other failure is still shown as it is', async () => {
            const { McpAppFrame } = require('./McpAppViews')
            mockLoadResource.mockImplementation(async () => {
                throw new Error('The app view could not be loaded.')
            })
            await act(async () => root.render(<McpAppFrame view={view('v1', 0)} language="de" />))
            expect(container.textContent).toContain('The app view could not be loaded.')
            expect(reconnectButton()).toBeUndefined()
        })
    })
})
