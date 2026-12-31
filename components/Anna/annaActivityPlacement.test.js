import { getAnnaActivitySourceChat, placeAnnaActivity } from './annaActivityPlacement'

const TODAY = 'AnnaChat20261231u1'
const YESTERDAY = 'AnnaChat20261230u1'
const filed = (id, projectId, chatId) => ({ id, kind: id.split('/')[0], projectId, chatId })
const place = ({ project = 'home', days = [YESTERDAY, TODAY], ...options }) =>
    Object.fromEntries(
        [
            ...placeAnnaActivity({
                threads: days.map(chatId => ({ projectId: project, chatId })),
                conversation: { projectId: project, id: TODAY },
                defaultProjectId: 'home',
                ...options,
            }),
        ].map(([key, notices]) => [key, notices.map(notice => notice.id)])
    )
const message = 'chat/juno/thread1/m1'

describe('placeAnnaActivity (AT-3442)', () => {
    it('shows a card filed in another project’s chat in the default project’s chat of that day', () => {
        const notices = [
            filed(message, 'juno', TODAY),
            filed('feed/juno/tasks/t1/f1', 'juno', YESTERDAY),
            filed('chat/home/thread2/m2', 'home', TODAY),
        ]
        expect(place({ notices })).toEqual({
            [`home/${YESTERDAY}`]: ['feed/juno/tasks/t1/f1'],
            [`home/${TODAY}`]: [message, 'chat/home/thread2/m2'],
        })
    })

    it('shows only the cards filed in it in any other project’s chat', () => {
        const notices = [filed(message, 'home', TODAY), filed('chat/home/thread2/m2', 'juno', TODAY)]
        const unreadIds = new Set([message])
        expect(place({ project: 'juno', days: [TODAY], notices, unreadIds })).toEqual({
            [`juno/${TODAY}`]: ['chat/home/thread2/m2'],
        })
    })

    it('carries an unread message of a day that is not on screen into today, and keeps it once read', () => {
        const old = filed(message, 'home', 'AnnaChat20261201u1')
        const update = filed('feed/juno/tasks/t1/f1', 'home', 'AnnaChat20261201u1')
        const notices = [old, update]
        const carried = new Set()
        expect(place({ notices, carried })[`home/${TODAY}`]).toEqual([])
        const unreadIds = new Set([old.id, update.id])
        expect(place({ notices, carried, unreadIds })[`home/${TODAY}`]).toEqual([message])
        expect(place({ notices, carried })[`home/${TODAY}`]).toEqual([message])
        // Its own day is loaded: it stands there.
        const days = ['AnnaChat20261201u1', TODAY]
        expect(place({ notices, carried, days })).toEqual({
            'home/AnnaChat20261201u1': [old.id, update.id],
            [`home/${TODAY}`]: [],
        })
    })

    it('never repeats a message of a chat that is on screen (AT-3334)', () => {
        const own = filed(`chat/home/${TODAY}/reply`, 'home', TODAY)
        const yesterday = filed(`chat/home/${YESTERDAY}/reply`, 'home', TODAY)
        // The same chat id in another project is another chat.
        const other = filed(`chat/juno/${TODAY}/reply`, 'juno', TODAY)
        // A feed about an object whose id happens to equal the chat id is an independent activity.
        const feed = filed(`feed/home/topics/${TODAY}/f1`, 'home', TODAY)
        expect(place({ notices: [own, yesterday, other, feed] })[`home/${TODAY}`]).toEqual([other.id, feed.id])
        expect(place({ project: 'juno', days: [TODAY], notices: [other] })[`juno/${TODAY}`]).toEqual([])
    })

    it('reads the source chat only from a well-formed message card', () => {
        expect(getAnnaActivitySourceChat(filed(message))).toBe('juno/thread1')
        expect(getAnnaActivitySourceChat(filed('chat/juno/thread1'))).toBeNull()
        expect(getAnnaActivitySourceChat(filed('chat/juno/thread1/m1/extra'))).toBeNull()
        expect(getAnnaActivitySourceChat({ id: 'feed/juno/thread1/m1', kind: 'chat' })).toBeNull()
        expect(getAnnaActivitySourceChat(null)).toBeNull()
    })
})
