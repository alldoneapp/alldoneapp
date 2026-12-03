import {
    approvedMcpAppCsp,
    buildMcpAppCsp,
    buildMcpAppDocument,
    createMcpAppHost,
    grantedMcpAppPermissions,
    MCP_APP_FRAME_SANDBOX,
    mcpAppStyleVariables,
    mcpAppToolData,
} from './mcpAppHost'
import { contrastRatio, DARK_PALETTE, LIGHT_PALETTE, setColorModePreference } from '../../../../Themes/colorMode'

// McpUiStyleVariableKey of the MCP Apps spec (specification/2026-01-26/apps.mdx, "Theming"). A view
// reads only these names, so a misspelt key would be a variable nobody uses.
const SPEC_STYLE_VARIABLES = [
    ...['primary', 'secondary', 'tertiary', 'inverse', 'ghost', 'info', 'danger', 'success', 'warning', 'disabled'].map(
        name => `--color-background-${name}`
    ),
    ...['primary', 'secondary', 'tertiary', 'inverse', 'info', 'danger', 'success', 'warning', 'disabled', 'ghost'].map(
        name => `--color-text-${name}`
    ),
    ...['primary', 'secondary', 'tertiary', 'inverse', 'ghost', 'info', 'danger', 'success', 'warning', 'disabled'].map(
        name => `--color-border-${name}`
    ),
    ...['primary', 'secondary', 'inverse', 'info', 'danger', 'success', 'warning'].map(name => `--color-ring-${name}`),
    '--font-sans',
    '--font-mono',
    ...['normal', 'medium', 'semibold', 'bold'].map(name => `--font-weight-${name}`),
    ...['xs', 'sm', 'md', 'lg'].map(size => `--font-text-${size}-size`),
    ...['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl'].map(size => `--font-heading-${size}-size`),
    ...['xs', 'sm', 'md', 'lg'].map(size => `--font-text-${size}-line-height`),
    ...['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl'].map(size => `--font-heading-${size}-line-height`),
    ...['xs', 'sm', 'md', 'lg', 'xl', 'full'].map(size => `--border-radius-${size}`),
    '--border-width-regular',
    ...['hairline', 'sm', 'md', 'lg'].map(size => `--shadow-${size}`),
]

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

function setup(overrides = {}) {
    const frame = { postMessage: jest.fn() }
    let mode = 'inline'
    const options = {
        getFrameWindow: () => frame,
        toolName: 'judy_show',
        toolArguments: { view: 'matches' },
        toolResult: { content: [], structuredContent: { total: 2 } },
        language: 'de',
        callTool: jest.fn(async (name, args) => ({ structuredContent: { name, args } })),
        onSize: jest.fn(),
        onDisplayMode: jest.fn(next => (mode = next)),
        getDisplayMode: () => mode,
        openUrl: jest.fn(),
        download: jest.fn(() => true),
        ...overrides,
    }
    const host = createMcpAppHost(options)
    const fromFrame = data => host.onMessage({ source: frame, data })
    const sent = () => frame.postMessage.mock.calls.map(([message]) => message)
    return { frame, host, options, fromFrame, sent }
}

describe('the frame the view runs in', () => {
    test('never gets the app’s origin', () => {
        expect(MCP_APP_FRAME_SANDBOX).toContain('allow-scripts')
        expect(MCP_APP_FRAME_SANDBOX).not.toContain('allow-same-origin')
        expect(MCP_APP_FRAME_SANDBOX).not.toContain('allow-top-navigation')
    })

    test('runs under its own CSP, which takes only https sources from the resource', () => {
        const csp = buildMcpAppCsp({
            connectDomains: ['https://api.example.com', "https://x.example; script-src 'unsafe-eval'"],
            resourceDomains: ['https://cdn.example.com', 'http://plain.example'],
        })
        expect(csp).toContain("default-src 'none'")
        expect(csp).toContain('connect-src https://api.example.com')
        expect(csp).toContain("script-src 'unsafe-inline' https://cdn.example.com")
        expect(csp).not.toContain('unsafe-eval')
        expect(csp).not.toContain('http://plain.example')
        expect(buildMcpAppCsp(null)).toContain("connect-src 'none'")
    })

    test('follows the spec’s defaults: no plugins, base URI only its own unless declared, wss only to connect', () => {
        const defaults = buildMcpAppCsp(null)
        expect(defaults).toContain("object-src 'none'")
        expect(defaults).toContain("base-uri 'self'")
        expect(defaults).toContain("frame-src 'none'")
        const declared = buildMcpAppCsp({
            connectDomains: ['wss://live.example.com'],
            resourceDomains: ['wss://live.example.com'],
            baseUriDomains: ['https://base.example.com'],
            frameDomains: ['https://*.youtube.com'],
        })
        expect(declared).toContain('connect-src wss://live.example.com')
        expect(declared).toContain("script-src 'unsafe-inline';")
        expect(declared).toContain('base-uri https://base.example.com')
        expect(declared).toContain('frame-src https://*.youtube.com')
        expect(approvedMcpAppCsp({ connectDomains: ['https://a.example', 'data:'], frameDomains: 'x' })).toEqual({
            connectDomains: ['https://a.example'],
            resourceDomains: [],
            frameDomains: [],
            baseUriDomains: [],
        })
    })

    test('grants of the requested permissions only writing to the clipboard', () => {
        expect(grantedMcpAppPermissions({ camera: {}, microphone: {}, clipboardWrite: {} })).toEqual({
            clipboardWrite: {},
        })
        expect(grantedMcpAppPermissions(null)).toEqual({})
    })

    test('puts the CSP first in the document', () => {
        const html = buildMcpAppDocument('<!doctype html><html><head><title>x</title></head><body></body></html>', null)
        expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<title>'))
        expect(buildMcpAppDocument('<p>bare</p>', null)).toMatch(
            /^<!doctype html><html><head><meta[^>]+><\/head><body><p>bare<\/p>/
        )
    })
})

describe('the host protocol', () => {
    test('answers the handshake and then sends the tool input and result', async () => {
        const { fromFrame, sent } = setup()
        fromFrame({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: {} })
        await flush()
        expect(sent()[0]).toMatchObject({
            id: 1,
            result: {
                protocolVersion: '2026-01-26',
                hostCapabilities: { serverTools: {}, openLinks: {} },
                hostContext: { displayMode: 'inline', locale: 'de', toolInfo: { tool: { name: 'judy_show' } } },
            },
        })
        fromFrame({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
        expect(sent().slice(1)).toEqual([
            { jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: { view: 'matches' } } },
            {
                jsonrpc: '2.0',
                method: 'ui/notifications/tool-result',
                params: { content: [], structuredContent: { total: 2 } },
            },
        ])
    })

    test('runs a tool through the server and reports a failure as a JSON-RPC error', async () => {
        const { fromFrame, sent, options } = setup()
        fromFrame({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'judy_view_get', arguments: { view: 'x' } },
        })
        await flush()
        expect(options.callTool).toHaveBeenCalledWith('judy_view_get', { view: 'x' })
        expect(sent()[0]).toMatchObject({ id: 2, result: { structuredContent: { name: 'judy_view_get' } } })

        options.callTool.mockRejectedValueOnce(new Error('The app may not call that tool.'))
        fromFrame({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'secret' } })
        await flush()
        expect(sent()[1]).toMatchObject({ id: 3, error: { code: -32000, message: 'The app may not call that tool.' } })
    })

    test('opens only web links, switches display mode and reports size', async () => {
        const { fromFrame, sent, options } = setup()
        fromFrame({ jsonrpc: '2.0', id: 4, method: 'ui/open-link', params: { url: 'javascript:alert(1)' } })
        fromFrame({ jsonrpc: '2.0', id: 5, method: 'ui/open-link', params: { url: 'https://alldone.team/judy-job' } })
        fromFrame({ jsonrpc: '2.0', id: 6, method: 'ui/request-display-mode', params: { mode: 'fullscreen' } })
        fromFrame({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { width: 600, height: 512 } })
        await flush()
        expect(options.openUrl).toHaveBeenCalledTimes(1)
        expect(options.openUrl).toHaveBeenCalledWith('https://alldone.team/judy-job')
        expect(sent()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ id: 4, result: { isError: true } }),
                expect.objectContaining({ id: 6, result: { mode: 'fullscreen' } }),
            ])
        )
        expect(options.onSize).toHaveBeenCalledWith(512)
    })

    test('ignores other windows, unknown methods get an error, and nothing is sent after dispose', async () => {
        const { host, fromFrame, sent, options } = setup()
        host.onMessage({ source: {}, data: { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'x' } } })
        fromFrame({ jsonrpc: '2.0', id: 10, method: 'ui/unknown', params: {} })
        await flush()
        expect(options.callTool).not.toHaveBeenCalled()
        expect(sent()).toEqual([
            { jsonrpc: '2.0', id: 10, error: { code: -32601, message: 'Method not found: ui/unknown' } },
        ])
        host.dispose()
        fromFrame({ jsonrpc: '2.0', id: 11, method: 'ping' })
        await flush()
        expect(sent()).toHaveLength(1)
    })

    test('AT-2955: hands the view’s model context to the host, only from its own frame', async () => {
        const onModelContext = jest.fn()
        const { host, fromFrame, sent } = setup({ onModelContext })
        fromFrame({
            jsonrpc: '2.0',
            id: 20,
            method: 'ui/update-model-context',
            params: { content: [{ type: 'text', text: 'Scene 3 of 25' }], structuredContent: { scene: 3 } },
        })
        host.onMessage({
            source: {},
            data: { jsonrpc: '2.0', id: 21, method: 'ui/update-model-context', params: { content: [] } },
        })
        await flush()
        expect(onModelContext).toHaveBeenCalledTimes(1)
        expect(onModelContext).toHaveBeenCalledWith({
            content: [{ type: 'text', text: 'Scene 3 of 25' }],
            structuredContent: { scene: 3 },
        })
        expect(sent()).toEqual([{ jsonrpc: '2.0', id: 20, result: {} }])
    })
})

describe('the view’s tool data while the model writes the call (AT-3209)', () => {
    const notifications = sent => sent().filter(message => message.method?.startsWith('ui/notifications/tool-'))
    const ready = async fromFrame => {
        fromFrame({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: {} })
        await flush()
        fromFrame({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    }

    test('streams the partial arguments, then the input once, then the result, never out of order', async () => {
        const { host, fromFrame, sent } = setup({
            toolData: mcpAppToolData({ status: 'streaming', partialArguments: {} }),
        })
        host.update(mcpAppToolData({ status: 'streaming', partialArguments: { view: 'mat' } }))
        // Nothing reaches the view before it said it is ready.
        expect(sent()).toEqual([])
        await ready(fromFrame)
        host.update(mcpAppToolData({ status: 'streaming', partialArguments: { view: 'mat' } }))
        host.update(mcpAppToolData({ status: 'streaming', partialArguments: { view: 'matches' } }))
        host.update(mcpAppToolData({ status: 'running', toolArguments: { view: 'matches' } }))
        host.update(mcpAppToolData({ status: 'streaming', partialArguments: { view: 'late' } }))
        host.update(mcpAppToolData({ toolArguments: { view: 'matches' }, toolResult: { content: [] } }))
        host.update(mcpAppToolData({ toolArguments: { view: 'matches' }, toolResult: { content: [{ type: 'text' }] } }))
        expect(notifications(sent).map(message => [message.method, message.params])).toEqual([
            ['ui/notifications/tool-input-partial', { arguments: { view: 'mat' } }],
            ['ui/notifications/tool-input-partial', { arguments: { view: 'matches' } }],
            ['ui/notifications/tool-input', { arguments: { view: 'matches' } }],
            ['ui/notifications/tool-result', { content: [] }],
        ])
    })

    test('a call that never ran is cancelled without an input; one that ran gets its input first', async () => {
        const streaming = setup({ toolData: mcpAppToolData({ status: 'streaming', partialArguments: { a: 1 } }) })
        await ready(streaming.fromFrame)
        streaming.host.update(mcpAppToolData({ status: 'cancelled', cancelReason: 'The assistant stopped.' }))
        expect(notifications(streaming.sent).map(message => message.method)).toEqual([
            'ui/notifications/tool-input-partial',
            'ui/notifications/tool-cancelled',
        ])
        expect(notifications(streaming.sent)[1].params).toEqual({ reason: 'The assistant stopped.' })

        const running = setup({ toolData: mcpAppToolData({ status: 'cancelled', toolArguments: { a: 1 } }) })
        await ready(running.fromFrame)
        expect(notifications(running.sent).map(message => message.method)).toEqual([
            'ui/notifications/tool-input',
            'ui/notifications/tool-cancelled',
        ])

        const done = setup()
        await ready(done.fromFrame)
        done.host.update(mcpAppToolData({ status: 'cancelled' }))
        expect(notifications(done.sent).map(message => message.method)).toEqual([
            'ui/notifications/tool-input',
            'ui/notifications/tool-result',
        ])
    })
})

describe('display modes (AT-3209)', () => {
    test('grants only a mode the host offers and the view declared, and answers the resulting mode', async () => {
        const onAppCapabilities = jest.fn()
        const { fromFrame, sent, options } = setup({ onAppCapabilities })
        fromFrame({
            jsonrpc: '2.0',
            id: 1,
            method: 'ui/initialize',
            params: { appCapabilities: { availableDisplayModes: ['inline', 'bogus'] } },
        })
        await flush()
        expect(onAppCapabilities).toHaveBeenCalledWith({ availableDisplayModes: ['inline'] })
        fromFrame({ jsonrpc: '2.0', id: 2, method: 'ui/request-display-mode', params: { mode: 'fullscreen' } })
        fromFrame({ jsonrpc: '2.0', id: 3, method: 'ui/request-display-mode', params: { mode: 'pip' } })
        await flush()
        expect(options.onDisplayMode).not.toHaveBeenCalled()
        expect(sent().slice(1)).toEqual([
            { jsonrpc: '2.0', id: 2, result: { mode: 'inline' } },
            { jsonrpc: '2.0', id: 3, result: { mode: 'inline' } },
        ])
    })

    test('tells the host how long after its start the view asked, and the container it has', async () => {
        let clock = 1000
        const onDisplayMode = jest.fn(async () => 'fullscreen')
        const { host, fromFrame, sent } = setup({
            onDisplayMode,
            now: () => clock,
            getContainerDimensions: () => ({ width: 640, maxHeight: 480 }),
        })
        fromFrame({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: {} })
        await flush()
        expect(sent()[0].result.hostContext.containerDimensions).toEqual({ width: 640, maxHeight: 480 })
        fromFrame({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
        clock += 250
        fromFrame({ jsonrpc: '2.0', id: 2, method: 'ui/request-display-mode', params: { mode: 'fullscreen' } })
        await flush()
        expect(onDisplayMode).toHaveBeenCalledWith('fullscreen', { sinceInitializedMs: 250 })
        expect(sent()).toContainEqual({ jsonrpc: '2.0', id: 2, result: { mode: 'fullscreen' } })
        host.contextChanged()
        expect(sent()[sent().length - 1]).toEqual({
            jsonrpc: '2.0',
            method: 'ui/notifications/host-context-changed',
            params: {
                displayMode: 'inline',
                availableDisplayModes: ['inline', 'fullscreen'],
                containerDimensions: { width: 640, maxHeight: 480 },
            },
        })
    })

    test('asks the view before it is torn down, and waits for its answer at most a moment', async () => {
        jest.useFakeTimers()
        try {
            const { host, fromFrame, sent } = setup()
            await expect(host.teardown('closed')).resolves.toBeUndefined()
            expect(sent()).toEqual([])
            fromFrame({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: {} })
            await Promise.resolve()
            fromFrame({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
            let done = false
            const answered = host.teardown('Moved to the pane').then(() => (done = true))
            const request = sent().find(message => message.method === 'ui/resource-teardown')
            expect(request).toMatchObject({ params: { reason: 'Moved to the pane' } })
            await Promise.resolve()
            expect(done).toBe(false)
            fromFrame({ jsonrpc: '2.0', id: request.id, result: {} })
            await answered
            expect(done).toBe(true)

            const silent = host.teardown('again')
            jest.advanceTimersByTime(1000)
            await expect(silent).resolves.toBeUndefined()
        } finally {
            jest.useRealTimers()
        }
    })
})

describe('through the sandbox proxy (AT-3209)', () => {
    const ORIGIN = 'https://alldone-mcp-sandbox.web.app'
    const sandboxResource = {
        html: '<p>view</p>',
        csp: { connectDomains: ['https://api.example.com', 'http://plain.example'] },
        permissions: { clipboardWrite: {} },
        sandbox: 'allow-scripts allow-forms',
    }

    test('hands the proxy the view when it is ready, and talks to the proxy’s origin only', async () => {
        const { host, frame, sent, options } = setup({ frameOrigin: ORIGIN, sandboxResource })
        const from = (data, origin = ORIGIN, source = frame) => host.onMessage({ source, origin, data })
        from({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} })
        expect(sent()).toEqual([
            { jsonrpc: '2.0', method: 'ui/notifications/sandbox-resource-ready', params: sandboxResource },
        ])
        expect(frame.postMessage.mock.calls.every(([, target]) => target === ORIGIN)).toBe(true)

        // The right window from another origin (the proxy navigated away) is not the view.
        from({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x' } }, 'https://evil.example')
        // Nor is another window from the sandbox origin (another server's view).
        from({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'x' } }, ORIGIN, {})
        // A view cannot pose as its proxy.
        from({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-resource-ready', params: { html: 'x' } })
        await flush()
        expect(options.callTool).not.toHaveBeenCalled()
        expect(sent()).toHaveLength(1)

        from({ jsonrpc: '2.0', id: 3, method: 'ui/initialize', params: {} })
        await flush()
        expect(sent()[1].result.hostCapabilities.sandbox).toEqual({
            permissions: { clipboardWrite: {} },
            csp: {
                connectDomains: ['https://api.example.com'],
                resourceDomains: [],
                frameDomains: [],
                baseUriDomains: [],
            },
        })
    })

    test('without a proxy, a ready message from the frame does nothing', () => {
        const { host, frame, sent } = setup()
        host.onMessage({ source: frame, data: { jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready' } })
        expect(sent()).toEqual([])
    })
})

describe('the theme the view is told (AT-3209)', () => {
    // A switchable mode the host reads and subscribes to, like Themes/colorMode.
    function themeSource(initial) {
        let theme = initial
        const listeners = new Set()
        return {
            getTheme: () => theme,
            subscribeTheme: jest.fn(listener => {
                listeners.add(listener)
                return () => listeners.delete(listener)
            }),
            set: next => {
                theme = next
                listeners.forEach(listener => listener())
            },
            listenerCount: () => listeners.size,
        }
    }

    const initialize = async fromFrame => {
        fromFrame({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: {} })
        await flush()
        fromFrame({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    }

    const contextChanges = sent => sent().filter(message => message.method === 'ui/notifications/host-context-changed')

    test('a view opened in dark mode gets theme dark and the standard style variables', async () => {
        const source = themeSource('dark')
        const { fromFrame, sent } = setup({ ...source, lightDark: true })
        await initialize(fromFrame)
        const { hostContext } = sent()[0].result
        expect(hostContext.theme).toBe('dark')
        const { variables } = hostContext.styles
        expect(variables).toMatchObject({
            '--color-background-primary': `light-dark(${LIGHT_PALETTE.Surface}, ${DARK_PALETTE.Surface})`,
            '--color-text-primary': `light-dark(${LIGHT_PALETTE.Text01}, ${DARK_PALETTE.Text01})`,
            '--color-border-primary': `light-dark(${LIGHT_PALETTE.Grey400}, ${DARK_PALETTE.Grey400})`,
            '--font-sans': expect.stringMatching(/^Roboto, .*sans-serif$/),
            '--border-radius-sm': '4px',
        })
        expect(Object.keys(variables).filter(name => !SPEC_STYLE_VARIABLES.includes(name))).toEqual([])
        for (const group of ['background', 'text', 'border', 'ring']) {
            const specNames = SPEC_STYLE_VARIABLES.filter(name => name.startsWith(`--color-${group}-`))
            expect(specNames.filter(name => !variables[name])).toEqual([])
        }
        // The frame cannot read the app's custom properties: only concrete values go out.
        expect(JSON.stringify(variables)).not.toMatch(/var\(/)
    })

    test('a browser without light-dark() gets the concrete colors of the current theme', () => {
        const dark = mcpAppStyleVariables('dark', { lightDark: false })
        const light = mcpAppStyleVariables('light', { lightDark: false })
        expect(dark['--color-background-primary']).toBe(DARK_PALETTE.Surface)
        expect(dark['--color-text-primary']).toBe(DARK_PALETTE.Text01)
        expect(dark['--color-text-info']).toBe(DARK_PALETTE.AccentText)
        expect(light['--color-background-primary']).toBe(LIGHT_PALETTE.Surface)
        expect(light['--color-text-primary']).toBe(LIGHT_PALETTE.Text01)
        for (const variables of [dark, light]) {
            expect(Object.values(variables).filter(value => /var\(|light-dark\(/.test(value))).toEqual([])
        }
    })

    test('text stays readable on the surface and status text on its own tint, in both modes', () => {
        const pairs = []
        for (const theme of ['light', 'dark']) {
            const v = mcpAppStyleVariables(theme, { lightDark: false })
            for (const name of ['primary', 'secondary', 'info', 'danger', 'success', 'warning']) {
                pairs.push([
                    theme,
                    `text-${name} on background-primary`,
                    v[`--color-text-${name}`],
                    v['--color-background-primary'],
                ])
            }
            for (const name of ['info', 'danger', 'success', 'warning', 'inverse']) {
                pairs.push([
                    theme,
                    `text-${name} on background-${name}`,
                    v[`--color-text-${name}`],
                    v[`--color-background-${name}`],
                ])
            }
        }
        const unreadable = pairs
            .map(([theme, what, text, background]) => [theme, what, Number(contrastRatio(text, background).toFixed(2))])
            .filter(([, , ratio]) => !(ratio >= 4.5))
        expect(unreadable).toEqual([])
    })

    test('a theme switch while the view is open sends host-context-changed, once per change', async () => {
        const source = themeSource('light')
        const { host, fromFrame, sent } = setup({ ...source, lightDark: false })
        // Before the handshake there is nothing to notify: ui/initialize carries the theme of its moment.
        source.set('dark')
        expect(sent()).toEqual([])
        await initialize(fromFrame)
        expect(sent()[0].result.hostContext.theme).toBe('dark')

        source.set('light')
        source.set('light')
        expect(contextChanges(sent)).toEqual([
            {
                jsonrpc: '2.0',
                method: 'ui/notifications/host-context-changed',
                params: { theme: 'light', styles: { variables: mcpAppStyleVariables('light', { lightDark: false }) } },
            },
        ])
        source.set('dark')
        expect(contextChanges(sent)).toHaveLength(2)
        expect(contextChanges(sent)[1].params).toMatchObject({
            theme: 'dark',
            styles: { variables: { '--color-background-primary': DARK_PALETTE.Surface } },
        })

        host.dispose()
        expect(source.listenerCount()).toBe(0)
        source.set('light')
        expect(contextChanges(sent)).toHaveLength(2)
    })

    test('a switch between ui/initialize and initialized is sent once the view is ready, not before', async () => {
        const source = themeSource('light')
        const { fromFrame, sent } = setup({ ...source, lightDark: false })
        fromFrame({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: {} })
        await flush()
        source.set('dark')
        expect(contextChanges(sent)).toEqual([])
        fromFrame({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
        expect(contextChanges(sent)).toEqual([
            expect.objectContaining({ params: expect.objectContaining({ theme: 'dark' }) }),
        ])
    })

    test('follows the app’s Auto/Light/Dark preference by default', async () => {
        setColorModePreference('dark')
        try {
            const { host, fromFrame, sent } = setup()
            await initialize(fromFrame)
            expect(sent()[0].result.hostContext.theme).toBe('dark')
            setColorModePreference('light')
            expect(contextChanges(sent)).toEqual([
                expect.objectContaining({ params: expect.objectContaining({ theme: 'light' }) }),
            ])
            host.dispose()
        } finally {
            setColorModePreference('auto')
        }
    })
})
