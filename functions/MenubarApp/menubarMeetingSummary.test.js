'use strict'

// The Mac app marks its follow-up after a meeting with `purpose: 'meeting-summary'`, so that the switch and the text
// of alldone.app apply to it too.

const crypto = require('crypto')

const mockDocs = new Map()
const mockComments = []

jest.mock('firebase-admin', () => {
    let nextId = 0
    const doc = path => ({
        id: path.split('/').at(-1),
        path,
        get: async () => ({ id: path.split('/').at(-1), exists: mockDocs.has(path), data: () => mockDocs.get(path) }),
        set: async (data, options) =>
            mockDocs.set(path, options?.merge ? { ...(mockDocs.get(path) || {}), ...data } : data),
    })
    return {
        firestore: () => ({
            doc,
            getAll: async (...refs) => Promise.all(refs.map(ref => ref.get())),
            collection: name => ({
                doc: id => doc(`${name}/${id || `new-${nextId++}`}`),
                add: async data => mockDocs.set(`${name}/new-${nextId++}`, data),
            }),
            batch: () => ({
                set: (ref, data) => ref.path.startsWith('chatComments/') && mockComments.push(data.commentText),
                update: () => {},
                commit: async () => {},
            }),
        }),
    }
})
jest.mock('../envFunctionsHelper', () => ({ getEnvFunctions: () => ({}) }))

const { MEETING_SUMMARY_PROMPT } = require('../Notes/meetingSummaryPrompt')
const { handleMenubarAssistantMessage } = require('./menubarApp')

const TOKEN = `adapp_${'c'.repeat(64)}`

async function send(body, user = {}) {
    const docs = {
        [`menubarAppTokens/${crypto.createHash('sha256').update(TOKEN).digest('hex')}`]: { userId: 'u1' },
        'users/u1': { defaultProjectId: 'p1', ...user },
        'projects/p1': { userIds: ['u1'], assistantId: 'anna' },
        'assistants/p1/items/anna': { displayName: 'Anna' },
        'noteItems/p1/notes/n1': { isAssistantEnabled: true },
        'chatObjects/p1/chats/n1': { type: 'notes', isPublicFor: [0], isAssistantEnabled: true },
    }
    Object.entries(docs).forEach(([path, data]) => mockDocs.set(path, data))
    const res = { set: () => res, status: code => Object.assign(res, { code }), json: answer => (res.body = answer) }
    const target = { projectId: 'p1', objectId: 'n1', objectType: 'notes' }
    await handleMenubarAssistantMessage(
        { method: 'POST', headers: {}, ip: '203.0.113.9', body: { token: TOKEN, target, ...body } },
        res
    )
    return res
}
const runs = () => [...mockDocs.keys()].filter(path => path.startsWith('menubarAssistantRuns/'))

beforeEach(() => {
    mockDocs.clear()
    mockComments.length = 0
})

describe("the Mac app's request for a meeting summary", () => {
    const summary = { purpose: 'meeting-summary', comment: 'An old copy of the text', requestId: 'followup-n1' }

    it("uses the server's text and has the assistant answer it", async () => {
        const res = await send(summary)
        expect(res.code).toBe(200)
        expect(res.body).toMatchObject({ success: true, chatId: 'n1' })
        expect(mockComments).toEqual([MEETING_SUMMARY_PROMPT])
        expect(runs()).toHaveLength(1)
    })

    it('keeps a text the user wrote', async () => {
        await send({ ...summary, customPrompt: true, comment: 'Only the decisions' })
        expect(mockComments).toEqual(['Only the decisions'])
    })

    it('does nothing when the account has summaries switched off', async () => {
        const res = await send(summary, { meetingSummaryEnabled: false })
        expect(res).toMatchObject({ code: 200, body: { success: true, skipped: true, reason: 'disabled' } })
        expect(mockComments).toEqual([])
        expect(runs()).toHaveLength(0)
    })

    it('leaves other messages and older Mac apps alone', async () => {
        await send({ comment: 'Hello', requestId: 'ask-12345' }, { meetingSummaryEnabled: false })
        expect(mockComments).toEqual(['Hello'])
    })
})
