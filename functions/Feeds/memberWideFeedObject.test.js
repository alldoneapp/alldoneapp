let mockDocs = {}

jest.mock('firebase-admin', () => {
    const firestore = () => ({
        doc: path => ({
            path: path.replace(/^\//, ''),
            get: async () => ({ data: () => mockDocs[path.replace(/^\//, '')] }),
        }),
    })
    return { firestore }
})
jest.mock('../GAnalytics/GAnalytics', () => ({ logEvent: jest.fn() }))
jest.mock('../Firestore/generalFirestoreCloud', () => ({ getId: () => 'feed-1' }))

const { createProjectIntegrationActivityFeed } = require('./projectsFeeds')
const { ensureMemberWideFeedObjectAudience } = require('./memberWideFeedObject')
const { buildObjectAccessProjection } = require('../shared/objectAccessProjection')
const { FEED_PROJECT_CALENDAR_ACTIVITY } = require('./FeedsConstants')

const LAST_STATE = 'feedsObjectsLastStates/project-1/projects/project-1'

describe('member-wide feed objects stay readable', () => {
    beforeEach(() => {
        mockDocs = {}
    })

    const addCalendarEntry = async () => {
        const batch = {
            set: jest.fn((ref, data) => {
                mockDocs[ref.path] = { ...(mockDocs[ref.path] || {}), ...data }
            }),
        }
        await createProjectIntegrationActivityFeed(
            'project-1',
            { name: 'Privat', userIds: ['user-1'] },
            FEED_PROJECT_CALENDAR_ACTIVITY,
            "created the calendar event 'Meeting'",
            batch,
            { uid: 'assistant-1' },
            {
                notifyUserIds: ['user-1'],
                dateObject: { currentDateFormated: '23122026', currentMilliseconds: 2 },
            }
        )
    }

    test('an entry on a project whose last state has no isPublicFor can be loaded, not only counted', async () => {
        // What the browser stored, e.g. for a project happiness entry.
        mockDocs[LAST_STATE] = { type: 'project', name: 'Privat', color: '#fff', lastChangeDate: 1 }

        await addCalendarEntry()

        const counters = Object.keys(mockDocs).filter(path => path.startsWith('feedsCount/project-1/user-1/'))
        expect(counters).toHaveLength(1)
        const feedObject = mockDocs['projectsFeeds/project-1/23122026/project-1']
        expect(buildObjectAccessProjection(feedObject, ['user-1']).readerIds).toContain('user-1')
        // The stored last state is repaired with it.
        expect(mockDocs[LAST_STATE].isPublicFor).toEqual([0])
    })

    test('keeps an audience that is already stored', () => {
        const feedObject = { type: 'project', isPublicFor: ['user-1'] }
        expect(ensureMemberWideFeedObjectAudience('projects', feedObject).isPublicFor).toEqual(['user-1'])
    })

    test.each(['tasks', 'notes', 'goals', 'contacts', 'skills', 'artifacts'])(
        'never widens %s, which can be private',
        objectTypes => {
            expect(ensureMemberWideFeedObjectAudience(objectTypes, { type: 'x' })).toEqual({ type: 'x' })
        }
    )

    test('passes a missing last state through', () => {
        expect(ensureMemberWideFeedObjectAudience('projects', undefined)).toBeUndefined()
    })
})
