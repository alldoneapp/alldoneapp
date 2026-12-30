import { FEED_TASK_MOVED_IN_WORKFLOW } from '../Feeds/Utils/FeedsConstants'
import {
    groupAnnaTimeline,
    getAnnaActivityBothTarget,
    getAnnaActivityTarget,
    getAnnaActivityType,
    ANNA_ACTIVITY_TYPES,
    isAnnaActivityInOwnChat,
} from './annaActivityGroups'

const feed = (feedId, created, objectId = 'task1', objectType = 'tasks') => ({
    notice: {
        id: `feed/p1/${objectType}/${objectId}/${feedId}`,
        kind: 'feed',
        created,
        path: '/projects/p1/user/u1/updates/followed',
    },
    created,
})
const chat = (chatId, commentId, created, objectType) => ({
    notice: {
        id: `chat/p1/${chatId}/${commentId}`,
        kind: 'chat',
        created,
        path: '/projects/p1/user/u1/chats/followed',
        ...(objectType ? { content: { objectType } } : {}),
    },
    created,
})
const message = created => ({ message: { id: `m${created}` }, created })
const shape = timeline => timeline.map(entry => (entry.notices ? entry.notices.map(n => n.id) : entry.message.id))

describe('groupAnnaTimeline (AT-2906)', () => {
    it('joins adjacent activity on one object, whether feed or chat', () => {
        expect(shape(groupAnnaTimeline([feed('a', 1), feed('b', 2), chat('task1', 'c', 3)]))).toEqual([
            ['feed/p1/tasks/task1/a', 'feed/p1/tasks/task1/b', 'chat/p1/task1/c'],
        ])
    })

    it('joins one object however far apart its arrivals are (AT-3424)', () => {
        const minutes = count => count * 60 * 1000
        const [card, ...rest] = groupAnnaTimeline([
            chat('task1', 'a', 0),
            chat('task1', 'b', minutes(14)),
            chat('task1', 'c', minutes(300)),
        ])
        expect(rest).toEqual([])
        expect(card.notices.map(notice => notice.id)).toEqual(['chat/p1/task1/a', 'chat/p1/task1/b', 'chat/p1/task1/c'])
        expect(card.created).toBe(minutes(300))
    })

    it('joins across cards of other objects, at the place of the newest arrival (AT-3424)', () => {
        const input = [chat('task1', 'a', 1), chat('task2', 'b', 2), feed('c', 3), chat('task3', 'd', 4)]
        expect(shape(groupAnnaTimeline(input))).toEqual([
            ['chat/p1/task2/b'],
            ['chat/p1/task1/a', 'feed/p1/tasks/task1/c'],
            ['chat/p1/task3/d'],
        ])
    })

    it('never joins across a message or another kind of notice', () => {
        const looking = { notice: { id: 'look', title: 'Tasks' }, created: 4 }
        const result = groupAnnaTimeline([feed('a', 1), message(2), feed('b', 3), looking, feed('c', 5)])
        expect(result.map(entry => entry.notices?.map(notice => notice.id) || 'other')).toEqual([
            ['feed/p1/tasks/task1/a'],
            'other',
            ['feed/p1/tasks/task1/b'],
            'other',
            ['feed/p1/tasks/task1/c'],
        ])
    })

    it('leaves non-activity notices alone', () => {
        const looking = { notice: { id: 'look', title: 'Tasks' }, created: 1 }
        expect(groupAnnaTimeline([looking])).toEqual([looking])
    })
})

describe('getAnnaActivityTarget (AT-2906)', () => {
    it('opens the object, or its chat when a message arrived', () => {
        expect(getAnnaActivityTarget([feed('a', 1).notice])).toBe('/projects/p1/tasks/task1/properties')
        expect(getAnnaActivityTarget([feed('a', 1).notice, chat('task1', 'c', 2, 'tasks').notice])).toBe(
            '/projects/p1/tasks/task1/chat'
        )
        expect(getAnnaActivityTarget([feed('a', 1, 'note1', 'notes').notice])).toBe('/projects/p1/notes/note1/editor')
    })

    it('opens the chat object of a topic, or of a thread whose type is not known yet (AT-2906)', () => {
        expect(getAnnaActivityTarget([chat('topic1', 'c', 1, 'topics').notice])).toBe('/projects/p1/chats/topic1/chat')
        // Saved before it was enriched: never the followed chats inbox, which is not the object
        // and crashed on a project whose members were still loading.
        expect(getAnnaActivityTarget([chat('x', 'c', 1).notice])).toBe('/projects/p1/chats/x/chat')
    })

    it('takes the type from any notice of the group when the last message has none', () => {
        expect(getAnnaActivityTarget([feed('a', 1).notice, chat('task1', 'c', 2).notice])).toBe(
            '/projects/p1/tasks/task1/chat'
        )
        expect(getAnnaActivityTarget([feed('a', 1, 'goal1', 'goals').notice, chat('goal1', 'c', 2).notice])).toBe(
            '/projects/p1/goals/goal1/chat'
        )
        expect(getAnnaActivityTarget([feed('a', 1, 'c1', 'contacts').notice])).toBe(
            '/projects/p1/contacts/c1/properties'
        )
    })

    it('opens the artifact itself for its updates, its chat for a message (AT-3066)', () => {
        // "Created artifact" used to land on the followed updates inbox.
        expect(getAnnaActivityTarget([feed('a', 1, 'art1', 'artifacts').notice])).toBe('/projects/p1/artifacts/art1')
        expect(getAnnaActivityTarget([chat('art1', 'c', 1, 'artifacts').notice])).toBe(
            '/projects/p1/artifacts/art1/chat'
        )
        expect(getAnnaActivityTarget([feed('a', 1, 'art1', 'artifacts').notice, chat('art1', 'c', 2).notice])).toBe(
            '/projects/p1/artifacts/art1/chat'
        )
    })

    it('keeps the updates inbox for objects the workspace cannot open', () => {
        expect(getAnnaActivityTarget([feed('a', 1, 'u2', 'users').notice])).toBe(
            '/projects/p1/user/u1/updates/followed'
        )
        // A known type without a workspace view (a user's or skill's chat) keeps its saved inbox.
        expect(getAnnaActivityTarget([chat('u2', 'c', 1, 'users').notice])).toBe('/projects/p1/user/u1/chats/followed')
    })

    it('never builds a path from a malformed id', () => {
        const bad = { id: 'chat/p1/bad id/c', kind: 'chat', created: 1, path: '/projects/p1/user/u1/chats/followed' }
        expect(getAnnaActivityTarget([bad])).toBe(bad.path)
    })
})

describe('getAnnaActivityType (AT-3087)', () => {
    const typeOf = (...entries) => getAnnaActivityType(entries.map(entry => entry.notice))

    it('names the object type of a feed notice, whatever its object', () => {
        expect(typeOf(feed('a', 1))).toMatchObject({ type: 'tasks', icon: 'check-square' })
        expect(typeOf(feed('a', 1, 'n1', 'notes'))).toMatchObject({ type: 'notes', icon: 'file-text' })
        expect(typeOf(feed('a', 1, 'g1', 'goals'))).toMatchObject({ type: 'goals', icon: 'target' })
        expect(typeOf(feed('a', 1, 'c1', 'contacts'))).toMatchObject({ type: 'contacts', icon: 'user' })
        expect(typeOf(feed('a', 1, 'a1', 'artifacts'))).toMatchObject({ type: 'artifacts', icon: 'layers' })
        expect(typeOf(feed('a', 1, 'x1', 'assistants'))).toMatchObject({ type: 'assistants', icon: 'cpu' })
    })

    it("takes a chat message's type once known, and calls it a chat before that", () => {
        expect(typeOf(chat('topic1', 'c', 1, 'topics'))).toMatchObject({ type: 'topics', icon: 'comments-thread' })
        expect(typeOf(chat('task1', 'c', 1, 'tasks'))).toMatchObject({ type: 'tasks' })
        expect(typeOf(chat('chat1', 'c', 1))).toMatchObject({ type: 'chat', icon: 'comments-thread' })
        // The type the source saved, before the row is enriched.
        expect(
            getAnnaActivityType([{ id: 'chat/p1/n1/c', kind: 'chat', source: { chatType: 'notes' } }])
        ).toMatchObject({ type: 'notes' })
    })

    it('takes the type from any notice of a group: a reply on a task is a task card', () => {
        expect(typeOf(feed('a', 1), chat('task1', 'c', 2))).toMatchObject({ type: 'tasks' })
    })

    it('falls back to a notification for custom objects and notices without an object', () => {
        expect(typeOf(feed('a', 1, 'x1', 'customs'))).toMatchObject({ type: 'update', icon: 'bell' })
        expect(getAnnaActivityType([{ id: 'odd', kind: 'feed' }])).toMatchObject({ type: 'update', icon: 'bell' })
    })

    it('never uses an icon of the action labels (check, message-circle) as a type', () => {
        Object.values(ANNA_ACTIVITY_TYPES).forEach(({ icon, label }) => {
            expect(['check', 'message-circle', 'check-check', 'double-check']).not.toContain(icon)
            expect(label).toMatch(/^Anna activity type /)
        })
    })

    it('has a label for every type in en, de and es', () => {
        ;['en', 'de', 'es'].forEach(language => {
            const translations = require(`../../i18n/translations/${language}.json`)
            Object.values(ANNA_ACTIVITY_TYPES).forEach(({ label }) => expect(translations[label]).toBeTruthy())
        })
    })
})

describe('isAnnaActivityInOwnChat (AT-3334)', () => {
    // A notice is filed in a thread (projectId/chatId) and is about a source chat (its id).
    const filed = (id, kind, projectId = 'p1', chatId = 'anna_u1') => ({ id, kind, projectId, chatId })

    it('matches a chat card about a message of the very chat it is filed in', () => {
        expect(isAnnaActivityInOwnChat(filed('chat/p1/anna_u1/reply1', 'chat'))).toBe(true)
    })

    it('keeps cards about another chat, another project or any object update', () => {
        expect(isAnnaActivityInOwnChat(filed('chat/p1/otherChat/reply1', 'chat'))).toBe(false)
        // The same chat id in another project is another chat.
        expect(isAnnaActivityInOwnChat(filed('chat/p2/anna_u1/reply1', 'chat'))).toBe(false)
        // Yesterday's Anna thread is another chat, even though it is the same assistant.
        expect(isAnnaActivityInOwnChat(filed('chat/p1/anna_u1_yesterday/reply1', 'chat'))).toBe(false)
        // A feed about an object whose id happens to equal the chat id is an independent activity.
        expect(isAnnaActivityInOwnChat(filed('feed/p1/topics/anna_u1/feed1', 'feed'))).toBe(false)
    })

    it('never matches on a malformed id or a notice without placement', () => {
        expect(isAnnaActivityInOwnChat(filed('chat/p1/anna_u1', 'chat'))).toBe(false)
        expect(isAnnaActivityInOwnChat(filed('chat/p1/anna_u1/reply1/extra', 'chat'))).toBe(false)
        expect(isAnnaActivityInOwnChat(filed('feed/p1/anna_u1/reply1', 'chat'))).toBe(false)
        expect(isAnnaActivityInOwnChat({ id: 'chat/p1/anna_u1/reply1', kind: 'chat' })).toBe(false)
        expect(isAnnaActivityInOwnChat(null)).toBe(false)
    })
})

// AT-3372: in Both, a "Workflow changed" card opens its task on the Chat tab.
describe('getAnnaActivityBothTarget (AT-3372)', () => {
    const withContent = (entry, content) => ({ ...entry.notice, content })
    const workflow = (id, created) =>
        withContent(feed(id, created), { actionKey: 'Anna activity workflow changed', entryText: '' })

    it('is the chat of the task for a workflow change, saved or live', () => {
        expect(getAnnaActivityBothTarget([workflow('a', 1)])).toBe('/projects/p1/tasks/task1/chat')
        const live = { ...feed('a', 1).notice, source: { type: FEED_TASK_MOVED_IN_WORKFLOW } }
        expect(getAnnaActivityBothTarget([live])).toBe('/projects/p1/tasks/task1/chat')
        // The card's own target, used outside Both, stays the task's properties.
        expect(getAnnaActivityTarget([workflow('a', 1)])).toBe('/projects/p1/tasks/task1/properties')
    })

    it('counts a workflow change anywhere in a grouped card', () => {
        expect(getAnnaActivityBothTarget([workflow('a', 1), feed('b', 2).notice])).toBe('/projects/p1/tasks/task1/chat')
    })

    it('leaves every other card alone', () => {
        expect(getAnnaActivityBothTarget([feed('a', 1).notice])).toBe('')
        // "created artifact" keeps opening the artifact (decided with the product owner).
        const artifact = withContent(feed('a', 1, 'art1', 'artifacts'), { entryText: 'created artifact' })
        expect(getAnnaActivityBothTarget([artifact])).toBe('')
        // With a message the card already targets the chat, in its popup (AT-3244).
        expect(getAnnaActivityBothTarget([workflow('a', 1), chat('task1', 'c', 2, 'tasks').notice])).toBe('')
    })
})
