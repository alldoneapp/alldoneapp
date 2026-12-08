const { loadWhatsAppHistoryContext } = require('./whatsAppHistoryContext')
const { loadDailyConversationHistory } = require('../Assistant/dailyConversationHistory')

jest.mock('../Assistant/dailyConversationHistory', () => ({
    HISTORY_LIMITS: { maxThreads: 3 },
    loadDailyConversationHistory: jest.fn(async () => 'formatted history'),
}))

const now = Date.parse('2026-10-12T10:00:00Z')

function database(overrides = {}, user = { timezone: 'Europe/Berlin', defaultProjectId: 'new' }) {
    const data = new Map(
        Object.entries({
            'users/u1': user,
            'projects/old': { userIds: ['u1'] },
            'projects/new': { userIds: ['u1'] },
            ...overrides,
        })
    )
    const snapshot = path => ({ id: path.split('/').pop(), exists: data.has(path), data: () => data.get(path) })
    return {
        doc: path => ({ path, get: async () => snapshot(path) }),
        getAll: jest.fn(async (...refs) => refs.map(ref => snapshot(ref.path))),
        collection: path => {
            let count = Infinity
            const query = {
                orderBy: () => query,
                where: () => query,
                startAfter: () => query,
                limit: value => {
                    count = value
                    return query
                },
                get: async () => ({
                    docs: [...data.entries()]
                        .filter(([key]) => key.startsWith(path + '/') && !key.slice(path.length + 1).includes('/'))
                        .sort(([, a], [, b]) => (b.created || 0) - (a.created || 0))
                        .slice(0, count)
                        .map(([key]) => snapshot(key)),
                }),
            }
            return query
        },
    }
}

beforeEach(() => jest.clearAllMocks())

it('loads unified AnnaChat history across accessible projects plus legacy BotChat rollout fallback (AT-3225)', async () => {
    const ownedAnna = { creatorId: 'u1', annaOwnerId: 'u1', type: 'topics', isPublicFor: [0], assistantId: 'a1' }
    const db = database({
        'users/u1/private/annaConversation/threads/old__AnnaChat20261011u1': {
            projectId: 'old',
            chatId: 'AnnaChat20261011u1',
            dateKey: '20261011',
            created: Date.parse('2026-10-11T08:00:00Z'),
        },
        'users/u1/private/annaConversation/threads/new__AnnaChat20261012u1': {
            projectId: 'new',
            chatId: 'AnnaChat20261012u1',
            dateKey: '20261012',
            created: Date.parse('2026-10-12T08:00:00Z'),
        },
        'chatObjects/old/chats/AnnaChat20261011u1': ownedAnna,
        'chatObjects/new/chats/AnnaChat20261012u1': ownedAnna,
        'chatObjects/new/chats/BotChat20261011u1': {
            creatorId: 'u1',
            type: 'topics',
            isPublicFor: [0],
            assistantId: 'a1',
            created: Date.parse('2026-10-11T07:00:00Z'),
        },
    })
    const runtime = { requestUserId: 'u1', projectId: 'new', objectId: 'AnnaChat20261012u1' }

    expect(await loadWhatsAppHistoryContext(db, runtime, { now })).toBe('formatted history')
    const threads = loadDailyConversationHistory.mock.calls[0][1]
    expect(threads.map(thread => `${thread.projectId}/${thread.chatId}`)).toEqual([
        'new/AnnaChat20261012u1',
        'old/AnnaChat20261011u1',
        'new/BotChat20261011u1',
    ])
    expect(loadDailyConversationHistory).toHaveBeenCalledWith(
        db,
        threads,
        runtime,
        expect.objectContaining({ today: '20261012', yesterday: '20261011' })
    )
})

it('rejects invalid user ids without touching Firestore', async () => {
    const db = database()
    expect(await loadWhatsAppHistoryContext(db, { requestUserId: '../u2' })).toBe('')
    expect(loadDailyConversationHistory).not.toHaveBeenCalled()
})

it('uses the account calendar day even before local midnight', async () => {
    const ownedAnna = { creatorId: 'u1', annaOwnerId: 'u1', type: 'topics', isPublicFor: [0], assistantId: 'a1' }
    const db = database(
        {
            'users/u1/private/annaConversation/threads/new__AnnaChat20261011u1': {
                projectId: 'new',
                chatId: 'AnnaChat20261011u1',
                dateKey: '20261011',
                created: Date.parse('2026-10-11T20:00:00Z'),
            },
            'chatObjects/new/chats/AnnaChat20261011u1': ownedAnna,
        },
        { timezone: 'America/Los_Angeles', defaultProjectId: 'new' }
    )
    await loadWhatsAppHistoryContext(
        db,
        { requestUserId: 'u1', projectId: 'new', objectId: 'AnnaChat20261011u1' },
        { now: Date.parse('2026-10-12T01:00:00Z') }
    )
    expect(loadDailyConversationHistory).toHaveBeenCalledWith(
        db,
        [expect.objectContaining({ dateKey: '20261011', chatId: 'AnnaChat20261011u1' })],
        expect.any(Object),
        expect.objectContaining({ today: '20261011', yesterday: '20261010' })
    )
})
