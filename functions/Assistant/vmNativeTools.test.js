const fs = require('fs')
const path = require('path')

const {
    classifyVmNativeTool,
    listVmNativeTools,
    isVmNativeToolGrantedNow,
    buildVmToolRuntimeContext,
    UNSUPPORTED_READ_CONTRACTS,
} = require('./vmNativeTools')
const { PARALLEL_READ_TOOLS } = require('./toolCallBatch')
const { getToolSchemas, toolSchemas } = require('./toolSchemas')
// The chat's own grant logic, not a copy: the VM must see exactly what it decides.
const { isToolAllowedForExecution, filterAllowedToolsForRuntimeContext } = require('./assistantHelper')

const JOB = { projectId: 'p1', assistantId: 'cto', userId: 'user-1' }
const RUNTIME = buildVmToolRuntimeContext({ job: JOB, correlationId: 'job-1' })

// Read from source like __tests__/SettingsView/MCPSettingsToolParity.test.js: the MCP server module
// needs the Functions runtime to load.
const MCP_DELEGATED = (() => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'MCP', 'mcpServerSimple.js'), 'utf8')
    const body = source.match(/const MCP_DELEGATED_ASSISTANT_TOOLS = \[([\s\S]*?)\n\]/)[1]
    return new Set([...body.matchAll(/'([a-z_]+)'/g)].map(match => match[1]))
})()

function helperFor(assistant) {
    const state = { assistant }
    const getAssistantForChat = jest.fn(async () => state.assistant)
    return {
        state,
        deps: {
            getAssistantForChat,
            filterAllowedToolsForRuntimeContext,
            isToolAllowedForExecution,
            getToolSchemas,
            executeToolNatively: jest.fn(),
        },
    }
}

// What the chat offers and lets run for these Tools Access keys.
async function chatEffectiveTools(allowedTools) {
    const effective = filterAllowedToolsForRuntimeContext(allowedTools, RUNTIME)
    const names = getToolSchemas(effective).map(schema => schema.function.name)
    const allowed = []
    for (const name of names) {
        if (await isToolAllowedForExecution(effective, name, RUNTIME)) allowed.push(name)
    }
    return allowed
}

const BROAD_GRANT = [
    'get_inbox_days',
    'get_tasks',
    'get_notes',
    'get_goals',
    'search',
    'get_user_projects',
    'create_task',
    'update_task',
    'create_note',
    'update_note',
    'execute_task_in_vm',
    'talk_to_assistant',
    'mcp_servers',
    'browser_automation',
    'get_chat_attachment',
    'web_search',
    'fetch_url',
    'create_gmail_draft',
    'update_gmail_email',
    'create_calendar_event',
    'delete_calendar_event',
    'update_user_memory',
]

describe('classifyVmNativeTool: the execution contract, separate from the grant', () => {
    test('a stateless read the adapter can enforce is supported', () => {
        expect(classifyVmNativeTool('get_inbox_days')).toEqual({ supported: true, reason: 'stateless_read' })
        expect(classifyVmNativeTool('get_tasks').supported).toBe(true)
    })

    test('writes and tools with a confirmation or approval flow fail closed', () => {
        for (const name of [
            'create_task',
            'update_task',
            'move_task_workflow_step',
            'create_gmail_draft',
            'update_gmail_email',
            'create_calendar_event',
            'delete_calendar_event',
            'update_user_memory',
            'browser_click',
            'browser_navigate',
            'book_public_meeting',
            'delete_artifact',
        ]) {
            expect(classifyVmNativeTool(name)).toEqual({ supported: false, reason: 'not_a_stateless_read' })
        }
    })

    test('recursive VM and delegation tools never run in a VM', () => {
        for (const name of [
            'execute_task_in_vm',
            'get_vm_job',
            'talk_to_assistant',
            'talk_to_assistant_connor',
            'ask_assistant',
            'external_tools',
            'mcp_servers',
            'open_mcp_app',
        ]) {
            expect(classifyVmNativeTool(name)).toEqual({ supported: false, reason: 'recursion' })
        }
    })

    test('reads whose contract the VM cannot honour yet are refused with their reason', () => {
        expect(classifyVmNativeTool('list_recent_chat_media').reason).toBe('needs_conversation')
        expect(classifyVmNativeTool('web_search').reason).toBe('billed_per_call')
        expect(classifyVmNativeTool('fetch_url').reason).toBe('public_web')
    })

    test('unknown or malformed names fail closed', () => {
        expect(classifyVmNativeTool('some_future_tool')).toEqual({ supported: false, reason: 'not_a_stateless_read' })
        expect(classifyVmNativeTool('')).toEqual({ supported: false, reason: 'unknown' })
        expect(classifyVmNativeTool(undefined)).toEqual({ supported: false, reason: 'unknown' })
    })

    test('every supported tool also runs over MCP as the user without a conversation', () => {
        // Names as the model sees them (get_note is a legacy alias of get_notes, with no schema of its own).
        const supported = [...PARALLEL_READ_TOOLS].filter(
            name => classifyVmNativeTool(name).supported && toolSchemas[name]
        )
        expect(supported).toContain('get_inbox_days')
        expect(supported.filter(name => !MCP_DELEGATED.has(name))).toEqual([])
    })

    test('every exclusion names a tool the dispatcher really treats as a read', () => {
        const stale = Object.keys(UNSUPPORTED_READ_CONTRACTS).filter(
            name => !PARALLEL_READ_TOOLS.has(name) && name !== 'get_chat_attachment' && name !== 'find_profile_photo'
        )
        expect(stale).toEqual([])
    })
})

describe('listVmNativeTools: grants come from the chat', () => {
    test('discovery parity: the VM gets exactly the chat-granted tools the adapter can run', async () => {
        const { deps } = helperFor({ uid: 'cto', allowedTools: BROAD_GRANT })
        const { tools, excluded } = await listVmNativeTools({ job: JOB, runtimeContext: RUNTIME, deps })
        const chat = await chatEffectiveTools(BROAD_GRANT)
        const expected = chat.filter(name => classifyVmNativeTool(name).supported)
        expect(tools.map(tool => tool.name).sort()).toEqual(expected.sort())
        expect(tools.map(tool => tool.name)).toEqual(
            expect.arrayContaining(['get_inbox_days', 'get_tasks', 'get_notes', 'search'])
        )
        // Same schema as the chat.
        const inbox = tools.find(tool => tool.name === 'get_inbox_days')
        expect(inbox.schema).toBe(getToolSchemas(['get_inbox_days'])[0].function)
        // Granted but not runnable here, each with its reason.
        expect(excluded).toEqual(
            expect.arrayContaining([
                { name: 'create_task', reason: 'not_a_stateless_read' },
                { name: 'execute_task_in_vm', reason: 'recursion' },
                { name: 'get_vm_job', reason: 'recursion' },
                { name: 'browser_click', reason: 'not_a_stateless_read' },
                { name: 'create_gmail_draft', reason: 'not_a_stateless_read' },
                { name: 'list_recent_chat_media', reason: 'needs_conversation' },
                { name: 'web_search', reason: 'billed_per_call' },
            ])
        )
    })

    test('nothing beyond the grant: a tool the assistant lacks is never offered', async () => {
        const { deps } = helperFor({ uid: 'cto', allowedTools: ['get_inbox_days'] })
        const { tools } = await listVmNativeTools({ job: JOB, runtimeContext: RUNTIME, deps })
        expect(tools.map(tool => tool.name)).toEqual(['get_inbox_days'])
    })

    test('reads the assistant fresh, for the job user, project and assistant', async () => {
        const { deps } = helperFor({ uid: 'cto', allowedTools: ['get_inbox_days'] })
        await listVmNativeTools({ job: JOB, runtimeContext: RUNTIME, deps })
        expect(deps.getAssistantForChat).toHaveBeenCalledWith('p1', 'cto', 'user-1', { forceRefresh: true })
    })

    test("missing config: no assistant, another assistant (the chat's default fallback) or no Tools Access", async () => {
        for (const assistant of [
            null,
            { uid: 'default-assistant', allowedTools: ['get_inbox_days'] },
            { uid: 'cto' },
            { uid: 'cto', allowedTools: [] },
        ]) {
            const { deps } = helperFor(assistant)
            expect((await listVmNativeTools({ job: JOB, runtimeContext: RUNTIME, deps })).tools).toEqual([])
        }
        const { deps } = helperFor({ uid: 'cto', allowedTools: ['get_inbox_days'] })
        for (const job of [
            { ...JOB, assistantId: null },
            { ...JOB, userId: '' },
            { ...JOB, projectId: '' },
        ]) {
            expect((await listVmNativeTools({ job, runtimeContext: RUNTIME, deps })).tools).toEqual([])
        }
    })
})

describe('isVmNativeToolGrantedNow: checked again before every call', () => {
    test('a granted, supported tool passes', async () => {
        const { deps } = helperFor({ uid: 'cto', allowedTools: ['get_inbox_days'] })
        await expect(
            isVmNativeToolGrantedNow({ job: JOB, name: 'get_inbox_days', runtimeContext: RUNTIME, deps })
        ).resolves.toBe(true)
    })

    test('revocation: switched off in Tools Access, the next call is refused', async () => {
        const { deps, state } = helperFor({ uid: 'cto', allowedTools: ['get_inbox_days'] })
        state.assistant = { uid: 'cto', allowedTools: ['get_tasks'] }
        await expect(
            isVmNativeToolGrantedNow({ job: JOB, name: 'get_inbox_days', runtimeContext: RUNTIME, deps })
        ).resolves.toBe(false)
    })

    test('a granted tool the VM cannot run is refused without reading the grant', async () => {
        const { deps } = helperFor({ uid: 'cto', allowedTools: BROAD_GRANT })
        for (const name of ['create_task', 'execute_task_in_vm', 'browser_click', 'web_search']) {
            await expect(isVmNativeToolGrantedNow({ job: JOB, name, runtimeContext: RUNTIME, deps })).resolves.toBe(
                false
            )
        }
        expect(deps.getAssistantForChat).not.toHaveBeenCalled()
    })
})

describe('buildVmToolRuntimeContext', () => {
    test('identity comes from the job only; the user time zone from the user document', () => {
        const context = buildVmToolRuntimeContext({
            job: JOB,
            correlationId: 'job-1',
            userData: { timezone: 60, language: 'de' },
        })
        expect(context).toMatchObject({
            sourceChannel: 'vm_mcp',
            vmCorrelationId: 'job-1',
            projectId: 'p1',
            assistantId: 'cto',
            requestUserId: 'user-1',
            objectType: null,
            objectId: null,
            language: 'de',
        })
        expect(typeof context.userTimezoneOffset).toBe('number')
    })
})
