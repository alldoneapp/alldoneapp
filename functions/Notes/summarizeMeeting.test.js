'use strict'

const mockMenubar = {
    getAssistantMessageRef: (db, userId, requestId) => db.doc(`menubarAssistantMessages/${userId}__${requestId}`),
    postObjectAssistantMessage: jest.fn(async () => ({ commentId: 'c1' })),
    __private__: {
        getMenubarAssistantActor: jest.fn(async () => ({ assistantId: 'anna' })),
        resolveMenubarConversationTarget: jest.fn(),
        enableNoteAssistantChat: jest.fn(),
    },
}
jest.mock('../MenubarApp/menubarApp', () => mockMenubar)

const { getMeetingChunkKey } = require('./meetingTranscriptionCache')
const { requestMeetingSummary } = require('./summarizeMeeting')

const PLACEHOLDER = '29.12.2026 14:06 Meeting recording'
const request = {
    projectId: 'p1',
    noteId: 'n1',
    sessionId: 'session-1',
    chunkCount: 2,
    startedAt: Date.UTC(2026, 11, 29, 13, 6),
    timezone: 'Europe/Berlin',
    language: 'de',
    placeholderTitle: PLACEHOLDER,
}

function setup({ user = {}, note = {}, texts = ['', 'Hello'], chat = { type: 'notes' } } = {}) {
    const store = new Map(
        Object.entries({
            'users/u1': user,
            'projects/p1': { userIds: ['u1'] },
            'noteItems/p1/notes/n1': { title: PLACEHOLDER, isPublicFor: [0], ...note },
            ...(chat ? { 'chatObjects/p1/chats/n1': chat } : {}),
        })
    )
    texts.forEach((text, index) =>
        store.set(`meetingTranscriptionResults/${getMeetingChunkKey('u1', 'session-1', index)}`, { text })
    )
    const doc = path => ({
        path,
        get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
        set: async (value, options) =>
            void store.set(path, options?.merge ? { ...(store.get(path) || {}), ...value } : value),
    })
    const db = {
        doc,
        getAll: async (...refs) => Promise.all(refs.map(ref => ref.get())),
        runTransaction: async run => run({ get: ref => ref.get(), set: (ref, value) => ref.set(value) }),
    }
    const conversation = () => (store.has('chatObjects/p1/chats/n1') ? { projectId: 'p1', chatId: 'n1' } : null)
    mockMenubar.__private__.resolveMenubarConversationTarget.mockImplementation(async () => conversation())
    mockMenubar.__private__.enableNoteAssistantChat.mockImplementation(async () => {
        store.set('chatObjects/p1/chats/n1', { type: 'notes' })
    })
    return { store, run: (data, uid = 'u1') => requestMeetingSummary(db, uid, { ...request, ...data }) }
}

const sent = () => mockMenubar.postObjectAssistantMessage.mock.calls.map(([, message]) => message)

describe('the summary of a recording', () => {
    beforeEach(() => jest.clearAllMocks())

    it("asks the user's assistant in the chat of the note, once per recording", async () => {
        const { run } = setup()
        await expect(run()).resolves.toEqual({ started: true })
        await expect(run()).resolves.toEqual({ started: true, deduplicated: true })
        expect(sent()).toHaveLength(1)
        expect(sent()[0]).toMatchObject({
            userId: 'u1',
            assistantId: 'anna',
            language: 'de',
            requestId: 'meeting-summary-session-1',
        })
        // In the time zone of the recording, and with the title format of the menubar app.
        expect(sent()[0].comment).toContain('2026-12-29 at 14:06 (Europe/Berlin)')
        expect(sent()[0].comment).toContain('[Meeting start time] | [Date] | [Topic]')
        await run({ sessionId: 'session-2', chunkCount: 1 })
        expect(sent()).toHaveLength(1)
    })

    it('opens the chat of a note that has none', async () => {
        const { run } = setup({ chat: null })
        await expect(run()).resolves.toEqual({ started: true })
        expect(mockMenubar.__private__.enableNoteAssistantChat.mock.calls[0][1]).toMatchObject({
            noteId: 'n1',
            assistantId: 'anna',
            isPublicFor: [0],
        })
        expect(sent()).toHaveLength(1)
    })

    it('may replace only a title that nobody chose', async () => {
        const keeps = async (title, data) => {
            mockMenubar.postObjectAssistantMessage.mockClear()
            await setup({ note: { title } }).run(data)
            return sent()[0].comment.includes('Keep the note title')
        }
        await expect(keeps(PLACEHOLDER)).resolves.toBe(false)
        await expect(keeps('')).resolves.toBe(false)
        await expect(keeps('Weekly with Sam')).resolves.toBe(true)
        await expect(keeps(PLACEHOLDER, { placeholderTitle: undefined })).resolves.toBe(true)
    })

    it('costs nothing when it is switched off or nothing was said', async () => {
        const off = setup({ user: { meetingSummaryEnabled: false } })
        await expect(off.run()).resolves.toEqual({ started: false, reason: 'disabled' })
        const silence = setup({ texts: ['', ' '] })
        await expect(silence.run()).resolves.toEqual({ started: false, reason: 'empty' })
        expect(sent()).toHaveLength(0)
    })

    it('needs write access to the note and a described recording', async () => {
        const { run } = setup()
        await expect(run({}, 'stranger')).rejects.toMatchObject({ code: 'permission-denied' })
        await expect(run({ noteId: 'gone' })).rejects.toMatchObject({ code: 'not-found' })
        for (const data of [{ noteId: 'a/b' }, { sessionId: '' }, { chunkCount: 0 }, { startedAt: 'now' }]) {
            await expect(run(data)).rejects.toMatchObject({ code: 'invalid-argument' })
        }
        const hidden = setup({ note: { isPublicFor: ['other'] } })
        await expect(hidden.run()).rejects.toMatchObject({ code: 'permission-denied' })
        expect(sent()).toHaveLength(0)
    })

    it('can be asked for again after a failure', async () => {
        const { run } = setup()
        mockMenubar.postObjectAssistantMessage.mockRejectedValueOnce(new Error('down'))
        await expect(run()).rejects.toThrow('down')
        await expect(run()).resolves.toEqual({ started: true })
    })
})
