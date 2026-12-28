// The Last comment preview's direct server reads (used while it has no cached preview): answered
// from the in-page chat instead of the Firestore REST endpoint, which the harness blocks.
export * from '../../utils/backends/firestoreDirectRead.js'
import { CHAT } from './chatsFirestoreLeaf'
import { getThread } from './thread'

export const readDocumentDirectlyFromServer = async documentPath =>
    documentPath.endsWith(`/${CHAT.id}`) ? { exists: true, data: { ...CHAT, type: 'tasks' } } : { exists: false }

export const readLatestCommentDirectlyFromServer = async parentPath =>
    parentPath.endsWith(`/${CHAT.id}`) ? [...getThread()].slice(-1) : []
