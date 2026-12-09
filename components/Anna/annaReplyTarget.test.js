import { getAnnaReplyPath, opensInTaskChatPopup, parseTaskChatPath } from './annaReplyTarget'

// AT-3244: which Anna clicks open a task's comment popup instead of its detail view.
describe('annaReplyTarget', () => {
    it('recognises a task chat path only', () => {
        expect(parseTaskChatPath('/projects/p1/tasks/t1/chat')).toEqual({
            projectId: 'p1',
            objectType: 'tasks',
            objectId: 't1',
        })
        expect(parseTaskChatPath('/projects/p1/tasks/t1/properties')).toBeNull()
        expect(parseTaskChatPath('/projects/p1/goals/g1/chat')).toBeNull()
        expect(parseTaskChatPath('/projects/p1/chats/t1/chat')).toBeNull()
        expect(parseTaskChatPath(undefined)).toBeNull()
    })

    it('reads the structured reply target of a message, never its text', () => {
        expect(
            getAnnaReplyPath({
                commentText: 'Antworte im Task-Chat: https://my.alldone.app/projects/p1/tasks/t1/chat',
                replyTarget: { projectId: 'p1', objectType: 'tasks', objectId: 't1', reason: 'vm_input' },
            })
        ).toBe('/projects/p1/tasks/t1/chat')
        // The same words without the marker (a notice from before AT-3244, or any other message).
        expect(
            getAnnaReplyPath({ commentText: 'Antworte im Task-Chat: https://my.alldone.app/projects/p1/tasks/t1/chat' })
        ).toBe('')
        expect(getAnnaReplyPath({ replyTarget: { projectId: 'p1', objectType: 'notes', objectId: 'n1' } })).toBe('')
        expect(getAnnaReplyPath({ replyTarget: { projectId: '../p', objectId: 't1' } })).toBe('')
        expect(getAnnaReplyPath(null)).toBe('')
    })

    it('opens the popup for task chat cards and for the reply target of a notice only', () => {
        const chat = '/projects/p1/tasks/t1/chat'
        expect(opensInTaskChatPopup(chat, { activityCard: true })).toBe(true)
        expect(opensInTaskChatPopup('/projects/p1/tasks/t1/properties', { activityCard: true })).toBe(false)
        expect(opensInTaskChatPopup('/projects/p1/notes/n1/editor', { activityCard: true })).toBe(false)
        expect(opensInTaskChatPopup(chat, { replyPath: chat })).toBe(true)
        expect(opensInTaskChatPopup(chat, { replyPath: '/projects/p1/tasks/t2/chat' })).toBe(false)
        expect(opensInTaskChatPopup(chat, {})).toBe(false)
        expect(opensInTaskChatPopup(chat)).toBe(false)
    })
})
