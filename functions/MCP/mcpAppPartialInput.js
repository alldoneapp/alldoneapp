/**
 * MCP Apps `ui/notifications/tool-input-partial` (AT-3209, SEP-1865 2026-01-26).
 *
 * The spec lets a host show a tool's view while the model is still writing the call's arguments and
 * hand it the arguments so far. Here a view is a document (`mcpAppViews/{viewId}`, ./mcpAppViews.js)
 * that the browser listens to, so "streaming the arguments to the view" means writing them to that
 * document while the model writes them. That is only sound when it stays bounded:
 *
 * - Only a call of an MCP tool that declares a view (`_meta.ui.resourceUri`) and that the model may
 *   run, in a run with an answer comment to show it under and a person in the app to show it to
 *   (no WhatsApp, phone, email or MCP run, no run that streams to nobody).
 * - The view document is created at the call's first fragment: the view is "about to open", which is
 *   when the browser starts loading it (a fresh view opens by itself, McpAppViews.js).
 * - Partial arguments are parsed from the fragments (unclosed strings, arrays and objects closed) and
 *   written at most every PARTIAL_WRITE_INTERVAL_MS, never twice the same, at most
 *   MAX_PARTIAL_WRITES_PER_VIEW times, and not at all above MAX_STORED_ARGUMENTS_BYTES.
 * - When the arguments are complete the view becomes `status: 'running'` with `toolArguments`; the
 *   executor then writes the whole view with its result (recordMcpAppView), or cancels it when the
 *   call failed. A call that never ran is cancelled when the run ends (`settleUnfinished`), so a view
 *   always ends with `ui/notifications/tool-result` or `ui/notifications/tool-cancelled`.
 *
 * Every write of one view goes through one promise chain, and the executor awaits it (`finish`)
 * before it writes the result, so a late partial can never overwrite the finished view.
 *
 * The recorder never throws into the model stream: a failure only costs the partial input.
 */

const {
    VIEWS_COLLECTION,
    VIEW_STATUS_STREAMING,
    VIEW_STATUS_RUNNING,
    MAX_STORED_ARGUMENTS_BYTES,
    viewIdFor,
    viewBaseFields,
    storableArguments,
    jsonSize,
    cancelMcpAppView,
} = require('./mcpAppViews')

const PARTIAL_WRITE_INTERVAL_MS = 600
const MAX_PARTIAL_WRITES_PER_VIEW = 20
// The raw argument text kept per call while it streams; beyond it the call gets no partial input.
const MAX_PARTIAL_TEXT_CHARS = 4 * MAX_STORED_ARGUMENTS_BYTES
// Runs whose reader is not looking at the app: nobody would see the view while it streams.
const CHANNELS_WITHOUT_VIEWS = new Set([
    'whatsapp',
    'whatsapp_call',
    'phone_call',
    'browser_call',
    'email',
    'gmail',
    'mcp',
    'vm_mcp',
])

const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value)

/**
 * Scans JSON text and reports what is still open at its end: the open brackets (innermost last),
 * whether it ends inside a string, and where that string starts.
 */
function scanOpenStructures(text) {
    const stack = []
    let inString = false
    let escaped = false
    let stringStart = -1
    for (let index = 0; index < text.length; index++) {
        const char = text[index]
        if (inString) {
            if (escaped) escaped = false
            else if (char === '\\') escaped = true
            else if (char === '"') inString = false
            continue
        }
        if (char === '"') {
            inString = true
            stringStart = index
        } else if (char === '{' || char === '[') stack.push(char)
        else if (char === '}' || char === ']') stack.pop()
    }
    return { stack, inString, escaped, stringStart }
}

// A string cut right after a backslash loses the backslash: it began an escape that never came.
const closeOpenStructures = (text, scan) =>
    (scan.inString && scan.escaped ? text.slice(0, -1) : text) +
    (scan.inString ? '"' : '') +
    scan.stack
        .slice()
        .reverse()
        .map(open => (open === '{' ? '}' : ']'))
        .join('')

/**
 * Best-effort arguments from an incomplete JSON object (spec: "unclosed structures automatically
 * closed"): an open string value is kept as far as it goes, a key, colon, comma or literal still
 * being written is dropped. Returns a plain object, or null when there is none yet.
 */
function parsePartialJson(input, { maxAttempts = 200 } = {}) {
    if (typeof input !== 'string') return null
    let text = input.trim()
    if (!text.startsWith('{')) return null
    try {
        const complete = JSON.parse(text)
        return isPlainObject(complete) ? complete : null
    } catch (_) {
        // Incomplete: close it below.
    }
    for (let attempt = 0; attempt < maxAttempts && text.length > 0; attempt++) {
        const scan = scanOpenStructures(text)
        try {
            const value = JSON.parse(closeOpenStructures(text, scan))
            return isPlainObject(value) ? value : null
        } catch (_) {
            // A key or a value that cannot stand yet: drop it (a whole open string at once) and retry.
            text = (scan.inString ? text.slice(0, scan.stringStart) : text.slice(0, -1)).replace(/\s+$/, '')
        }
    }
    return null
}

/**
 * Whether the run's channel has a person looking at the chat in the app (no WhatsApp, phone, email or
 * MCP run, no run that streams to nobody). Known before the run's answer comment exists.
 */
function runChannelShowsViews(toolRuntimeContext) {
    const runtime = toolRuntimeContext
    if (!runtime || typeof runtime !== 'object') return false
    if (runtime.whatsAppRunGuard || runtime.bufferModelOutput === true) return false
    for (const channel of [runtime.channel, runtime.sourceChannel]) {
        if (channel && CHANNELS_WITHOUT_VIEWS.has(String(channel))) return false
    }
    return true
}

/** Whether this run shows MCP Apps views live: such a channel, an answer comment and a person. */
function runShowsViewsLive(toolRuntimeContext) {
    const runtime = toolRuntimeContext || {}
    if (!runtime.assistantCommentId || !runtime.requestUserId || !runtime.projectId || !runtime.assistantId) {
        return false
    }
    return runChannelShowsViews(runtime)
}

/**
 * One recorder per assistant run. `resolveTarget(toolName)` answers the MCP target a model-facing
 * tool name runs (with `uiResourceUri` when the tool declares a view), or null; it is asked once per
 * call. `onToolCallEvent` takes the stream converters' events:
 * `{ phase: 'start', key, callId, name }`, `{ phase: 'delta', key, delta }`,
 * `{ phase: 'done', key, arguments }` (`key` identifies the call within one model response).
 */
function createMcpAppPartialInputRecorder({
    db,
    toolRuntimeContext,
    resolveTarget,
    now = () => Date.now(),
    schedule = (callback, delayMs) => setTimeout(callback, delayMs),
    cancelSchedule = handle => clearTimeout(handle),
    intervalMs = PARTIAL_WRITE_INTERVAL_MS,
    maxWrites = MAX_PARTIAL_WRITES_PER_VIEW,
    log = console,
}) {
    const callsByKey = new Map()
    const callsById = new Map()

    const refOf = call => db.collection(VIEWS_COLLECTION).doc(call.viewId)
    const enqueue = (call, write) => {
        call.chain = call.chain
            .then(() => (call.enabled ? write() : undefined))
            .catch(error => {
                // A partial that cannot be written only costs the view its progress display.
                call.enabled = false
                log.warn('🔌 MCP: partial app input not written', { viewId: call.viewId, error: error?.message })
            })
        return call.chain
    }

    function start({ key, callId, name }) {
        // A call id seen before (a retried stream, or a provider without ids) keeps its first view only.
        if (!runShowsViewsLive(toolRuntimeContext) || callsByKey.has(key) || callsById.has(callId)) return
        if (!callId || !name) return
        const call = {
            key,
            callId,
            name,
            text: '',
            enabled: false,
            viewId: null,
            writes: 0,
            lastWriteAt: 0,
            timer: null,
            lastSentKey: '',
            argumentsDone: false,
            finished: false,
            chain: Promise.resolve(),
        }
        callsByKey.set(key, call)
        callsById.set(callId, call)
        call.ready = Promise.resolve()
            .then(() => resolveTarget(name))
            .then(target => {
                if (!target?.uiResourceUri || call.finished) return
                const runtime = toolRuntimeContext
                call.viewId = viewIdFor({
                    assistantCommentId: runtime.assistantCommentId,
                    serverId: target.serverId,
                    remoteToolName: target.remoteToolName,
                    toolCallId: callId,
                })
                call.enabled = true
                enqueue(call, () =>
                    refOf(call).set({
                        ...viewBaseFields({
                            viewId: call.viewId,
                            target,
                            toolRuntimeContext: runtime,
                            projectId: runtime.projectId,
                            assistantId: runtime.assistantId,
                            requestUserId: runtime.requestUserId,
                        }),
                        status: VIEW_STATUS_STREAMING,
                        partialArguments: {},
                        toolArguments: null,
                        toolResult: null,
                        createdAt: now(),
                    })
                )
                if (call.argumentsDone) writeComplete(call)
                else if (call.text) schedulePartial(call)
            })
            .catch(error => {
                call.enabled = false
                log.warn('🔌 MCP: app view not prepared for partial input', { tool: name, error: error?.message })
            })
    }

    function schedulePartial(call) {
        if (!call.enabled || call.timer || call.argumentsDone || call.finished || call.writes >= maxWrites) return
        const delay = Math.max(0, call.lastWriteAt + intervalMs - now())
        call.timer = schedule(() => {
            call.timer = null
            enqueue(call, () => writePartial(call))
        }, delay)
    }

    async function writePartial(call) {
        if (call.argumentsDone || call.finished || call.writes >= maxWrites) return
        const parsedLength = call.text.length
        const partial = parsePartialJson(call.text)
        if (!partial) return
        const sentKey = JSON.stringify(partial)
        if (sentKey === call.lastSentKey) return
        if (jsonSize(partial) > MAX_STORED_ARGUMENTS_BYTES) {
            // Too large to keep: the view waits for the complete arguments instead.
            call.writes = maxWrites
            return
        }
        call.lastSentKey = sentKey
        call.writes++
        call.lastWriteAt = now()
        await refOf(call).update({ partialArguments: partial })
        // Fragments that arrived during the write are picked up by the next one.
        if (call.text.length !== parsedLength) schedulePartial(call)
    }

    function writeComplete(call) {
        if (call.timer) {
            cancelSchedule(call.timer)
            call.timer = null
        }
        let complete = {}
        try {
            const parsed = JSON.parse(call.text || '{}')
            complete = isPlainObject(parsed) ? parsed : {}
        } catch (_) {
            complete = parsePartialJson(call.text) || {}
        }
        return enqueue(call, () =>
            refOf(call).update({
                status: VIEW_STATUS_RUNNING,
                toolArguments: storableArguments(complete),
                partialArguments: null,
            })
        )
    }

    function onToolCallEvent(event) {
        try {
            if (!event || typeof event !== 'object') return
            if (event.phase === 'start') return start(event)
            const call = callsByKey.get(event.key)
            if (!call || call.finished || call.argumentsDone) return
            if (event.phase === 'delta' && typeof event.delta === 'string') {
                call.text += event.delta
                if (call.text.length > MAX_PARTIAL_TEXT_CHARS) {
                    call.writes = maxWrites
                    return
                }
                schedulePartial(call)
            } else if (event.phase === 'done') {
                if (typeof event.arguments === 'string') call.text = event.arguments
                call.argumentsDone = true
                if (call.enabled) writeComplete(call)
            }
        } catch (error) {
            log.warn('🔌 MCP: partial app input event dropped', { error: error?.message })
        }
    }

    /**
     * Called by the executor right before it runs the call: no partial is written after this, and every
     * write already queued has landed. Answers the view id the call's view was created under, or null.
     */
    async function finish(callId) {
        const call = callId ? callsById.get(callId) : null
        if (!call) return null
        call.finished = true
        if (call.timer) {
            cancelSchedule(call.timer)
            call.timer = null
        }
        await call.ready
        await call.chain
        return call.enabled ? { viewId: call.viewId } : null
    }

    /**
     * The run is over: a view whose tool never finished is cancelled (only one still `streaming` or
     * `running`; a view the executor completed is left alone).
     */
    async function settleUnfinished(reason = 'The assistant stopped before the tool ran.') {
        const calls = [...callsById.values()]
        await Promise.all(
            calls.map(async call => {
                call.finished = true
                if (call.timer) {
                    cancelSchedule(call.timer)
                    call.timer = null
                }
                await call.ready
                await call.chain
                if (!call.viewId) return
                await cancelMcpAppView({ db, viewId: call.viewId, reason }).catch(error =>
                    log.warn('🔌 MCP: unfinished app view not cancelled', {
                        viewId: call.viewId,
                        error: error?.message,
                    })
                )
            })
        )
    }

    return { onToolCallEvent, finish, settleUnfinished }
}

/**
 * The executor's side, around one MCP tool call with a view: waits for the partial writes, and on a
 * failure cancels the view the stream created (a failed call without one records no view, as before).
 * Returns `{ pendingViewId }` for the call that is about to run.
 */
async function finishPartialInputForCall(toolRuntimeContext) {
    const recorder = toolRuntimeContext?.mcpAppPartialInputs
    if (!recorder || typeof recorder.finish !== 'function') return { pendingViewId: null }
    try {
        const pending = await recorder.finish(toolRuntimeContext.currentToolCallId)
        return { pendingViewId: pending?.viewId || null }
    } catch (_) {
        return { pendingViewId: null }
    }
}

module.exports = {
    PARTIAL_WRITE_INTERVAL_MS,
    MAX_PARTIAL_WRITES_PER_VIEW,
    parsePartialJson,
    runChannelShowsViews,
    runShowsViewsLive,
    createMcpAppPartialInputRecorder,
    finishPartialInputForCall,
}
