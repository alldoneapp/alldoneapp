'use strict'

const admin = require('firebase-admin')

const { getRequestIp, hashValue, isRateLimited } = require('../IosShareExtension/iosDeviceToken')
const { canCompleteInWidget } = require('./taskCompletion')
const { resolveIosWidgetToken } = require('./iosWidget')
const { ASSISTANT_PHONE_NUMBER } = require('../WhatsApp/assistantPhoneNumber')

// What the widget and the Apple Watch app may change for their user: tick one of their tasks, add one, send
// their assistant a message, and get the code for a phone call with it. Nothing else is reachable with the widget's token (docs/claude/security.md).

const MESSAGES_COLLECTION = 'iosWidgetMessages'
// Longer than a transcription takes; after that a repeated request may try again.
const MESSAGE_PENDING_TIMEOUT_MS = 5 * 60 * 1000
// As in the chat of the menubar app.
const MAX_MESSAGE_LENGTH = 4000
const ID = /^[A-Za-z0-9_-]{1,128}$/
const REQUEST_ID = /^[A-Za-z0-9_-]{8,100}$/

const fail = (status, code, message) => {
    throw Object.assign(new Error(message), { status, code })
}

const defaultDeps = {
    assertObjectAccess: (...args) => require('../shared/privacyAccess').assertObjectAccess(...args),
    executeTool: (...args) => require('../Assistant/assistantHelper').executeToolNatively(...args),
    loadTaskWorkflow: (...args) => require('../Tasks/workflowStepMove').loadTaskWorkflow(...args),
    moveTaskWorkflowStep: (...args) => require('../Tasks/workflowStepMove').moveTaskWorkflowStep(...args),
    getFeedUser: (db, userId) => require('../shared/UserHelper').UserHelper.getFeedUserData(db, userId),
    transcribe: request => require('../Assistant/processRamble').handleProcessRamble(request),
    ensureThread: options => require('../Assistant/dailyAssistantThread').ensureDailyAssistantThread(options),
    persistTask: options => require('../IosShareExtension/iosShareExtension').persistSharedTask(options),
    postMessage: (...args) => require('../MenubarApp/menubarApp').postDailyAssistantMessage(...args),
    getCallRefusal: user => {
        const { getCallEligibilityReason } = require('../WhatsApp/whatsAppCallTwilioWebhook')
        const { phoneCallsEnabled } = require('../WhatsApp/whatsAppCallConfig').getWhatsAppCallConfig()
        return getCallEligibilityReason({ config: { enabled: phoneCallsEnabled }, user })
    },
    findUserByPhone: phone => {
        const { findUserByPhone, normalizePhoneNumber } = require('../WhatsApp/whatsAppIncomingHandler')
        return findUserByPhone(normalizePhoneNumber(phone))
    },
    createCallCode: (...args) => require('../WhatsApp/phoneCallCode').createPhoneCallCode(...args),
    wakeCallWebhook: () => require('../WhatsApp/callWebhookWarmup').wakeOpenAIWebhook(),
}

/** Ticks a task like the app's checkbox: into the first step of its workflow, or else to Done. */
async function completeTask({ userId, userData }, { projectId, taskId }, deps) {
    if (!ID.test(projectId || '') || !ID.test(taskId || '')) fail(400, 'invalid', 'The task is missing')
    const { db, now } = deps
    try {
        await deps.assertObjectAccess(db, userId, projectId, 'tasks', taskId)
    } catch (error) {
        fail(404, 'not_found', 'The task is not available')
    }
    const doc = await db.doc(`items/${projectId}/tasks/${taskId}`).get()
    if (!doc.exists) fail(404, 'not_found', 'The task is not available')
    const task = { ...doc.data(), id: taskId }
    // A second tap, or ticked in the app meanwhile.
    if (task.done || task.inDone) return { outcome: 'done' }
    if (!canCompleteInWidget(task, userId, userData, now)) fail(409, 'open_app', 'Complete this task in the app')

    const skipsWorkflow = task.executionMode === 'direct' || !!task.genericData || !!task.isPrivate
    const workflow = skipsWorkflow ? {} : await deps.loadTaskWorkflow(db, projectId, task)
    if (Object.keys(workflow || {}).length) {
        const result = await deps.moveTaskWorkflowStep({
            db,
            projectId,
            taskId,
            actorUserId: userId,
            to: 'next',
            // A repeated request must not push the task one step further.
            expectedStepId: 'open',
            humanTurn: true,
            feedUser: await deps.getFeedUser(db, userId).catch(() => null),
        })
        if (!result.success && !['task_moved', 'task_done'].includes(result.code)) {
            fail(409, 'open_app', result.message || 'Complete this task in the app')
        }
        return { outcome: 'moved' }
    }

    const result = await deps.executeTool(
        'update_task',
        { taskId, projectId, completed: true },
        projectId,
        null,
        userId,
        {},
        {
            sourceChannel: 'ios_widget',
            projectId,
            objectType: null,
            objectId: null,
        }
    )
    if (!result || result.success === false || result.error) {
        throw new Error(result?.error || result?.message || 'The task could not be completed')
    }
    return { outcome: 'done' }
}

/** Reserves the request, so that a repeated one neither sends or adds anything nor charges for it twice. */
async function reserveMessage(db, userId, requestId, now) {
    const ref = db.doc(`${MESSAGES_COLLECTION}/${hashValue(`${userId}__${requestId}`)}`)
    const response = await db.runTransaction(async transaction => {
        const doc = await transaction.get(ref)
        const data = doc.exists ? doc.data() : null
        if (data?.status === 'completed') return data.response
        if (data?.status === 'pending' && now - data.createdAt < MESSAGE_PENDING_TIMEOUT_MS) {
            fail(409, 'pending', 'This request is already being worked on')
        }
        transaction.set(ref, { userId, requestId, status: 'pending', createdAt: now })
        return null
    })
    return { ref, response }
}

function transcriptionError(error) {
    if (error.message === 'EMPTY_TRANSCRIPT') return { status: 422, code: 'no_speech', message: 'No speech' }
    if (error.code === 'resource-exhausted') return { status: 402, code: 'no_gold', message: error.message }
    if (error.code === 'invalid-argument') return { status: 400, code: 'invalid', message: error.message }
    return null
}

/** Runs `work` once per request and gives its answer again to a repeated one. */
async function once({ userId, requestId, deps }, work) {
    if (!REQUEST_ID.test(requestId || '')) fail(400, 'invalid', 'requestId is invalid')
    const { ref, response } = await reserveMessage(deps.db, userId, requestId, deps.now)
    if (response) return response
    try {
        const answer = await work()
        await ref.set({ status: 'completed', response: answer, updatedAt: Date.now() }, { merge: true })
        return answer
    } catch (error) {
        await ref.set({ status: 'failed', updatedAt: Date.now() }, { merge: true }).catch(() => null)
        throw Object.assign(error, transcriptionError(error))
    }
}

/** Into today's chat with the default assistant. `getText` runs once the request is known to be a new one. */
async function sendToAssistant({ userId, userData }, requestId, deps, getText) {
    const projectId = typeof userData.defaultProjectId === 'string' ? userData.defaultProjectId.trim() : ''
    if (!projectId) fail(409, 'open_app', 'Choose a default project in Alldone first')
    const { db } = deps
    return once({ userId, requestId, deps }, async () => {
        const language = typeof userData.language === 'string' && userData.language ? userData.language : 'en'
        const text = await getText({ projectId, language })
        const { chatId, assistantId } = await deps.ensureThread({ db, userId, userData, projectId })
        await deps.postMessage(db, {
            userId,
            projectId,
            chatId,
            assistantId,
            commentText: text,
            preview: text.slice(0, 200),
            language,
            requestId,
            now: Date.now(),
        })
        return { text: text.slice(0, 400) }
    })
}

/** Dictation like in the app, sent as a message. */
async function sendVoiceMessage(user, { audio, durationSeconds, requestId }, deps) {
    if (typeof audio !== 'string' || !audio) fail(400, 'invalid', 'The recording is missing')
    return sendToAssistant(user, requestId, deps, async ({ projectId, language }) => {
        const { text } = await deps.transcribe({
            auth: { uid: user.userId },
            data: { projectId, audio, targetKind: 'generic', language, mimeType: 'audio/mp4', durationSeconds },
        })
        return text
    })
}

/** Written on the watch, whose own keyboard and dictation make the text. */
async function sendTextMessage(user, { text, requestId }, deps) {
    const message = typeof text === 'string' ? text.trim() : ''
    if (!message || message.length > MAX_MESSAGE_LENGTH) fail(400, 'invalid', 'The message is empty or too long')
    return sendToAssistant(user, requestId, deps, async () => message)
}

/** Due today in the default project, from where the project routing may move it, as from the share sheet. */
async function addTask({ userId, userData }, { name, requestId }, deps) {
    const { normalizeTaskName } = require('../IosShareExtension/iosShareExtension')
    const taskName = normalizeTaskName(name)
    if (!taskName) fail(400, 'invalid', 'The task needs a name of at most 500 characters')
    const { db, now } = deps
    return once({ userId, requestId, deps }, () =>
        deps.persistTask({ db, userId, userData, taskName, now, source: 'ios_watch' })
    )
}

/** The number to call the assistant, and the code that says on this call who is calling (phoneCallCode.js). */
async function startCall({ userId, userData }, body, deps) {
    const refusal = deps.getCallRefusal(userData)
    if (refusal) fail(409, refusal, 'The assistant cannot be called now')
    // The call is matched to the account by its number, which only one account may have.
    if (!userData.phone || (await deps.findUserByPhone(userData.phone)) !== userId) {
        fail(409, 'no_phone', 'Add your phone number in Alldone first')
    }
    const [code] = await Promise.all([
        deps.createCallCode(userId, { db: deps.db, now: deps.now }),
        deps.wakeCallWebhook(),
    ])
    return { phoneNumber: ASSISTANT_PHONE_NUMBER, code }
}

const ACTIONS = { completeTask, addTask, startCall, textMessage: sendTextMessage, voiceMessage: sendVoiceMessage }

async function runIosWidgetAction(body, overrides = {}) {
    const db = overrides.db || admin.firestore()
    const deps = { ...defaultDeps, now: Date.now(), ...overrides, db }
    const user = await resolveIosWidgetToken(body?.token, deps)
    if (!user) fail(401, 'signed_out', 'Open Alldone to reconnect the widget')
    if (!Object.hasOwn(ACTIONS, body.action)) fail(400, 'invalid', 'Unknown action')
    return ACTIONS[body.action](user, body, deps)
}

async function handleIosWidgetAction(req, res) {
    res.set('Cache-Control', 'no-store')
    if (req.method !== 'POST') {
        res.status(405).json({ success: false, error: 'Method not allowed' })
        return
    }
    const token = req.body?.token
    const tokenKey = typeof token === 'string' ? hashValue(token).slice(0, 16) : 'invalid'
    if (
        isRateLimited(`ios-widget-action:ip:${getRequestIp(req)}`, 60, 60 * 1000) ||
        isRateLimited(`ios-widget-action:token:${tokenKey}`, 30, 60 * 1000)
    ) {
        res.status(429).json({ success: false, code: 'rate_limited', error: 'Rate limit exceeded' })
        return
    }
    try {
        res.status(200).json({ success: true, ...(await runIosWidgetAction(req.body)) })
    } catch (error) {
        const status = Number.isInteger(error.status) ? error.status : 500
        console.error('iosWidgetActions: error', { action: req.body?.action, status, error: error.message })
        res.status(status).json({
            success: false,
            code: status === 500 ? 'internal' : error.code,
            error: status === 500 ? 'The action failed' : error.message,
        })
    }
}

module.exports = { handleIosWidgetAction, runIosWidgetAction }
