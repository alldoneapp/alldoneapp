// AT-3438 useGetMessages leaf for all three surfaces: a synthetic thread the test can add to and let
// grow through `window.__thread`. The popup keeps the AT-3309 thread, whose ids its unread state uses.
import { useEffect, useReducer } from 'react'
import { getThread } from '../at3309/thread'

const TOPICS = ['Release-Notizen', 'Design-Review', 'Beta-Einladungen', 'Übersetzungen', 'Ladezeit der Startseite']
const AUTHORS = { chat: ['user-1', 'cto'], anna: ['demo', 'a1'] }[window.__surface]
const HISTORY =
    window.__surface === 'popup'
        ? getThread()
        : Array.from({ length: 30 }, (_, index) => {
              const topic = TOPICS[index % TOPICS.length]
              const fromAssistant = index % 2 === 1
              const created = Date.now() - (30 - index) * 60000
              return {
                  id: `h-${String(index + 1).padStart(2, '0')}`,
                  creatorId: AUTHORS[fromAssistant ? 1 : 0],
                  fromAssistant,
                  commentText: fromAssistant
                      ? `Nachricht ${index + 1}: Zu „${topic}“ schlage ich vor, zuerst den Stand zu prüfen und dann eine kurze Liste der offenen Punkte zu machen. Ich melde mich, sobald das erledigt ist.`
                      : `Nachricht ${index + 1}: Wie ist der Stand bei „${topic}“?`,
                  created,
                  lastChangeDate: created,
              }
          })

let messages = HISTORY
const listeners = new Set()
const publish = next => {
    messages = next
    listeners.forEach(listener => listener())
}
window.__thread = {
    append: commentText => {
        const created = Date.now()
        const creatorId = AUTHORS ? AUTHORS[1] : 'cto'
        publish([
            ...messages,
            {
                id: `n-${messages.length}`,
                creatorId,
                fromAssistant: true,
                commentText,
                created,
                lastChangeDate: created,
            },
        ])
    },
    growLast: text => {
        const last = messages[messages.length - 1]
        publish([...messages.slice(0, -1), { ...last, commentText: `${last.commentText} ${text}` }])
    },
}

export default function useGetMessages(_checkAssistant, _showSpinner, _projectId, _objectId, _type, toRender = 10000) {
    const [, refresh] = useReducer(value => value + 1, 0)
    useEffect(() => {
        listeners.add(refresh)
        return () => listeners.delete(refresh)
    }, [])
    return Object.assign(messages.slice(-toRender), { loaded: true })
}
