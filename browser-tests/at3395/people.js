import { PEOPLE } from './data'

export default function useGetUserPresentationData(userId) {
    return PEOPLE[userId] || { displayName: 'Unbekannt', photoURL: '', isUnknownUser: true }
}
