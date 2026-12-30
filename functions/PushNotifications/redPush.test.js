jest.mock('firebase-admin', () => ({ firestore: jest.fn() }))
jest.mock('./devicePush', () => ({ sendDevicePush: jest.fn() }))
jest.mock('../Utils/HelperFunctionsCloud', () => ({ getBaseUrl: () => 'https://my.alldone.app' }))

const { createDb } = require('./testFirestore')
const { queueRedMessage, queueRedUpdates } = require('./redPushQueue')
const { deliverRedPushes } = require('./redPushDelivery')

const NOW = 1_800_000_000_000
const MINUTE = 60 * 1000
const PUBLIC = [0]

const user = data => ({ displayName: 'Karsten', pushNotificationsStatus: true, language: 'de', ...data })
const baseDocs = () => ({
    'users/u1': user(),
    'users/u2': user({ displayName: 'Dana', language: 'en' }),
    'projects/p1': { name: 'Produkt', userIds: ['u1', 'u2'] },
    'assistants/globalProject/items/anna': { displayName: 'Anna' },
})

let db
let send
beforeEach(() => {
    db = createDb(baseDocs())
    send = jest.fn(async () => {})
})

/** A comment that turned red for somebody, as its writers store it. */
async function addMessage(commentId, { chatId = 't1', userId = 'u1', comment, chat, date = NOW, ...rest } = {}) {
    const notification = { chatId, chatType: 'tasks', followed: true, date, ...rest }
    const { chatType } = notification
    db.store.set(`chatNotifications/p1/${userId}/${commentId}`, notification)
    db.store.set(`chatObjects/p1/chats/${chatId}`, { title: `Chat ${chatId}`, isPublicFor: PUBLIC, ...chat })
    db.store.set(`chatComments/p1/${chatType}/${chatId}/comments/${commentId}`, {
        commentText: `Text ${commentId}`,
        creatorId: 'u2',
        ...comment,
    })
    return queueRedMessage(db, { projectId: 'p1', userId, commentId }, undefined, notification, date)
}

/** An update that turned red for somebody. */
async function addUpdate(feedId, { objectId = 't1', userId = 'u1', feed, object, date = NOW } = {}) {
    const path = `feedsCount/p1/${userId}/followed`
    const before = db.store.get(path)
    const entry = {
        dateFormated: 'x',
        feed: { creatorId: 'u2', entryText: 'completed task', lastChangeDate: date, ...feed },
    }
    const tasks = before?.tasks || {}
    const after = { ...before, tasks: { ...tasks, [objectId]: { ...tasks[objectId], [feedId]: entry } } }
    db.store.set(path, after)
    db.store.set(`items/p1/tasks/${objectId}`, { name: `Task ${objectId}`, isPublicFor: PUBLIC, ...object })
    return queueRedUpdates(db, { projectId: 'p1', userId, tab: 'followed' }, before, after, date)
}

const deliver = (now = NOW + MINUTE) => deliverRedPushes(db, { now, send })
const sent = () => send.mock.calls.map(([, push]) => push)
const waiting = () => [...db.store.keys()].filter(key => key.startsWith('pendingPushes/'))

describe('what waits for a push', () => {
    it('is only what turned red', async () => {
        expect(await addMessage('c1')).toBe(1)
        expect(await addMessage('c2', { followed: false })).toBe(0)
        const notification = db.store.get('chatNotifications/p1/u1/c1')
        const params = { projectId: 'p1', userId: 'u1', commentId: 'c1' }
        expect(await queueRedMessage(db, params, notification, notification, NOW)).toBe(0)
        expect(await queueRedMessage(db, params, notification, undefined, NOW)).toBe(0)
    })

    it('includes the next question of a VM in the same comment', async () => {
        const params = { projectId: 'p1', userId: 'u1', commentId: 'c1' }
        const question = id => ({ followed: true, date: NOW, vmInteractionRequestId: id })
        expect(await queueRedMessage(db, params, question('q1'), question('q2'), NOW)).toBe(1)
    })

    it('includes each new update once, and none of the grey tab', async () => {
        expect(await addUpdate('f1')).toBe(1)
        expect(await addUpdate('f2')).toBe(1)
        const after = db.store.get('feedsCount/p1/u1/followed')
        expect(await queueRedUpdates(db, { projectId: 'p1', userId: 'u1', tab: 'all' }, undefined, after, NOW)).toBe(0)
    })

    it('leaves out old entries that a counter was rewritten with, and the update of a reminder', async () => {
        const params = { projectId: 'p1', userId: 'u1', tab: 'followed' }
        const counter = feed => ({ tasks: { t1: { f1: { feed } } } })
        const old = counter({ lastChangeDate: NOW - 60 * MINUTE })
        const reminder = counter({ lastChangeDate: NOW, entryText: 'alert time reached' })
        expect(await queueRedUpdates(db, params, undefined, old, NOW)).toBe(0)
        expect(await queueRedUpdates(db, params, undefined, reminder, NOW)).toBe(0)
    })

    it('is nothing for workstreams and for people without push', async () => {
        db.store.set('users/u1', user({ pushNotificationsStatus: false }))
        expect(await addMessage('c1')).toBe(0)
        expect(await addMessage('c2', { userId: 'ws@default' })).toBe(0)
    })
})

describe('messages', () => {
    it('are sent once, with who wrote what where', async () => {
        await addMessage('c1', { comment: { commentText: '**Fertig**, siehe [Link](https://x.y)' } })
        await deliver()
        await deliver(NOW + 2 * MINUTE)
        expect(sent()).toEqual([
            {
                title: 'Produkt',
                subtitle: 'Chat t1',
                body: 'Dana: Fertig, siehe Link',
                link: 'https://my.alldone.app/projects/p1/tasks/t1/chat',
                threadId: 'p1/t1',
            },
        ])
        expect(waiting()).toEqual([])
    })

    it('show links, mentions, hashtags, files and Markdown as words', async () => {
        db.store.set('items/p1/tasks/t9', { extendedName: 'Angebot schreiben', isPrivate: false })
        const link = 'https://my.alldone.app/projects/p1/tasks/t9/properties'
        const file = 'EbDsQTD14ahtSR5https://x.y/fEbDsQTD14ahtSR5plan.pdfEbDsQTD14ahtSR5false'
        const commentText = `## Ergebnis\n- ${link}\n- (@KarstenM2mVOSjAVPPKweLWysk#u1) #neu#0070E0\n${file} https://www.example.com/a?b=1`
        await addMessage('c1', { comment: { commentText }, chat: { title: `Zu ${link}` } })
        await deliver()
        expect(sent()[0]).toMatchObject({
            subtitle: 'Zu Angebot schreiben',
            body: 'Dana: Ergebnis • Angebot schreiben • (@Karsten Wysk) #neu plan.pdf example.com…',
        })
    })

    it('never name what a link hides from the recipient', async () => {
        db.store.set('items/p1/tasks/t8', { name: 'Geheim 1', isPrivate: true, userId: 'u2', isPublicFor: ['u2'] })
        db.store.set('projects/p2', { name: 'Fremd', userIds: ['u2'] })
        db.store.set('items/p2/tasks/t9', { name: 'Geheim 2', isPublicFor: PUBLIC })
        const commentText = ['p1/tasks/t8', 'p2/tasks/t9'].map(id => `https://my.alldone.app/projects/${id}`).join(' ')
        await addMessage('c1', { comment: { commentText } })
        await deliver()
        expect(sent()[0].body).toBe('Dana: my.alldone.app… my.alldone.app…')
    })

    it('name the assistant and open a topic as a chat', async () => {
        await addMessage('c1', { chatType: 'topics', comment: { creatorId: 'anna', fromAssistant: true } })
        await deliver()
        expect(sent()[0]).toMatchObject({
            body: 'Anna: Text c1',
            link: 'https://my.alldone.app/projects/p1/chats/t1/chat',
        })
    })

    it('wait a moment, so an open chat can mark them as read first', async () => {
        await addMessage('c1')
        await deliver(NOW + 2000)
        expect(send).not.toHaveBeenCalled()
        expect(waiting()).toHaveLength(1)
        db.store.delete('chatNotifications/p1/u1/c1')
        await deliver()
        expect(send).not.toHaveBeenCalled()
        expect(waiting()).toEqual([])
    })

    it('of one chat share a notification, those of many chats a summary', async () => {
        for (const id of ['c1', 'c2', 'c3', 'c4']) await addMessage(id)
        await deliver()
        expect(sent().map(({ body }) => body)).toEqual([
            '4 neue Nachrichten\nDana: Text c2\nDana: Text c3\nDana: Text c4',
        ])
        send.mockClear()
        for (const id of ['1', '2', '3', '4']) await addMessage(`d${id}`, { chatId: `t${id}` })
        await deliver()
        expect(sent()).toEqual([
            {
                title: 'Produkt',
                subtitle: '4 neue Nachrichten',
                body: 'Chat t1\nChat t2\nChat t3\nund 1 weitere',
                link: 'https://my.alldone.app/projects/chats/followed',
                threadId: 'chats',
            },
        ])
    })

    it('of several projects share a summary without a project', async () => {
        for (const id of ['1', '2', '3', '4']) await addMessage(`c${id}`, { chatId: `t${id}` })
        for (const [path, data] of [...db.store]) {
            const isLast = path.includes('p1') && /[ct]4/.test(path) && !path.startsWith('pendingPushes')
            if (isLast) db.store.set(path.replace('p1', 'p2'), data)
        }
        db.store.set('projects/p2', { name: 'Vertrieb', userIds: ['u1'] })
        db.store.set('pendingPushes/chat_p1_u1_c4', { ...db.store.get('pendingPushes/chat_p1_u1_c4'), projectId: 'p2' })
        await deliver()
        expect(sent()).toHaveLength(1)
        expect(sent()[0]).toMatchObject({ title: '4 neue Nachrichten' })
        expect(sent()[0]).not.toHaveProperty('subtitle')
    })

    it.each([
        ['the chat is not visible to them', () => addMessage('c1', { chat: { isPublicFor: ['u2'] } })],
        [
            'they left the project',
            async () => {
                await addMessage('c1')
                db.store.set('projects/p1', { name: 'Produkt', userIds: ['u2'] })
            },
        ],
        [
            'the project is archived for them',
            async () => {
                await addMessage('c1')
                db.store.set('users/u1', user({ archivedProjectIds: ['p1'] }))
            },
        ],
        [
            'they switched push off',
            async () => {
                await addMessage('c1')
                db.store.set('users/u1', user({ pushNotificationsStatus: false }))
            },
        ],
        [
            'the comment was deleted',
            async () => {
                await addMessage('c1')
                db.store.delete('chatComments/p1/tasks/t1/comments/c1')
            },
        ],
    ])('are not sent when %s', async (_name, prepare) => {
        await prepare()
        await deliver()
        expect(send).not.toHaveBeenCalled()
        expect(waiting()).toEqual([])
    })

    it('are sent by one of two runs at the same time', async () => {
        await addMessage('c1')
        await Promise.all([deliver(), deliver()])
        expect(send).toHaveBeenCalledTimes(1)
    })

    it('still reach the others when sending to one person fails', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {})
        await addMessage('c1')
        await addMessage('c2', { userId: 'u2', comment: { creatorId: 'u1' } })
        send.mockImplementation(async ({ uid }) => {
            if (uid === 'u1') throw new Error('broken')
        })
        await deliver()
        expect(send.mock.calls.map(([{ uid }]) => uid).sort()).toEqual(['u1', 'u2'])
        console.error.mockRestore()
    })
})

describe('updates', () => {
    it('come with the next run, then at most every five minutes together', async () => {
        await addUpdate('f1')
        await deliver()
        expect(sent()).toEqual([
            {
                title: 'Produkt',
                subtitle: 'Task t1',
                body: 'Dana completed task',
                link: 'https://my.alldone.app/projects/p1/tasks/t1/properties',
                threadId: 'p1/t1',
            },
        ])
        send.mockClear()
        await addUpdate('f2', { objectId: 't2', date: NOW + MINUTE })
        await addUpdate('f3', { objectId: 't3', date: NOW + 2 * MINUTE })
        await deliver(NOW + 3 * MINUTE)
        expect(send).not.toHaveBeenCalled()
        expect(waiting()).toHaveLength(2)
        await deliver(NOW + 6 * MINUTE)
        expect(sent()).toEqual([
            {
                title: 'Produkt',
                subtitle: '2 neue Updates',
                body: 'Task t2\nTask t3',
                link: 'https://my.alldone.app/updates/followed',
                threadId: 'updates',
            },
        ])
    })

    it('that were read while they waited are not sent', async () => {
        await addUpdate('f1')
        db.store.delete('feedsCount/p1/u1/followed')
        await deliver()
        expect(send).not.toHaveBeenCalled()
        expect(waiting()).toEqual([])
    })

    it('about an object that is private to others are not sent', async () => {
        await addUpdate('f1', { object: { isPublicFor: ['u2'] } })
        await deliver()
        expect(send).not.toHaveBeenCalled()
    })

    it('go with the message about the same object', async () => {
        await addUpdate('f1')
        await addMessage('c1')
        await deliver()
        expect(sent().map(({ body }) => body)).toEqual(['Dana: Text c1'])
        expect(waiting()).toEqual([])
    })

    it('include e-mails, which name their sender', async () => {
        const mail = {
            chatType: 'topics',
            comment: { creatorId: 'anna', fromAssistant: true, gmailData: { fromName: 'Bank' } },
        }
        await addMessage('m1', mail)
        await deliver()
        expect(sent()[0].body).toBe('Bank: Text m1')
        await addMessage('m2', { ...mail, date: NOW + MINUTE })
        await deliver(NOW + 2 * MINUTE)
        expect(send).toHaveBeenCalledTimes(1)
        expect(waiting()).toHaveLength(1)
    })
})
