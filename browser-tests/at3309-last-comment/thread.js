// AT-3309 follow-up harness: one task chat held in the page, served the way Firestore serves it.
// Synthetic content only.
//
// `?unread=<n>`  the newest n messages are unread for the signed-in user (user-1)
// `?total=<n>`   thread length (default 12)
// `?delay=<ms>`  every NEW comment listener answers late: nothing at first, then a partial
//                snapshot from the cache (only the newest two, `fromCache: true`), then the whole
//                window from the server - the way a cold listener delivers a thread.
// `?readMs=<ms>` how long the read-clear takes to empty the unread state (default 300)
const now = Date.now()
const params = new URLSearchParams(window.location.search)
const TOTAL = params.has('total') ? Number(params.get('total')) : 12
const DELAY = params.has('delay') ? Number(params.get('delay')) : 0
const TEXT =
    'Die Abstände der Taskkarte folgen jetzt dem Raster, die Aktionen sind kompakter und auf schmalen ' +
    'Bildschirmen rutschen die Buttons unter den Titel. Außerdem habe ich die Beschriftungen gekürzt, ' +
    'die Symbole vereinheitlicht und die Kontraste im dunklen Modus geprüft. Offen ist nur noch der ' +
    'Test auf dem iPhone und das Review durch dich.'

export const UNREAD_COUNT = params.has('unread') ? Number(params.get('unread')) : 0

let messages = Array.from({ length: TOTAL }, (_, index) => {
    // Unread messages come from someone else (the signed-in user never has own messages unread).
    const creatorId = index >= TOTAL - UNREAD_COUNT || index % 2 === 1 ? 'cto' : 'user-1'
    return {
        id: `c${index + 1}`,
        creatorId,
        fromAssistant: creatorId === 'cto',
        commentText: `Nachricht ${index + 1}${index === 0 ? ' (älteste)' : ''}${
            index === TOTAL - 1 ? ' (neueste)' : ''
        }: ${TEXT}`,
        created: now - (TOTAL - index) * 10 * 60000,
        lastChangeDate: now - (TOTAL - index) * 10 * 60000,
    }
})

const listeners = new Set()
const newestFirst = () => [...messages].sort((a, b) => b.created - a.created)

export const getThread = () => messages
export const getLastReadId = () => messages[messages.length - UNREAD_COUNT - 1]?.id
export const getUnreadIds = () => messages.slice(messages.length - UNREAD_COUNT).map(message => message.id)
export const getNewest = () => messages[messages.length - 1]

/**
 * `watchComments` semantics: `orderBy('created', 'desc').limit(limit)`, newest first, with the
 * snapshot metadata. Every listener that opens records its limit in `window.__listeners`.
 */
export const listenComments = (limit, callback) => {
    const entry = { limit, delivered: false }
    window.__listeners = [...(window.__listeners || []), limit]
    let phase = DELAY ? 'empty' : 'server'
    const deliver = () => {
        if (phase === 'empty') return
        const window_ = newestFirst().slice(0, limit)
        if (phase === 'cache') callback(window_.slice(0, 2), { fromCache: true, hasPendingWrites: false })
        else callback(window_, { fromCache: false, hasPendingWrites: false })
        entry.delivered = true
    }
    const timers = []
    if (DELAY) {
        timers.push(
            setTimeout(() => {
                phase = 'cache'
                deliver()
            }, DELAY / 2)
        )
        timers.push(
            setTimeout(() => {
                phase = 'server'
                deliver()
            }, DELAY)
        )
    } else {
        // Firestore never answers synchronously inside onSnapshot.
        timers.push(setTimeout(deliver))
    }
    listeners.add(deliver)
    return () => {
        timers.forEach(clearTimeout)
        listeners.delete(deliver)
    }
}

const publish = () => listeners.forEach(deliver => deliver())

export const appendToThread = message => {
    const created = Date.now()
    messages = [...messages, { id: `n${messages.length + 1}`, created, lastChangeDate: created, ...message }]
    publish()
    return messages[messages.length - 1]
}

// A read message above the unread ones grows late (an image or a code block settling).
export const growMessage = (id, extra) => {
    messages = messages.map(message =>
        message.id === id ? { ...message, commentText: `${message.commentText} ${extra}` } : message
    )
    publish()
}
