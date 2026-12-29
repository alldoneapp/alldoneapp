'use strict'

const { getBaseUrl } = require('../Utils/HelperFunctionsCloud')
const { resolveNoticeLanguage } = require('../KnowledgeBase/knowledgeBaseCapNotice')
const { sendDevicePush } = require('./devicePush')
const { createReader, readRedItem } = require('./redPushItems')
const { QUEUE } = require('./redPushQueue')

// Turns the red items that wait in the queue into push notifications (PT-5882), once a minute.
// - Messages go out with the next run, one notification per chat.
// - Updates and e-mails are many: at most one notification for them every five minutes.

const STATE = 'pushDeliveryState'
const MAX_ENTRIES = 1000
const USERS_AT_ONCE = 20
// An open chat marks its new message as read within seconds; that needs no push.
const SETTLE_MS = 10 * 1000
const UPDATES_INTERVAL_MS = 5 * 60 * 1000
const MAX_SINGLE_CHATS = 3
const MAX_LINES = 3

const TEXTS = {
    en: {
        newMessage: 'New message',
        changed: 'made a change',
        update: 'Update',
        messages: count => `${count} new messages`,
        updates: count => `${count} new updates`,
        more: count => `and ${count} more`,
    },
    de: {
        newMessage: 'Neue Nachricht',
        changed: 'hat etwas geändert',
        update: 'Update',
        messages: count => `${count} neue Nachrichten`,
        updates: count => `${count} neue Updates`,
        more: count => `und ${count} weitere`,
    },
    es: {
        newMessage: 'Mensaje nuevo',
        changed: 'ha hecho un cambio',
        update: 'Novedad',
        messages: count => `${count} mensajes nuevos`,
        updates: count => `${count} novedades`,
        more: count => `y ${count} más`,
    },
}

function groupBy(items, getKey) {
    const groups = new Map()
    items.forEach(item => {
        const key = getKey(item)
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(item)
    })
    return [...groups.values()]
}

const toLine = ({ list, author, text }, texts) =>
    list === 'chats'
        ? [author, text || texts.newMessage].filter(Boolean).join(': ')
        : [author, text || texts.changed].filter(Boolean).join(' ')

// The project comes first, then what it is about.
const toHeading = (projectName, subject) =>
    projectName ? { title: projectName, subtitle: subject } : { title: subject }

/** One chat or object: its latest lines, oldest first. */
function buildObjectPush(items, texts) {
    const last = items[items.length - 1]
    const lines = items.slice(-MAX_LINES).map(item => toLine(item, texts))
    if (items.length > MAX_LINES) lines.unshift(texts[last.list === 'chats' ? 'messages' : 'updates'](items.length))
    return {
        ...toHeading(last.projectName, last.objectName || texts.update),
        body: lines.join('\n'),
        link: `${getBaseUrl()}${last.path}`,
        threadId: last.key,
    }
}

function buildSummaryPush(items, texts) {
    const onlyChats = items.every(({ list }) => list === 'chats')
    const names = [...new Set(items.map(({ objectName }) => objectName).filter(Boolean))]
    const lines = names.slice(0, MAX_LINES)
    if (names.length > MAX_LINES) lines.push(texts.more(names.length - MAX_LINES))
    const projectNames = new Set(items.map(({ projectName }) => projectName))
    return {
        ...toHeading(
            projectNames.size === 1 ? items[0].projectName : '',
            texts[onlyChats ? 'messages' : 'updates'](items.length)
        ),
        body: lines.join('\n'),
        link: `${getBaseUrl()}${onlyChats ? '/projects/chats/followed' : '/updates/followed'}`,
        threadId: onlyChats ? 'chats' : 'updates',
    }
}

function buildPushes(items, maxSingle, texts) {
    const groups = groupBy(items, ({ key }) => key)
    if (groups.length > maxSingle) return [buildSummaryPush(items, texts)]
    return groups.map(group => buildObjectPush(group, texts))
}

/** Takes an entry out of the queue; false when another run already has. */
const claim = ref =>
    ref.delete({ exists: true }).then(
        () => true,
        () => false
    )

async function deliverToUser(db, read, userId, docs, now, send) {
    const user = await read(`users/${userId}`)
    const entries = await Promise.all(
        docs.map(async doc => ({
            ref: doc.ref,
            item: user?.pushNotificationsStatus ? await readRedItem(read, { ...user, uid: userId }, doc.data()) : null,
        }))
    )
    const messages = entries.filter(({ item }) => item?.isMessage)
    // The notification about a new message in a chat opens the same object as its update.
    const announced = new Set(messages.map(({ item }) => item.key))
    const updates = entries.filter(({ item }) => item && !item.isMessage && !announced.has(item.key))

    const stateRef = db.doc(`${STATE}/${userId}`)
    const updatesSentAt = updates.length ? (await stateRef.get()).data()?.updatesSentAt || 0 : 0
    const updatesDue = now - updatesSentAt >= UPDATES_INTERVAL_MS

    const waiting = new Set(updatesDue ? [] : updates)
    const claimed = new Set()
    await Promise.all(
        entries
            .filter(entry => !waiting.has(entry))
            .map(async entry => {
                if (await claim(entry.ref)) claimed.add(entry)
            })
    )
    const itemsOf = list => list.filter(entry => claimed.has(entry)).map(({ item }) => item)

    const texts = TEXTS[resolveNoticeLanguage(user?.language)]
    const dueUpdates = itemsOf(updates)
    if (dueUpdates.length) await stateRef.set({ updatesSentAt: now })
    const pushes = [...buildPushes(itemsOf(messages), MAX_SINGLE_CHATS, texts), ...buildPushes(dueUpdates, 1, texts)]
    for (const push of pushes) await send({ ...user, uid: userId }, push, db)
}

async function deliverRedPushes(db, { now = Date.now(), send = sendDevicePush } = {}) {
    const snapshot = await db.collection(QUEUE).orderBy('createdAt', 'asc').limit(MAX_ENTRIES).get()
    const settled = snapshot.docs.filter(doc => now - doc.data().createdAt >= SETTLE_MS)
    const users = groupBy(settled, doc => doc.data().userId)
    const read = createReader(db)
    for (let start = 0; start < users.length; start += USERS_AT_ONCE) {
        await Promise.all(
            users.slice(start, start + USERS_AT_ONCE).map(docs => {
                const { userId } = docs[0].data()
                return deliverToUser(db, read, userId, docs, now, send).catch(error =>
                    console.error('redPush: delivery failed', { userId, error: error.message })
                )
            })
        )
    }
}

const deletePushDeliveryState = (db, userId) => db.doc(`${STATE}/${userId}`).delete()

module.exports = { deliverRedPushes, deletePushDeliveryState }
