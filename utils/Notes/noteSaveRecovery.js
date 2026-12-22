/**
 * What happens to a note save that failed (AT-3341).
 *
 * The text is durable in this browser (y-indexeddb) and the note is on the pending list
 * (pendingNoteUploads.js), but with the note closed no editor is left to try again. `setNoteData`
 * reports the failure here, NotesOfflineCatchUp retries, and while that does not help either,
 * ConnectionStateToast tells the user instead of leaving it to the console.
 *
 * Free of store/Backend imports, so notesFirestore does not pull the catch-up runner in.
 */
import { useSyncExternalStore } from 'react'

let recover = () => {}
let unsynced = false
const listeners = new Set()

export const setNoteSaveRecovery = callback => {
    recover = callback
}
export const requestNoteSaveRecovery = () => recover()

export const setNotesUnsynced = value => {
    if (unsynced === value) return
    unsynced = value
    listeners.forEach(listener => listener())
}
const subscribe = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}
/** True while a closed note has changes that only this browser holds and a retry has failed. */
export const useNotesUnsynced = () => useSyncExternalStore(subscribe, () => unsynced)
