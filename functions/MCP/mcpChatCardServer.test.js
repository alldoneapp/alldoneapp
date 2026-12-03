'use strict'

// Chat cards in MCP Apps hosts (AT-3209, docs/claude/mcp.md "Chat cards over MCP"): how the MCP
// server offers the `ui://alldone/card` view, and that a client which does not render views sees
// exactly what it saw before. The view and the card builders have their own tests
// (mcpChatCardApp.test.js).

const mockDocs = new Map()
const mockUpdates = []

jest.mock('firebase-admin', () => ({
    auth: jest.fn(() => ({ verifyIdToken: jest.fn().mockRejectedValue(new Error('not a Firebase ID token')) })),
    firestore: jest.fn(() => ({
        doc: jest.fn(path => ({
            get: jest.fn(async () => ({ exists: mockDocs.has(path), data: () => mockDocs.get(path) })),
        })),
        collection: jest.fn(collection => ({
            doc: jest.fn(id => {
                const path = `${collection}/${id}`
                return {
                    get: jest.fn(async () => ({ exists: mockDocs.has(path), data: () => mockDocs.get(path) })),
                    update: jest.fn(async data => {
                        mockUpdates.push({ path, data })
                        mockDocs.set(path, { ...mockDocs.get(path), ...data })
                    }),
                }
            }),
        })),
    })),
    app: jest.fn(() => ({ options: { projectId: 'alldonealeph' } })),
}))

jest.mock('./auth/cloudOAuth.js', () => ({
    CloudOAuthHandler: jest.fn().mockImplementation(() => ({})),
    CloudSessionManager: jest.fn().mockImplementation(() => ({})),
    UserSessionManager: jest.fn().mockImplementation(() => ({})),
}))

jest.mock('./config/environments.js', () => ({
    getEnvironmentConfig: jest.fn(() => ({ mcpBaseUrl: 'https://my.alldone.app' })),
}))

jest.mock('firebase-functions/params', () => ({
    defineString: jest.fn(() => ({ value: jest.fn(() => '') })),
}))

const mockExecuteToolNatively = jest.fn()
jest.mock('../Assistant/assistantHelper', () => ({ executeToolNatively: mockExecuteToolNatively }))

const { CARD_RESOURCE_URI, MCP_APP_MIME_TYPE, MCP_UI_EXTENSION } = require('./mcpChatCardApp')

const ACCESS_TOKEN = 'mcp_access_1'
const REFRESH_TOKEN = 'mcp_refresh_1'
const VIEW_CAPABILITIES = { extensions: { [MCP_UI_EXTENSION]: { mimeTypes: [MCP_APP_MIME_TYPE] } } }

const storeToken = (fields = {}) => {
    mockDocs.set(`oauthTokens/${ACCESS_TOKEN}`, {
        userId: 'user-1',
        refreshToken: REFRESH_TOKEN,
        expiresAt: { toDate: () => new Date('2100-01-01T00:00:00Z') },
        ...fields,
    })
    mockDocs.set(`oauthRefreshTokens/${REFRESH_TOKEN}`, { userId: 'user-1' })
}

const buildRequest = () => ({ headers: { authorization: `Bearer ${ACCESS_TOKEN}`, 'user-agent': 'test' } })

const TASKS_RESULT = {
    tasks: [{ id: 't1', name: 'Release notes', projectName: 'Alldone', dueDate: Date.UTC(2026, 11, 3, 12) }],
    count: 1,
    totalCount: 1,
}

let server
let originalSetTimeout

beforeAll(() => {
    // The server schedules session cleanup on construction.
    originalSetTimeout = global.setTimeout
    global.setTimeout = jest.fn(() => 0)
})

afterAll(() => {
    global.setTimeout = originalSetTimeout
})

beforeEach(() => {
    mockDocs.clear()
    mockUpdates.length = 0
    mockExecuteToolNatively.mockReset()
    mockDocs.set('users/user-1', { timezone: 1, language: 'en' })
    const { AlldoneSimpleMCPServer } = require('./mcpServerSimple')
    server = new AlldoneSimpleMCPServer()
    server.checkRateLimits = jest.fn().mockResolvedValue({ allowed: true })
    server.getUserProjectList = jest.fn().mockResolvedValue([{ id: 'p1', name: 'Alldone' }])
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => jest.restoreAllMocks())

const rpc = (method, params = {}, request = buildRequest()) =>
    server.handleSingleJsonRpc({ jsonrpc: '2.0', id: 1, method, params }, request)

const initialize = capabilities =>
    rpc('initialize', { protocolVersion: '2025-03-26', clientInfo: { name: 'claude-ai' }, capabilities })

describe('which clients render views', () => {
    test('initialize remembers it on the access and refresh token, and only writes a change', async () => {
        storeToken({ mcpClientName: 'claude-ai' })

        await initialize(VIEW_CAPABILITIES)
        expect(mockUpdates).toEqual([
            { path: `oauthTokens/${ACCESS_TOKEN}`, data: { mcpUiSupport: true } },
            { path: `oauthRefreshTokens/${REFRESH_TOKEN}`, data: { mcpUiSupport: true } },
        ])

        // The next, stateless request knows it from the token.
        const request = buildRequest()
        await server.getAuthenticatedUserForClient(request)
        expect(server.clientRendersMcpApps(request)).toBe(true)

        await initialize(VIEW_CAPABILITIES)
        expect(mockUpdates).toHaveLength(2)

        // A client that stops saying so stops getting views.
        await initialize({})
        expect(mockUpdates.slice(2)).toEqual([
            { path: `oauthTokens/${ACCESS_TOKEN}`, data: { mcpUiSupport: false } },
            { path: `oauthRefreshTokens/${REFRESH_TOKEN}`, data: { mcpUiSupport: false } },
        ])
    })

    test('a client that never said so writes nothing and gets no views', async () => {
        storeToken({ mcpClientName: 'claude-ai' })
        await initialize({ extensions: { [MCP_UI_EXTENSION]: { mimeTypes: ['text/html'] } } })
        await initialize(undefined)
        expect(mockUpdates).toEqual([])

        const request = buildRequest()
        await server.getAuthenticatedUserForClient(request)
        expect(server.clientRendersMcpApps(request)).toBe(false)
        expect(server.clientRendersMcpApps({})).toBe(false)
    })
})

describe('a client that renders views', () => {
    beforeEach(() => storeToken({ mcpUiSupport: true }))

    test('sees the view on a few object tools, and the full card schema on add_chat_comment', async () => {
        const { result } = await rpc('tools/list')
        const withView = result.tools.filter(tool => tool._meta).map(tool => tool.name)
        expect(withView.sort()).toEqual(['add_chat_comment', 'create_task', 'get_goals', 'get_tasks', 'update_task'])
        const getTasks = result.tools.find(tool => tool.name === 'get_tasks')
        expect(getTasks._meta).toEqual({ ui: { resourceUri: CARD_RESOURCE_URI }, 'ui/resourceUri': CARD_RESOURCE_URI })

        const addComment = result.tools.find(tool => tool.name === 'add_chat_comment')
        const cardSchema = addComment.inputSchema.properties.ui
        expect(cardSchema.properties.components.items.anyOf.length).toBeGreaterThan(10)
        expect(cardSchema.description).toMatch(/exactly one id "root"/)
    })

    test('lists the view, and reads it as an MCP App page with no outside origin allowed', async () => {
        const listed = await rpc('resources/list')
        expect(listed.result.resources[0]).toEqual({
            uri: CARD_RESOURCE_URI,
            name: 'Alldone card',
            description: expect.any(String),
            mimeType: MCP_APP_MIME_TYPE,
        })

        const read = await rpc('resources/read', { uri: CARD_RESOURCE_URI })
        const [content] = read.result.contents
        expect(content).toEqual({
            uri: CARD_RESOURCE_URI,
            mimeType: 'text/html;profile=mcp-app',
            text: expect.stringMatching(/^<!doctype html>/i),
            _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true } },
        })
    })

    test('gets the card next to the unchanged text of a tool result', async () => {
        mockExecuteToolNatively.mockResolvedValue(TASKS_RESULT)
        const { result } = await rpc('tools/call', { name: 'get_tasks', arguments: {} })

        expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(TASKS_RESULT, null, 2) }])
        expect(result.structuredContent).toEqual({
            alldoneCard: expect.objectContaining({ catalogId: 'https://alldone.app/a2ui/catalogs/chat/v1' }),
            objects: {},
            appOrigin: 'https://my.alldone.app',
        })
        const table = result.structuredContent.alldoneCard.surface.createSurface.components.find(
            component => component.component === 'Table'
        )
        // The user's time zone (UTC+1) and language, read once for the call.
        expect(table.rows).toEqual([['Release notes', 'Alldone', '2026-12-03']])
    })

    test('gets no card for another tool, or for a failed call', async () => {
        mockExecuteToolNatively.mockResolvedValue({ notes: [] })
        expect((await rpc('tools/call', { name: 'get_notes', arguments: {} })).result.structuredContent).toBeUndefined()

        mockExecuteToolNatively.mockRejectedValue(new Error('boom'))
        const failed = await rpc('tools/call', { name: 'get_tasks', arguments: {} })
        expect(failed.result.isError).toBe(true)
        expect(failed.result.structuredContent).toBeUndefined()
    })
})

describe('any other client is unaffected', () => {
    beforeEach(() => storeToken())

    test('tools/list carries no _meta, resources/list no view', async () => {
        const { result } = await rpc('tools/list')
        expect(result.tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['get_tasks', 'add_chat_comment']))
        expect(result.tools.filter(tool => '_meta' in tool)).toEqual([])
        const listed = await rpc('resources/list')
        expect(listed.result.resources.map(resource => resource.uri)).toEqual([
            'alldone://projects/',
            'alldone://user/profile',
            'alldone://user/projects',
        ])
    })

    test('a tool result has its text only', async () => {
        mockExecuteToolNatively.mockResolvedValue(TASKS_RESULT)
        const { result } = await rpc('tools/call', { name: 'get_tasks', arguments: {} })
        expect(result).toEqual({ content: [{ type: 'text', text: JSON.stringify(TASKS_RESULT, null, 2) }] })
    })

    test('an unauthenticated discovery request gets neither', async () => {
        const anonymous = { headers: {} }
        const { result } = await rpc('tools/list', {}, anonymous)
        expect(result.tools.filter(tool => '_meta' in tool)).toEqual([])
        const listed = await rpc('resources/list', {}, anonymous)
        expect(listed.result.resources.map(resource => resource.uri)).not.toContain(CARD_RESOURCE_URI)
    })
})
