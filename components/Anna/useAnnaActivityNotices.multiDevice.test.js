// AT-3239: Assistant Mode open on two computers of the same account. Each session has its own
// browser storage and its own redux copy of the (shared) unread badges; they share only Firestore,
// simulated here with delivery latency. Both must end up with the same cards, in the same thread.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import useAnnaActivityNotices from './useAnnaActivityNotices'
import { createAnnaActivityHistory } from './annaActivityHistory'
import { createAnnaActivitySync, getAnnaActivityCollectionPath } from './annaActivitySync'

let mockCurrentState
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockCurrentState) }))

const LATENCY = 80

function createMemoryStorage() {
    const items = new Map()
    return {
        get length() {
            return items.size
        },
        key: index => [...items.keys()][index] ?? null,
        getItem: key => (items.has(key) ? items.get(key) : null),
        setItem: (key, value) => items.set(key, String(value)),
        removeItem: key => items.delete(key),
    }
}

// The part of Firestore the shared timeline uses: one collection, last write wins, listeners get
// every change after a network delay (a session's own write included, like the server echo).
function createFakeFirestore() {
    const docs = new Map()
    const listeners = new Set()
    const writes = []
    const snapshotFor = (path, limit) => ({
        docs: [...docs.entries()]
            .filter(([key]) => key.startsWith(`${path}/`))
            .map(([key, data]) => ({ id: key.slice(path.length + 1), data: () => data }))
            .sort((a, b) => b.data().created - a.data().created)
            .slice(0, limit),
    })
    const db = () => ({
        collection: path => {
            let limit = Infinity
            const query = {
                orderBy: () => query,
                limit: value => {
                    limit = value
                    return query
                },
                onSnapshot: (options, next) => {
                    const listener = () => next(snapshotFor(path, limit))
                    listeners.add(listener)
                    setTimeout(() => listeners.has(listener) && listener(), LATENCY)
                    return () => listeners.delete(listener)
                },
                doc: id => ({
                    write: data => {
                        writes.push({ path, id, data })
                        docs.set(`${path}/${id}`, data)
                    },
                    set: data => {
                        writes.push({ path, id, data })
                        docs.set(`${path}/${id}`, data)
                        setTimeout(() => listeners.forEach(listener => listener()), LATENCY)
                        return Promise.resolve()
                    },
                }),
            }
            return query
        },
        batch: () => {
            const operations = []
            return {
                set: (doc, data) => operations.push(() => doc.write(data)),
                commit: () => {
                    operations.forEach(operation => operation())
                    setTimeout(() => listeners.forEach(listener => listener()), LATENCY)
                    return Promise.resolve()
                },
            }
        },
    })
    return { db, docs, writes }
}

const projects = [
    { id: 'alldone', name: 'Alldone Product' },
    { id: 'juno', name: 'JTL Software - Project Juno' },
    { id: 'home', name: 'Home' },
]
const annaThread = { projectId: 'home', id: 'AnnaChat20261208u1' }
const ctoThread = { projectId: 'alldone', id: 'AnnaChat20261208u1cto' }

function createSession(server, { enabled = true, conversation = annaThread } = {}) {
    const session = {
        enabled,
        conversation,
        notices: [],
        storage: createMemoryStorage(),
        state: {
            loggedUser: { uid: 'u1', archivedProjectIds: [], templateProjectIds: [] },
            loggedUserProjects: projects,
            followedFeedsAmount: 0,
            followedFeedsData: {},
            projectChatNotifications: {},
        },
    }
    session.deps = {
        history: createAnnaActivityHistory(() => session.storage),
        sync: createAnnaActivitySync(server.db),
    }
    session.container = document.createElement('div')
    session.root = createRoot(session.container)
    session.render = () => act(() => session.root.render(<Probe session={session} />))
    return session
}

function Probe({ session }) {
    mockCurrentState = session.state
    session.notices = useAnnaActivityNotices(
        session.state.loggedUser.uid,
        session.conversation,
        session.enabled,
        session.deps
    )
    return null
}

// What the screenshot showed: an assistant/VM "needs your input" message, a task linked to a goal,
// and a comment on a task, from three projects.
const vmInput = { project: 'alldone', chat: 'glowTask', commentId: 'vmInputNeeded', date: 2000 }
const goalLink = {
    id: 'linkedGoal',
    objectId: 'legalReview',
    objectTypes: 'tasks',
    lastChangeDate: 2100,
    entryText: 'linked the task to a goal',
}
const comment = { project: 'alldone', chat: 'usCleanup', commentId: 'storageRewriteDone', date: 2400 }

const chatState = messages => {
    const result = {}
    messages.forEach(({ project, chat, commentId, date }) => {
        result[project] = result[project] || { totalFollowed: 0, totalUnfollowed: 0 }
        result[project].totalFollowed++
        result[project][chat] = result[project][chat] || { totalFollowed: 0, followedNotifications: [] }
        result[project][chat].totalFollowed++
        result[project][chat].followedNotifications.push({ commentId, date })
    })
    return result
}
// The unread badges as one session's listeners deliver them.
const setUnread = (session, { feeds = [], chats = [] }) => {
    session.state = {
        ...session.state,
        followedFeedsAmount: feeds.length,
        followedFeedsData: feeds.length ? { juno: feeds } : {},
        projectChatNotifications: chatState(chats),
    }
    session.render()
}
const placement = session =>
    session.notices
        .map(({ id, projectId, chatId, created, sourceProjectId }) => ({
            id,
            projectId,
            chatId,
            created,
            sourceProjectId,
        }))
        .sort((a, b) => a.id.localeCompare(b.id))
const advance = ms => act(() => jest.advanceTimersByTime(ms))

let now, sessions
beforeEach(() => {
    jest.useFakeTimers({ now: 1000 })
    global.IS_REACT_ACT_ENVIRONMENT = true
    now = jest.spyOn(Date, 'now').mockReturnValue(1000)
    sessions = []
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
    sessions.forEach(session => act(() => session.root.unmount()))
    now.mockRestore()
    console.warn.mockRestore()
    jest.useRealTimers()
})
const open = (server, options) => {
    const session = createSession(server, options)
    sessions.push(session)
    session.render()
    advance(LATENCY) // the shared timeline's first (empty) snapshot
    return session
}

it('shows the cards recorded on one computer on the other, which was elsewhere in the app (the report)', () => {
    const server = createFakeFirestore()
    const desk = open(server)
    const laptop = open(server, { enabled: false }) // "ich war woanders in der App"
    now.mockReturnValue(2500)
    const unread = { feeds: [goalLink], chats: [vmInput, comment] }
    setUnread(desk, unread)
    setUnread(laptop, unread)
    advance(300) // chat arrivals settle
    expect(desk.notices).toHaveLength(3)

    advance(LATENCY) // Firestore delivers the desk's writes
    expect(laptop.notices).toHaveLength(3)
    expect(placement(laptop)).toEqual(placement(desk))
    expect(placement(desk).map(notice => notice.chatId)).toEqual([annaThread.id, annaThread.id, annaThread.id])
    // Filed at the items' own times, so both timelines interleave them with messages alike.
    expect(placement(desk).map(notice => notice.created)).toEqual([2000, 2400, 2100])

    // Back in Assistant Mode, the laptop neither duplicates nor re-files them.
    const writesBefore = server.writes.length
    laptop.enabled = true
    laptop.render()
    advance(1000)
    expect(placement(laptop)).toEqual(placement(desk))
    expect(server.writes).toHaveLength(writesBefore)
    expect(new Set(laptop.notices.map(notice => notice.id)).size).toBe(3)
    // And the laptop's own browser keeps them across a reload.
    expect(laptop.deps.history.read('u1')).toHaveLength(3)
})

it('converges on one placement when both computers record the same arrival in different threads', () => {
    const server = createFakeFirestore()
    const desk = open(server, { conversation: annaThread })
    const laptop = open(server, { conversation: ctoThread })
    now.mockReturnValue(2500)
    setUnread(desk, { feeds: [goalLink] })
    setUnread(laptop, { feeds: [goalLink] })
    // Both filed it before either heard of the other's copy.
    expect(desk.notices[0].chatId).toBe(annaThread.id)
    expect(laptop.notices[0].chatId).toBe(ctoThread.id)
    advance(LATENCY)
    expect(placement(laptop)).toEqual(placement(desk))
    expect(desk.notices).toHaveLength(1)
    // Each browser's saved copy follows, so a reload shows the same.
    expect(desk.deps.history.read('u1').map(notice => notice.chatId)).toEqual(
        laptop.deps.history.read('u1').map(notice => notice.chatId)
    )
})

it('still shows a card on the second computer when the first already read the item', () => {
    const server = createFakeFirestore()
    const desk = open(server)
    const laptop = open(server)
    now.mockReturnValue(2500)
    setUnread(desk, { chats: [vmInput] })
    setUnread(laptop, { chats: [vmInput] })
    advance(100)
    // The laptop hears of the read on the desk before its own 300ms check.
    setUnread(laptop, {})
    advance(200)
    expect(desk.notices).toHaveLength(1)
    expect(laptop.notices).toHaveLength(0) // before the fix this stayed so
    advance(LATENCY)
    expect(placement(laptop)).toEqual(placement(desk))
    // Grey there: the badge that drives the unread edge is cleared, the card stays.
    setUnread(desk, {})
    expect(desk.notices).toHaveLength(1)
})

it('catches a computer opened later up with the cards of the account', () => {
    const server = createFakeFirestore()
    const desk = open(server)
    now.mockReturnValue(2500)
    setUnread(desk, { feeds: [goalLink], chats: [comment] })
    advance(300 + LATENCY)
    const later = open(server) // reload, or a computer opened afterwards
    expect(placement(later)).toEqual(placement(desk))
    expect(later.notices).toHaveLength(2)
})

it('keeps cards of a project the account is no longer a member of hidden', () => {
    const server = createFakeFirestore()
    const desk = open(server)
    const laptop = open(server, { enabled: false })
    laptop.state = { ...laptop.state, loggedUserProjects: projects.filter(project => project.id !== 'juno') }
    laptop.render()
    now.mockReturnValue(2500)
    setUnread(desk, { feeds: [goalLink], chats: [comment] })
    advance(300 + LATENCY)
    expect(desk.notices.map(notice => notice.sourceProjectId).sort()).toEqual(['alldone', 'juno'])
    expect(laptop.notices.map(notice => notice.sourceProjectId)).toEqual(['alldone'])
})

it('writes only the arrival to the owner’s private timeline, never the loaded content', () => {
    const server = createFakeFirestore()
    const desk = open(server)
    now.mockReturnValue(2500)
    setUnread(desk, { feeds: [goalLink] })
    expect(server.writes).toHaveLength(1)
    const [{ path, id, data }] = server.writes
    expect(path).toBe(getAnnaActivityCollectionPath('u1'))
    expect(decodeURIComponent(id)).toBe('feed/juno/tasks/legalReview/linkedGoal')
    expect(Object.keys(data).sort()).toEqual(
        [
            'chatId',
            'created',
            'entryText',
            'expireAt',
            'id',
            'kind',
            'path',
            'projectId',
            'projectName',
            'sourceProjectId',
        ].sort()
    )
})

it('files older unread messages once for the account, also on a computer opened later (AT-3442)', () => {
    const server = createFakeFirestore()
    const unread = { chats: [{ ...vmInput, date: 500 }] }
    const withDefault = session => {
        session.state.loggedUser.defaultProjectId = 'home'
        setUnread(session, unread)
        advance(LATENCY) // the shared timeline answers, then the messages settle
        advance(300)
    }
    const desk = createSession(server)
    sessions.push(desk)
    withDefault(desk)
    expect(placement(desk)).toEqual([
        expect.objectContaining({ id: 'chat/alldone/glowTask/vmInputNeeded', chatId: annaThread.id, created: 500 }),
    ])
    advance(LATENCY)
    // The next day on another computer: the unread message keeps the thread it was filed in.
    const later = createSession(server, { conversation: { projectId: 'home', id: 'AnnaChat20261209u1' } })
    sessions.push(later)
    withDefault(later)
    expect(placement(later)).toEqual(placement(desk))
    expect(server.writes).toHaveLength(1)
})
