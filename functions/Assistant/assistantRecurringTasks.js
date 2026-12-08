const {
    hasActiveAttempt,
    reserveScheduledOccurrence,
    claimScheduledPromptAttempt,
    failedScheduledAttempt,
    updateScheduledAttempt,
} = require('./scheduledAssistantContinuation')
const { readWorkflowState, getWorkflowProgress, assertWorkflowComplete } = require('./assistantWorkflowProgress')
const admin = require('firebase-admin')
const { mapWithConcurrency } = require('../Utils/mapWithConcurrency')
const { debugLog, isDebugLogEnabled } = require('../Utils/debugLog')

// Per-task timing traces run for every recurring task on every 5-minute scan (AT-3234: the largest
// steady stdout source in Cloud Logging). They stay available behind ALLDONE_DEBUG_LOGS=recurringTasks;
// decisions that change state (marked, reserved, executed), warnings, errors and the per-run
// summaries are always logged.
const DEBUG_NS = 'recurringTasks'

// Firestore reads in flight while the scan builds its project/assistant/task lists; the
// evaluation itself stays sequential.
const RECURRING_SCAN_CONCURRENCY = 10
const moment = require('moment')
const { getAssistantTasks } = require('../Firestore/templatesFirestore')
const { generatePreConfigTaskResult } = require('./assistantPreConfigTaskTopic')
const { getAssistantForChat } = require('./assistantHelper')
const { getPreConfigTaskModelOverride } = require('./preConfigTaskModel')
const {
    getPreConfigTaskReasoningEffortOverride,
    resolvePreConfigTaskReasoningEffort,
} = require('./preConfigTaskReasoningEffort')
const { FEED_PUBLIC_FOR_ALL, STAYWARD_COMMENT } = require('../Utils/HelperFunctionsCloud')
const { getId } = require('../Firestore/generalFirestoreCloud')
const { GLOBAL_PROJECT_ID } = require('../Firestore/assistantsFirestore')
const {
    MINUTES_IN_HOUR,
    resolveTimezoneContext,
    buildOriginalScheduledMoment,
    normalizeTimezoneOffset,
} = require('./timezoneResolver')
const { SCHEDULED_PROMPT_MAX_RUN_WALL_CLOCK_MS } = require('./assistantRunLimits')
const {
    TASK_EXECUTION_MODE_DIRECT,
    TASK_EXECUTION_MODE_WORKFLOW,
    getTaskExecutionMode,
    resolveAssistantWorkflowExecutionMode,
} = require('../shared/taskExecutionMode')
const { completeGeneratedAssistantTask, finalizeGeneratedAssistantTask } = require('./generatedAssistantTaskCompletion')
const { FieldValue, Timestamp } = require('firebase-admin/firestore')
// Removed createTaskCreatedFeed import - now using TaskService for unified task creation

const RECURRENCE_NEVER = 'never'
const RECURRENCE_ONCE = 'once'
const RECURRENCE_DAILY = 'daily'
const RECURRENCE_EVERY_WORKDAY = 'everyWorkday'
const RECURRENCE_WEEKLY = 'weekly'
const RECURRENCE_EVERY_2_WEEKS = 'every2Weeks'
const RECURRENCE_EVERY_3_WEEKS = 'every3Weeks'
const RECURRENCE_MONTHLY = 'monthly'
const RECURRENCE_EVERY_3_MONTHS = 'every3Months'
const RECURRENCE_EVERY_6_MONTHS = 'every6Months'
const RECURRENCE_ANNUALLY = 'annually'
const RECURRENCE_CUSTOM = 'custom'
const ASSISTANT_WORKFLOW_FIRST_STEP_ID = 'assistant-start'
const OPENAI_INPUT_TOKEN_PREFLIGHT_LIMIT_ERROR_CODE = 'OPENAI_INPUT_TOKEN_PREFLIGHT_LIMIT'

function buildRecurringTaskAiSettings(task, assistant, assistantId) {
    const taskModelOverride = getPreConfigTaskModelOverride(task)
    return {
        model: taskModelOverride || assistant?.model || 'MODEL_GPT6_SOL',
        temperature: assistant?.temperature || 'TEMPERATURE_NORMAL',
        reasoningEffort: resolvePreConfigTaskReasoningEffort(task, assistant?.reasoningEffort),
        systemMessage: task.aiSystemMessage || assistant?.instructions || 'You are a helpful assistant.',
        assistantDisplayName: assistant?.displayName || 'Assistant',
        assistantUid: assistant?.uid || assistantId,
        allowedTools: Array.isArray(assistant?.allowedTools) ? assistant.allowedTools : [],
    }
}

// Custom recurrence is stored as `custom:<days>` (e.g. `custom:28`). Returns the day count or null.
function getCustomRecurrenceDays(recurrence) {
    if (typeof recurrence !== 'string' || recurrence.indexOf(`${RECURRENCE_CUSTOM}:`) !== 0) return null
    const days = parseInt(recurrence.slice(RECURRENCE_CUSTOM.length + 1), 10)
    return Number.isInteger(days) && days > 0 ? days : null
}

function getActivatedUserIdsForTask(task) {
    const completedOneOffUserIds = new Set(task?.completedOneOffUserIds || [])
    const recurrenceByUser = task?.recurrenceByUser || {}
    const recurrenceUserIds = Object.entries(recurrenceByUser)
        .filter(
            ([userId, recurrence]) =>
                recurrence &&
                recurrence !== RECURRENCE_NEVER &&
                !(recurrence === RECURRENCE_ONCE && completedOneOffUserIds.has(userId))
        )
        .map(([userId]) => userId)

    const explicitIds = Array.isArray(task?.activatedUserIds)
        ? task.activatedUserIds.filter(userId => userId && !completedOneOffUserIds.has(userId))
        : []
    const mergedExplicit = [...new Set([...recurrenceUserIds, ...explicitIds])]
    const hasExplicitActivationState = Array.isArray(task?.activatedUserIds) || task?.recurrenceByUser !== undefined
    if (hasExplicitActivationState) return mergedExplicit

    if (!task?.recurrence || task.recurrence === RECURRENCE_NEVER) return []

    const fallbackIds = [task?.activatorUserId, task?.creatorUserId, task?.userId].filter(
        userId => userId && !completedOneOffUserIds.has(userId)
    )
    return [...new Set(fallbackIds)]
}

/**
 * The project a user's activation of a recurring task runs in.
 *
 * Security audit 2026-11: a run acts as the activated user in this project, so it must be a project
 * that user chose. firestore.rules bind each `activatedInProjectIdByUser` entry to the user it names
 * (and to a project that user belongs to). The shared `activatedInProjectId` is only consulted for
 * the global catalog, where a legacy activation has nothing else; a project's own task otherwise
 * runs in that project, never in one a co-member wrote into the shared field.
 */
const resolveActivationProjectId = (task, taskProjectId, userId) =>
    task?.activatedInProjectIdByUser?.[userId] ||
    (taskProjectId === GLOBAL_PROJECT_ID ? task?.activatedInProjectId : null) ||
    taskProjectId

function buildAssistantTaskFailureUpdate({
    error,
    activatorUserId,
    recurrence,
    previousLastExecuted,
    previousLastExecutedByUser,
    attemptCompletedAt = Date.now(),
}) {
    const isTokenCeilingFailure = error?.code === OPENAI_INPUT_TOKEN_PREFLIGHT_LIMIT_ERROR_CODE
    const updatePayload = {
        executionStatus: 'failed',
        lastExecutionCompleted: isTokenCeilingFailure ? attemptCompletedAt : null,
        lastExecutionError: error.message,
        [`executionByUser.${activatorUserId}`]: {
            status: 'failed',
            startedAt: attemptCompletedAt,
            completedAt: isTokenCeilingFailure ? attemptCompletedAt : null,
            error: error.message,
        },
    }

    if (isTokenCeilingFailure) {
        // The request cannot succeed without changing its context. Count this occurrence as
        // attempted so the five-minute scheduler does not repeatedly run up the same cost.
        updatePayload.lastExecuted = attemptCompletedAt
        updatePayload[`lastExecutedByUser.${activatorUserId}`] = attemptCompletedAt

        if (recurrence === RECURRENCE_ONCE) {
            updatePayload.completedOneOffUserIds = FieldValue.arrayUnion(activatorUserId)
            updatePayload.activatedUserIds = FieldValue.arrayRemove(activatorUserId)
            updatePayload[`recurrenceByUser.${activatorUserId}`] = FieldValue.delete()
        }

        return { updatePayload, isTokenCeilingFailure }
    }

    if (previousLastExecuted) {
        updatePayload.lastExecuted = previousLastExecuted
    } else {
        updatePayload.lastExecuted = FieldValue.delete()
    }

    if (typeof previousLastExecutedByUser === 'number') {
        updatePayload[`lastExecutedByUser.${activatorUserId}`] = previousLastExecutedByUser
    } else {
        updatePayload[`lastExecutedByUser.${activatorUserId}`] = FieldValue.delete()
    }

    return { updatePayload, isTokenCeilingFailure }
}

async function shouldExecuteTask(task, projectId, userDataCache = null, options = {}) {
    const recurrenceForUser =
        options.recurrenceValue || task?.recurrenceByUser?.[options.targetUserId] || task.recurrence
    if (!task.startDate || !task.startTime || !recurrenceForUser || recurrenceForUser === RECURRENCE_NEVER) {
        return false
    }

    // For assistant tasks, use a target activated user first, then fallback values.
    const userId = options.targetUserId || task.activatorUserId || task.creatorUserId || task.userId
    if (!userId) return false

    const userLastExecuted = task?.lastExecutedByUser?.[userId] ?? task.lastExecuted
    const executionStatus = task?.executionByUser?.[userId]?.status
    if (hasActiveAttempt(task?.executionByUser?.[userId])) return false
    if (
        recurrenceForUser === RECURRENCE_ONCE &&
        (executionStatus === 'succeeded' || (executionStatus === undefined && userLastExecuted))
    ) {
        return false
    }
    const taskForEvaluation = {
        ...task,
        activatorUserId: userId,
        recurrence: recurrenceForUser,
        lastExecuted: userLastExecuted,
    }

    // Use cached user data if available to avoid repeated database reads
    let userData
    if (userDataCache && userDataCache.has(userId)) {
        userData = userDataCache.get(userId)
    } else {
        const userDoc = await admin.firestore().doc(`users/${userId}`).get()
        userData = userDoc.exists ? userDoc.data() : {}

        if (!userDoc.exists) {
            console.warn('User not found when evaluating task execution:', {
                taskId: task.id,
                taskName: task.name,
                userId,
                creatorUserId: task.creatorUserId,
                taskUserId: task.userId,
            })
        }
    }

    const timezoneContext = resolveTimezoneContext(taskForEvaluation, userData, {}, getNextExecutionTime)
    const evaluation = timezoneContext.selectedEvaluation

    if (!evaluation) {
        console.warn('Unable to resolve timezone context for task, skipping execution check.', {
            taskId: task.id,
            taskName: task.name,
            recurrence: taskForEvaluation.recurrence,
            projectId,
        })
        return false
    }

    const effectiveTimezoneHours = evaluation.offsetMinutes / MINUTES_IN_HOUR

    debugLog(DEBUG_NS, 'Initial task timing check:', {
        taskId: task.id,
        taskName: task.name,
        startDate: task.startDate,
        startTime: task.startTime,
        recurrence: taskForEvaluation.recurrence,
        currentTime: evaluation.now.format('YYYY-MM-DD HH:mm:ss Z'),
        originalScheduledTime: evaluation.originalScheduledTime.format('YYYY-MM-DD HH:mm:ss Z'),
        effectiveTimezoneMinutes: evaluation.offsetMinutes,
        effectiveTimezoneHours,
        timezoneSources: evaluation.sources,
        userIdForTimezone: userId,
        userTimezone: userData?.timezone,
    })

    const minutesUntilNextExecution = evaluation.minutesUntilNextExecution
    const shouldRunNow =
        typeof minutesUntilNextExecution === 'number' ? minutesUntilNextExecution <= 0 : !!evaluation.shouldExecute

    if (evaluation.isFirstExecution) {
        if (typeof minutesUntilNextExecution === 'number' && minutesUntilNextExecution > 0) {
            debugLog(DEBUG_NS, 'Original scheduled time is in future, skipping execution')
            return false
        }

        console.log('Task has never been executed, executing first time')
        return true
    }

    const lastExecutedUtc = evaluation.lastExecutedLocal.clone().utc()

    debugLog(DEBUG_NS, 'KW Special Task last executed - check ob die Datenbank Zeit geändert wurde:', {
        lastExecuted: taskForEvaluation.lastExecuted,
        lastExecutedLocal: evaluation.lastExecutedLocal.format('YYYY-MM-DD HH:mm:ss Z'),
        timezoneOffsetMinutes: evaluation.offsetMinutes,
    })

    debugLog(DEBUG_NS, 'KW Special last executed local:', {
        lastExecutedLocal: evaluation.lastExecutedLocal.format('YYYY-MM-DD HH:mm:ss Z'),
    })

    // Re-run logging for transparency using the selected evaluation context (debug only: the call
    // exists for its log output).
    if (isDebugLogEnabled(DEBUG_NS)) {
        getNextExecutionTime(
            evaluation.originalScheduledTime.clone(),
            task.recurrence,
            evaluation.lastExecutedLocal.clone()
        )
    }

    debugLog(DEBUG_NS, 'Detailed timing comparison:', {
        taskId: task.id,
        taskName: task.name,
        currentTime: evaluation.nowRounded.format('YYYY-MM-DD HH:mm:ss Z'),
        originalScheduledTime: evaluation.originalRounded.format('YYYY-MM-DD HH:mm:ss Z'),
        lastExecutedUTC: lastExecutedUtc.format('YYYY-MM-DD HH:mm:ss Z'),
        lastExecutedLocal: evaluation.lastExecutedLocal.format('YYYY-MM-DD HH:mm:ss Z'),
        nextExecutionTime: evaluation.nextExecutionRounded.format('YYYY-MM-DD HH:mm:ss Z'),
        minutesUntilNextExecution: evaluation.minutesUntilNextExecution,
        shouldExecute: evaluation.shouldExecute,
        timezoneOffsetMinutes: evaluation.offsetMinutes,
        timezoneSources: evaluation.sources,
        candidateOffsets: timezoneContext.evaluations.map(candidateEval => ({
            offsetMinutes: candidateEval.offsetMinutes,
            minutesUntilNextExecution: candidateEval.minutesUntilNextExecution,
            shouldExecute: candidateEval.shouldExecute,
            priority: candidateEval.priority,
            sources: candidateEval.sources,
        })),
        currentTimeUnix: evaluation.nowRounded.unix(),
        nextExecutionUnix: evaluation.nextExecutionRounded.unix(),
        lastExecutedUnix: evaluation.lastExecutedLocal.unix(),
    })

    if (shouldRunNow) {
        console.log('Recurring task meets execution criteria:', {
            taskId: task.id,
            taskName: task.name,
            minutesUntilNextExecution: evaluation.minutesUntilNextExecution,
            nextExecutionTime: evaluation.nextExecutionRounded.format('YYYY-MM-DD HH:mm:ss Z'),
            timezoneOffsetMinutes: evaluation.offsetMinutes,
        })
    } else {
        debugLog(DEBUG_NS, 'Recurring task waiting for next execution window:', {
            taskId: task.id,
            taskName: task.name,
            minutesUntilNextExecution: evaluation.minutesUntilNextExecution,
            nextExecutionTime: evaluation.nextExecutionRounded.format('YYYY-MM-DD HH:mm:ss Z'),
            timezoneOffsetMinutes: evaluation.offsetMinutes,
        })
    }

    return shouldRunNow
}

function getNextExecutionTime(originalScheduledTime, recurrence, lastExecuted, options = {}) {
    const { suppressLogs = false } = options
    // Clone the original scheduled time to avoid modifying it
    const next = originalScheduledTime.clone()
    const lastExecutedMoment = moment(lastExecuted) // Ensure lastExecuted is a moment object

    if (!suppressLogs) {
        debugLog(DEBUG_NS, '[getNextExecutionTime] Inputs:', {
            originalScheduledTime: originalScheduledTime.format('YYYY-MM-DD HH:mm:ss Z'),
            recurrence,
            lastExecuted: lastExecutedMoment.format('YYYY-MM-DD HH:mm:ss Z'),
            timezoneOffset: originalScheduledTime.utcOffset(),
        })
    }

    // If the original scheduled time is already after the last execution, it's the next one.
    if (next.isAfter(lastExecutedMoment)) {
        if (!suppressLogs) {
            debugLog(
                DEBUG_NS,
                '[getNextExecutionTime] Original schedule is after last execution. Returning original.',
                {
                    nextExecution: next.format('YYYY-MM-DD HH:mm:ss Z'),
                }
            )
        }
        return next
    }

    // Iteratively find the first scheduled time strictly after the last execution time
    let iterations = 0
    const maxIterations = 10000 // Safety break for infinite loops
    while (next.isSameOrBefore(lastExecutedMoment) && iterations < maxIterations) {
        iterations++
        switch (recurrence) {
            case RECURRENCE_ONCE:
                return originalScheduledTime.clone().add(100, 'years')
            case RECURRENCE_DAILY:
                next.add(1, 'days')
                break
            case RECURRENCE_EVERY_WORKDAY:
                do {
                    next.add(1, 'days')
                } while (next.isoWeekday() > 5) // Skip weekends (Saturday=6, Sunday=7)
                break
            case RECURRENCE_WEEKLY:
                next.add(1, 'weeks')
                break
            case RECURRENCE_EVERY_2_WEEKS:
                next.add(2, 'weeks')
                break
            case RECURRENCE_EVERY_3_WEEKS:
                next.add(3, 'weeks')
                break
            case RECURRENCE_MONTHLY:
                next.add(1, 'months')
                break
            case RECURRENCE_EVERY_3_MONTHS:
                next.add(3, 'months')
                break
            case RECURRENCE_EVERY_6_MONTHS:
                next.add(6, 'months')
                break
            case RECURRENCE_ANNUALLY:
                next.add(1, 'years')
                break
            default: {
                const customDays = getCustomRecurrenceDays(recurrence)
                if (customDays) {
                    next.add(customDays, 'days')
                    break
                }
                console.warn('[getNextExecutionTime] Unknown recurrence:', recurrence)
                // If recurrence is unknown or 'never', return original time + 1 day to avoid infinite loop if something went wrong
                return originalScheduledTime.clone().add(1, 'day')
            }
        }
    }

    if (iterations >= maxIterations) {
        console.error('[getNextExecutionTime] Max iterations reached. Potential infinite loop detected.', {
            originalScheduledTime: originalScheduledTime.format(),
            lastExecuted: lastExecutedMoment.format(),
            recurrence,
        })
        // Return a time far in the future to prevent accidental execution
        return moment().add(100, 'years')
    }

    if (!suppressLogs) {
        debugLog(DEBUG_NS, '[getNextExecutionTime] Calculated next execution:', {
            nextExecution: next.format('YYYY-MM-DD HH:mm:ss Z'),
            iterations,
        })
    }

    return next
}

/**
 * Creates a new chat object for the task if one doesn't already exist
 * This is necessary for the recurring task to properly store its results
 * @param {string} projectId - The project ID
 * @param {string} taskId - The task ID
 * @param {string} assistantId - The assistant ID
 * @param {string} prompt - The task prompt
 * @returns {Promise<boolean>} - Whether a new chat was created
 */
async function ensureTaskChatExists(
    projectId,
    taskId,
    assistantId,
    prompt,
    activatorUserId,
    executionProjectId = projectId,
    executionModeOverride = null,
    reservedTaskId = null
) {
    try {
        const assistantTasksProjectId = projectId
        if (reservedTaskId) {
            const existingChat = await admin
                .firestore()
                .doc(`chatObjects/${executionProjectId}/chats/${reservedTaskId}`)
                .get()
            const existingTask = await admin
                .firestore()
                .doc(`items/${executionProjectId}/tasks/${reservedTaskId}`)
                .get()
            const existingPrompt = await admin
                .firestore()
                .doc(`chatComments/${executionProjectId}/tasks/${reservedTaskId}/comments/scheduled-prompt`)
                .get()
            if (existingChat.exists && existingTask.exists && existingPrompt.exists) return { uniqueId: reservedTaskId }
        }

        // Get the task data to set proper metadata
        const taskDoc = await admin.firestore().doc(`assistantTasks/${projectId}/${assistantId}/${taskId}`).get()
        const task = taskDoc.data()

        if (!task) {
            console.error('Task not found when creating chat:', { taskId, projectId })
            return { uniqueId: null }
        }
        const executionMode = executionModeOverride || getTaskExecutionMode(task, TASK_EXECUTION_MODE_DIRECT)

        // Determine the follower(s) for the task - prioritize activator, then creator, then first user
        const followerIds = []
        if (activatorUserId) {
            followerIds.push(activatorUserId)
            console.log('Adding activator user ID as follower:', { activatorUserId })
        }

        // If still no followers, use a fallback 'system' follower
        if (followerIds.length === 0) {
            followerIds.push('system')
        }

        console.log('KW SPECIAL Setting up chat with followers:', {
            followerCount: followerIds.length,
            followerIds,
        })

        // Global templates are stored once but each member can activate them in a different project.
        if (executionProjectId && executionProjectId !== projectId) {
            projectId = executionProjectId
            console.log('Using activated project ID:', {
                originalProjectId: GLOBAL_PROJECT_ID,
                newProjectId: projectId,
                activatedInProjectId: executionProjectId,
            })
        }

        // Create chat object
        const uniqueId = reservedTaskId || getId()
        const chat = {
            id: uniqueId,
            title: task.extendedName || task.name,
            type: 'tasks',
            members: [activatorUserId || task.creatorUserId || task.userId, assistantId],
            lastEditionDate: Date.now(),
            lastEditorId: assistantId,
            commentsData: null,
            hasStar: '#FFFFFF',
            creatorId: activatorUserId || task.creatorUserId || task.userId,
            isPublicFor: task.isPublicFor || [FEED_PUBLIC_FOR_ALL],
            created: Date.now(),
            usersFollowing: [activatorUserId || task.creatorUserId || task.userId],
            quickDateId: '',
            assistantId: assistantId,
            isAssistantEnabled: true,
            stickyData: { days: 0, stickyEndDate: 0 },
            taskId: uniqueId,
            assistantTaskId: taskId,
        }

        console.log('KW SPECIAL Creating chat object with data:', {
            chatObject: chat,
            taskId,
            projectId,
            assistantId,
            creatorId: chat.creatorId,
            members: chat.members,
            usersFollowing: chat.usersFollowing,
        })

        // Store the chat object using uniqueId as document ID
        try {
            await admin.firestore().doc(`chatObjects/${projectId}/chats/${uniqueId}`).set(chat)
            console.log('KW SPECIAL Successfully stored chat object in Firestore:', {
                uniqueId,
                projectId,
                chatId: chat.id,
                path: `chatObjects/${projectId}/chats/${uniqueId}`,
            })
        } catch (error) {
            console.error('KW SPECIAL Failed to store chat object in Firestore:', {
                error,
                uniqueId,
                projectId,
                chatId: chat.id,
                path: `chatObjects/${projectId}/chats/${uniqueId}`,
                errorMessage: error.message,
                errorCode: error.code,
            })
            throw error // Re-throw to be caught by the outer try-catch
        }

        const createLegacyTaskRecord = true
        if (createLegacyTaskRecord) {
            // Check if a regular task with the same ID already exists, if not create one
            try {
                const existingTaskDoc = await admin.firestore().doc(`items/${projectId}/tasks/${uniqueId}`).get()

                if (!existingTaskDoc.exists) {
                    console.log('Creating regular task with same ID as ChatObject:', { uniqueId, projectId })

                    // Create regular task using unified TaskService
                    const { TaskService } = require('../shared/TaskService')
                    const taskService = new TaskService({
                        database: admin.firestore(),
                        idGenerator: () => uniqueId, // Use the specific uniqueId for this context
                        enableFeeds: true,
                        enableValidation: true,
                        isCloudFunction: true,
                    })
                    await taskService.initialize()

                    // Create feedUser object for the task creator - get actual user data
                    const creatorUserId = activatorUserId || task.creatorUserId || task.userId
                    let feedUser
                    try {
                        const userDoc = await admin.firestore().collection('users').doc(creatorUserId).get()
                        if (userDoc.exists) {
                            const userData = userDoc.data()
                            feedUser = {
                                uid: creatorUserId,
                                id: creatorUserId,
                                creatorId: creatorUserId,
                                name: userData.name || userData.displayName || 'User',
                                email: userData.email || '',
                            }
                        } else {
                            feedUser = {
                                uid: creatorUserId,
                                id: creatorUserId,
                                creatorId: creatorUserId,
                                name: 'Unknown User',
                                email: '',
                            }
                        }
                    } catch (error) {
                        console.warn('Could not get user data for recurring task feed, using defaults:', error)
                        feedUser = {
                            uid: creatorUserId,
                            id: creatorUserId,
                            creatorId: creatorUserId,
                            name: 'Unknown User',
                            email: '',
                        }
                    }

                    // The goal the scheduled task files its runs under, if it has one.
                    const { buildScheduledRunGoalFields } = require('./scheduledTaskGoal')
                    const runGoalFields = await buildScheduledRunGoalFields(admin.firestore(), {
                        scheduledTask: { ...task, id: taskId },
                        projectId,
                        userId: creatorUserId,
                    })

                    try {
                        const result = await taskService.createAndPersistTask(
                            {
                                ...runGoalFields,
                                name: task.name,
                                description: prompt || '',
                                userId: assistantId,
                                projectId: projectId,
                                taskId: uniqueId, // Use the specific ID
                                dueDate: Date.now(),
                                isPrivate: false,
                                // Additional assistant-specific fields
                                assigneeType: 'assistant',
                                assistantId: assistantId,
                                observersIds: followerIds.filter(id => id !== 'system'),
                                recurrence: RECURRENCE_NEVER,
                                startDate: task.startDate || Date.now(),
                                startTime: task.startTime || '00:00',
                                creatorId: creatorUserId,
                                isPublicFor: task.isPublicFor || [FEED_PUBLIC_FOR_ALL],
                                executionMode,
                                isAssistantEnabled: executionMode === TASK_EXECUTION_MODE_DIRECT,
                                workflowTask: executionMode === TASK_EXECUTION_MODE_WORKFLOW,
                                workflowPayerUserId: creatorUserId,
                                ...(executionMode === TASK_EXECUTION_MODE_WORKFLOW
                                    ? {
                                          stepHistory: [ASSISTANT_WORKFLOW_FIRST_STEP_ID],
                                          currentReviewerId: assistantId,
                                          completed: Date.now(),
                                          estimations: {
                                              Open: 0,
                                              [ASSISTANT_WORKFLOW_FIRST_STEP_ID]: 0,
                                          },
                                          workflowAiPromptOverride: {
                                              stepId: ASSISTANT_WORKFLOW_FIRST_STEP_ID,
                                              prompt: prompt || task.name,
                                          },
                                      }
                                    : {}),
                                assistantScheduleSource: {
                                    projectId: assistantTasksProjectId,
                                    assistantId,
                                    taskId,
                                    activatorUserId: creatorUserId,
                                    recurrence:
                                        task?.recurrenceByUser?.[creatorUserId] || task.recurrence || RECURRENCE_NEVER,
                                },
                                // Task-level AI settings that override assistant settings
                                genericData: {
                                    aiModel: getPreConfigTaskModelOverride(task),
                                    aiTemperature: null,
                                    ...(getPreConfigTaskReasoningEffortOverride(task) !== undefined
                                        ? {
                                              aiReasoningEffort: getPreConfigTaskReasoningEffortOverride(task),
                                          }
                                        : {}),
                                    aiSystemMessage: task.aiSystemMessage || null,
                                },
                                feedUser,
                            },
                            {
                                userId: assistantId,
                                projectId: projectId,
                            }
                        )

                        console.log('Successfully created regular task using TaskService:', {
                            uniqueId: result.taskId,
                            projectId,
                            success: result.success,
                        })

                        // Keep behavior aligned with manual pre-config task execution threads.
                        await admin
                            .firestore()
                            .doc(`items/${projectId}/tasks/${uniqueId}`)
                            .update({
                                isAssistantEnabled: executionMode === TASK_EXECUTION_MODE_DIRECT,
                            })
                    } catch (taskError) {
                        console.error('Error creating task via TaskService:', {
                            error: taskError,
                            uniqueId,
                            projectId,
                            assistantTaskId: taskId,
                            errorMessage: taskError.message,
                        })
                        throw taskError // Re-throw to be handled by outer try-catch
                    }
                    // --- End Feed Entry ---
                } else {
                    console.log('Regular task already exists with ID:', { uniqueId, projectId })

                    await admin
                        .firestore()
                        .doc(`items/${projectId}/tasks/${uniqueId}`)
                        .update({
                            isAssistantEnabled: executionMode === TASK_EXECUTION_MODE_DIRECT,
                        })
                }
            } catch (error) {
                console.error('Error creating regular task with same ID as ChatObject:', {
                    error,
                    uniqueId,
                    projectId,
                    errorMessage: error.message,
                    errorCode: error.code,
                })
                throw error
            }
        }

        // Create follower entries in the chatFollowers collection using uniqueId
        const batch = admin.firestore().batch()
        for (const followerId of followerIds) {
            if (followerId === 'system') continue // Skip system follower

            const followerRef = admin.firestore().doc(`chatFollowers/${projectId}/${uniqueId}/${followerId}`)
            batch.set(followerRef, {
                lastReadDate: Date.now(),
                firstTimeRead: true,
                userId: followerId,
            })
        }
        await batch.commit()

        // Create initial comment with the prompt
        if (prompt) {
            const commentId = reservedTaskId
                ? 'scheduled-prompt'
                : Date.now().toString() + '-' + Math.random().toString(36).substring(2, 10)

            const comment = {
                creatorId: activatorUserId || task.creatorUserId || task.userId,
                commentText: prompt,
                commentType: STAYWARD_COMMENT,
                lastChangeDate: Timestamp.now(),
                created: Date.now(),
                originalContent: prompt,
            }

            await admin
                .firestore()
                .doc(`chatComments/${projectId}/tasks/${uniqueId}/comments/${commentId}`)
                .set(comment)

            // Update the chat with comment data
            await admin
                .firestore()
                .doc(`chatObjects/${projectId}/chats/${uniqueId}`)
                .update({
                    commentsData: {
                        lastCommentOwnerId: activatorUserId || task.creatorUserId || task.userId,
                        lastComment: prompt.substring(0, 100), // Truncate for preview
                        lastCommentType: STAYWARD_COMMENT,
                        amount: 1,
                    },
                })
        }

        console.log('Successfully created chat and initial message for task:', { uniqueId })
        return { uniqueId }
    } catch (error) {
        console.error('Error creating chat for task:', {
            error,
            projectId,
            taskId,
            assistantId,
        })
        return { uniqueId: null }
    }
}

// options.reservedLastExecuted: the lastExecuted value the scan wrote when it queued this run
// (reserveScheduledOccurrence). `task` stays the scanned snapshot, whose lastExecuted a failed run
// restores so the next scan retries it.
async function executeAssistantTask(projectId, assistantId, task, userDataCache = null, options = {}) {
    // Identify the activator (the person who scheduled this recurring task)
    // This is the person who should pay gold, receive notifications, and whose timezone should be used
    const activatorUserId = task.activatorUserId || task.creatorUserId
    if (!activatorUserId) {
        console.error('No activator or creator user ID found for task:', {
            taskId: task.id,
            taskName: task.name,
        })
        return // Skip execution if no user ID is found
    }

    const taskDocRef = admin.firestore().doc(`assistantTasks/${projectId}/${assistantId}/${task.id}`)
    const previousLastExecuted = task.lastExecuted || null
    const previousLastExecutedByUser = task?.lastExecutedByUser?.[activatorUserId]
    const recurrenceForUser = task?.recurrenceByUser?.[activatorUserId] || task?.recurrence || RECURRENCE_NEVER
    const taskWithActivator = {
        ...task,
        activatorUserId,
        recurrence: recurrenceForUser,
        lastExecuted: previousLastExecutedByUser ?? task.lastExecuted ?? null,
    }
    const requestedExecutionMode = getTaskExecutionMode(task, TASK_EXECUTION_MODE_DIRECT)

    // Get activator data from cache or fetch from DB
    let activatorData
    if (userDataCache && userDataCache.has(activatorUserId)) {
        activatorData = userDataCache.get(activatorUserId)
    } else {
        const activatorDoc = await admin.firestore().doc(`users/${activatorUserId}`).get()
        activatorData = activatorDoc.data()
    }

    if (!activatorData || activatorData.gold <= 0) {
        console.log('Skipping task execution - activator has insufficient gold:', {
            taskId: task.id,
            taskName: task.name,
            activatorUserId,
            activatorGold: activatorData?.gold,
        })
        return // Skip execution if activator has no gold
    }

    const timezoneContext = resolveTimezoneContext(taskWithActivator, activatorData || {}, {}, getNextExecutionTime)
    const timezoneEvaluation = timezoneContext.selectedEvaluation

    const fallbackOffsetMinutes = normalizeTimezoneOffset(activatorData?.timezone || 0) ?? 0
    const userTimezoneOffsetMinutes = timezoneEvaluation?.offsetMinutes ?? fallbackOffsetMinutes
    const userTimezoneOffsetHours = userTimezoneOffsetMinutes / MINUTES_IN_HOUR

    const executionUtcMoment = moment.utc()
    const executionLocalMoment = executionUtcMoment.clone().utcOffset(userTimezoneOffsetMinutes)
    const originalScheduledForLogs =
        timezoneEvaluation?.originalScheduledTime?.clone() ||
        buildOriginalScheduledMoment({
            task: taskWithActivator,
            offsetMinutes: userTimezoneOffsetMinutes,
        })

    // Use the activatedInProjectId if available, otherwise use the provided projectId
    // This ensures we target the project where the task was activated by the user
    const executionProjectId = resolveActivationProjectId(task, projectId, activatorUserId)

    let executionMode = requestedExecutionMode
    if (requestedExecutionMode === TASK_EXECUTION_MODE_WORKFLOW) {
        const assistantDoc = await admin.firestore().doc(`assistants/${executionProjectId}/items/${assistantId}`).get()
        executionMode = resolveAssistantWorkflowExecutionMode(
            assistantDoc.exists ? assistantDoc.data() : null,
            executionProjectId,
            requestedExecutionMode
        )
        if (executionMode === TASK_EXECUTION_MODE_DIRECT) {
            console.warn('Scheduled assistant has no configured workflow step; running task directly', {
                assistantProjectId: projectId,
                executionProjectId,
                assistantId,
                taskId: task.id,
            })
        }
    }

    if (executionProjectId !== projectId) {
        console.log('Using different project ID for execution:', {
            taskId: task.id,
            assistantProjectId: projectId,
            executionProjectId: executionProjectId,
        })
    }

    console.log('Executing assistant task:', {
        assistantProjectId: projectId,
        executionProjectId: executionProjectId,
        assistantId,
        taskId: task.id,
        taskName: task.name,
        startDate: task.startDate,
        startTime: task.startTime,
        recurrence: taskWithActivator.recurrence,
        userTimezone: activatorData?.timezone,
        effectiveTimezoneMinutes: userTimezoneOffsetMinutes,
        effectiveTimezoneHours: userTimezoneOffsetHours,
        executionTimeUTC: executionUtcMoment.format('YYYY-MM-DD HH:mm:ss Z'),
        executionTimeLocal: executionLocalMoment.format('YYYY-MM-DD HH:mm:ss Z'),
        nextScheduledTime: originalScheduledForLogs
            ? originalScheduledForLogs.format('YYYY-MM-DD HH:mm:ss Z')
            : 'unknown',
        timezoneSelectionSources: timezoneEvaluation?.sources,
        activatorUserId,
        activatorGold: activatorData.gold,
    })

    let scheduledAttempt = null
    try {
        const startTimestamp = Timestamp.now()
        if (executionMode === TASK_EXECUTION_MODE_DIRECT) {
            scheduledAttempt = await claimScheduledPromptAttempt({
                taskRef: taskDocRef,
                userId: activatorUserId,
                task,
                executionProjectId,
                newTaskId: getId(),
                expectedLastExecuted: options.reservedLastExecuted,
            })
            if (!scheduledAttempt) {
                console.log('Scheduled assistant task already claimed or changed since the scan; skipping:', {
                    assistantProjectId: projectId,
                    assistantId,
                    taskId: task.id,
                    activatorUserId,
                })
                return
            }
        }
        if (!scheduledAttempt)
            await taskDocRef.update({
                lastExecutionStarted: startTimestamp,
                lastExecutionCompleted: null,
                executionStatus: 'in_progress',
                lastExecutionError: null,
                [`executionByUser.${activatorUserId}`]: {
                    status: 'in_progress',
                    startedAt: startTimestamp.toMillis(),
                    completedAt: null,
                    error: null,
                },
            })

        console.log('Marked recurring assistant task as in-progress:', {
            projectId,
            assistantId,
            taskId: task.id,
            executionStartedAt: startTimestamp.toDate().toISOString(),
        })

        // Ensure a chat object exists for this task before trying to generate content
        const { uniqueId } = await ensureTaskChatExists(
            projectId,
            task.id,
            assistantId,
            task.prompt,
            activatorUserId,
            executionProjectId,
            executionMode,
            scheduledAttempt?.taskId || null
        )
        if (!uniqueId) throw new Error('Could not create the scheduled assistant task')

        if (executionMode === TASK_EXECUTION_MODE_WORKFLOW) {
            await taskDocRef.update({
                lastGeneratedTaskId: uniqueId,
                [`executionByUser.${activatorUserId}.taskId`]: uniqueId,
            })
            console.log('Scheduled assistant task entered its workflow:', {
                projectId,
                assistantId,
                assistantTaskId: task.id,
                generatedTaskId: uniqueId,
                activatorUserId,
            })
            return
        }

        // Get the proper isPublicFor setting
        const isPublicFor = task.isPublicFor || [FEED_PUBLIC_FOR_ALL]

        // Get follower IDs for proper notifications
        const [followerIds, assistant] = await Promise.all([
            getTaskFollowerIds(executionProjectId, uniqueId, taskWithActivator),
            getAssistantForChat(executionProjectId, assistantId, activatorUserId, { forceRefresh: true }),
        ])
        const taskModelOverride = getPreConfigTaskModelOverride(task)
        const resolvedAiSettings = buildRecurringTaskAiSettings(task, assistant, assistantId)

        // Log parameters for debugging
        console.log('Calling generatePreConfigTaskResult with parameters:', {
            activatorUserId,
            executionProjectId,
            chatId: uniqueId,
            followerIdsCount: followerIds.length,
            isPublicFor,
            assistantId,
            promptLength: task.prompt?.length,
            aiModel: resolvedAiSettings.model,
            aiModelSource: taskModelOverride ? 'task_override' : 'assistant',
            aiReasoningEffort: resolvedAiSettings.reasoningEffort,
        })

        // Execute the task using the activator's user ID for gold deduction and notifications
        // The activator is the person who scheduled this recurring task
        const taskResult = await generatePreConfigTaskResult(
            activatorUserId, // Use activator's ID for gold deduction and WhatsApp notifications
            executionProjectId,
            uniqueId,
            followerIds,
            isPublicFor,
            assistantId,
            task.prompt,
            'en', // Default to English
            resolvedAiSettings,
            {
                sendWhatsApp: task.sendWhatsApp,
                name: task.name,
                recurrence: taskWithActivator.recurrence,
            },
            null,
            'tasks',
            {
                // These runs execute inline inside checkRecurringAssistantTasks, an onSchedule
                // function whose Cloud Scheduler attempt deadline caps at 30 minutes, so they get
                // the scheduled wall clock rather than the interactive 55 minutes. This lives in
                // the OPTIONS argument, not in the task metadata one: generatePreConfigTaskResult
                // reads run-shaping options only from the 13th parameter, so the years this spent
                // in the metadata bag were years it silently did nothing and every scheduled run
                // believed it had 55 minutes while its transport was sized for 25.
                maxRunWallClockMs: SCHEDULED_PROMPT_MAX_RUN_WALL_CLOCK_MS,
                // Nobody is watching a scheduled run, so it cannot be re-asked when the model
                // fails to search for a tool it was told to use — it does the whole job, reports
                // the tool as missing, spends the Gold and is marked done. Send every
                // schema up front and trade the prompt-size saving for determinism.
                disableToolSearch: true,
                resumeScheduledWorkflow: scheduledAttempt?.resume === true,
            }
        )

        // WhatsApp notification is now handled inside generatePreConfigTaskResult

        if (!taskResult || taskResult.success !== true) {
            throw new Error('Scheduled assistant prompt did not return a successful execution result')
        }

        await assertWorkflowComplete(
            admin.firestore(),
            { projectId: executionProjectId, objectType: 'tasks', objectId: uniqueId, assistantId },
            taskResult
        )

        await finalizeGeneratedAssistantTask({
            taskResult,
            projectId: executionProjectId,
            generatedTaskId: uniqueId,
            activatorUserId,
            activatorData,
        })

        // Update the lastExecuted timestamp
        const completedAt = Date.now()
        const successPayload = {
            lastExecuted: Date.now(),
            [`lastExecutedByUser.${activatorUserId}`]: completedAt,
            lastExecutionCompleted: completedAt,
            executionStatus: 'succeeded',
            lastExecutionError: null,
            lastGeneratedTaskId: uniqueId,
            lastGeneratedTaskCompletionStatus: 'succeeded',
            lastGeneratedTaskCompletionError: null,
            [`executionByUser.${activatorUserId}`]: {
                status: 'succeeded',
                startedAt: startTimestamp.toMillis(),
                completedAt,
                error: null,
                taskId: uniqueId,
            },
        }
        if (taskWithActivator.recurrence === RECURRENCE_ONCE) {
            successPayload.completedOneOffUserIds = FieldValue.arrayUnion(activatorUserId)
            successPayload.activatedUserIds = FieldValue.arrayRemove(activatorUserId)
            successPayload[`recurrenceByUser.${activatorUserId}`] = FieldValue.delete()
        }
        if (scheduledAttempt) {
            await updateScheduledAttempt(taskDocRef, activatorUserId, scheduledAttempt, successPayload)
        } else {
            await taskDocRef.update(successPayload)
        }

        const nextExecutionAfterRun =
            taskWithActivator.recurrence === RECURRENCE_NEVER ||
            taskWithActivator.recurrence === RECURRENCE_ONCE ||
            !originalScheduledForLogs
                ? null
                : getNextExecutionTime(
                      originalScheduledForLogs.clone(),
                      taskWithActivator.recurrence,
                      executionLocalMoment.clone(),
                      { suppressLogs: true }
                  )

        console.log('Successfully executed assistant task:', {
            assistantProjectId: projectId,
            executionProjectId: executionProjectId,
            assistantId,
            taskId: task.id,
            executionTimeUTC: executionUtcMoment.format('YYYY-MM-DD HH:mm:ss Z'),
            executionTimeLocal: executionLocalMoment.format('YYYY-MM-DD HH:mm:ss Z'),
            nextExecutionTime: nextExecutionAfterRun ? nextExecutionAfterRun.format('YYYY-MM-DD HH:mm:ss Z') : 'N/A',
            effectiveTimezoneMinutes: userTimezoneOffsetMinutes,
            effectiveTimezoneHours: userTimezoneOffsetHours,
            timezoneSelectionSources: timezoneEvaluation?.sources,
            activatorUserId,
            followerIdsCount: followerIds.length,
            followerIds: followerIds,
            remainingGold: activatorData.gold,
        })
    } catch (error) {
        const attemptCompletedAt = Date.now()
        const { updatePayload, isTokenCeilingFailure } = buildAssistantTaskFailureUpdate({
            error,
            activatorUserId,
            recurrence: taskWithActivator.recurrence,
            previousLastExecuted,
            previousLastExecutedByUser,
            attemptCompletedAt,
        })

        if (scheduledAttempt) {
            const state = await readWorkflowState(admin.firestore(), {
                projectId: executionProjectId,
                objectType: 'tasks',
                objectId: scheduledAttempt.taskId,
                assistantId,
            }).catch(() => null)
            const signature = state
                ? getWorkflowProgress(state)?.signature || (state.projectWorkflow?.completedIds || []).join(',')
                : scheduledAttempt.progressSignature
            const failedAttempt = failedScheduledAttempt(scheduledAttempt, error, signature, attemptCompletedAt)
            if (isTokenCeilingFailure) failedAttempt.retryExhausted = true
            updatePayload[`executionByUser.${activatorUserId}`] = failedAttempt
            if (failedAttempt.retryExhausted) {
                // Stop charging for repeated failures without progress. Leave this task failed;
                // the next scheduled occurrence starts fresh rather than looping every 5 minutes.
                updatePayload.lastExecuted = attemptCompletedAt
                updatePayload[`lastExecutedByUser.${activatorUserId}`] = attemptCompletedAt
                updatePayload.lastExecutionCompleted = attemptCompletedAt
                if (taskWithActivator.recurrence === RECURRENCE_ONCE) {
                    updatePayload.completedOneOffUserIds = FieldValue.arrayUnion(activatorUserId)
                    updatePayload.activatedUserIds = FieldValue.arrayRemove(activatorUserId)
                    updatePayload[`recurrenceByUser.${activatorUserId}`] = FieldValue.delete()
                }
            }
        }

        if (isTokenCeilingFailure) {
            console.warn('🚨 RECURRING ASSISTANT TOKEN CEILING: Retry deferred until next scheduled occurrence', {
                projectId,
                assistantId,
                taskId: task.id,
                taskName: task.name,
                activatorUserId,
                recurrence: taskWithActivator.recurrence,
                estimatedInputTokens: error.estimatedInputTokens,
                attemptCompletedAt,
            })
        }

        try {
            if (scheduledAttempt) {
                await updateScheduledAttempt(taskDocRef, activatorUserId, scheduledAttempt, updatePayload)
            } else {
                await taskDocRef.update(updatePayload)
            }
        } catch (restoreError) {
            console.error('Failed to update task execution metadata after error:', {
                projectId,
                assistantId,
                taskId: task.id,
                restoreError: restoreError.message,
            })
        }

        console.error('Error executing assistant task:', {
            error,
            assistantProjectId: projectId,
            executionProjectId: executionProjectId,
            assistantId,
            taskId: task.id,
            userTimezone: activatorData?.timezone,
            effectiveTimezoneMinutes: userTimezoneOffsetMinutes,
            timezoneSelectionSources: timezoneEvaluation?.sources,
            activatorUserId,
        })
        throw error
    }
}

/**
 * Gets the follower IDs for a task based on the project and task settings
 * @param {string} projectId - The project ID
 * @param {string} taskId - The task ID
 * @param {Object} task - The task data
 * @returns {Promise<string[]>} - Array of user IDs to notify
 */
async function getTaskFollowerIds(projectId, taskId, task) {
    try {
        // Get current followers of the task
        const followersSnapshot = await admin.firestore().collection(`chatFollowers/${projectId}/${taskId}`).get()
        const followerIds = followersSnapshot.docs.map(doc => doc.id)

        console.log('Found follower IDs for task:', {
            taskId,
            followerCount: followerIds.length,
            followerIds,
        })

        // Always include activator user ID (the user who scheduled/triggered the recurring task)
        // This is the most important person to notify
        if (task.activatorUserId && !followerIds.includes(task.activatorUserId)) {
            console.log('Adding activator user ID to follower IDs:', { activatorUserId: task.activatorUserId })
            followerIds.push(task.activatorUserId)
        }

        // Creator is NOT automatically included - they only get notified if they:
        // 1. Are the activator (handled above)
        // 2. Are explicitly in the chatFollowers collection
        // 3. Are assigned to the task (via task.userIds)
        // This prevents User A from getting notifications when User B triggers their assistant

        // Include all assigned users
        if (task.userIds && Array.isArray(task.userIds)) {
            task.userIds.forEach(userId => {
                if (!followerIds.includes(userId)) {
                    console.log('Adding assigned user ID to follower IDs:', { userId })
                    followerIds.push(userId)
                }
            })
        }

        // Make sure we always have at least one ID in the array
        // to prevent the error with FieldValue.arrayUnion() requiring at least one argument
        if (followerIds.length === 0) {
            console.log('No follower IDs found for task, adding system user as fallback', { taskId })
            // Adding a 'system' user ID as fallback
            followerIds.push('system')
        }

        console.log('Final follower IDs for task:', {
            taskId,
            followerCount: followerIds.length,
            followerIds,
        })

        return followerIds
    } catch (error) {
        console.error('Error getting follower IDs:', {
            error,
            projectId,
            taskId,
        })
        // Return array with system user to avoid empty array issues
        return ['system']
    }
}

/**
 * Get active users (logged in within last 30 days) as a Map for fast lookup
 * Only loads users that have the lastLogin field
 * @returns {Promise<Map<string, Object>>} - Map of userId -> userData
 */
async function getActiveUsersMap() {
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000
    const activeUsersMap = new Map()

    try {
        // Query users where lastLogin exists and is >= threshold
        // This automatically excludes users without the lastLogin field
        const activeUsersSnapshot = await admin
            .firestore()
            .collection('users')
            .where('lastLogin', '>=', thirtyDaysAgo)
            .get()

        activeUsersSnapshot.docs.forEach(doc => {
            activeUsersMap.set(doc.id, { id: doc.id, ...doc.data() })
        })

        debugLog(DEBUG_NS, 'Loaded active users:', {
            totalActiveUsers: activeUsersMap.size,
            cutoffDate: new Date(thirtyDaysAgo).toISOString(),
        })
    } catch (error) {
        // If query fails, log error and continue without active user filtering
        // This means all tasks will be checked regardless of user activity
        console.error('Failed to query active users - continuing without user activity filtering:', {
            error: error.message,
            code: error.code,
            stack: error.stack,
        })
        console.warn(
            'WARNING: All tasks will be checked regardless of user activity. ' +
                'To fix: Ensure all user documents have a lastLogin field (numeric timestamp).'
        )
    }

    return activeUsersMap
}

/**
 * Check if a user is active (in the active users map)
 * @param {string} userId - User ID to check
 * @param {Map} activeUsersMap - Map of active users
 * @returns {boolean}
 */
function isUserActive(userId, activeUsersMap) {
    return activeUsersMap.has(userId)
}

/**
 * Execute tasks in parallel batches
 * @param {Array} tasksToExecute - Array of {projectId, assistantId, task, activatorUserId} objects
 * @param {number} concurrency - Number of tasks to execute in parallel
 * @param {Map} userDataCache - Map of userId -> userData for caching
 * @returns {Promise<Array>} - Results from all executions
 */
async function executeBatch(tasksToExecute, concurrency = 20, userDataCache = null) {
    const results = []
    let successCount = 0
    let failureCount = 0

    console.log('Starting batch execution:', {
        totalTasks: tasksToExecute.length,
        concurrency,
        estimatedBatches: Math.ceil(tasksToExecute.length / concurrency),
        usingCache: !!userDataCache,
    })

    for (let i = 0; i < tasksToExecute.length; i += concurrency) {
        const batch = tasksToExecute.slice(i, i + concurrency)
        const batchNumber = Math.floor(i / concurrency) + 1
        const totalBatches = Math.ceil(tasksToExecute.length / concurrency)

        console.log(`Executing batch ${batchNumber}/${totalBatches}:`, {
            batchSize: batch.length,
            taskNames: batch.map(t => t.task.name).join(', '),
        })

        const batchStartTime = Date.now()
        const batchResults = await Promise.allSettled(
            batch.map(({ projectId, assistantId, task, activatorUserId, reservedLastExecuted }) =>
                executeAssistantTask(projectId, assistantId, { ...task, activatorUserId }, userDataCache, {
                    reservedLastExecuted,
                })
            )
        )

        batchResults.forEach((result, index) => {
            if (result.status === 'fulfilled') {
                successCount++
            } else {
                failureCount++
                console.error('Task execution failed in batch:', {
                    taskName: batch[index].task.name,
                    taskId: batch[index].task.id,
                    error: result.reason?.message || result.reason,
                })
            }
        })

        const batchDuration = Date.now() - batchStartTime
        console.log(`Batch ${batchNumber}/${totalBatches} completed:`, {
            duration: `${(batchDuration / 1000).toFixed(2)}s`,
            successful: batchResults.filter(r => r.status === 'fulfilled').length,
            failed: batchResults.filter(r => r.status === 'rejected').length,
        })

        results.push(...batchResults)
    }

    console.log('Batch execution completed:', {
        totalTasks: tasksToExecute.length,
        successful: successCount,
        failed: failureCount,
        successRate: `${((successCount / tasksToExecute.length) * 100).toFixed(1)}%`,
    })

    return results
}

async function checkAndExecuteRecurringTasks() {
    const overallStartTime = Date.now()
    debugLog(DEBUG_NS, 'Starting recurring tasks check')

    try {
        // Step 1: Load active users map (single query)
        const activeUsersStartTime = Date.now()
        const activeUsersMap = await getActiveUsersMap()
        const activeUsersDuration = Date.now() - activeUsersStartTime
        debugLog(DEBUG_NS, 'Active users loaded:', {
            duration: `${(activeUsersDuration / 1000).toFixed(2)}s`,
            activeUserCount: activeUsersMap.size,
        })

        // Step 2: Collect all tasks that need execution
        const collectionStartTime = Date.now()
        const tasksToExecute = []
        let totalTasksChecked = 0
        let tasksSkippedInactiveUser = 0
        let tasksSkippedTiming = 0
        let tasksSkippedNotMember = 0

        const recurringTypes = [
            RECURRENCE_ONCE,
            RECURRENCE_DAILY,
            RECURRENCE_EVERY_WORKDAY,
            RECURRENCE_WEEKLY,
            RECURRENCE_EVERY_2_WEEKS,
            RECURRENCE_EVERY_3_WEEKS,
            RECURRENCE_MONTHLY,
            RECURRENCE_EVERY_3_MONTHS,
            RECURRENCE_EVERY_6_MONTHS,
            RECURRENCE_ANNUALLY,
        ]

        // Step 2a: Get all projects that active users belong to
        const activeUserProjects = new Set()
        const projectMembersMap = new Map()
        await mapWithConcurrency(activeUsersMap.keys(), RECURRING_SCAN_CONCURRENCY, async userId => {
            // Get user's project memberships
            try {
                const userProjectsSnapshot = await admin
                    .firestore()
                    .collection('projects')
                    .where('userIds', 'array-contains', userId)
                    .get()

                userProjectsSnapshot.docs.forEach(doc => {
                    const projectData = doc.data()

                    // Skip archived projects (active: false)
                    if (projectData.active === false) {
                        return
                    }

                    // Skip template projects
                    if (projectData.isTemplate === true) {
                        return
                    }

                    // Skip template-derived/community projects
                    if (projectData.parentTemplateId) {
                        return
                    }

                    activeUserProjects.add(doc.id)
                    if (!projectMembersMap.has(doc.id)) {
                        const memberIds = Array.isArray(projectData.userIds) ? projectData.userIds : []
                        projectMembersMap.set(doc.id, new Set(memberIds))
                    }
                })
            } catch (error) {
                console.warn('Error fetching projects for active user:', {
                    userId,
                    error: error.message,
                })
            }
        })

        debugLog(DEBUG_NS, 'Active user projects identified (excluding archived, templates, community):', {
            activeUsers: activeUsersMap.size,
            projectsWithActiveUsers: activeUserProjects.size,
        })

        // Step 2b: Get assistants only from projects with active users
        const projectAssistants = new Map()
        await mapWithConcurrency(activeUserProjects, RECURRING_SCAN_CONCURRENCY, async projectId => {
            try {
                const assistantsSnapshot = await admin.firestore().collection(`assistants/${projectId}/items`).get()

                if (assistantsSnapshot.docs.length > 0) {
                    projectAssistants.set(
                        projectId,
                        assistantsSnapshot.docs.map(doc => doc.id)
                    )
                }
            } catch (error) {
                console.warn('Error fetching assistants for project:', {
                    projectId,
                    error: error.message,
                })
            }
        })

        try {
            const globalAssistantsSnapshot = await admin
                .firestore()
                .collection(`assistants/${GLOBAL_PROJECT_ID}/items`)
                .get()
            if (globalAssistantsSnapshot.docs.length > 0) {
                projectAssistants.set(
                    GLOBAL_PROJECT_ID,
                    globalAssistantsSnapshot.docs.map(doc => doc.id)
                )
            }
        } catch (error) {
            console.warn('Error fetching global assistants for scheduled tasks:', { error: error.message })
        }

        debugLog(DEBUG_NS, 'Found assistants in active user projects:', {
            projectsWithAssistants: projectAssistants.size,
            totalAssistants: Array.from(projectAssistants.values()).reduce((sum, arr) => sum + arr.length, 0),
        })

        // Step 2b: Fetch every assistant's task list up front with bounded concurrency. The
        // per-task evaluation below stays sequential (it writes lastExecuted), but it is cheap once
        // the documents are in memory; the sequential fetches were what made a run take 40s.
        const assistantTaskLists = await mapWithConcurrency(
            Array.from(projectAssistants.entries()).flatMap(([projectId, assistantIds]) =>
                assistantIds.map(assistantId => ({ projectId, assistantId }))
            ),
            RECURRING_SCAN_CONCURRENCY,
            async ({ projectId, assistantId }) => ({
                projectId,
                assistantId,
                tasks: await getAssistantTasks(admin, projectId, assistantId),
            })
        )

        for (const { projectId, assistantId, tasks } of assistantTaskLists) {
            // Check each task
            for (const task of tasks) {
                // Filter 0: Skip tasks without recurring schedule
                if (
                    !task.recurrence ||
                    (!recurringTypes.includes(task.recurrence) && !getCustomRecurrenceDays(task.recurrence))
                ) {
                    continue
                }

                totalTasksChecked++

                try {
                    const activatedUserIds = getActivatedUserIdsForTask(task)

                    for (const activatedUserId of activatedUserIds) {
                        const recurrenceForUser =
                            task?.recurrenceByUser?.[activatedUserId] || task.recurrence || RECURRENCE_NEVER
                        if (!recurrenceForUser || recurrenceForUser === RECURRENCE_NEVER) {
                            continue
                        }

                        const membershipProjectId = resolveActivationProjectId(task, projectId, activatedUserId)
                        const projectMembers = projectMembersMap.get(membershipProjectId) || new Set()
                        if (!projectMembers.has(activatedUserId)) {
                            debugLog(DEBUG_NS, 'Skipping recurring task because activated user is not in project:', {
                                projectId,
                                membershipProjectId,
                                assistantId,
                                taskId: task.id,
                                taskName: task.name,
                                activatedUserId,
                            })
                            tasksSkippedNotMember++
                            continue
                        }

                        // Filter 1: Check if user is active (logged in within 30 days)
                        if (activeUsersMap.size > 0 && !isUserActive(activatedUserId, activeUsersMap)) {
                            debugLog(DEBUG_NS, 'Skipping recurring task due to inactive user:', {
                                projectId,
                                assistantId,
                                taskId: task.id,
                                taskName: task.name,
                                taskUserId: activatedUserId,
                            })
                            tasksSkippedInactiveUser++
                            continue
                        }

                        // Filter 2: Check if task should execute based on timing
                        debugLog(DEBUG_NS, 'Evaluating recurring task for execution eligibility:', {
                            projectId,
                            assistantId,
                            taskId: task.id,
                            taskName: task.name,
                            recurrence: recurrenceForUser,
                            startDate: task.startDate,
                            startTime: task.startTime,
                            activatedUserId,
                        })
                        if (
                            await shouldExecuteTask(task, projectId, activeUsersMap, {
                                targetUserId: activatedUserId,
                                recurrenceValue: recurrenceForUser,
                            })
                        ) {
                            console.log('Recurring task marked for execution:', {
                                projectId,
                                assistantId,
                                taskId: task.id,
                                taskName: task.name,
                                activatedUserId,
                            })

                            // CRITICAL: Move lastExecuted for this user forward now so the next scan
                            // does not queue this occurrence again. The run's claim expects exactly
                            // the value written here (see reserveScheduledOccurrence).
                            const taskDocRef = admin
                                .firestore()
                                .doc(`assistantTasks/${projectId}/${assistantId}/${task.id}`)

                            let reservedLastExecuted = null
                            try {
                                reservedLastExecuted = await reserveScheduledOccurrence({
                                    taskRef: taskDocRef,
                                    userId: activatedUserId,
                                    task,
                                })
                            } catch (error) {
                                console.error('Failed to reserve recurring task occurrence:', {
                                    error: error.message,
                                    projectId,
                                    assistantId,
                                    taskId: task.id,
                                    activatedUserId,
                                })
                            }
                            if (reservedLastExecuted === null) {
                                // Another scan queued it, or the write failed and the next scan retries.
                                console.log('Recurring task occurrence not reserved; not queueing:', {
                                    projectId,
                                    assistantId,
                                    taskId: task.id,
                                    taskName: task.name,
                                    activatedUserId,
                                })
                                continue
                            }
                            console.log('Reserved recurring task occurrence:', {
                                projectId,
                                assistantId,
                                taskId: task.id,
                                taskName: task.name,
                                activatedUserId,
                                reservedLastExecuted,
                            })

                            tasksToExecute.push({
                                projectId,
                                assistantId,
                                task,
                                activatorUserId: activatedUserId,
                                reservedLastExecuted,
                            })
                        } else {
                            debugLog(DEBUG_NS, 'Recurring task not ready for execution at this run:', {
                                projectId,
                                assistantId,
                                taskId: task.id,
                                taskName: task.name,
                                activatedUserId,
                            })
                            tasksSkippedTiming++
                        }
                    }
                } catch (error) {
                    console.error('Error checking task:', {
                        error: error.message,
                        projectId,
                        assistantId,
                        taskId: task.id,
                    })
                    continue
                }
            }
        }

        const collectionDuration = Date.now() - collectionStartTime
        console.log('Task collection phase completed:', {
            duration: `${(collectionDuration / 1000).toFixed(2)}s`,
            totalTasksChecked,
            tasksToExecute: tasksToExecute.length,
            tasksSkippedInactiveUser,
            tasksSkippedNotMember,
            tasksSkippedTiming,
            activeUsers: activeUsersMap.size,
            avgTimePerTask: totalTasksChecked > 0 ? `${(collectionDuration / totalTasksChecked).toFixed(0)}ms` : 'N/A',
        })

        // Defensive safety net: Deduplicate tasks by taskId
        // This should not happen now that we update lastExecuted immediately,
        // but provides an extra layer of protection
        const taskMap = new Map()
        for (const taskEntry of tasksToExecute) {
            const key = `${taskEntry.projectId}/${taskEntry.assistantId}/${taskEntry.task.id}/${taskEntry.activatorUserId}`
            if (!taskMap.has(key)) {
                taskMap.set(key, taskEntry)
            } else {
                console.warn('Unexpected: Found duplicate task in execution queue (should not happen):', {
                    projectId: taskEntry.projectId,
                    assistantId: taskEntry.assistantId,
                    taskId: taskEntry.task.id,
                    taskName: taskEntry.task.name,
                    activatorUserId: taskEntry.activatorUserId,
                })
            }
        }
        const uniqueTasksToExecute = Array.from(taskMap.values())

        if (uniqueTasksToExecute.length < tasksToExecute.length) {
            console.warn('WARNING: Removed duplicate tasks from execution queue (this indicates a bug):', {
                originalCount: tasksToExecute.length,
                uniqueCount: uniqueTasksToExecute.length,
                duplicatesRemoved: tasksToExecute.length - uniqueTasksToExecute.length,
            })
        }

        // Step 3: Execute tasks in parallel batches
        if (uniqueTasksToExecute.length > 0) {
            const CONCURRENCY = 20 // Execute up to 20 tasks in parallel
            await executeBatch(uniqueTasksToExecute, CONCURRENCY, activeUsersMap)
        } else {
            debugLog(DEBUG_NS, 'No tasks need execution at this time')
        }

        const totalDuration = Date.now() - overallStartTime
        console.log('Completed recurring tasks check:', {
            totalDuration: `${(totalDuration / 1000).toFixed(2)}s`,
            tasksExecuted: tasksToExecute.length,
            averageTimePerTask:
                tasksToExecute.length > 0 ? `${(totalDuration / tasksToExecute.length / 1000).toFixed(2)}s` : 'N/A',
        })
    } catch (error) {
        console.error('Error in checkAndExecuteRecurringTasks:', error)
        throw error
    }
}

module.exports = {
    checkAndExecuteRecurringTasks,
    shouldExecuteTask, // Exported for testing
    getNextExecutionTime, // Exported for testing
    __private__: {
        ensureTaskChatExists,
        executeAssistantTask,
        completeGeneratedAssistantTask,
        finalizeGeneratedAssistantTask,
        getActivatedUserIdsForTask,
        resolveActivationProjectId,
        buildRecurringTaskAiSettings,
        buildAssistantTaskFailureUpdate,
        resolveTimezoneContext: (task, userData = {}, options = {}) =>
            resolveTimezoneContext(task, userData, options, getNextExecutionTime),
        buildOriginalScheduledMoment,
        normalizeTimezoneOffset,
    },
}
