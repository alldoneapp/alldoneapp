// The harness task's chat, held in the page. Synthetic content only. `?unread=<n>` makes the newest n
// messages unread for the signed-in user (user-1); `?total=<n>` sets the thread length.
const now = Date.now()
const params = new URLSearchParams(window.location.search)
const TOTAL = params.has('total') ? Number(params.get('total')) : 12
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

export const getThread = () => messages
// The read message right above the first unread one: the popup loads it as context.
export const getLastReadId = () => messages[messages.length - UNREAD_COUNT - 1]?.id
export const getUnreadIds = () => messages.slice(messages.length - UNREAD_COUNT).map(message => message.id)
export const subscribeThread = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}
const publish = () => listeners.forEach(listener => listener(messages))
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
