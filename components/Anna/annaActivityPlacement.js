// AT-3442 — in which section of the open chat an activity card stands.
//
// A card is filed in the thread that was open when its item arrived (`projectId`/`chatId`), which can be
// another project's daily thread: starting something in project B moves the conversation there. The default
// project's chat is where the user follows everything, so it shows those cards too:
//
// - a card filed on a day it has on screen stands in its own thread of that day (every project's daily
//   thread has the same id, `AnnaChat{YYYYMMDD}{uid}`), read or unread;
// - a message that is still unread stands in the current thread when its day is not on screen, so no unread
//   message is out of sight. Once shown there it stays (`carried`), also after it has been read.
//
// Every other project's chat shows only the cards filed in it. Nothing is filed anew: placement is
// derived, the shared timeline (annaActivitySync.js) keeps the original thread.
const threadKey = (projectId, chatId) => `${projectId}/${chatId}`
export const getAnnaThreadKey = thread => threadKey(thread.projectId, thread.chatId || thread.id)

// chat/{projectId}/{chatId}/{commentId}: the chat a message card is about, never its text or a time window.
export const getAnnaActivitySourceChat = notice => {
    if (notice?.kind !== 'chat') return null
    const parts = typeof notice.id === 'string' ? notice.id.split('/') : []
    return parts.length === 4 && parts[0] === 'chat' ? threadKey(parts[1], parts[2]) : null
}

/**
 * Map of thread key -> the notices to show in that section, in their given order. `carried` is a Set the
 * caller keeps for as long as the conversation is mounted; ids are added to it here.
 */
export function placeAnnaActivity({
    notices,
    threads,
    conversation,
    defaultProjectId,
    unreadIds = new Set(),
    carried = new Set(),
}) {
    const placed = new Map(threads.map(thread => [getAnnaThreadKey(thread), []]))
    const inDefaultProject = !!defaultProjectId && conversation.projectId === defaultProjectId
    const currentKey = threadKey(conversation.projectId, conversation.id)
    const sectionOf = notice => {
        const filed = threadKey(notice.projectId, notice.chatId)
        if (placed.has(filed)) return filed
        if (!inDefaultProject) return null
        const sameDay = threadKey(defaultProjectId, notice.chatId)
        if (placed.has(sameDay)) return sameDay
        if (notice.kind !== 'chat' || !placed.has(currentKey)) return null
        if (unreadIds.has(notice.id)) carried.add(notice.id)
        return carried.has(notice.id) ? currentKey : null
    }
    notices.forEach(notice => {
        // AT-3334: a thread on screen shows its messages itself; a card would repeat them. By identity
        // only, whether or not the message has loaded, so the card never flashes.
        const source = getAnnaActivitySourceChat(notice)
        if (source && placed.has(source)) return
        const section = sectionOf(notice)
        if (section) placed.get(section).push(notice)
    })
    return placed
}
