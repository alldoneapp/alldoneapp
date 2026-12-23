// Optimized version of assistantNormalTalk with parallel operations

const admin = require('firebase-admin')
const {
    getOptimizedContextMessages,
    interactWithChatStream, // Now uses cached clients internally
    storeBotAnswerStream,
    getAssistantForChat,
    reduceGoldWhenChatWithAI,
    getMaxTokensForModel,
    COMPLETION_MAX_TOKENS,
    ENCODE_MESSAGE_GAP,
    THREAD_CONTEXT_MESSAGE_LIMIT,
    getMessageTextForTokenCounting,
    filterAllowedToolsForRuntimeContext,
    getDynamicToolSchemasWithCache,
} = require('./assistantHelper')
const { resolveUserTimezoneOffset } = require('./contextTimestampHelper')
const { buildToolUserContext } = require('./toolUserContext')
const { runAutomaticThreadCompaction } = require('./automaticThreadCompaction')
const { AUTO_COMPACTION_DEFAULTS } = require('./rollingThreadCompaction')
const { resolveThreadAssistantModel, getThreadAssistantModelOverride } = require('./threadAssistantModel')
const { readThreadAssistantModelOverride } = require('./threadAssistantModelStore')

const { getBaseUrl } = require('../Utils/HelperFunctionsCloud')
const { getUserData } = require('../Users/usersFirestore')
const { encodeOrdinaryText } = require('./assistantTextSafety')

const ENCODE_INITIAL_GAP = 3
const {
    ASSISTANT_PROMPT_MAX_RUN_WALL_CLOCK_MS: INTERACTIVE_ASSISTANT_MAX_RUN_WALL_CLOCK_MS,
} = require('./assistantRunLimits')

// Lazily initialize Tiktoken on first use so cold starts do not pay ~250-300ms before the first
// request even begins access/context work (and short chats skip Tiktoken until Gold settlement).
let cachedEncoder = null
function getEncoder() {
    if (!cachedEncoder) {
        const initStart = Date.now()
        const { Tiktoken } = require('@dqbd/tiktoken/lite')
        const cl100k_base = require('@dqbd/tiktoken/encoders/cl100k_base.json')
        cachedEncoder = new Tiktoken(cl100k_base.bpe_ranks, cl100k_base.special_tokens, cl100k_base.pat_str)
        console.log(`✅ [TIMING] Tiktoken encoder lazily initialized: ${Date.now() - initStart}ms`)
    }
    return cachedEncoder
}

async function askToOpenAIBotOptimized(
    userId,
    messageId,
    projectId,
    objectType,
    objectId,
    userIdsToNotify,
    isPublicFor,
    language,
    assistantId,
    followerIds,
    functionEntryTime = null, // Optional entry time from HTTP function entry point
    assistantRunLockId = null,
    runOptions = {}
) {
    const functionStartTime = Date.now()
    // Use entry time if provided, otherwise use function start time
    const timeToFirstTokenStart = functionEntryTime || functionStartTime
    console.log('🚀 [TIMING] askToOpenAIBotOptimized START', {
        timestamp: new Date().toISOString(),
        userId,
        messageId,
        projectId,
        objectType,
        objectId,
        assistantId,
        functionStartTime,
        functionEntryTime: functionEntryTime || 'not provided',
        timeToFirstTokenStart,
    })

    // Until the answer's own comment exists, nothing in the thread can show that the run failed.
    let answerCommentStarted = false
    let answeringAssistantId = assistantId

    try {
        const db = admin.firestore()
        const assistantRunLockRef = assistantRunLockId ? db.doc(`assistantRunLocks/${assistantRunLockId}`) : null
        const { throwIfAssistantRunCancelled } = require('./assistantRunIdempotency')
        // askToBotSecondGen just acquired this lock milliseconds ago; skip the redundant immediate read.
        if (runOptions.skipInitialCancellationCheck !== true) {
            await throwIfAssistantRunCancelled(assistantRunLockRef)
        }

        const preloadedUser = runOptions.preloadedUser || null
        const preloadedProject = runOptions.preloadedProject || null
        const preloadedChat = runOptions.preloadedChat || null
        const preloadedObjectData = runOptions.preloadedObjectData || preloadedChat || null

        // Step 1: Fetch user, assistant, and thread model override in parallel (reusing preloaded docs when available)
        const step1Start = Date.now()
        // The thread's own model pin (AT-2502) is read alongside the other two, so honouring it
        // costs no wall clock. It is best-effort: a failed read answers null and the run uses the
        // assistant's model exactly as it did before the feature existed.
        const [user, assistant, threadModelOverride] = await Promise.all([
            preloadedUser ? Promise.resolve(preloadedUser) : getUserData(userId),
            getAssistantForChat(projectId, assistantId, userId, { forceRefresh: true, preloadedUser }),
            preloadedObjectData
                ? Promise.resolve(getThreadAssistantModelOverride(preloadedObjectData))
                : readThreadAssistantModelOverride(db, projectId, objectType, objectId),
        ])
        const step1Duration = Date.now() - step1Start

        console.log('✅ [TIMING] Step 1 - PARALLEL User/Assistant fetch completed', {
            duration: `${step1Duration}ms`,
            hasAssistant: !!assistant,
            userGold: user?.gold,
            assistantModel: assistant?.model,
            threadModelOverride,
            reusedPreloadedUser: !!preloadedUser,
            reusedPreloadedObject: !!preloadedObjectData,
            elapsed: `${Date.now() - functionStartTime}ms`,
        })

        if (!user || user.gold <= 0) {
            console.log('⚠️ [TIMING] User has no gold', {
                userId,
                userGold: user?.gold,
                duration: `${Date.now() - functionStartTime}ms`,
            })
            return
        }
        await throwIfAssistantRunCancelled(assistantRunLockRef)

        const { temperature, instructions, displayName } = assistant
        // Resolve the effective model WITHOUT touching `assistant`. `getAssistantForChat` hands
        // back a cached object keyed on (projectId, assistantId), so assigning the thread's model
        // onto it would leak this one conversation's pin into every other thread the same warm
        // instance serves next.
        const { model, source: modelSource } = resolveThreadAssistantModel({
            threadOverride: threadModelOverride,
            assistantModel: assistant.model,
        })
        console.log('🤖 [MODEL] Resolved chat model', {
            model,
            modelSource,
            assistantModel: assistant.model,
            projectId,
            objectType,
            objectId,
        })

        // Extract user timezone
        const userTimezoneOffset = resolveUserTimezoneOffset(user)
        const runtimeAssistantId = assistant.uid || assistantId
        answeringAssistantId = runtimeAssistantId
        const automaticCommentReply = runOptions.automaticCommentReply === true
        const allowKnowledgeCorrections = !automaticCommentReply
        const baseToolRuntimeContext = {
            projectId,
            assistantId: runtimeAssistantId,
            requestUserId: userId,
            openAiReasoningEffort: assistant.reasoningEffort || null,
            objectType,
            objectId,
            messageId,
            userTimezoneOffset,
            language,
            maxRunWallClockMs: runOptions.maxRunWallClockMs || INTERACTIVE_ASSISTANT_MAX_RUN_WALL_CLOCK_MS,
            automaticCommentReply,
            // A member is talking to the assistant, so it may correct the project wiki for them. An
            // automatic reply answers another assistant's comment (a Gmail follow-up, a delegate),
            // not a member, so it only reads the wiki (NV-45).
            allowKnowledgeCorrections,
            // A member typed the message this run answers. Only such a turn may approve a workflow
            // step (move_task_workflow_step, AT-2829); the tool also checks the message's author.
            humanTurn: !automaticCommentReply,
            // The message lock of this run, so a workflow step it approves waits for it to finish.
            runLockId: assistantRunLockId || null,
            // Reuse the assistant freshly loaded in Step 1 inside tool loops instead of force-refreshing again.
            preloadedAssistant: assistant,
        }

        // Step 2: Run Anna context (+ history), chat delegated tasks, context messages, common data,
        // and dynamic tool schema prefetch all in ONE parallel wave.
        const step2Start = Date.now()
        const allowedTools = Array.isArray(assistant.allowedTools) ? assistant.allowedTools : []
        const { isAnnaChatId, loadAnnaContext, annaInstructions } = require('./annaWorkspace')
        const { isChatTaskTrackingConversation, chatTaskTrackingInstructions } = require('./chatTaskTracking')
        const maybeAnnaChat = ['topics', 'chats'].includes(objectType) && isAnnaChatId(objectId, userId)
        const preloadChatDelegatedTasks = !maybeAnnaChat && isChatTaskTrackingConversation(baseToolRuntimeContext)

        // Prefetch dynamic tool schemas (delegation, external tools, MCP) in parallel with context loading.
        // Because the cache key depends only on the three dynamic toggles, Step 4 hits memory/in-flight immediately.
        const runtimeToolsForPrefetch = filterAllowedToolsForRuntimeContext(allowedTools, baseToolRuntimeContext)
        getDynamicToolSchemasWithCache(runtimeToolsForPrefetch, baseToolRuntimeContext).catch(() => null)

        const commentDocsPromise = db
            .collection(`chatComments/${projectId}/${objectType}/${objectId}/comments`)
            .orderBy('created', 'desc')
            .limit(THREAD_CONTEXT_MESSAGE_LIMIT)
            .get()
            .then(snapshot => snapshot.docs)

        const annaContextPromise = maybeAnnaChat
            ? loadAnnaContext(db, baseToolRuntimeContext, {
                  includeActivity: true,
                  includeHistory: true,
                  preloadedChat,
                  preloadedProject,
                  preloadedUser: user,
              })
            : Promise.resolve(null)

        const chatDelegatedTasksPromise = preloadChatDelegatedTasks
            ? require('./delegatedTasksContext').loadChatDelegatedTasksContext(db, baseToolRuntimeContext)
            : Promise.resolve('')

        const contextMessageOptions = {
            allowKnowledgeCorrections,
            preloadedUser: user,
            preloadedProject,
            preloadedChat,
            preloadedObjectData,
            preloadedAssistant: assistant,
            preloadedCommentDocsPromise: commentDocsPromise,
            sharedRuntimeContext: baseToolRuntimeContext,
        }

        const [annaContext, chatDelegatedTasks, commentDocs, initialMessages, commonData] = await Promise.all([
            annaContextPromise,
            chatDelegatedTasksPromise,
            commentDocsPromise,
            getOptimizedContextMessages(
                messageId,
                projectId,
                objectType,
                objectId,
                language,
                displayName,
                instructions,
                allowedTools,
                userTimezoneOffset,
                userId,
                runtimeAssistantId,
                contextMessageOptions
            ),
            getCommonDataOptimized(projectId, objectType, objectId, {
                preloadedProject,
                preloadedChat,
            }),
        ])

        if (annaContext) {
            baseToolRuntimeContext.annaConversation = true
        }
        // AT-3071: a project assistant's chat tracks substantial work as its own task, like Anna.
        if (isChatTaskTrackingConversation(baseToolRuntimeContext)) baseToolRuntimeContext.chatTaskTracking = true

        // At 19 uncompacted messages this is a hard safety gate. A failed/stale compaction
        // aborts the run so no message can fall beyond the current 20-message context window
        // without first being represented in the cumulative summary.
        // Skip the extra Firestore round trips completely when the thread has fewer than 19 messages total.
        let messages = initialMessages
        if (commentDocs.length >= AUTO_COMPACTION_DEFAULTS.hardMessageCount) {
            const hardCompaction = await runAutomaticThreadCompaction({
                projectId,
                objectType,
                objectId,
                assistantId: runtimeAssistantId,
                triggeringMessageId: messageId,
                model,
                hardOnly: true,
                toolRuntimeContext: baseToolRuntimeContext,
            })
            if (hardCompaction.hard && !hardCompaction.compacted) {
                throw new Error(`Hard thread compaction did not complete: ${hardCompaction.reason}`)
            }
            if (hardCompaction.compacted) {
                messages = await getOptimizedContextMessages(
                    messageId,
                    projectId,
                    objectType,
                    objectId,
                    language,
                    displayName,
                    instructions,
                    allowedTools,
                    userTimezoneOffset,
                    userId,
                    runtimeAssistantId,
                    {
                        ...contextMessageOptions,
                        preloadedCommentDocsPromise: Promise.resolve(commentDocs),
                    }
                )
            }
        }

        if (annaContext)
            messages.push(['system', annaInstructions(annaContext, { allowedTools, mcpServers: assistant.mcpServers })])
        const chatTaskTrackingText = baseToolRuntimeContext.chatTaskTracking
            ? chatTaskTrackingInstructions({ allowedTools })
            : ''
        if (chatTaskTrackingText) {
            messages.push(['system', chatTaskTrackingText])
            const resolvedChatDelegatedTasks =
                chatDelegatedTasks ||
                (maybeAnnaChat
                    ? await require('./delegatedTasksContext').loadChatDelegatedTasksContext(db, baseToolRuntimeContext)
                    : '')
            if (resolvedChatDelegatedTasks) messages.push(['system', resolvedChatDelegatedTasks])
        } else delete baseToolRuntimeContext.chatTaskTracking
        const step2Duration = Date.now() - step2Start

        console.log('✅ [TIMING] Step 2 - PARALLEL Context & Common Data fetch', {
            duration: `${step2Duration}ms`,
            messagesCount: messages?.length,
            commentDocsCount: commentDocs?.length || 0,
            hasCommonData: !!commonData,
            elapsed: `${Date.now() - functionStartTime}ms`,
        })
        await throwIfAssistantRunCancelled(assistantRunLockRef)

        // Step 3: Generate optimized context
        const step3Start = Date.now()
        const contextMessages = generateContextOptimized(messages, model)
        const step3Duration = Date.now() - step3Start

        console.log('✅ [TIMING] Step 3 - Context generation', {
            duration: `${step3Duration}ms`,
            contextMessagesCount: contextMessages?.length,
            elapsed: `${Date.now() - functionStartTime}ms`,
        })

        // The message being answered is the LATEST user entry; the first one is the oldest in the
        // window (see toolUserContext.js).
        const userContextForTools = buildToolUserContext(messages)

        // Step 4: Create stream (now uses cached clients internally)
        const step4Start = Date.now()
        // Forwarded so tools (e.g. execute_task_in_vm) can reproduce the thread's
        // date/time + language context without re-resolving it.
        const toolRuntimeContext = baseToolRuntimeContext
        const stream = await interactWithChatStream(
            contextMessages,
            model,
            temperature,
            allowedTools,
            toolRuntimeContext
        )
        const step4Duration = Date.now() - step4Start

        console.log('✅ [TIMING] Step 4 - Stream creation (optimized)', {
            duration: `${step4Duration}ms`,
            model,
            temperature,
            allowedToolsCount: allowedTools.length,
            elapsed: `${Date.now() - functionStartTime}ms`,
        })
        await throwIfAssistantRunCancelled(assistantRunLockRef)

        // Step 5: Process stream with pre-fetched data
        const step5Start = Date.now()
        answerCommentStarted = true
        const aiCommentText = await storeBotAnswerStreamOptimized(
            projectId,
            objectType,
            objectId,
            stream,
            userIdsToNotify,
            isPublicFor,
            null,
            assistant.uid,
            followerIds,
            displayName,
            userId,
            userContextForTools,
            contextMessages,
            model,
            temperature,
            allowedTools,
            commonData, // Pass pre-fetched data
            timeToFirstTokenStart, // Pass entry time for accurate time-to-first-token tracking
            toolRuntimeContext,
            {
                kind: 'chat',
                runId: assistantRunLockId,
                triggerMessageId: messageId,
                requestUserId: userId,
                status: 'running',
            }
        )
        const step5Duration = Date.now() - step5Start

        console.log('✅ [TIMING] Step 5 - Stream processing (with pre-fetched data)', {
            duration: `${step5Duration}ms`,
            hasComment: !!aiCommentText,
            commentLength: aiCommentText?.length,
            elapsed: `${Date.now() - functionStartTime}ms`,
        })

        // Step 6: Handle gold reduction (reuse encoder for efficiency)
        let step6Duration = null
        if (aiCommentText) {
            await throwIfAssistantRunCancelled(assistantRunLockRef)
            const step6Start = Date.now()
            const encoder = getEncoder() // Reuse lazily initialized encoder
            await reduceGoldWhenChatWithAI(userId, user.gold, model, aiCommentText, contextMessages, encoder, {
                projectId,
                objectId,
                objectType,
            })
            step6Duration = Date.now() - step6Start

            console.log('✅ [TIMING] Step 6 - Gold reduced', {
                duration: `${step6Duration}ms`,
                currentGold: user.gold,
                elapsed: `${Date.now() - functionStartTime}ms`,
            })
        }

        // Cloud Functions do not guarantee work scheduled after the request returns. We start
        // normal-threshold compaction only after the user-facing comment is fully stored, but
        // still await it before returning from the function. The response is already visible;
        // awaiting here makes the summary write reliable without requiring new queue plumbing.
        if (aiCommentText) {
            try {
                await runAutomaticThreadCompaction({
                    projectId,
                    objectType,
                    objectId,
                    assistantId: runtimeAssistantId,
                    triggeringMessageId: messageId,
                    model,
                    hardOnly: false,
                    toolRuntimeContext,
                })
            } catch (error) {
                console.error('🧹 AUTOMATIC THREAD COMPACTION: post-response compaction failed', {
                    projectId,
                    objectType,
                    objectId,
                    assistantId: runtimeAssistantId,
                    error: error.message,
                })
            }
        }

        // Final summary
        const totalDuration = Date.now() - functionStartTime
        console.log('🎯 [TIMING] askToOpenAIBotOptimized COMPLETE', {
            totalDuration: `${totalDuration}ms`,
            breakdown: {
                parallelUserAssistantFetch: `${step1Duration}ms`,
                parallelContextAndCommonData: `${step2Duration}ms`,
                contextGeneration: `${step3Duration}ms`,
                streamCreation: `${step4Duration}ms`,
                streamProcessing: `${step5Duration}ms`,
                goldReduction: step6Duration ? `${step6Duration}ms` : 'N/A',
            },
            optimization: 'PARALLEL_OPS',
        })
    } catch (error) {
        const errorDuration = Date.now() - functionStartTime
        console.error('❌ [TIMING] Error in askToOpenAIBotOptimized', {
            error: error.message,
            stack: error.stack,
            duration: `${errorDuration}ms`,
            userId,
            projectId,
            assistantId,
        })
        // An automatic reply answers another assistant's comment; nobody is waiting for it.
        if (!answerCommentStarted && runOptions.automaticCommentReply !== true) {
            await postRunFailureNotice(error, {
                userId,
                projectId,
                objectType,
                objectId,
                assistantId: answeringAssistantId,
                isPublicFor,
                followerIds,
            })
        }
        throw error
    }
}

// A run that fails before its answer comment exists (oversized request, provider error, failed
// compaction) used to leave the user's message unanswered with no sign of it: the client only logs
// the rejected callable, and the missed-run check sees a settled lock. Once the comment exists,
// storeBotAnswerStream finalizes it itself. Best effort: the original error is what the caller gets.
async function postRunFailureNotice(
    error,
    { userId, projectId, objectType, objectId, assistantId, isPublicFor, followerIds }
) {
    const { isAssistantRunCancelledError } = require('./assistantRunIdempotency')
    if (isAssistantRunCancelledError(error) || !projectId || !objectId || !assistantId) return
    try {
        const { createInitialStatusMessage } = require('./assistantStatusHelper')
        const { loadNoticeLanguage, noticeText } = require('./noticeLanguage')
        const language = await loadNoticeLanguage(admin.firestore(), userId)
        const key = error?.code === 'OPENAI_INPUT_TOKEN_PREFLIGHT_LIMIT' ? 'run.tooLarge' : 'run.failed'
        await createInitialStatusMessage(
            projectId,
            objectType || 'tasks',
            objectId,
            assistantId,
            noticeText(language, key),
            [userId],
            isPublicFor,
            followerIds
        )
    } catch (noticeError) {
        console.error('Assistant: could not tell the user that the run failed', {
            projectId,
            objectType,
            objectId,
            error: noticeError.message,
        })
    }
}

// Optimized context generation with byte-length fast path (avoids loading Tiktoken before first token
// when the full prompt is guaranteed to fit inside the model's context budget).
function generateContextOptimized(messages, model) {
    const totalMaxTokens = getMaxTokensForModel(model) || 16000
    // Reserve tokens for the completion response
    let unusedTokens = totalMaxTokens - COMPLETION_MAX_TOKENS

    // In byte-level BPE (cl100k_base), every UTF-8 byte produces at most 1 token, so
    // Buffer.byteLength(text, 'utf8') is a strict upper bound on encodeOrdinaryText(encoder, text).length.
    let upperBoundTokens = ENCODE_INITIAL_GAP
    for (let i = 0; i < messages.length; i++) {
        const messageText = getMessageTextForTokenCounting(messages[i][1])
        upperBoundTokens += Buffer.byteLength(String(messageText || ''), 'utf8') + ENCODE_MESSAGE_GAP
        if (upperBoundTokens > unusedTokens) break
    }
    if (upperBoundTokens <= unusedTokens) {
        return messages.slice()
    }

    const encoder = getEncoder()
    const contextMessages = []

    try {
        for (let i = messages.length - 1; i >= 0; i--) {
            const messageText = getMessageTextForTokenCounting(messages[i][1])
            const encodedMessage = encodeOrdinaryText(encoder, messageText)
            const messageTokens = encodedMessage.length + ENCODE_MESSAGE_GAP

            if (unusedTokens - messageTokens >= ENCODE_INITIAL_GAP) {
                contextMessages.push(messages[i])
                unusedTokens -= messageTokens
            } else {
                break
            }
        }
    } finally {
        // Keep the lazily initialized encoder alive
    }

    return contextMessages.reverse()
}

// Pre-fetch common data needed for storeBotAnswerStream (reusing preloaded docs when available)
async function getCommonDataOptimized(projectId, objectType, objectId, preloaded = null) {
    const [project, chat] = await Promise.all([
        preloaded?.preloadedProject
            ? Promise.resolve({ id: projectId, ...preloaded.preloadedProject })
            : admin
                  .firestore()
                  .doc(`projects/${projectId}`)
                  .get()
                  .then(doc => ({ id: projectId, ...doc.data() })),
        preloaded?.preloadedChat
            ? Promise.resolve(preloaded.preloadedChat)
            : admin
                  .firestore()
                  .doc(`chatObjects/${projectId}/chats/${objectId}`)
                  .get()
                  .then(doc => doc.data()),
    ])

    const chatLink = getLinkedParentChatUrl(projectId, objectType, objectId)

    return { project, chat, chatLink }
}

// Optimized version that accepts pre-fetched data
async function storeBotAnswerStreamOptimized(
    projectId,
    objectType,
    objectId,
    stream,
    userIdsToNotify,
    isPublicFor,
    parser,
    assistantId,
    followerIds,
    assistantName,
    requestUserId,
    userContext,
    conversationHistory,
    modelKey,
    temperatureKey,
    allowedTools,
    commonData, // Pre-fetched data
    functionStartTime = null, // Function start time for time-to-first-token tracking
    toolRuntimeContext = null,
    assistantRunMetadata = null
) {
    const { project, chat, chatLink } = commonData || (await getCommonDataOptimized(projectId, objectType, objectId))

    if (!chat) return ''

    // Use storeBotAnswerStream with pre-fetched common data
    const { storeBotAnswerStream } = require('./assistantHelper')
    return await storeBotAnswerStream(
        projectId,
        objectType,
        objectId,
        stream,
        userIdsToNotify,
        isPublicFor,
        parser,
        assistantId,
        followerIds,
        assistantName,
        requestUserId,
        userContext,
        conversationHistory,
        modelKey,
        temperatureKey,
        allowedTools,
        commonData, // Pass pre-fetched common data to reduce time-to-first-token
        functionStartTime, // Pass function start time for time-to-first-token tracking
        toolRuntimeContext,
        null,
        null,
        assistantRunMetadata
    )
}

// Helper function
function getLinkedParentChatUrl(projectId, objectType, objectId) {
    return `${getBaseUrl()}/projects/${projectId}/${objectType === 'topics' ? 'chats' : objectType}/${objectId}/chat`
}

module.exports = {
    askToOpenAIBot: askToOpenAIBotOptimized,
    getEncoder, // Export encoder getter for reuse in assistantHelper
}
