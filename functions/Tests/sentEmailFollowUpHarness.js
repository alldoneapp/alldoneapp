'use strict'

// AT-3193: shared doubles for the sent-email follow-up suites (functions/Gmail/sentEmailFollowUp/*.test.js):
// an in-memory Firestore with optimistic transactions, Gmail thread messages, and the runner's deps.

const moment = require('moment-timezone')
const { createFakeFirestore, fakeFieldValue } = require('./fakeFirestore')
const followUps = require('../Gmail/sentEmailFollowUp/sentEmailFollowUps')

const USER = 'user-1'
const OTHER = 'user-2'
const MAILBOX = 'karsten@example.com'
const THREAD = 'thread-1'
const SENT = 'sent-1'
const PROJECT = 'project-a'
const CONNECTION = 'email_google_abc'
const userData = { timezone: 'Europe/Berlin', language: 'en', displayName: 'Karsten', projectIds: [PROJECT] }

const berlin = local => moment.tz(local, 'Europe/Berlin').valueOf()
const SENT_AT = berlin('2026-11-30 10:00') // Monday
const DUE_AT = berlin('2026-12-03 00:00') // Thursday, 3 business days later

// The fake applies a transaction's writes only if nothing it read changed meanwhile, otherwise it
// runs the transaction again — like Firestore's optimistic transactions.
function withOptimisticTransactions(db) {
    const original = db.runTransaction
    db.runTransaction = async fn => {
        for (let attempt = 0; attempt < 5; attempt += 1) {
            const reads = new Map()
            const ops = []
            const result = await fn({
                get: async ref => {
                    const snapshot = await ref.get()
                    reads.set(ref.path, JSON.stringify(db.docs.get(ref.path) ?? null))
                    return snapshot
                },
                set: (ref, data, options) => ops.push(() => ref.set(data, options)),
                update: (ref, data) => ops.push(() => ref.update(data)),
                delete: ref => ops.push(() => ref.delete()),
            })
            const conflict = [...reads].some(([path, seen]) => JSON.stringify(db.docs.get(path) ?? null) !== seen)
            if (conflict) continue
            ops.forEach(op => op()) // synchronous apply: no other transaction can interleave
            return result
        }
        throw new Error('transaction contention')
    }
    db.runTransactionUnsafe = original
    return db
}

const b64 = text => Buffer.from(text).toString('base64url')
function gmailMessage({
    id,
    from,
    to = MAILBOX,
    subject = 'Re: Contract',
    at,
    body = '',
    labelIds = ['INBOX'],
    headers = {},
}) {
    return {
        id,
        threadId: THREAD,
        internalDate: String(at),
        labelIds,
        snippet: body.slice(0, 80),
        payload: {
            mimeType: 'text/plain',
            headers: [
                { name: 'From', value: from },
                { name: 'To', value: to },
                { name: 'Subject', value: subject },
                ...Object.entries(headers).map(([name, value]) => ({ name, value })),
            ],
            body: { data: b64(body) },
        },
    }
}
const sentMessage = (id = SENT, at = SENT_AT) =>
    gmailMessage({
        id,
        from: `Karsten <${MAILBOX}>`,
        to: 'Anna Smith <anna@client.com>',
        subject: 'Contract',
        at,
        body: 'Can you confirm the start date by Friday?',
        labelIds: ['SENT'],
    })

function createHarness({ initialDocs = {}, thread = [sentMessage()], verdicts = {} } = {}) {
    const db = withOptimisticTransactions(
        createFakeFirestore({
            [`projects/${PROJECT}`]: { userIds: [USER] },
            ...initialDocs,
        })
    )
    let clock = SENT_AT + 60 * 1000
    let leaseCounter = 0
    const state = { thread, verdicts, fetchError: null }
    const taskPath = (projectId, taskId) => `items/${projectId}/tasks/${taskId}`
    const deps = {
        db,
        now: () => clock,
        createLeaseId: () => `lease-${++leaseCounter}`,
        loadUserData: async () => userData,
        loadTask: async (projectId, taskId) => {
            const snapshot = await db.doc(taskPath(projectId, taskId)).get()
            return snapshot.exists ? { ...snapshot.data(), id: taskId } : null
        },
        resolveThreadTask: jest.fn(async ({ identity }) => {
            const matches = [...db.docs.entries()]
                .filter(([path, task]) => path.startsWith('items/') && task.gmailData?.threadId === identity.threadId)
                .map(([path, task]) => ({ projectId: path.split('/')[1], taskId: path.split('/')[3], task }))
            if (matches.length > 1) return { ambiguous: true }
            return matches[0] || null
        }),
        pickMemberProjectId: jest.fn(async (_userId, candidates) => candidates.find(id => id === PROJECT) || null),
        createTask: jest.fn(
            async ({ userId, projectId, taskId, name, description, dueDate, gmailData, registerThread }) => {
                if (registerThread) {
                    const existing = [...db.docs.entries()].find(
                        ([path, task]) => path.startsWith('items/') && task.gmailData?.threadId === gmailData.threadId
                    )
                    if (existing) return { taskId: existing[0].split('/')[3], projectId, existing: true }
                }
                await db.doc(taskPath(projectId, taskId)).set({
                    name,
                    description,
                    dueDate,
                    userId,
                    isPublicFor: [userId],
                    done: false,
                    inDone: false,
                    gmailData,
                })
                return { taskId, projectId, existing: false }
            }
        ),
        updateTaskDueDate: jest.fn(({ projectId, task, dueDate }) =>
            db.doc(taskPath(projectId, task.id)).update({ dueDate })
        ),
        completeTask: jest.fn(({ projectId, task }) =>
            db.doc(taskPath(projectId, task.id)).update({ done: true, inDone: true })
        ),
        reopenTask: jest.fn(({ projectId, taskId }) =>
            db.doc(taskPath(projectId, taskId)).update({ done: false, inDone: false })
        ),
        setTaskMarker: jest.fn(({ projectId, taskId, marker }) =>
            db.doc(taskPath(projectId, taskId)).update({ emailFollowUp: marker || fakeFieldValue.delete() })
        ),
        addTaskComment: jest.fn(({ projectId, taskId, commentId, text, emailFollowUpReminder = null }) =>
            db
                .doc(`chatComments/${projectId}/tasks/${taskId}/comments/${commentId}`)
                .set(emailFollowUpReminder ? { text, emailFollowUpReminder } : { text })
        ),
        fetchThread: jest.fn(async () => {
            if (state.fetchError) throw state.fetchError
            return { data: { messages: state.thread } }
        }),
        assessReply: jest.fn(async ({ reply }) => {
            const verdict = state.verdicts[reply.messageId]
            if (verdict instanceof Error) throw verdict
            return { verdict: verdict ?? null, usage: { totalTokens: 120 }, modelKey: 'MODEL_TEST' }
        }),
        getGoldBalance: jest.fn(async () => 50),
        chargeGold: jest.fn(async () => ({ success: true })),
        goldForUsage: jest.fn(() => 1),
    }
    const register = (overrides = {}) =>
        followUps.registerSentEmailFollowUp({
            db,
            userId: USER,
            userData,
            gmailEmail: MAILBOX,
            connectionKey: CONNECTION,
            connectionProjectId: PROJECT,
            normalizedMessage: {
                messageId: SENT,
                threadId: THREAD,
                internalDate: SENT_AT,
                subject: 'Contract',
                to: 'Anna Smith <anna@client.com>, Karsten <karsten@example.com>',
            },
            outstandingAsk: 'Confirm the start date',
            now: clock,
            ...overrides,
        })
    const followUpId = followUps.getThreadIdentity(USER, { gmailEmail: MAILBOX, threadId: THREAD, messageId: SENT }).key
    const read = () => db.docs.get(`users/${USER}/emailFollowUps/${followUpId}`)
    const taskOf = () => {
        const record = read()?.task
        return record ? { ...db.docs.get(taskPath(record.projectId, record.taskId)), id: record.taskId } : null
    }
    const comments = () => [...db.docs.keys()].filter(path => path.startsWith('chatComments/'))
    const process = (options = {}) => followUps.processFollowUp({ deps, userId: USER, followUpId, ...options })
    return {
        db,
        deps,
        state,
        register,
        read,
        taskOf,
        comments,
        process,
        followUpId,
        setNow: value => {
            clock = value
        },
        taskPath,
    }
}

module.exports = {
    CONNECTION,
    DUE_AT,
    MAILBOX,
    OTHER,
    PROJECT,
    SENT,
    SENT_AT,
    THREAD,
    USER,
    berlin,
    createHarness,
    gmailMessage,
    sentMessage,
    userData,
    withOptimisticTransactions,
}
