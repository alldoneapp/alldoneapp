import {
    getAnnaArtifactPopupTarget,
    getAnnaChatPopupTarget,
    getAnnaReplyPath,
    opensInTaskChatPopup,
    parseTaskChatPath,
    parseTopicChatPath,
} from './annaReplyTarget'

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

    // AT-3252: every activity card about a chat topic (e.g. the Daily Briefing) opens its popup too.
    describe('getAnnaChatPopupTarget (AT-3252)', () => {
        const BRIEFING = '/projects/p1/chats/DailyBriefing_u1_2026-12-10/chat'
        const topic = { projectId: 'p1', objectType: 'topics', objectId: 'DailyBriefing_u1_2026-12-10' }

        it('parses a chat object path', () => {
            expect(parseTopicChatPath(BRIEFING)).toEqual(topic)
            expect(parseTopicChatPath('/projects/p1/chats/c1')).toBeNull()
            expect(parseTopicChatPath('/projects/p1/tasks/t1/chat')).toBeNull()
            expect(parseTopicChatPath(null)).toBeNull()
        })

        it('opens a topic card in the popup when the read or the card says it is a topic', () => {
            expect(getAnnaChatPopupTarget(BRIEFING, { activityCard: true, objectType: 'topics' })).toEqual(topic)
            expect(getAnnaChatPopupTarget(BRIEFING, { activityCard: true, cardType: 'topics' })).toEqual(topic)
            // The read wins over what the card showed before it was enriched.
            expect(
                getAnnaChatPopupTarget(BRIEFING, { activityCard: true, objectType: 'topics', cardType: 'chat' })
            ).toEqual(topic)
        })

        it('keeps navigating for an unknown thread, a link in a message, or other objects', () => {
            expect(getAnnaChatPopupTarget(BRIEFING, { activityCard: true })).toBeNull()
            expect(getAnnaChatPopupTarget(BRIEFING, { activityCard: true, cardType: 'chat' })).toBeNull()
            expect(getAnnaChatPopupTarget(BRIEFING, { objectType: 'topics' })).toBeNull()
            expect(getAnnaChatPopupTarget(BRIEFING, { replyPath: BRIEFING, objectType: 'topics' })).toBeNull()
            expect(getAnnaChatPopupTarget('/projects/p1/goals/g1/chat', { activityCard: true })).toBeNull()
            expect(getAnnaChatPopupTarget('/projects/p1/notes/n1/editor', { activityCard: true })).toBeNull()
            expect(
                getAnnaChatPopupTarget('/projects/p1/tasks/t1/properties', { activityCard: true, cardType: 'tasks' })
            ).toBeNull()
        })

        it('keeps the AT-3244 task chat targets', () => {
            const chat = '/projects/p1/tasks/t1/chat'
            expect(getAnnaChatPopupTarget(chat, { activityCard: true })).toEqual({
                projectId: 'p1',
                objectType: 'tasks',
                objectId: 't1',
            })
            expect(getAnnaChatPopupTarget(chat, { replyPath: chat })).toEqual(parseTaskChatPath(chat))
            expect(getAnnaChatPopupTarget(chat, {})).toBeNull()
        })
    })

    // AT-3373: where the chat stands alone (a phone, AT-3426: also a wide window without Both), every card
    // about an artifact itself opens it in a popup over the chat.
    describe('getAnnaArtifactPopupTarget (AT-3373)', () => {
        const ARTIFACT = '/projects/p1/artifacts/-P9tArt_1'
        const card = { activityCard: true, overChat: true }

        it('opens the artifact of an activity card over the chat alone', () => {
            expect(getAnnaArtifactPopupTarget(ARTIFACT, card)).toEqual({ projectId: 'p1', artifactId: '-P9tArt_1' })
        })

        it('keeps navigating beside the chat, for links in messages and for everything else', () => {
            expect(getAnnaArtifactPopupTarget(ARTIFACT, { activityCard: true })).toBeNull()
            expect(getAnnaArtifactPopupTarget(ARTIFACT, { overChat: true })).toBeNull()
            expect(getAnnaArtifactPopupTarget(ARTIFACT)).toBeNull()
            expect(getAnnaArtifactPopupTarget(`${ARTIFACT}/chat`, card)).toBeNull()
            expect(getAnnaArtifactPopupTarget('/projects/p1/tasks/t1/properties', card)).toBeNull()
            expect(getAnnaArtifactPopupTarget(null, card)).toBeNull()
        })
    })
})
