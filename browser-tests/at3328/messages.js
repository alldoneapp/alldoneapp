// AT-3328 synthetic thread (useGetMessages leaf): long enough to scroll well past both fullscreen
// thresholds on every viewport. Every text is made up for the harness.
const UID = 'user-1'
const TOPICS = [
    'Release-Notizen der Demo-App',
    'Design-Review für den neuen Onboarding-Screen',
    'Beta-Einladungen an die Testgruppe',
    'Übersetzungen für die Einstellungsseite',
    'Absturz beim Speichern eines Entwurfs',
    'Ladezeit der Startseite',
]
const NOW = Date.now()
export const MESSAGES = Array.from({ length: 30 }, (unused, index) => {
    const topic = TOPICS[index % TOPICS.length]
    const fromAssistant = index % 2 === 1
    return {
        id: `m-${String(index + 1).padStart(2, '0')}`,
        creatorId: fromAssistant ? 'cto' : UID,
        fromAssistant,
        commentText: fromAssistant
            ? `Nachricht ${index + 1}: Zu „${topic}“ schlage ich vor, zuerst den Stand zu prüfen und dann eine kurze Liste der offenen Punkte zu machen. Ich melde mich, sobald das erledigt ist.`
            : `Nachricht ${index + 1}: Wie ist der Stand bei „${topic}“?`,
        lastChangeDate: NOW - (30 - index) * 60000,
    }
})

export default () => Object.assign([...MESSAGES], { loaded: true })
