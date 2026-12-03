'use strict'

/**
 * Native assistant tools in VM runs (AT-3186): a VM run inherits the invoking assistant's tools.
 *
 * A VM run is the invoking assistant's execution arm, not a second assistant with a list of its own.
 * Two questions are kept apart:
 *
 *   GRANT — may this assistant use the tool for this user? Answered exactly as in the chat, from the
 *   same source: `getAssistantForChat` (the project's copy of the assistant before the global one),
 *   `filterAllowedToolsForRuntimeContext`, `getToolSchemas` (which names a Tools Access key brings)
 *   and, per tool and again before every call, `isToolAllowedForExecution`. There is no VM-only
 *   grant list: switching a tool off in Tools Access takes it away from the VM too.
 *
 *   EXECUTION CONTRACT — can the VM adapter run the tool with every guarantee the chat gives it?
 *   The VM has no conversation, no chat approval UI, no per-message Gold settlement, and must never
 *   start or steer another VM or assistant. So only tools whose contract is a stateless read the
 *   adapter can enforce run there:
 *     1. the dispatcher's audited stateless reads (`PARALLEL_READ_TOOLS` in toolCallBatch.js: no
 *        write, session, approval or attachment handoff), and
 *     2. not excluded below for a contract the adapter cannot honour (recursion, a conversation, a
 *        charge or a server-side fetch of the public web).
 *   Everything else fails closed: writes, tools with a confirmation or approval flow (Gmail drafts,
 *   calendar changes, browser), VM and delegation tools, and any tool this module does not know.
 *   Supported tools must also be served over MCP (MCP_DELEGATED_ASSISTANT_TOOLS), which proves they
 *   run as the user without a conversation; vmNativeTools.test.js pins that.
 *
 * Widening the VM set therefore means auditing a tool into PARALLEL_READ_TOOLS (it is a stateless
 * read) or wiring the missing contract (conversation, billing, approval) end to end in the adapter,
 * never adding a name to a list here.
 */

const { PARALLEL_READ_TOOLS } = require('./toolCallBatch')

// Never in a VM, even if a future change made one of them look like a read: a VM must not start,
// poll or steer VMs or other assistants (the job's own host owns that).
const RECURSIVE_TOOLS = new Set([
    'execute_task_in_vm',
    'get_vm_job',
    'talk_to_assistant',
    'ask_assistant',
    'external_tools',
    'mcp_servers',
    'open_mcp_app',
])
const RECURSIVE_TOOL_PREFIXES = ['talk_to_assistant_', 'external_tool_', 'mcp_']

// Stateless reads whose contract the VM adapter cannot honour yet, with the reason.
const UNSUPPORTED_READ_CONTRACTS = Object.freeze({
    // Read the files of the current conversation; a VM call has none.
    list_recent_chat_media: 'needs_conversation',
    get_chat_attachment: 'needs_conversation',
    // Charges Gold per search through the chat run's billing context (webSearchPricing.js).
    web_search: 'billed_per_call',
    // Server-side fetches of the public web (paid map APIs, outbound URL guard). The VM reaches the
    // public web itself; offering these would only move cost and fetch surface to the server.
    fetch_url: 'public_web',
    get_weather: 'public_web',
    get_route_info: 'public_web',
    get_local_recommendations: 'public_web',
    find_profile_photo: 'public_web',
})

const isRecursiveTool = name =>
    RECURSIVE_TOOLS.has(name) || RECURSIVE_TOOL_PREFIXES.some(prefix => String(name).startsWith(prefix))

/**
 * Pure: whether the VM adapter can run `name` faithfully, with the reason when it cannot.
 * Reasons: recursion, not_a_stateless_read (writes, approvals, sessions and unknown tools),
 * needs_conversation, billed_per_call, public_web.
 */
function classifyVmNativeTool(name) {
    if (typeof name !== 'string' || !name) return { supported: false, reason: 'unknown' }
    if (isRecursiveTool(name)) return { supported: false, reason: 'recursion' }
    if (!PARALLEL_READ_TOOLS.has(name)) return { supported: false, reason: 'not_a_stateless_read' }
    const unsupported = UNSUPPORTED_READ_CONTRACTS[name]
    if (unsupported) return { supported: false, reason: unsupported }
    return { supported: true, reason: 'stateless_read' }
}

const isVmCompatibleNativeTool = name => classifyVmNativeTool(name).supported

/**
 * The runtime context a VM call runs with. Built on the server from the job document the token was
 * checked against; nothing in it comes from the sandbox or the model.
 */
function buildVmToolRuntimeContext({ job, correlationId, userData = null }) {
    const context = {
        sourceChannel: 'vm_mcp',
        vmCorrelationId: correlationId || null,
        projectId: job.projectId,
        assistantId: job.assistantId || null,
        requestUserId: job.userId,
        objectType: null,
        objectId: null,
    }
    if (userData) {
        const { TaskRetrievalService } = require('../shared/TaskRetrievalService')
        const rawTz =
            userData.timezone ?? userData.timezoneOffset ?? userData.timezoneMinutes ?? userData.preferredTimezone
        const offset = TaskRetrievalService.normalizeTimezoneOffset(rawTz ?? null)
        if (typeof offset === 'number') context.userTimezoneOffset = offset
        const language = userData.language || userData.locale
        if (language) context.language = language
    }
    return context
}

const defaultHelper = () => {
    const helper = require('./assistantHelper')
    return {
        getAssistantForChat: helper.getAssistantForChat,
        filterAllowedToolsForRuntimeContext: helper.filterAllowedToolsForRuntimeContext,
        isToolAllowedForExecution: helper.isToolAllowedForExecution,
        executeToolNatively: helper.executeToolNatively,
        getToolSchemas: require('./toolSchemas').getToolSchemas,
    }
}

const resolveHelper = (deps = {}) => {
    const needed = [
        'getAssistantForChat',
        'filterAllowedToolsForRuntimeContext',
        'isToolAllowedForExecution',
        'executeToolNatively',
        'getToolSchemas',
    ]
    if (needed.every(key => typeof deps[key] === 'function')) return deps
    return { ...defaultHelper(), ...Object.fromEntries(needed.filter(key => deps[key]).map(key => [key, deps[key]])) }
}

/**
 * The invoking assistant's effective tool keys, read fresh (no cache) as the chat reads them. Empty
 * when the assistant cannot be resolved to the job's own assistant: the chat's fallback to a default
 * assistant must not hand a VM somebody else's tools.
 */
async function loadEffectiveAllowedTools({ job, runtimeContext, helper }) {
    if (!job?.projectId || !job?.assistantId || !job?.userId) return []
    const assistant = await helper.getAssistantForChat(job.projectId, job.assistantId, job.userId, {
        forceRefresh: true,
    })
    if (!assistant || assistant.uid !== job.assistantId) return []
    return helper.filterAllowedToolsForRuntimeContext(assistant.allowedTools, runtimeContext)
}

/**
 * The native tools a VM run may use right now: granted to the invoking assistant (chat's own grant
 * logic) and runnable by the VM adapter. Returns [{ name, schema }] with the chat's tool schema, and
 * `excluded` [{ name, reason }] for the logs.
 */
async function listVmNativeTools({ job, runtimeContext, deps = {} }) {
    const helper = resolveHelper(deps)
    const allowedTools = await loadEffectiveAllowedTools({ job, runtimeContext, helper })
    if (!allowedTools.length) return { tools: [], excluded: [] }
    const schemas = helper.getToolSchemas(allowedTools) || []
    const tools = []
    const excluded = []
    const seen = new Set()
    for (const schema of schemas) {
        const fn = schema && schema.function
        const name = fn && fn.name
        if (!name || seen.has(name)) continue
        seen.add(name)
        const verdict = classifyVmNativeTool(name)
        if (!verdict.supported) {
            excluded.push({ name, reason: verdict.reason })
            continue
        }
        if (!(await helper.isToolAllowedForExecution(allowedTools, name, runtimeContext))) {
            excluded.push({ name, reason: 'not_granted' })
            continue
        }
        tools.push({ name, schema: fn })
    }
    return { tools, excluded }
}

/**
 * Right before a call: the tool is still runnable in a VM and still granted, read fresh. A tool
 * switched off since the listing is refused even within the listing cache's minute.
 */
async function isVmNativeToolGrantedNow({ job, name, runtimeContext, deps = {} }) {
    if (!isVmCompatibleNativeTool(name)) return false
    const helper = resolveHelper(deps)
    const allowedTools = await loadEffectiveAllowedTools({ job, runtimeContext, helper })
    if (!allowedTools.length) return false
    const offered = (helper.getToolSchemas(allowedTools) || []).some(schema => schema?.function?.name === name)
    if (!offered) return false
    return !!(await helper.isToolAllowedForExecution(allowedTools, name, runtimeContext))
}

module.exports = {
    classifyVmNativeTool,
    isVmCompatibleNativeTool,
    buildVmToolRuntimeContext,
    listVmNativeTools,
    isVmNativeToolGrantedNow,
    resolveHelper,
    UNSUPPORTED_READ_CONTRACTS,
}
