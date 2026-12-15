// The harness task's chat, held in the page so a send can append to it. Synthetic content only.
const now = Date.now()
const LONG =
    'Ich habe die Taskkarten geprüft: Die Aktionen stehen jetzt kompakter, die Abstände folgen dem Raster, ' +
    'und auf schmalen Bildschirmen rutschen die Buttons unter den Titel.'
const SEED = [
    ['user-1', 'Erster Kommentar (ältester): Bitte die Aktionen der Taskkarte kompakter machen.'],
    ['cto', `Zweiter Kommentar: ${LONG}`],
    ['user-1', 'Dritter Kommentar: Sieht gut aus. Kannst du noch die Abstände prüfen?'],
    ['cto', `Vierter Kommentar: ${LONG}`],
    ['user-1', 'Fünfter Kommentar: Bitte auch auf dem iPhone testen.'],
    ['cto', `Sechster Kommentar: ${LONG}`],
    ['user-1', 'Siebter Kommentar (neuester): Danke, dann bitte den Review-Link schicken.'],
]

const params = new URLSearchParams(window.location.search)
const count = params.has('comments') ? Number(params.get('comments')) : SEED.length
let messages = SEED.slice(SEED.length - count).map(([creatorId, commentText], index, list) => ({
    ...(params.get('topic') === 'email' && index === list.length - 1
        ? { gmailData: { messageId: 'demo-1', connectionId: 'test-mail' } }
        : {}),
    id: `c${index + 1}`,
    creatorId,
    fromAssistant: creatorId === 'cto',
    commentText,
    created: now - (list.length - index) * 10 * 60000,
    lastChangeDate: now - (list.length - index) * 10 * 60000,
}))
const listeners = new Set()

export const getThread = () => messages
export const subscribeThread = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}
export const appendToThread = message => {
    messages = [...messages, { id: `m${messages.length + 1}-${Date.now()}`, created: Date.now(), ...message }]
    messages[messages.length - 1].lastChangeDate = messages[messages.length - 1].created
    listeners.forEach(listener => listener(messages))
}
