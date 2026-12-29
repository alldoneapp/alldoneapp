/**
 * AT-3399: a note that appears without the user at the keyboard is news to them. Runs the real feed chain
 * against a recording database, because the order of the batch decides: following the new note is written after
 * the unread counter and must not clear it.
 */
const mockWrites = []
const mockDelete = { deleted: true }
const mockDocument = path => ({
    path,
    get: async () => ({ exists: false, data: () => undefined }),
    set: async () => {},
    update: async () => {},
    onSnapshot: () => () => {},
})
jest.mock('firebase/compat/app', () => {
    const firestore = () => ({
        doc: mockDocument,
        collection: path => ({ doc: id => mockDocument(`${path}/${id || 'generated'}`) }),
        batch: () => {
            const write = (ref, data) => mockWrites.push({ path: ref.path.replace(/^\//, ''), data })
            return { set: write, update: write, delete: ref => write(ref, null), commit: async () => {} }
        },
    })
    firestore.FieldValue = {
        delete: () => mockDelete,
        increment: value => value,
        arrayUnion: (...values) => values,
        arrayRemove: () => [],
        serverTimestamp: () => 0,
    }
    // Stops `initFirebase` right after it has its database.
    const auth = () => {
        throw new Error('no auth in this test')
    }
    return { __esModule: true, default: { initializeApp: () => {}, firestore, auth, app: () => ({ options: {} }) } }
})

jest.mock('firebase/compat/auth', () => ({}))
jest.mock('firebase/compat/firestore', () => ({}))

import store from '../../redux/store'
import { createNoteFeedsChain, initFirebase } from './firestore'

const USER = 'user-1'
const COLLEAGUE = 'user-2'
const mockProjectUsers = {}
const NOTE = {
    title: 'weekly',
    extendedTitle: 'Weekly',
    userId: USER,
    creatorId: USER,
    isPrivate: false,
    isPublicFor: [0],
    hasStar: '#FFFFFF',
    stickyData: { days: 0, stickyEndDate: 0 },
}

/** What the user's unread counter for the note holds after the batch: later writes win. */
const getUnread = userId => {
    const tabs = {}
    mockWrites
        .filter(({ path }) => path.startsWith(`feedsCount/p/${userId}/`))
        .forEach(({ path, data }) => {
            if (!data.notes || !('note-1' in data.notes)) return
            tabs[path.split('/').pop()] = data.notes['note-1']?.deleted !== true
        })
    return Object.values(tabs).some(Boolean)
}
const getCreatedFeed = () =>
    mockWrites.find(({ path, data }) => path.startsWith('feedsStore/p/all/') && data?.entryText === 'created note').data

beforeAll(async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
    jest.spyOn(console, 'log').mockImplementation(() => {})
    await initFirebase(() => {}).catch(() => {})
    const state = store.getState()
    jest.spyOn(store, 'getState').mockReturnValue({
        ...state,
        loggedUser: { ...state.loggedUser, uid: USER, displayName: 'Ada Example', photoURL: '' },
        loggedUserProjects: [{ id: 'p', index: 0, userIds: [USER, COLLEAGUE] }],
        loggedUserProjectsMap: { p: { id: 'p', index: 0, userIds: [USER, COLLEAGUE] } },
        projectUsers: mockProjectUsers,
    })
    jest.spyOn(store, 'dispatch').mockImplementation(() => {})
})
beforeEach(() => {
    mockWrites.length = 0
    mockProjectUsers.p = [USER, COLLEAGUE].map(uid => ({ uid, displayName: uid }))
})
afterAll(() => jest.restoreAllMocks())

it('leaves a note the user creates read for them and unread for the others', async () => {
    await createNoteFeedsChain('p', 'note-1', NOTE)
    expect(getCreatedFeed().creatorId).toBe(USER)
    expect(getUnread(USER)).toBe(false)
    expect(getUnread(COLLEAGUE)).toBe(true)
})

it('announces a note the assistant made as unread, although the user follows it at once', async () => {
    const creator = { uid: 'anna', displayName: 'Anna', photoURL: '' }
    await createNoteFeedsChain('p', 'note-1', NOTE, { creator })
    expect(getCreatedFeed().creatorId).toBe('anna')
    expect(mockWrites.some(({ data }) => data?.entryText === 'started following the note')).toBe(true)
    expect(getUnread(USER)).toBe(true)
    expect(getUnread(COLLEAGUE)).toBe(true)
})

it('announces it also right after the start, when neither the assistant nor the members are loaded', async () => {
    delete mockProjectUsers.p
    await createNoteFeedsChain('p', 'note-1', NOTE, { creator: undefined })
    expect(getCreatedFeed().creatorId).toBe(USER)
    expect(getUnread(USER)).toBe(true)
})
