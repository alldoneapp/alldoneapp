/**
 * Catch-up for note content that never reached the server (AT-2340, AT-3341).
 *
 * Firestore queues offline writes and flushes them on reconnect; saving a note
 * BODY does not — a failed save is gone. Its text survives in the editor's local
 * y-indexeddb copy, and the only thing that ever saved it again was re-opening
 * that exact note. A note edited on a plane and then closed, or closed while its
 * save was failing, stayed stale on the server indefinitely.
 *
 * This sweep closes that gap. `setNoteData` records every unsaved note in the
 * dependency-free `pendingNoteUploads` registry; after login, on reconnect and
 * after a failed save each recorded note is opened headlessly against its own
 * y-indexeddb store and saved again.
 *
 * Three properties worth keeping:
 *
 * 1. **Merge, never clobber.** It saves the way the editor does: the server
 *    merges the local copy into the stored note when it commits
 *    (noteContentUpload.js), and stores nothing when it already has everything.
 *    Reading the stored note here and uploading a union is not enough: somebody
 *    can store an edit in between.
 * 2. **Content only.** The Firestore side (preview, lastEditionDate,
 *    lastEditorId, the edited-today list, feeds) was already written by the
 *    failed save and is flushed by Firestore's own offline queue. Writing it
 *    again here would re-stamp the note as edited a second time.
 * 3. **Not silent.** While a closed note cannot be saved, retries go on with
 *    growing pauses and the user is told (noteSaveRecovery.js).
 *
 * The note currently open in the editor is skipped — the live editor owns that
 * IndexedDB store and does its own verified catch-up.
 */
import * as Y from 'yjs'

import store from '../redux/store'
import { getDb, getId } from './backends/firestore'
import { isBrowserOffline } from './connectionState'
import { uploadNoteContent } from './Notes/noteContentUpload'
import { queueNoteUpload } from './Notes/noteUploadQueue'
import { setNoteSaveRecovery, setNotesUnsynced } from './Notes/noteSaveRecovery'
import {
    getPendingNoteUploadRevision,
    clearPendingNoteUpload,
    hasPendingNoteUpload,
    readPendingNoteUploads,
} from './Notes/pendingNoteUploads'
import { createNoteLocalPersistence } from '../components/NotesView/NotesDV/EditorView/noteLocalPersistence'
import { performanceNow, startPerformanceTrace } from './performance/performanceLogger'

const CATCH_UP_DELAY_AFTER_RECONNECT_MS = 5000
const DELAY_BETWEEN_NOTES_MS = 250
const MAX_NOTES_PER_RUN = 25
const RETRY_DELAY_MS = 5000
const MAX_RETRY_DELAY_MS = 10 * 60 * 1000

let running = false
let canRecover = true // false once this browser turned out to have no IndexedDB
let listenersInstalled = false
let retryTimer = null
let retryDelay = RETRY_DELAY_MS

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * The note's local copy, read headlessly.
 *
 * Returns `null` when there is no local durability in this browser, which means
 * there is nothing this module could ever save.
 */
export const readLocalNoteState = async noteId => {
    const document = new Y.Doc()
    const persistence = createNoteLocalPersistence(noteId, document)
    if (!persistence) {
        document.destroy()
        return null
    }
    try {
        await persistence.whenSynced
        return Y.encodeStateAsUpdate(document)
    } finally {
        persistence.destroy()
        document.destroy()
    }
}

// The edit's metadata was already flushed before this content caught up. Notify
// upload readers without claiming a second edit or delaying durability.
const announceSavedContent = (projectId, noteId) =>
    getDb()
        .doc(`noteItems/${projectId}/notes/${noteId}`)
        .update({ uploadsRevision: getId() })
        .catch(error => {
            console.warn('Could not notify linked uploads after note catch-up:', error)
        })

/** Resolves to `{ failed }`, or to nothing when there was nothing it could do. */
export const runNotesOfflineCatchUp = async () => {
    if (running) return
    if (isBrowserOffline()) return
    const pending = readPendingNoteUploads()
    if (pending.length === 0) return

    running = true
    const trace = startPerformanceTrace('notes_offline_catch_up', {
        note_count: Math.min(pending.length, MAX_NOTES_PER_RUN),
    })
    let networkDurationMs = 0
    let indexedDbDurationMs = 0
    let byteCount = 0
    let errorCount = 0
    try {
        let uploaded = 0
        for (const { projectId, noteId } of pending.slice(0, MAX_NOTES_PER_RUN)) {
            if (isBrowserOffline()) break
            // The live editor owns its own store and runs its own verified
            // catch-up; two writers on one IndexedDB store is the one race this
            // module must not create.
            if (store.getState().activeNoteId === noteId) continue
            try {
                // Behind an upload of the same note that is still running: if that
                // one gets through, this finds nothing left to do.
                let persistenceUnavailable = false
                await queueNoteUpload(projectId, noteId, async () => {
                    if (store.getState().activeNoteId === noteId) return
                    if (!hasPendingNoteUpload(noteId)) return
                    const revision = getPendingNoteUploadRevision(noteId)
                    const indexedDbStartedAt = performanceNow()
                    const encodedState = await readLocalNoteState(noteId)
                    indexedDbDurationMs += performanceNow() - indexedDbStartedAt
                    if (!encodedState) {
                        persistenceUnavailable = true
                        return
                    }
                    if (store.getState().activeNoteId === noteId) return
                    byteCount += encodedState.length
                    const uploadStartedAt = performanceNow()
                    const changed = await uploadNoteContent({ projectId, noteId, encodedState })
                    networkDurationMs += performanceNow() - uploadStartedAt
                    if (changed) {
                        announceSavedContent(projectId, noteId)
                        uploaded++
                    }
                    // Either it is stored now or the server already had it; both mean
                    // there is nothing left to catch up for this note.
                    clearPendingNoteUpload(noteId, revision)
                })
                if (persistenceUnavailable) {
                    trace.end('indexeddb_unavailable', { outcome: 'skipped', note_count: uploaded })
                    canRecover = false
                    return // no IndexedDB in this browser: nothing is recoverable
                }
            } catch (error) {
                errorCount++
                // Keep the entry: a retry follows. A note that keeps failing
                // costs one attempt per retry, never a lost edit.
                console.warn(`[NotesCatchUp] Catching up note ${noteId} failed:`, error)
            }
            await wait(DELAY_BETWEEN_NOTES_MS)
        }
        if (uploaded > 0) console.log(`[NotesCatchUp] Saved ${uploaded} note(s) from this device`)
        trace.end('complete', {
            outcome: errorCount > 0 ? 'partial' : 'success',
            note_count: uploaded,
            byte_count: byteCount,
            error_count: errorCount,
            network_duration_ms: Math.round(networkDurationMs),
            indexeddb_duration_ms: Math.round(indexedDbDurationMs),
        })
        return { failed: errorCount > 0 }
    } catch (error) {
        trace.fail('failed', {
            byte_count: byteCount,
            error_count: errorCount + 1,
            network_duration_ms: Math.round(networkDurationMs),
            indexeddb_duration_ms: Math.round(indexedDbDurationMs),
        })
        throw error
    } finally {
        running = false
    }
}

const scheduleRetry = () => {
    if (retryTimer !== null || !canRecover) return
    retryTimer = setTimeout(() => {
        retryTimer = null
        catchUpUntilSaved()
    }, retryDelay)
}

const catchUpUntilSaved = async () => {
    let failed = false
    try {
        failed = !!(await runNotesOfflineCatchUp())?.failed
    } catch (error) {
        failed = true
        console.warn('[NotesCatchUp] Run failed:', error)
    }
    // Offline has its own toast, and `online` starts the next run.
    if (isBrowserOffline()) return
    setNotesUnsynced(failed)
    // Without a failure the list may still hold the open note. That one is its editor's business, but
    // it can be closed before the editor's own retry: keep looking at the short interval.
    retryDelay = failed ? Math.min(retryDelay * 2, MAX_RETRY_DELAY_MS) : RETRY_DELAY_MS
    if (readPendingNoteUploads().length > 0) scheduleRetry()
}

/**
 * Installed once after login, next to the offline prefetch. The prefetch pulls
 * note content DOWN for offline reading; this pushes unsaved edits UP.
 */
export const scheduleNotesOfflineCatchUp = () => {
    setNoteSaveRecovery(scheduleRetry)
    catchUpUntilSaved()

    if (!listenersInstalled && typeof window !== 'undefined' && window.addEventListener) {
        listenersInstalled = true
        window.addEventListener('online', () => {
            setTimeout(catchUpUntilSaved, CATCH_UP_DELAY_AFTER_RECONNECT_MS)
        })
    }
}
