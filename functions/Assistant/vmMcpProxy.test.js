const {
    handleVmMcpRequest,
    buildVmMcpAccess,
    describeVmProjectTools,
    findSharedBrowserTools,
    isAlldoneMcpServerUrl,
    selectVmMcpServers,
    listVmMcpTools,
    mergeVmTargets,
    pickDeclaredArgs,
    MAX_NATIVE_RESULT_CHARS,
    mintVmMcpToken,
    verifyVmMcpToken,
    getVmMcpProxyUrl,
    _toolCache,
} = require('./vmMcpProxy')
const { mintProxyToken, verifyProxyToken } = require('./vmLlmProxy')
const { getToolSchemas } = require('./toolSchemas')
// The chat's own grant logic; only loading the assistant document is faked.
const { isToolAllowedForExecution, filterAllowedToolsForRuntimeContext } = require('./assistantHelper')

const SECRET = 'test-signing-secret'
const ENV = { VM_PROXY_SIGNING_SECRET: SECRET, VM_LLM_PROXY_BASE_URL: 'https://proxy.example/vmLlmProxy' }
const NOW = 1_800_000_000_000
const STORY_URL = 'https://alldone.team/mcp'
const ALLDONE_ORIGINS = ['https://my.alldone.app']
const ALLDONE_MCP_URL = 'https://my.alldone.app/mcpServer'
const BROWSER_NAMES = [
    'browser_navigate',
    'browser_inspect',
    'browser_click',
    'browser_type',
    'browser_wait',
    'browser_screenshot',
]

// The browser tools as Alldone's MCP server lists them: each takes the taskId that binds the session.
const alldoneBrowserTool = name => ({
    name,
    description: `${name} in the shared Alldone browser`,
    inputSchema: {
        type: 'object',
        properties: { taskId: { type: 'string' }, url: { type: 'string' } },
    },
})
// Playwright MCP uses the same names for a browser nobody can watch, without taskId.
const playwrightBrowserTool = name => ({
    name,
    description: `${name} (Playwright)`,
    inputSchema: { type: 'object', properties: { url: { type: 'string' } } },
})

const specialist = (id, family, extra = {}) => ({
    id,
    data: {
        allowedTools: ['mcp_servers'],
        mcpServers: [
            {
                id: `alldone-team-${family}`,
                label: 'alldone.team',
                url: STORY_URL,
                authType: 'alldone_app',
                appIds: [family],
                managedBy: 'alldone.team',
            },
        ],
        ...extra,
    },
})

const appTool = (name, app) => ({
    name,
    description: `${name} tool`,
    inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
    _meta: { 'team.alldone/app': { id: app, name: app === 'story' ? 'Story Builder' : app, summary: `${app} app` } },
})

function fakeDb({ docs = {}, collections = {} } = {}) {
    return {
        doc: path => ({
            get: async () => ({ exists: Object.prototype.hasOwnProperty.call(docs, path), data: () => docs[path] }),
        }),
        collection: path => ({
            get: async () => ({
                docs: (collections[path] || []).map(item => ({ id: item.id, data: () => item.data })),
            }),
        }),
    }
}

function fakeRes() {
    const res = { statusCode: 200, headers: {}, body: undefined, ended: false }
    res.status = code => {
        res.statusCode = code
        return res
    }
    res.json = body => {
        res.body = body
        return res
    }
    res.send = body => {
        res.body = body
        return res
    }
    res.end = () => {
        res.ended = true
        return res
    }
    res.set = (key, value) => {
        res.headers[key] = value
        return res
    }
    return res
}

const fakeReq = ({ method = 'POST', token, body }) => {
    const headers = token ? { authorization: `Bearer ${token}` } : {}
    return { method, body, get: name => headers[String(name).toLowerCase()] }
}

const jobToken = (overrides = {}) =>
    mintVmMcpToken({ correlationId: 'job-1', userId: 'user-1', expiresAtMs: NOW + 60_000, ...overrides }, ENV)

function setup({
    job = {},
    project = { userIds: ['user-1'] },
    assistants = null,
    tools = null,
    // What getAssistantForChat returns for the invoking assistant (its Tools Access).
    invoker = { uid: 'cto', allowedTools: ['mcp_servers'] },
    nativeResult = { ok: true },
} = {}) {
    _toolCache.clear()
    const db = fakeDb({
        docs: {
            'users/user-1': { timezone: 60 },
            'pendingWebhooks/job-1': {
                kind: 'vm_job',
                userId: 'user-1',
                projectId: 'p1',
                assistantId: 'cto',
                status: 'running',
                ...job,
            },
            ...(project ? { 'projects/p1': project } : {}),
        },
        collections: {
            'assistants/p1/items': assistants || [
                { id: 'cto', data: { allowedTools: ['mcp_servers'], mcpServers: [] } },
                specialist('connor', 'story'),
            ],
        },
    })
    const listTools = jest.fn(
        async () => tools || [appTool('story_create', 'story'), appTool('judy_jobs_list', 'judy')]
    )
    const callTool = jest.fn(async (server, secret, name, args) => ({
        content: [{ type: 'text', text: `${name}:${JSON.stringify(args)}` }],
        structuredContent: { ok: true },
    }))
    const resolveMcpSecret = jest.fn(async ({ authType }) =>
        authType === 'alldone_app' ? { token: 'user-token' } : { token: 'stored' }
    )
    const executeToolNatively = jest.fn(async () => nativeResult)
    const assistantState = { current: invoker }
    const getAssistantForChat = jest.fn(async () => assistantState.current)
    const deps = {
        mcpClient: { listTools, callTool },
        resolveMcpSecret,
        executeToolNatively,
        getAssistantForChat,
        filterAllowedToolsForRuntimeContext,
        isToolAllowedForExecution,
        getToolSchemas,
        alldoneMcpOrigins: ALLDONE_ORIGINS,
    }
    const send = async (body, { token = jobToken(), method = 'POST' } = {}) => {
        const res = fakeRes()
        await handleVmMcpRequest(fakeReq({ method, token, body }), res, { db, env: ENV, deps, nowMs: NOW })
        return res
    }
    return {
        db,
        deps,
        listTools,
        callTool,
        resolveMcpSecret,
        executeToolNatively,
        getAssistantForChat,
        assistantState,
        send,
    }
}

describe('vmMcpProxy tokens and URL', () => {
    test('a project-tools token is only valid on this proxy, and an LLM token is not valid here', () => {
        const mcpToken = jobToken()
        expect(verifyVmMcpToken(mcpToken, { env: ENV, nowMs: NOW }).valid).toBe(true)
        expect(verifyProxyToken(mcpToken, { expectedAgent: 'claude', env: ENV, nowMs: NOW }).valid).toBe(false)
        expect(verifyProxyToken(mcpToken, { expectedAgent: 'codex', env: ENV, nowMs: NOW }).valid).toBe(false)

        const llmToken = mintProxyToken(
            { correlationId: 'job-1', agent: 'claude', userId: 'user-1', expiresAtMs: NOW + 60_000 },
            ENV
        )
        expect(verifyVmMcpToken(llmToken, { env: ENV, nowMs: NOW })).toEqual({ valid: false, reason: 'agent' })
    })

    test('an expired token is rejected', () => {
        expect(verifyVmMcpToken(jobToken({ expiresAtMs: NOW - 1 }), { env: ENV, nowMs: NOW }).valid).toBe(false)
    })

    test('the URL follows an LLM proxy override and is derived otherwise', () => {
        expect(getVmMcpProxyUrl(ENV)).toBe('https://proxy.example/vmMcpProxy')
        const previous = process.env.GCLOUD_PROJECT
        process.env.GCLOUD_PROJECT = 'alldonestaging'
        try {
            expect(getVmMcpProxyUrl({ VM_PROXY_SIGNING_SECRET: SECRET })).toBe(
                'https://europe-west1-alldonestaging.cloudfunctions.net/vmMcpProxy'
            )
            // An override that is not the LLM proxy's own URL says nothing about this function.
            expect(
                getVmMcpProxyUrl({ VM_PROXY_SIGNING_SECRET: SECRET, VM_LLM_PROXY_BASE_URL: 'https://tunnel.example' })
            ).toBe('https://europe-west1-alldonestaging.cloudfunctions.net/vmMcpProxy')
        } finally {
            if (previous === undefined) delete process.env.GCLOUD_PROJECT
            else process.env.GCLOUD_PROJECT = previous
        }
    })

    test('buildVmMcpAccess mints a token for the job, or gives none without a signing secret', () => {
        const access = buildVmMcpAccess({
            vmJob: { correlationId: 'job-1', requestUserId: 'user-1' },
            ttlMs: 60_000,
            env: ENV,
        })
        expect(access).toMatchObject({ serverName: 'project_tools', url: 'https://proxy.example/vmMcpProxy' })
        expect(verifyVmMcpToken(access.token, { env: ENV }).payload).toMatchObject({ cid: 'job-1', uid: 'user-1' })
        expect(buildVmMcpAccess({ vmJob: { correlationId: 'job-1', requestUserId: 'user-1' }, env: {} })).toBeNull()
    })
})

describe('selectVmMcpServers', () => {
    test("offers the invoking assistant's own servers and every specialist's alldone.team server", () => {
        const servers = selectVmMcpServers(
            [
                {
                    id: 'cto',
                    data: {
                        allowedTools: ['mcp_servers'],
                        mcpServers: [
                            { id: 'linear', label: 'Linear', url: 'https://mcp.linear.app/mcp', authType: 'oauth' },
                            { id: 'off', url: 'https://off.example/mcp', authType: 'bearer', enabled: false },
                        ],
                    },
                },
                specialist('connor', 'story'),
                specialist('judy', 'judy'),
            ],
            'cto'
        )
        expect(servers).toEqual([
            {
                server: { id: 'linear', label: 'Linear', url: 'https://mcp.linear.app/mcp', authType: 'oauth' },
                ownerAssistantId: 'cto',
            },
            {
                server: expect.objectContaining({ url: STORY_URL, authType: 'alldone_app', appIds: ['story', 'judy'] }),
                ownerAssistantId: null,
            },
        ])
    })

    test("never offers another assistant's own servers: their stored credential belongs to that assistant", () => {
        const servers = selectVmMcpServers(
            [
                { id: 'cto', data: { allowedTools: ['mcp_servers'], mcpServers: [] } },
                {
                    id: 'other',
                    data: {
                        allowedTools: ['mcp_servers'],
                        mcpServers: [
                            { id: 'gh', url: 'https://gh.example/mcp', authType: 'bearer' },
                            // alldone_app, but added by hand: not a specialist's managed entry.
                            { id: 'team', url: STORY_URL, authType: 'alldone_app' },
                        ],
                    },
                },
            ],
            'cto'
        )
        expect(servers).toEqual([])
    })

    test('skips assistants whose Tools Access has MCP servers off', () => {
        expect(selectVmMcpServers([specialist('connor', 'story', { allowedTools: [] })], 'cto')).toEqual([])
    })

    test('an alldone.team entry without appIds lifts the app filter for the merged entry', () => {
        const [entry] = selectVmMcpServers(
            [
                {
                    id: 'cto',
                    data: {
                        allowedTools: ['mcp_servers'],
                        mcpServers: [{ id: 'own-team', url: `${STORY_URL}/`, authType: 'alldone_app' }],
                    },
                },
                specialist('connor', 'story'),
            ],
            'cto'
        )
        expect(entry.server.appIds).toBeUndefined()
    })
})

describe('listVmMcpTools', () => {
    test('keeps the app filter, hides view-only tools and prefixes a name two servers share', async () => {
        const listTools = jest.fn(async server =>
            server.id === 'linear'
                ? [{ name: 'story_create', description: 'Linear clash' }, { name: 'list_issues' }]
                : [
                      appTool('story_create', 'story'),
                      appTool('judy_jobs_list', 'judy'),
                      {
                          ...appTool('story_view', 'story'),
                          _meta: { ...appTool('x', 'story')._meta, ui: { visibility: ['app'] } },
                      },
                  ]
        )
        const targets = await listVmMcpTools({
            servers: [
                {
                    server: { id: 'linear', label: 'Linear', url: 'https://mcp.linear.app/mcp', authType: 'oauth' },
                    ownerAssistantId: 'cto',
                },
                {
                    server: {
                        id: 'team',
                        label: 'alldone.team',
                        url: STORY_URL,
                        authType: 'alldone_app',
                        appIds: ['story'],
                    },
                    ownerAssistantId: null,
                },
            ],
            projectId: 'p1',
            requestUserId: 'user-1',
            deps: { mcpClient: { listTools }, resolveMcpSecret: async () => ({ token: 't' }) },
        })
        expect(targets.map(target => target.name)).toEqual([
            'linear__story_create',
            'list_issues',
            'alldone_team__story_create',
        ])
        expect(targets[2]).toMatchObject({ remoteName: 'story_create', appName: 'Story Builder' })
    })

    test('a server that fails to list is skipped', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        const targets = await listVmMcpTools({
            servers: [
                {
                    server: { id: 'broken', url: 'https://broken.example/mcp', authType: 'none' },
                    ownerAssistantId: 'cto',
                },
            ],
            projectId: 'p1',
            requestUserId: 'user-1',
            deps: {
                mcpClient: { listTools: async () => Promise.reject(new Error('down')) },
                resolveMcpSecret: async () => null,
            },
        })
        expect(targets).toEqual([])
        warn.mockRestore()
    })
})

describe('describeVmProjectTools', () => {
    test("names the apps the run gets, from the project's specialists", async () => {
        const { db, deps } = setup()
        const context = await describeVmProjectTools({
            projectId: 'p1',
            assistantId: 'cto',
            requestUserId: 'user-1',
            db,
            deps,
        })
        expect(context).toEqual({
            enabled: true,
            serverName: 'project_tools',
            toolCount: 1,
            apps: [{ name: 'Story Builder', summary: 'story app', toolCount: 1 }],
            sharedBrowser: null,
        })
    })

    const ctoWithServer = (url, extra = {}) => [
        {
            id: 'cto',
            data: {
                allowedTools: ['mcp_servers'],
                mcpServers: [{ id: 'own', label: 'Own', url, authType: 'bearer', ...extra }],
            },
        },
    ]

    test("reports the shared browser when Alldone's MCP server offers the browser tools", async () => {
        const { db, deps } = setup({
            assistants: ctoWithServer(ALLDONE_MCP_URL),
            tools: [...BROWSER_NAMES.map(alldoneBrowserTool), appTool('get_tasks', 'alldone')],
        })
        const context = await describeVmProjectTools({
            projectId: 'p1',
            assistantId: 'cto',
            requestUserId: 'user-1',
            db,
            deps,
        })
        expect(context.sharedBrowser).toEqual({ toolNames: BROWSER_NAMES })
        expect(context.toolCount).toBe(7)
    })

    test('reports no shared browser when only other MCP tools are there, even ones called browser_*', async () => {
        const { db, deps } = setup({
            assistants: ctoWithServer('https://playwright.example/mcp'),
            tools: BROWSER_NAMES.map(playwrightBrowserTool),
        })
        const context = await describeVmProjectTools({
            projectId: 'p1',
            assistantId: 'cto',
            requestUserId: 'user-1',
            db,
            deps,
        })
        expect(context.enabled).toBe(true)
        expect(context.sharedBrowser).toBeNull()
    })

    test('is null when the project offers no tools', async () => {
        const { db, deps } = setup({ assistants: [{ id: 'cto', data: { allowedTools: [] } }] })
        expect(
            await describeVmProjectTools({ projectId: 'p1', assistantId: 'cto', requestUserId: 'user-1', db, deps })
        ).toBeNull()
    })
})

describe('findSharedBrowserTools (AT-3141)', () => {
    const target = (remoteName, { url = ALLDONE_MCP_URL, name = remoteName, tool = null } = {}) => ({
        name,
        remoteName,
        server: { id: 'own', url },
        definition: { name, inputSchema: (tool || alldoneBrowserTool(remoteName)).inputSchema },
    })

    test("finds the complete browser family on Alldone's own MCP server, under the names the agent sees", () => {
        const targets = BROWSER_NAMES.map(name =>
            target(name, { name: name === 'browser_click' ? 'alldone__browser_click' : name })
        )
        expect(findSharedBrowserTools(targets, ALLDONE_ORIGINS)).toEqual({
            toolNames: BROWSER_NAMES.map(name => (name === 'browser_click' ? 'alldone__browser_click' : name)),
        })
    })

    test('no tools at all means no shared browser', () => {
        expect(findSharedBrowserTools([], ALLDONE_ORIGINS)).toBeNull()
        expect(findSharedBrowserTools(undefined, ALLDONE_ORIGINS)).toBeNull()
    })

    test('a browser_* family on another server is not the shared browser', () => {
        const targets = BROWSER_NAMES.map(name => target(name, { url: 'https://playwright.example/mcp' }))
        expect(findSharedBrowserTools(targets, ALLDONE_ORIGINS)).toBeNull()
    })

    test('tools without taskId cannot be bound to the task and do not count', () => {
        const targets = BROWSER_NAMES.map(name => target(name, { tool: playwrightBrowserTool(name) }))
        expect(findSharedBrowserTools(targets, ALLDONE_ORIGINS)).toBeNull()
    })

    test('a partial family fails closed', () => {
        const targets = BROWSER_NAMES.filter(name => name !== 'browser_inspect').map(name => target(name))
        expect(findSharedBrowserTools(targets, ALLDONE_ORIGINS)).toBeNull()
    })

    test("Alldone's MCP endpoint is matched by origin and path, not by host name alone", () => {
        expect(isAlldoneMcpServerUrl('https://my.alldone.app/mcpServer', ALLDONE_ORIGINS)).toBe(true)
        expect(isAlldoneMcpServerUrl('https://my.alldone.app/mcpServer/', ALLDONE_ORIGINS)).toBe(true)
        expect(isAlldoneMcpServerUrl('https://my.alldone.app/other', ALLDONE_ORIGINS)).toBe(false)
        expect(isAlldoneMcpServerUrl('https://my.alldone.app.evil.example/mcpServer', ALLDONE_ORIGINS)).toBe(false)
        expect(isAlldoneMcpServerUrl('http://my.alldone.app/mcpServer', ALLDONE_ORIGINS)).toBe(false)
        expect(isAlldoneMcpServerUrl('not a url', ALLDONE_ORIGINS)).toBe(false)
        expect(isAlldoneMcpServerUrl(ALLDONE_MCP_URL, [])).toBe(false)
    })
})

describe('handleVmMcpRequest', () => {
    beforeEach(() => {
        jest.spyOn(console, 'log').mockImplementation(() => {})
        jest.spyOn(console, 'warn').mockImplementation(() => {})
    })
    afterEach(() => jest.restoreAllMocks())

    test('rejects a request without a valid token', async () => {
        const { send } = setup()
        expect((await send({ jsonrpc: '2.0', id: 1, method: 'ping' }, { token: '' })).statusCode).toBe(401)
        const llmToken = mintProxyToken(
            { correlationId: 'job-1', agent: 'claude', userId: 'user-1', expiresAtMs: NOW + 60_000 },
            ENV
        )
        expect((await send({ jsonrpc: '2.0', id: 1, method: 'ping' }, { token: llmToken })).statusCode).toBe(401)
    })

    test("rejects a token for another user's job, a finished job, and a user who left the project", async () => {
        expect(
            (await setup().send({ jsonrpc: '2.0', id: 1, method: 'ping' }, { token: jobToken({ userId: 'mallory' }) }))
                .statusCode
        ).toBe(403)
        expect(
            (await setup({ job: { status: 'completed' } }).send({ jsonrpc: '2.0', id: 1, method: 'ping' })).statusCode
        ).toBe(403)
        expect(
            (await setup({ project: { userIds: ['someone-else'] } }).send({ jsonrpc: '2.0', id: 1, method: 'ping' }))
                .statusCode
        ).toBe(403)
    })

    test('answers GET with 405 (no server stream) and a notification with 202', async () => {
        const { send } = setup()
        const getRes = await send(undefined, { method: 'GET' })
        expect(getRes.statusCode).toBe(405)
        expect(getRes.headers.Allow).toBe('POST')
        const noteRes = await send({ jsonrpc: '2.0', method: 'notifications/initialized' })
        expect(noteRes.statusCode).toBe(202)
        expect(noteRes.ended).toBe(true)
    })

    test('initialize returns tool capabilities and the requested protocol version', async () => {
        const res = await setup().send({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: { protocolVersion: '2025-03-26' },
        })
        expect(res.body).toMatchObject({
            jsonrpc: '2.0',
            id: 1,
            result: { protocolVersion: '2025-03-26', capabilities: { tools: { listChanged: false } } },
        })
    })

    test("tools/list offers the specialist's own app only, listed as the requesting user", async () => {
        const { send, resolveMcpSecret } = setup()
        const res = await send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
        expect(res.body.result.tools.map(tool => tool.name)).toEqual(['story_create'])
        expect(res.body.result.tools[0]).toMatchObject({ inputSchema: { type: 'object' } })
        expect(res.body.result.tools[0]._meta).toBeUndefined()
        expect(resolveMcpSecret).toHaveBeenCalledWith(
            expect.objectContaining({ authType: 'alldone_app', requestUserId: 'user-1', serverUrl: STORY_URL })
        )
    })

    test('tools/call runs the remote tool and returns its result', async () => {
        const { send, callTool } = setup()
        const res = await send({
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'story_create', arguments: { id: 'x' } },
        })
        expect(callTool).toHaveBeenCalledWith(
            expect.objectContaining({ url: STORY_URL, appIds: ['story'] }),
            { token: 'user-token' },
            'story_create',
            { id: 'x' }
        )
        expect(res.body.result).toEqual({
            content: [{ type: 'text', text: 'story_create:{"id":"x"}' }],
            structuredContent: { ok: true },
        })
    })

    test('a tool outside the run, or a failing call, comes back as a tool error', async () => {
        const { send, callTool } = setup()
        const unknown = await send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'judy_jobs_list' } })
        expect(unknown.body.result).toMatchObject({ isError: true })
        expect(callTool).not.toHaveBeenCalled()

        callTool.mockRejectedValueOnce(new Error('upstream 500'))
        const failed = await send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'story_create' } })
        expect(failed.body.result).toMatchObject({ isError: true })
        expect(failed.body.result.content[0].text).toContain('upstream 500')
    })

    test('lists the tools once per job and minute, not on every call', async () => {
        const { send, listTools } = setup()
        await send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
        await send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'story_create' } })
        expect(listTools).toHaveBeenCalledTimes(1)
    })

    test('answers a batch with a batch and an unknown method with -32601', async () => {
        const res = await setup().send([
            { jsonrpc: '2.0', id: 1, method: 'ping' },
            { jsonrpc: '2.0', method: 'notifications/initialized' },
            { jsonrpc: '2.0', id: 2, method: 'resources/list' },
        ])
        expect(res.body).toEqual([
            { jsonrpc: '2.0', id: 1, result: {} },
            { jsonrpc: '2.0', id: 2, error: { code: -32601, message: 'Method not found: resources/list' } },
        ])
    })
})

// AT-3186: a VM run of the CTO could not call get_inbox_days. The CTO had `mcp_servers` on but no
// server configured, so the proxy offered nothing at all; native tools were never part of it. A VM
// run now inherits the invoking assistant's native tools, granted as in the chat, limited to those
// the adapter can run faithfully (vmNativeTools.js).
describe('native Alldone tools inherited from the invoking assistant (AT-3186)', () => {
    beforeEach(() => {
        jest.spyOn(console, 'log').mockImplementation(() => {})
        jest.spyOn(console, 'warn').mockImplementation(() => {})
    })
    afterEach(() => jest.restoreAllMocks())

    // Synthetic fixtures only, in the shape get_inbox_days returns: `days` days of `count` tasks.
    const syntheticInbox = (days, count) => ({
        detail: 'tasks',
        days: Array.from({ length: days }, (_, day) => ({
            date: `2026-01-0${day + 1}`,
            closed: true,
            taskCount: count,
            tasks: Array.from({ length: count }, (_, index) => ({
                key: `p-synthetic:d${day}t${index}`,
                projectId: 'p-synthetic',
                taskId: `d${day}t${index}`,
                name: `Synthetic task ${index} with a name long enough to look like a real one`,
                origin: ['self', 'calendar', 'email', 'other'][index % 4],
                timesPostponed: index % 9,
                recurrence: index % 5 === 0 ? 'daily' : 'never',
                isObservedTask: index % 7 === 0,
                prediction: { rec: 'keep', conf: 0.5, pDone: 0.2, pTriage: 0.3, basis: 'none', hardLimits: [] },
                outcome: { result: ['done', 'postponed', 'left', 'gone'][index % 4] },
            })),
            addedTasks: [],
        })),
    })

    const cto = allowedTools => ({ uid: 'cto', allowedTools })
    const onlyCto = allowedTools => [{ id: 'cto', data: { allowedTools, mcpServers: [] } }]
    const list = async send =>
        (await send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).body.result.tools.map(tool => tool.name)
    const call = (send, name, args = {}, options) =>
        send({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }, options)

    test('the CTO case: no MCP server, get_inbox_days granted, so the run now gets project tools', async () => {
        const allowed = ['mcp_servers', 'get_inbox_days', 'execute_task_in_vm']
        const { db, deps } = setup({ assistants: onlyCto(allowed), invoker: cto(allowed) })
        const context = await describeVmProjectTools({
            projectId: 'p1',
            assistantId: 'cto',
            requestUserId: 'user-1',
            db,
            deps,
        })
        expect(context).toMatchObject({ enabled: true, serverName: 'project_tools', toolCount: 1, sharedBrowser: null })
        expect(context.apps).toEqual([expect.objectContaining({ name: 'Alldone (read-only)', toolCount: 1 })])
    })

    test('discovery and execution parity: every granted read is listed and runs with the chat schema', async () => {
        const allowed = ['get_inbox_days', 'get_tasks', 'get_notes', 'search']
        const { send, executeToolNatively } = setup({ assistants: onlyCto(allowed), invoker: cto(allowed) })
        const listed = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
        const tools = listed.body.result.tools
        expect(tools.map(tool => tool.name).sort()).toEqual(['get_inbox_days', 'get_notes', 'get_tasks', 'search'])
        const chatSchema = getToolSchemas(['get_inbox_days'])[0].function
        expect(tools.find(tool => tool.name === 'get_inbox_days')).toMatchObject({
            description: chatSchema.description,
            inputSchema: chatSchema.parameters,
            annotations: { readOnlyHint: true, destructiveHint: false },
        })
        for (const tool of tools) {
            const res = await call(send, tool.name, {})
            expect(res.body.result.isError).toBeUndefined()
        }
        expect(executeToolNatively.mock.calls.map(args => args[0]).sort()).toEqual(tools.map(tool => tool.name).sort())
    })

    test('allowed read: runs as the job user with a server-built context; a large result is not cut', async () => {
        // About 7 days of 120 tasks: far over the chat ceiling (40k characters) and Claude's 25k tokens.
        const inbox = syntheticInbox(7, 120)
        const { send, executeToolNatively } = setup({ invoker: cto(['get_inbox_days']), nativeResult: inbox })
        const args = { startDate: '2026-01-01', endDate: '2026-01-07', detail: 'tasks' }
        const res = await call(send, 'get_inbox_days', args)
        expect(executeToolNatively).toHaveBeenCalledWith(
            'get_inbox_days',
            args,
            'p1',
            'cto',
            'user-1',
            {},
            expect.objectContaining({
                sourceChannel: 'vm_mcp',
                vmCorrelationId: 'job-1',
                projectId: 'p1',
                assistantId: 'cto',
                requestUserId: 'user-1',
                objectId: null,
            })
        )
        expect(res.body.result.isError).toBeUndefined()
        const text = res.body.result.content[0].text
        expect(text.length).toBe(JSON.stringify(inbox).length)
        expect(text.length).toBeGreaterThan(250_000)
        expect(JSON.parse(text)).toEqual(inbox)
    })

    test('an answer too large to send is an explicit error, never a cut answer', async () => {
        const huge = 'x'.repeat(MAX_NATIVE_RESULT_CHARS + 1)
        const { send } = setup({ invoker: cto(['get_inbox_days']), nativeResult: huge })
        const res = await call(send, 'get_inbox_days', { detail: 'tasks' })
        expect(res.body.result).toMatchObject({ isError: true })
        expect(res.body.result.content).toHaveLength(1)
        expect(res.body.result.content[0].text).toContain('Nothing was cut')
        expect(res.body.result.content[0].text.length).toBeLessThan(500)
    })

    test('revocation: switched off after the listing, the next call is refused within the cache minute', async () => {
        const { send, executeToolNatively, assistantState, getAssistantForChat } = setup({
            invoker: cto(['get_inbox_days']),
        })
        expect(await list(send)).toContain('get_inbox_days')
        assistantState.current = cto(['get_tasks'])
        const res = await call(send, 'get_inbox_days', { detail: 'summary' })
        expect(res.body.result).toMatchObject({ isError: true })
        expect(res.body.result.content[0].text).toContain('not available to this task')
        expect(executeToolNatively).not.toHaveBeenCalled()
        // Every read of the grant bypasses the assistant cache.
        for (const callArgs of getAssistantForChat.mock.calls) {
            expect(callArgs).toEqual(['p1', 'cto', 'user-1', { forceRefresh: true }])
        }
    })

    test('permission loss: a user who left the project, a finished job or a cancelled one reads nothing', async () => {
        for (const options of [
            { project: { userIds: ['someone-else'] } },
            { job: { status: 'completed' } },
            { job: { status: 'cancel_requested' } },
        ]) {
            const { send, executeToolNatively } = setup({ invoker: cto(['get_inbox_days']), ...options })
            expect((await call(send, 'get_inbox_days')).statusCode).toBe(403)
            expect(executeToolNatively).not.toHaveBeenCalled()
        }
    })

    test('missing config: no grant, no assistant, or the chat default assistant give no native tool', async () => {
        for (const invoker of [
            cto(['mcp_servers', 'get_tasks']),
            cto(undefined),
            null,
            { uid: 'default-assistant', allowedTools: ['get_inbox_days'] },
        ]) {
            const { send, executeToolNatively } = setup({ invoker })
            expect(await list(send)).not.toContain('get_inbox_days')
            const res = await call(send, 'get_inbox_days', { detail: 'tasks' })
            expect(res.body.result).toMatchObject({ isError: true })
            expect(executeToolNatively).not.toHaveBeenCalled()
        }
        // A job without an assistant has no grants to inherit.
        const { send, executeToolNatively } = setup({ invoker: cto(['get_inbox_days']), job: { assistantId: null } })
        expect(await list(send)).toEqual(['story_create'])
        await call(send, 'get_inbox_days')
        expect(executeToolNatively).not.toHaveBeenCalled()
    })

    test('identity and job isolation: the user comes from the job, never from the arguments', async () => {
        const { send, executeToolNatively } = setup({ invoker: cto(['get_inbox_days']) })
        await call(send, 'get_inbox_days', {
            detail: 'tasks',
            userId: 'mallory',
            creatorId: 'mallory',
            requestUserId: 'mallory',
            projectId: 'other-project',
            assistantId: 'other-assistant',
        })
        expect(executeToolNatively).toHaveBeenCalledTimes(1)
        const [name, args, projectId, assistantId, userId, , context] = executeToolNatively.mock.calls[0]
        expect([name, args, projectId, assistantId, userId]).toEqual([
            'get_inbox_days',
            { detail: 'tasks' },
            'p1',
            'cto',
            'user-1',
        ])
        expect(context.requestUserId).toBe('user-1')

        // Another user's token cannot use this job, and a token for another job does not open this one.
        expect((await call(send, 'get_inbox_days', {}, { token: jobToken({ userId: 'mallory' }) })).statusCode).toBe(
            403
        )
        expect(
            (await call(send, 'get_inbox_days', {}, { token: jobToken({ correlationId: 'job-2' }) })).statusCode
        ).toBe(403)
        expect(executeToolNatively).toHaveBeenCalledTimes(1)
    })

    test('writes, approval flows and recursion stay out even when granted, in every approval mode', async () => {
        const allowed = [
            'get_inbox_days',
            'create_task',
            'update_task',
            'create_note',
            'create_gmail_draft',
            'update_gmail_email',
            'create_calendar_event',
            'browser_automation',
            'execute_task_in_vm',
            'talk_to_assistant',
            'web_search',
            'get_chat_attachment',
        ]
        for (const approvalPolicy of ['strict', 'balanced', 'permissive']) {
            for (const executionMode of ['automatic', 'interactive']) {
                const { send, executeToolNatively } = setup({
                    invoker: cto(allowed),
                    job: { approvalPolicy, executionMode },
                })
                expect(await list(send)).toEqual(['get_inbox_days', 'story_create'])
                for (const name of [
                    'create_task',
                    'update_task',
                    'move_task_workflow_step',
                    'create_gmail_draft',
                    'update_gmail_email',
                    'create_calendar_event',
                    'browser_click',
                    'execute_task_in_vm',
                    'get_vm_job',
                    'web_search',
                    'list_recent_chat_media',
                ]) {
                    const res = await call(send, name, {})
                    expect(res.body.result).toMatchObject({ isError: true })
                    expect(res.body.result.content[0].text).toContain('Unknown tool')
                }
                expect(executeToolNatively).not.toHaveBeenCalled()
            }
        }
    })

    test('external MCP and specialist tools keep working beside the native ones, with no extra rights', async () => {
        const { send, callTool, executeToolNatively, resolveMcpSecret } = setup({ invoker: cto(['get_inbox_days']) })
        expect(await list(send)).toEqual(['get_inbox_days', 'story_create'])
        await call(send, 'story_create', { id: 'x' })
        expect(callTool).toHaveBeenCalledTimes(1)
        expect(executeToolNatively).not.toHaveBeenCalled()
        expect(resolveMcpSecret).toHaveBeenCalledWith(expect.objectContaining({ requestUserId: 'user-1' }))
    })

    test("a remote tool of the same name keeps working under its server's label", () => {
        const native = [{ name: 'get_inbox_days', remoteName: 'get_inbox_days', firstParty: true, definition: {} }]
        const remote = [
            {
                name: 'get_inbox_days',
                remoteName: 'get_inbox_days',
                server: { id: 'own', label: 'My Alldone' },
                definition: { name: 'get_inbox_days' },
            },
            { name: 'story_create', remoteName: 'story_create', server: { id: 's' }, definition: {} },
        ]
        const merged = mergeVmTargets(native, remote)
        expect(merged.map(target => target.name)).toEqual([
            'get_inbox_days',
            'my_alldone__get_inbox_days',
            'story_create',
        ])
        expect(merged[0].firstParty).toBe(true)
        expect(merged[1].firstParty).toBeUndefined()
    })

    test('pickDeclaredArgs keeps only what the schema declares', () => {
        const definition = { inputSchema: { properties: { a: {}, b: {} } } }
        expect(pickDeclaredArgs(definition, { a: 1, c: 3 })).toEqual({ a: 1 })
        expect(pickDeclaredArgs(definition, null)).toEqual({})
    })
})
