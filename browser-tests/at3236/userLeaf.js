// Synthetic authors for the AT-3236 harness (replaces the Firestore-backed author lookup).
const avatar = (letter, fill) =>
    `data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" rx="20" fill="${fill}"/><text x="20" y="26" font-size="18" text-anchor="middle" fill="#fff" font-family="Arial">${letter}</text></svg>`
    )}`

const PEOPLE = {
    'user-1': { displayName: 'Demo User', photoURL: avatar('D', '#7a9cc6'), isProjectUser: true },
    'user-2': { displayName: 'Erika Beispiel', photoURL: avatar('E', '#9a7ac6'), isProjectUser: true },
    anna: { displayName: 'Anna Demo', photoURL: avatar('A', '#c69a7a'), isAssistant: true },
    cto: { displayName: 'Demo CTO', photoURL: avatar('C', '#6aa58a'), isAssistant: true },
}

export default function useGetUserPresentationData(userId) {
    return PEOPLE[userId] || { displayName: 'Unbekannt', photoURL: avatar('?', '#999'), isUnknownUser: true }
}
