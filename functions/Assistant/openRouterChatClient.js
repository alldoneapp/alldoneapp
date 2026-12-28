/**
 * OpenRouter transport for the in-app assistant (AT-2238).
 *
 * ## Why this file exists at all
 *
 * The VM harness already talks to OpenRouter, but it does so from *inside a sandbox* through
 * `vmLlmProxy` — the whole point there being that the platform key must never reach the agent. None
 * of that machinery applies here: the in-app assistant runs in the Cloud Functions runtime, which is
 * already trusted with `OPEN_AI_KEY`, so it calls OpenRouter directly and `vmLlmProxy` stays a
 * VM-only concern. Sharing the proxy would mean routing a trusted server's traffic through a
 * signed-token gateway built to distrust its caller, for no benefit.
 *
 * ## The wire-protocol split, which is the actual constraint
 *
 * `assistantHelper.interactWithChatStream` drives OpenAI through the **Responses** API
 * (`openai.responses.create`: `input`, `store`, `prompt_cache_key`, hosted tool-search, typed
 * `response.*` events). When this module was written OpenRouter exposed only the
 * OpenAI-*compatible* **Chat Completions** surface, which is why it speaks that protocol.
 * OpenRouter's own Responses API (`POST /api/v1/responses`) has since gone GA (July 2026) —
 * `vmJobRunner`'s Codex route now uses it, after the Codex CLI dropped `wire_api = "chat"` —
 * so this module *could* be migrated to the Responses path, but Chat Completions remains fully
 * supported by OpenRouter and this working client has no reason to move.
 *
 * So an OpenRouter model cannot reuse the Responses request path, and this module is the second
 * path. It deliberately terminates at the **same stream contract** the rest of the assistant runtime
 * consumes, so nothing downstream of `interactWithChatStream` needs to know which wire protocol
 * produced a run:
 *
 *     { content: '<text delta>', additional_kwargs: {} }                       // 0..n times
 *     { content: '', additional_kwargs: { tool_calls: [...], reasoning_details? } } // once, if any
 *
 * where each tool call is `{ id, type: 'function', function: { name, arguments } }` — which is
 * already the Chat Completions shape, so tool calls need accumulation but no translation.
 *
 * ## Two things that are easy to get wrong here
 *
 * 1. **`stream_options.include_usage`.** Chat Completions omits `usage` from a stream unless it is
 *    explicitly requested — the exact trap `vmLlmProxy.ensureStreamUsageRequested` exists to patch
 *    for the sandbox path. In-app Gold is metered by a local tiktoken count rather than by reported
 *    usage, so omitting it would not mis-bill, but it would leave every OpenRouter run with no
 *    upstream token telemetry at all. We ask for it and log it.
 * 2. **Deferred tool-loading is OpenAI-only.** `buildResponsesTools`' tool-search mode is a
 *    Responses feature, so OpenRouter runs always send the full function schemas. That is a context
 *    cost, not a correctness problem, and DeepSeek V4.1 Flash's 1M-token window absorbs it comfortably.
 */

const { createModelOutputCutOffError, isModelOutputCutOffError } = require('./modelOutputCutOff')
const { isTransientModelError } = require('./transientModelErrors')

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'

/**
 * Attribution headers OpenRouter surfaces on its activity dashboard. Optional for the API, useful
 * for telling in-app assistant traffic apart from VM traffic when reading the bill. Mirrors the
 * `extraHeaders` on `vmLlmProxy`'s OpenRouter provider entry.
 */
const OPENROUTER_HEADERS = Object.freeze({
    'HTTP-Referer': 'https://my.alldone.app',
    'X-Title': 'Alldone',
})

const openRouterClients = new Map()

/**
 * Cached per key, matching `assistantHelper.getOpenAIClient`. The OpenAI SDK is a thin HTTP wrapper
 * but constructing one per request still re-creates its agent/dispatcher, which showed up in the
 * timing logs the assistant path is instrumented with.
 */
function getOpenRouterClient(apiKey) {
    if (!apiKey) throw new Error('OPENROUTER_API_KEY is not configured.')
    if (!openRouterClients.has(apiKey)) {
        // Required lazily so the pure parts of this module — the stream converter and the message
        // mapper, which are where the real logic lives — stay importable and testable without the
        // SDK being resolvable.
        const OpenAI = require('openai')
        openRouterClients.set(
            apiKey,
            new OpenAI({
                apiKey,
                baseURL: OPENROUTER_BASE_URL,
                defaultHeaders: { ...OPENROUTER_HEADERS },
            })
        )
    }
    return openRouterClients.get(apiKey)
}

/**
 * Stand-in for an image the selected model cannot see. Kept descriptive rather than silent: the
 * assistant can then say "I can't view the attachment" instead of confidently answering as if no
 * image had been sent.
 */
const UNSUPPORTED_IMAGE_PLACEHOLDER =
    '[An image was attached, but the selected model cannot read images. Fetching it with a tool will ' +
    'not make it viewable either — say plainly that you cannot see the image and that switching the ' +
    "assistant's model to an image-capable one would let you read it.]"

/**
 * Multi-part content, flattened when the target model is text-only.
 *
 * The assistant's internal message format is already Chat Completions-native (`{type:'text'}` /
 * `{type:'image_url'}`) — `convertMessagesToResponsesInput` translates *out* of it for the OpenAI
 * Responses path — so no translation is needed here. The one thing that does need handling is
 * modality: a text-only model (DeepSeek V4 Flash 0731 reported `input_modalities: ['text']`) fails
 * the whole request when sent an `image_url` part. Replacing the part keeps a text-only model usable in a thread that
 * happens to contain an attachment, which is otherwise a hard failure the user cannot diagnose.
 *
 * An all-text part list is collapsed back to a plain string: some OpenAI-compatible providers accept
 * the parts array only on `user` messages, and a string is universally accepted.
 */
function normalizeContentForChatCompletions(content, { supportsImages = false, stats = null } = {}) {
    if (!Array.isArray(content)) return content ?? ''

    const parts = content.map(part => {
        if (!part || typeof part !== 'object') return { type: 'text', text: String(part ?? '') }
        if (part.type === 'image_url' && !supportsImages) {
            if (stats) stats.strippedImageParts = (stats.strippedImageParts || 0) + 1
            return { type: 'text', text: UNSUPPORTED_IMAGE_PLACEHOLDER }
        }
        return part
    })

    if (parts.every(part => part.type === 'text')) {
        return parts
            .map(part => part.text || '')
            .filter(Boolean)
            .join('\n')
    }
    return parts
}

/**
 * Chat Completions rejects the extra keys the Responses path threads through its message objects
 * (`promptCacheBreakpoint` is ours, not OpenAI's), so messages are rebuilt field by field rather
 * than spread. `tool_calls`/`tool_call_id` are carried through untouched because the assistant's
 * tool loop feeds prior rounds back in and OpenRouter needs them to reconstruct the exchange.
 */
function toChatCompletionsMessages(messages, { supportsImages = false, stats = null } = {}) {
    if (!Array.isArray(messages)) throw new Error('Messages must be an array')

    return messages.map(msg => {
        if (Array.isArray(msg)) {
            return { role: msg[0], content: normalizeContentForChatCompletions(msg[1], { supportsImages, stats }) }
        }
        if (!msg || typeof msg !== 'object' || !msg.role) {
            throw new Error('Unexpected message format')
        }

        const converted = {
            role: msg.role,
            // A tool result must stay a string; JSON.stringify mirrors what the Responses path does
            // with a non-string `function_call_output`.
            content:
                msg.role === 'tool' && typeof msg.content !== 'string'
                    ? JSON.stringify(msg.content ?? '')
                    : normalizeContentForChatCompletions(msg.content, { supportsImages, stats }),
        }
        if (msg.tool_calls) converted.tool_calls = msg.tool_calls
        // Sent back unchanged on the assistant message that made the tool calls: Gemini rejects the
        // next round with a 400 when the thought signatures inside them are missing.
        if (Array.isArray(msg.reasoning_details) && msg.reasoning_details.length > 0) {
            converted.reasoning_details = msg.reasoning_details
        }
        if (msg.tool_call_id) converted.tool_call_id = msg.tool_call_id
        if (msg.name) converted.name = msg.name
        return converted
    })
}

/**
 * Streamed tool calls arrive as fragments keyed by `index`: the first fragment carries `id` and
 * `function.name`, later ones append `function.arguments` a few characters at a time. Accumulating
 * by index (not by id — later fragments omit it) is the whole job.
 */
function accumulateToolCallDeltas(accumulator, toolCallDeltas) {
    for (const delta of toolCallDeltas) {
        if (!delta) continue
        const index = typeof delta.index === 'number' ? delta.index : accumulator.size
        const existing = accumulator.get(index) || {
            id: '',
            type: 'function',
            function: { name: '', arguments: '' },
        }

        if (delta.id) existing.id = delta.id
        if (delta.type) existing.type = delta.type
        if (delta.function?.name) existing.function.name = delta.function.name
        if (delta.function?.arguments) existing.function.arguments += delta.function.arguments

        accumulator.set(index, existing)
    }
}

/**
 * Streamed `reasoning_details` items (OpenRouter's carrier for a model's reasoning, including
 * Gemini's encrypted thought signatures). An item may arrive in fragments that share an `index`;
 * their text is joined and fields that arrive later (a `signature`) are filled in. An item without
 * an index is kept as it came. The order is the model's own, which the provider requires back.
 */
const REASONING_DETAIL_TEXT_FIELDS = ['text', 'summary', 'data']

function accumulateReasoningDetails(accumulator, items) {
    for (const item of items) {
        if (!item || typeof item !== 'object') continue
        const existing =
            typeof item.index === 'number'
                ? accumulator.find(entry => entry.index === item.index && entry.type === item.type)
                : null
        if (!existing) {
            accumulator.push({ ...item })
            continue
        }
        for (const [key, value] of Object.entries(item)) {
            if (value === null || value === undefined) continue
            if (REASONING_DETAIL_TEXT_FIELDS.includes(key) && typeof value === 'string') {
                existing[key] = typeof existing[key] === 'string' ? existing[key] + value : value
            } else if (existing[key] === null || existing[key] === undefined) {
                existing[key] = value
            }
        }
    }
}

// A listener's failure must never break the model stream.
function emitToolCallEvent(usageContext, event) {
    if (typeof usageContext?.onToolCallEvent !== 'function') return
    try {
        usageContext.onToolCallEvent(event)
    } catch (error) {
        console.warn('Tool call event listener failed', { error: error?.message })
    }
}

// Each converted stream keys its calls apart, so a retried stream never continues another's call.
let convertedStreamCount = 0

/**
 * Reports the fragments of streamed tool calls as `{ phase: 'start' | 'delta', key }` events, so a
 * view can show the arguments while they are written (MCP Apps tool-input-partial, AT-3209). A call
 * starts once its name is known and either its id or its first arguments arrived (providers send the
 * id with the name, or never); its id is the one the converter later emits (`call_<name>` without
 * one). `started` maps the call's index to its key.
 */
function reportToolCallFragments(usageContext, accumulator, toolCallDeltas, started, keyPrefix) {
    if (typeof usageContext?.onToolCallEvent !== 'function') return
    for (const delta of toolCallDeltas) {
        if (!delta) continue
        const index = typeof delta.index === 'number' ? delta.index : accumulator.size - 1
        const toolCall = accumulator.get(index)
        if (!toolCall?.function?.name) continue
        if (!started.has(index)) {
            if (!toolCall.id && !toolCall.function.arguments) continue
            const key = `${keyPrefix}:${index}`
            started.set(index, key)
            emitToolCallEvent(usageContext, {
                phase: 'start',
                key,
                callId: toolCall.id || `call_${toolCall.function.name}`,
                name: toolCall.function.name,
            })
            // Fragments before the call started are part of the arguments too.
            if (toolCall.function.arguments) {
                emitToolCallEvent(usageContext, { phase: 'delta', key, delta: toolCall.function.arguments })
            }
            continue
        }
        if (delta.function?.arguments) {
            emitToolCallEvent(usageContext, {
                phase: 'delta',
                key: started.get(index),
                delta: delta.function.arguments,
            })
        }
    }
}

/**
 * Convert an OpenRouter Chat Completions stream into the assistant's stream contract.
 *
 * Exported separately from `streamOpenRouterChat` so it can be unit-tested against a plain async
 * iterable of chunks without an HTTP layer or an SDK mock.
 */
async function* convertChatCompletionsStream(stream, usageContext = {}) {
    const accumulatedToolCalls = new Map()
    const reasoningDetails = []
    // Calls whose start was reported to `usageContext.onToolCallEvent` (MCP Apps partial input).
    const startedToolCalls = new Map()
    const toolCallKeyPrefix = `stream-${++convertedStreamCount}`
    let totalContentLength = 0
    let finishReason = null
    let usage = null

    for await (const chunk of stream) {
        // OpenRouter forwards upstream provider errors as an `error` member on an otherwise
        // well-formed chunk rather than as an HTTP status, so a stream can fail mid-flight.
        // (Through the OpenAI SDK such an event is already thrown as an APIError carrying `code`;
        // this branch covers a raw iterable.) The code is kept so a 502 can be told from a 402.
        if (chunk?.error) {
            const streamError = new Error(chunk.error.message || 'OpenRouter stream failed')
            if (chunk.error.code !== undefined) streamError.code = chunk.error.code
            throw streamError
        }
        if (chunk?.usage) usage = chunk.usage

        const choice = chunk?.choices?.[0]
        if (!choice) continue
        if (choice.finish_reason) finishReason = choice.finish_reason

        const delta = choice.delta
        if (!delta) continue

        if (delta.content) {
            totalContentLength += delta.content.length
            yield { content: delta.content, additional_kwargs: {} }
        }

        if (Array.isArray(delta.reasoning_details) && delta.reasoning_details.length > 0) {
            accumulateReasoningDetails(reasoningDetails, delta.reasoning_details)
        }

        if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
            accumulateToolCallDeltas(accumulatedToolCalls, delta.tool_calls)
            reportToolCallFragments(
                usageContext,
                accumulatedToolCalls,
                delta.tool_calls,
                startedToolCalls,
                toolCallKeyPrefix
            )
        }
    }

    // An arguments fragment that never got a name belongs to no callable tool; emitting it would
    // make the tool loop dispatch on an empty name. Dropping it degrades to "model said nothing",
    // which the empty-response guard below reports honestly.
    const completedToolCalls = Array.from(accumulatedToolCalls.values())
        .filter(toolCall => toolCall.function.name)
        .map(toolCall => ({
            id: toolCall.id || `call_${toolCall.function.name}`,
            type: 'function',
            function: {
                name: toolCall.function.name,
                arguments: toolCall.function.arguments || '{}',
            },
        }))

    for (const [index, toolCall] of accumulatedToolCalls) {
        if (startedToolCalls.has(index)) {
            emitToolCallEvent(usageContext, {
                phase: 'done',
                key: startedToolCalls.get(index),
                arguments: toolCall.function.arguments || '{}',
            })
        }
    }

    if (completedToolCalls.length > 0) {
        // The reasoning travels with the tool calls because that is the one message it must be
        // returned on (see toChatCompletionsMessages). Without tool calls it is not needed again.
        yield {
            content: '',
            additional_kwargs: {
                tool_calls: completedToolCalls,
                ...(reasoningDetails.length > 0 ? { reasoning_details: reasoningDetails } : {}),
            },
        }
    }

    // A stream can end because the provider hit its max-token ceiling for this call. That is a
    // different outcome from "the model finished its sentence": the user-facing message would be
    // silently truncated right at this point (AT-2241). The downstream consumer can only tell the
    // two apart if the finish reason travels with the stream, so surface it as a final control
    // chunk. It carries no content, so existing consumers that only read `content`/`tool_calls`
    // are unaffected.
    if (finishReason === 'length' && (totalContentLength > 0 || completedToolCalls.length > 0)) {
        yield {
            content: '',
            finishReason: 'length',
            additional_kwargs: {},
        }
    }

    if (usage) {
        console.log('📊 OPENROUTER USAGE: Chat completion finished', {
            route: usageContext.route || 'assistant',
            model: usageContext.model || null,
            promptTokens: usage.prompt_tokens || 0,
            completionTokens: usage.completion_tokens || 0,
            totalTokens: usage.total_tokens || 0,
            finishReason,
        })
    }

    if (totalContentLength === 0 && completedToolCalls.length === 0) {
        const message = `OpenRouter returned an empty response${finishReason ? ` (finish_reason: ${finishReason})` : ''}`
        // `length` without any output: the token limit was spent on hidden reasoning.
        throw finishReason === 'length' ? createModelOutputCutOffError(message) : new Error(message)
    }
}

/**
 * Retries for a stream that breaks off mid-flight (AT-2870).
 *
 * The SDK already retries the request itself (connection errors, 429, 5xx) — but only until the
 * response starts. OpenRouter answers a stream with HTTP 200 straight away and reports a lost
 * upstream connection later, as an error event inside the stream, which no SDK retry ever sees.
 * One such event ended a whole project-wiki run. Two retries with a short backoff cover a blip
 * without hiding a real outage.
 */
const OPENROUTER_STREAM_MAX_RETRIES = 2
const OPENROUTER_STREAM_RETRY_BASE_DELAY_MS = 1000
// Cap per-call completion tokens (including hidden reasoning) so a stuck reasoning model cannot
// spend 131k tokens and 5 minutes before hitting the provider ceiling with an empty answer
// (observed 2026-12-16 on ~deepseek/deepseek-flash-latest / deepseek-v4.1-flash-1214).
const DEFAULT_OPENROUTER_MAX_TOKENS = 32768

// One more attempt for an answer the token limit cut into something unusable (see
// `streamWithTransientRetries`). Sampling differs per attempt, so a turn that ran away once usually
// fits the second time; more attempts would only pay for the same runaway again.
const OPENROUTER_CUT_OFF_MAX_RETRIES = 1

// A tool call whose arguments are not JSON cannot be executed. This looks at the arguments, not at
// the finish reason: DeepSeek reports `tool_calls` for a call that was cut at exactly max_tokens.
function findUnusableToolCall(chunks) {
    return chunks
        .flatMap(chunk => chunk?.additional_kwargs?.tool_calls || [])
        .find(toolCall => {
            try {
                JSON.parse(toolCall?.function?.arguments || '{}')
                return false
            } catch (_) {
                return true
            }
        })
}

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Re-requests the completion when the stream fails transiently — but only while the consumer has
 * seen NOTHING of the failed attempt. The interactive assistant streams text straight to the user,
 * so text that already went out cannot be taken back, and replaying the request would print it
 * twice. Tool calls are never at risk either way: the converter emits them only once a stream has
 * completed, so a broken stream cannot have started a tool.
 *
 * A caller that does not stream to anybody (the wiki ingest) passes `bufferOutput`: every attempt
 * is then held back until it has completed, so it can be retried wherever it broke off. Such a
 * caller also gets one new attempt when the answer completed but the token limit cut it into
 * something unusable: nothing but hidden reasoning, or tool arguments that end mid-JSON. One such
 * answer used to end a whole wiki run (2026-12-18 to 12-28). If that one is cut off too, the caller
 * gets an error it can recognise (./modelOutputCutOff) and may ask for less.
 */
async function* streamWithTransientRetries({
    firstStream,
    openStream,
    bufferOutput,
    maxRetries,
    retryBaseDelayMs,
    sleep,
    signal,
    logContext,
}) {
    let stream = firstStream
    // Counted apart from the transient retries: neither kind uses up the attempts of the other.
    let cutOffRetries = 0
    const canRetryCutOff = () =>
        bufferOutput && maxRetries > 0 && cutOffRetries < OPENROUTER_CUT_OFF_MAX_RETRIES && !signal?.aborted
    const noteCutOffRetry = reason => {
        cutOffRetries++
        console.warn('🌐 OPENROUTER: Unusable cut-off answer, asking again', { ...logContext, reason })
    }
    for (let attempt = 0; ; attempt++) {
        let yieldedToConsumer = false
        const buffered = []
        try {
            if (!stream) stream = await openStream()
            for await (const chunk of stream) {
                if (bufferOutput) {
                    buffered.push(chunk)
                } else {
                    yieldedToConsumer = true
                    yield chunk
                }
            }
        } catch (error) {
            if (isModelOutputCutOffError(error) && canRetryCutOff()) {
                noteCutOffRetry('empty')
                stream = null
                attempt--
                continue
            }
            const retryable =
                !yieldedToConsumer && attempt < maxRetries && !signal?.aborted && isTransientModelError(error)
            if (!retryable) {
                if (attempt > 0 || yieldedToConsumer) {
                    console.warn('🌐 OPENROUTER: Stream failed, not retrying', {
                        ...logContext,
                        attempt: attempt + 1,
                        afterPartialOutput: yieldedToConsumer,
                        error: error?.message,
                    })
                }
                throw error
            }
            const delayMs = retryBaseDelayMs * 2 ** attempt + Math.floor(Math.random() * 250)
            console.warn('🌐 OPENROUTER: Transient stream failure, retrying', {
                ...logContext,
                attempt: attempt + 1,
                nextAttemptInMs: delayMs,
                error: error?.message,
                code: error?.code ?? null,
                status: error?.status ?? null,
            })
            await sleep(delayMs)
            if (signal?.aborted) throw error
            stream = null
            continue
        }
        const unusableToolCall = bufferOutput ? findUnusableToolCall(buffered) : null
        if (unusableToolCall) {
            if (!canRetryCutOff()) {
                throw createModelOutputCutOffError(
                    `OpenRouter cut off the arguments of ${unusableToolCall.function.name}`
                )
            }
            noteCutOffRetry('tool_arguments')
            stream = null
            attempt--
            continue
        }
        for (const chunk of buffered) yield chunk
        return
    }
}

/**
 * Open a streaming OpenRouter chat completion and return it already converted to the assistant's
 * stream contract.
 *
 * `tools` are the same `{ type: 'function', function: {...} }` schemas `getToolSchemas` produces for
 * the OpenAI path — Chat Completions is where that shape comes from, so they are passed straight
 * through.
 *
 * The first request is made before this returns, so a request that cannot even be opened still
 * throws from the call, as it always did. Failures after that are retried by
 * `streamWithTransientRetries`.
 */
async function streamOpenRouterChat({
    apiKey,
    model,
    messages,
    tools = null,
    temperature = null,
    maxTokens = DEFAULT_OPENROUTER_MAX_TOKENS,
    supportsImages = false,
    usageContext = {},
    signal,
    bufferOutput = false,
    maxStreamRetries = OPENROUTER_STREAM_MAX_RETRIES,
    retryBaseDelayMs = OPENROUTER_STREAM_RETRY_BASE_DELAY_MS,
    sleep = defaultSleep,
    client: injectedClient = null,
} = {}) {
    if (!model) throw new Error('Model name is required')

    const client = injectedClient || getOpenRouterClient(apiKey)
    // Dropping an image is invisible from the outside: the request succeeds, the model answers, and
    // the only symptom is an answer that ignores the attachment the user is looking at. Counting the
    // replacements is what makes "why did it not see my photo?" answerable from the logs.
    const conversionStats = { strippedImageParts: 0 }
    const requestParams = {
        model,
        messages: toChatCompletionsMessages(messages, { supportsImages, stats: conversionStats }),
        stream: true,
        // Chat Completions drops `usage` from a stream unless it is explicitly requested.
        stream_options: { include_usage: true },
    }
    if (Array.isArray(tools) && tools.length > 0) requestParams.tools = tools
    if (Number.isFinite(temperature)) requestParams.temperature = temperature
    if (Number.isFinite(maxTokens) && maxTokens > 0) requestParams.max_tokens = Math.floor(maxTokens)

    if (conversionStats.strippedImageParts > 0) {
        console.warn('🖼️ OPENROUTER: Replaced image parts the model cannot read', {
            model,
            strippedImageParts: conversionStats.strippedImageParts,
            route: usageContext.route || 'assistant',
        })
    }

    console.log('🌐 OPENROUTER: Creating chat completion stream', {
        model,
        messageCount: requestParams.messages.length,
        toolCount: requestParams.tools?.length || 0,
        hasTemperature: Number.isFinite(temperature),
        strippedImageParts: conversionStats.strippedImageParts,
        route: usageContext.route || 'assistant',
    })

    const openStream = async () => {
        const stream = await (signal
            ? client.chat.completions.create(requestParams, { signal })
            : client.chat.completions.create(requestParams))
        return convertChatCompletionsStream(stream, { ...usageContext, model })
    }

    const firstStream = await openStream()
    return streamWithTransientRetries({
        firstStream,
        openStream,
        bufferOutput: bufferOutput === true,
        maxRetries: Math.max(0, Number(maxStreamRetries) || 0),
        retryBaseDelayMs,
        sleep,
        signal,
        logContext: { model, route: usageContext.route || 'assistant', messageCount: requestParams.messages.length },
    })
}

module.exports = {
    OPENROUTER_BASE_URL,
    OPENROUTER_HEADERS,
    OPENROUTER_STREAM_MAX_RETRIES,
    DEFAULT_OPENROUTER_MAX_TOKENS,
    UNSUPPORTED_IMAGE_PLACEHOLDER,
    getOpenRouterClient,
    normalizeContentForChatCompletions,
    toChatCompletionsMessages,
    convertChatCompletionsStream,
    streamOpenRouterChat,
}
