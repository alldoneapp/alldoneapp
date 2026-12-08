import {
    ANNA_ACTIVITY_RETRY_DELAYS_MS,
    ANNA_ACTIVITY_SYNC_LIMIT,
    createAnnaActivitySync,
    fromSharedAnnaActivity,
    getAnnaActivityCollectionPath,
    getAnnaActivityDocId,
    toSharedAnnaActivity,
} from './annaActivitySync'

const notice = {
    id: 'chat/p1/task1/comment1',
    kind: 'chat',
    created: 2000,
    projectId: 'home',
    chatId: 'AnnaChat20261208u1',
    sourceProjectId: 'p1',
    path: '/projects/p1/user/u1/chats/followed',
    projectName: 'Alldone Product',
    content: { version: 1, objectName: 'Task', actorName: 'Claude', preview: 'needs your input' },
    source: { commentId: 'comment1' },
}

beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(() => console.warn.mockRestore())

it('shares the arrival only: no loaded preview, no live source', () => {
    const record = toSharedAnnaActivity('u1', notice)
    expect(record).not.toHaveProperty('content')
    expect(record).not.toHaveProperty('source')
    expect(record).not.toHaveProperty('userId')
    expect(record.expireAt).toBeInstanceOf(Date)
    const { content, source, ...arrival } = notice
    expect(fromSharedAnnaActivity('u1', getAnnaActivityDocId(notice.id), record)).toStrictEqual({
        ...arrival,
        userId: 'u1',
    })
})

it('uses a document id without slashes under the owner’s private subtree', () => {
    expect(getAnnaActivityCollectionPath('u1')).toBe('users/u1/private/annaActivity/notices')
    expect(getAnnaActivityDocId(notice.id)).not.toContain('/')
})

it('ignores documents that are not the notice they are named after or not valid', () => {
    const record = toSharedAnnaActivity('u1', notice)
    expect(fromSharedAnnaActivity('u1', 'other', record)).toBeNull()
    expect(fromSharedAnnaActivity('u1', getAnnaActivityDocId(notice.id), { ...record, kind: 'mail' })).toBeNull()
    expect(
        fromSharedAnnaActivity('u1', getAnnaActivityDocId(notice.id), {
            ...record,
            path: '/projects/p1/user/u2/chats/followed',
        })
    ).toBeNull()
    expect(toSharedAnnaActivity('u1', { ...notice, created: 'now' })).toBeNull()
})

it('listens to the latest notices and survives a failed listener or write', () => {
    const calls = []
    const query = {
        orderBy: (...args) => (calls.push(['orderBy', ...args]), query),
        limit: value => (calls.push(['limit', value]), query),
        onSnapshot: (next, fail) => {
            next({
                docs: [
                    { id: getAnnaActivityDocId(notice.id), data: () => toSharedAnnaActivity('u1', notice) },
                    { id: 'junk', data: () => ({}) },
                ],
            })
            fail({ code: 'permission-denied' })
            return () => calls.push(['unsubscribe'])
        },
        doc: () => ({ set: () => Promise.reject({ code: 'unavailable' }) }),
    }
    const sync = createAnnaActivitySync(() => ({ collection: () => query }))
    const received = []
    const unsubscribe = sync.subscribe('u1', notices => received.push(notices))
    expect(calls).toEqual([
        ['orderBy', 'created', 'desc'],
        ['limit', ANNA_ACTIVITY_SYNC_LIMIT],
    ])
    expect(received[0].map(item => item.id)).toEqual([notice.id])
    unsubscribe()
    expect(calls.at(-1)).toEqual(['unsubscribe'])
    expect(sync.publish('u1', notice)).toBe(true)
    expect(sync.publish('u1', { ...notice, kind: 'other' })).toBe(false)

    const broken = createAnnaActivitySync(() => {
        throw new Error('no db')
    })
    expect(broken.subscribe('u1', () => {})).toEqual(expect.any(Function))
    expect(broken.publish('u1', notice)).toBe(false)
})

it('opens the listener again after it ended with an error, until unsubscribed', () => {
    jest.useFakeTimers()
    const listeners = []
    const query = {
        orderBy: () => query,
        limit: () => query,
        onSnapshot: (next, fail) => {
            listeners.push({ next, fail })
            return () => {}
        },
    }
    const sync = createAnnaActivitySync(() => ({ collection: () => query }))
    const received = []
    const unsubscribe = sync.subscribe('u1', notices => received.push(notices))
    listeners[0].fail({ code: 'resource-exhausted' })
    jest.advanceTimersByTime(ANNA_ACTIVITY_RETRY_DELAYS_MS[0])
    expect(listeners).toHaveLength(2)
    listeners[1].next({
        docs: [{ id: getAnnaActivityDocId(notice.id), data: () => toSharedAnnaActivity('u1', notice) }],
    })
    expect(received).toHaveLength(1)
    listeners[1].fail({ code: 'unavailable' })
    unsubscribe()
    jest.advanceTimersByTime(10 * 60 * 1000)
    expect(listeners).toHaveLength(2)
    jest.useRealTimers()
})
