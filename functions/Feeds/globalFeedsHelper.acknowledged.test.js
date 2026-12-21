jest.mock('firebase-admin', () => {
    const firestore = () => ({ doc: path => ({ path }) })
    firestore.FieldValue = { delete: () => 'delete' }
    return { firestore }
})
jest.mock('../GAnalytics/GAnalytics', () => ({ logEvent: jest.fn() }))
jest.mock('../Firestore/generalFirestoreCloud', () => ({ getId: () => 'feed-1' }))

const { proccessFeed } = require('./globalFeedsHelper')
// The web app's own badge count (one per unread object), so the test reads the number the user sees.
const { selectNewFeeds } = require('../../utils/backends/Feeds/newFeedsHelper')

// AT-3327: a user who asked for a change (a task they typed to their assistant, or the goal the
// automatic routing filed on the task they just created) does not get it as unread. The feed is
// still stored for them; everybody else is notified as before, and nothing already unread is cleared.
describe('feeds acknowledged by the user who asked for them', () => {
    let docs

    // A batch that applies its merge writes to an in-memory store, as Firestore would.
    const mergeInto = (target, data) => {
        Object.entries(data).forEach(([key, value]) => {
            if (value && typeof value === 'object' && !Array.isArray(value)) {
                target[key] = mergeInto({ ...(target[key] || {}) }, value)
            } else {
                target[key] = value
            }
        })
        return target
    }
    const makeBatch = followers => ({
        followersIds: { 'task-new': followers },
        set: jest.fn((ref, data) => {
            const path = ref.path.replace(/^\//, '')
            docs[path] = mergeInto({ ...(docs[path] || {}) }, data)
        }),
    })

    const badge = userId => selectNewFeeds(docs[`feedsCount/project-1/${userId}/followed`], 10, userId).feedsAmount
    const allTabBadge = userId => selectNewFeeds(docs[`feedsCount/project-1/${userId}/all`], 10, userId).feedsAmount

    // The task-created feed create_task writes: the assistant is the actor, user-1 asked for the task.
    const createTaskFeed = async ({ acknowledgedUserIds, followers = ['assistant-1', 'user-1'] } = {}) => {
        const assistant = { uid: 'assistant-1' }
        const feed = { creatorId: 'assistant-1', isPublicFor: [0], lastChangeDate: 2, entryText: 'created task' }
        const batch = makeBatch(followers)
        await proccessFeed(
            'project-1',
            '21122026',
            [],
            'task-new',
            'tasks',
            { type: 'task' },
            'feed-new',
            feed,
            assistant,
            batch,
            true,
            {
                feedCreator: assistant,
                project: { userIds: ['user-1', 'user-2'] },
                ...(acknowledgedUserIds ? { acknowledgedUserIds } : {}),
            }
        )
        return batch
    }

    beforeEach(() => {
        docs = {}
    })

    test('before the fix: the requester got a red badge for the task they had just asked for', async () => {
        await createTaskFeed()
        expect(badge('user-1')).toBe(1)
    })

    test('no prior unread: the requester stays at zero, and the feed is still in their Updates', async () => {
        await createTaskFeed({ acknowledgedUserIds: ['user-1'] })
        expect(badge('user-1')).toBe(0)
        expect(docs['feedsCount/project-1/user-1/followed']).toBeUndefined()
        expect(docs['feedsStore/project-1/user-1/feeds/followed/feed-new']).toEqual(
            expect.objectContaining({ entryText: 'created task' })
        )
        expect(docs['projectsInnerFeeds/project-1/tasks/task-new/feeds/feed-new']).toBeDefined()
    })

    test('existing unread: the earlier unread object stays exactly as it was', async () => {
        const earlier = {
            tasks: { 'task-old': { 'feed-old': { dateFormated: '20122026', feed: { lastChangeDate: 1 } } } },
        }
        docs['feedsCount/project-1/user-1/followed'] = JSON.parse(JSON.stringify(earlier))
        expect(badge('user-1')).toBe(1)

        const batch = await createTaskFeed({ acknowledgedUserIds: ['user-1'] })

        expect(badge('user-1')).toBe(1)
        const counters = docs['feedsCount/project-1/user-1/followed'].tasks
        expect(Object.keys(counters)).toEqual(['task-old'])
        expect(counters['task-old']['feed-old']).toMatchObject({
            dateFormated: '20122026',
            feed: { lastChangeDate: 1 },
        })
        // Nothing is deleted from the user's counters.
        const userCounterWrites = batch.set.mock.calls.filter(([ref]) =>
            ref.path.includes('feedsCount/project-1/user-1')
        )
        expect(userCounterWrites).toEqual([])
    })

    test('other members are still notified, followers and non-followers alike', async () => {
        await createTaskFeed({ acknowledgedUserIds: ['user-1'] })
        expect(allTabBadge('user-2')).toBe(1)

        docs = {}
        await createTaskFeed({ acknowledgedUserIds: ['user-1'], followers: ['assistant-1', 'user-1', 'user-2'] })
        expect(badge('user-2')).toBe(1)
        expect(badge('user-1')).toBe(0)
    })
})
