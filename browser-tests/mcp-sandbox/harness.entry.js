/**
 * The "app" page of the MCP Apps sandbox test (AT-3209): the REAL host (mcpAppHost.js) and the REAL
 * origin choice (mcpAppSandbox.js), framing the REAL proxy (hosting/mcp-sandbox/public) the way
 * McpAppFrame does. `window.mountView` mounts one view; what each view's host received is in
 * `window.__records[name]`.
 */
import { createMcpAppHost } from '../../components/ChatsView/ChatDV/EditorView/mcpAppHost'
import {
    MCP_SANDBOX_PROXY_FRAME_SANDBOX,
    mcpSandboxTarget,
} from '../../components/ChatsView/ChatDV/EditorView/mcpAppSandbox'

window.__records = {}

window.mountView = ({ name, sharedOrigin, perServerOrigin = null, originHash = null, html, viewSandbox }) => {
    const target = mcpSandboxTarget(
        { enabled: true, sharedOrigin, perServerOrigin, production: false },
        { originHash },
        { appHostname: window.location.hostname }
    )
    if (!target) throw new Error(`No sandbox origin for ${name}`)
    const record = { origin: target.origin, ready: false, calls: [] }
    window.__records[name] = record
    const frame = document.createElement('iframe')
    frame.name = name
    frame.src = `${target.origin}/`
    frame.setAttribute('sandbox', MCP_SANDBOX_PROXY_FRAME_SANDBOX)
    frame.setAttribute('referrerpolicy', 'no-referrer')
    frame.style.width = '400px'
    frame.style.height = '200px'
    const host = createMcpAppHost({
        getFrameWindow: () => frame.contentWindow,
        frameOrigin: target.origin,
        sandboxResource: { html, csp: {}, permissions: {}, sandbox: viewSandbox || target.viewSandbox },
        onSandboxReady: () => (record.ready = true),
        toolName: 'probe',
        toolData: {
            status: null,
            partialArguments: null,
            toolArguments: { server: name },
            toolResult: { content: [{ type: 'text', text: `result for ${name}` }] },
            cancelReason: null,
        },
        language: 'en',
        callTool: async (toolName, args) => {
            record.calls.push({ name: toolName, args })
            return { content: [{ type: 'text', text: 'ok' }] }
        },
        onSize: () => {},
        onDisplayMode: () => 'inline',
        getDisplayMode: () => 'inline',
        getTheme: () => 'light',
        subscribeTheme: () => () => {},
        lightDark: false,
    })
    window.addEventListener('message', host.onMessage)
    document.body.appendChild(frame)
    return target
}

window.__harnessReady = true
