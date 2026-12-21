const { isRequesterOwnTaskCreation } = require('./ownTaskCreationAcknowledgement')

// AT-3327: only the user who typed the request is spared the unread badge for the task it created.
describe('isRequesterOwnTaskCreation', () => {
    const comments = {
        'chatComments/p1/topics/anna-chat/comments/m-user': { creatorId: 'user-1' },
        'chatComments/p1/topics/anna-chat/comments/m-other': { creatorId: 'user-2' },
        'chatComments/p1/topics/anna-chat/comments/m-assistant': { creatorId: 'user-1', fromAssistant: true },
    }
    const db = {
        doc: path => ({
            get: async () => ({ exists: !!comments[path], data: () => comments[path] }),
        }),
    }
    const runtime = (overrides = {}) => ({
        projectId: 'p1',
        objectType: 'topics',
        objectId: 'anna-chat',
        messageId: 'm-user',
        humanTurn: true,
        ...overrides,
    })
    const check = (overrides = {}) =>
        isRequesterOwnTaskCreation({
            db,
            toolRuntimeContext: runtime(),
            requestUserId: 'user-1',
            assistantId: 'anna',
            isAssistantSuggestion: false,
            ...overrides,
        })

    test('a task the user typed to Anna in Assistant Mode is theirs', async () => {
        expect(await check()).toBe(true)
    })

    test('an automatic run (workflow step, heartbeat, reply to another assistant) keeps notifying', async () => {
        expect(await check({ toolRuntimeContext: runtime({ humanTurn: false }) })).toBe(false)
        expect(await check({ toolRuntimeContext: runtime({ humanTurn: undefined }) })).toBe(false)
        expect(await check({ toolRuntimeContext: null })).toBe(false)
    })

    test("another member's message or an assistant's comment is not this user's request", async () => {
        expect(await check({ toolRuntimeContext: runtime({ messageId: 'm-other' }) })).toBe(false)
        expect(await check({ toolRuntimeContext: runtime({ messageId: 'm-assistant' }) })).toBe(false)
        expect(await check({ toolRuntimeContext: runtime({ messageId: 'missing' }) })).toBe(false)
    })

    test("the assistant's own suggestion (Gmail follow-up) keeps notifying", async () => {
        expect(await check({ isAssistantSuggestion: true })).toBe(false)
    })

    test('MCP changes stay news to the user, and without an assistant the user is the actor anyway', async () => {
        expect(await check({ toolRuntimeContext: runtime({ sourceChannel: 'mcp' }) })).toBe(false)
        expect(await check({ assistantId: null })).toBe(false)
        expect(await check({ requestUserId: null })).toBe(false)
    })

    test('a failed read notifies as before', async () => {
        const failing = { doc: () => ({ get: async () => Promise.reject(new Error('unavailable')) }) }
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        expect(await check({ db: failing })).toBe(false)
        warn.mockRestore()
    })
})
