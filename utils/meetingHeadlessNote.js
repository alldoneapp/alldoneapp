/**
 * Puts a transcript into a note that no editor has open (AT-3398).
 *
 * It works on the stored note like the editor does: insert through Yjs with the chunk marker in the
 * same transaction, then `saveNoteContent`, which merges. Two things keep a chunk from appearing twice:
 *
 * - Text of this note that only this browser holds (`pendingNoteUploads`) may already contain the chunk:
 *   an editor inserted it and closed before its save got through. Nothing is inserted until that is saved.
 * - Every insertion is kept in `updates`, whether or not its save was confirmed. An editor that opens the
 *   note receives them first, finds the marker and does not insert the chunk again.
 */
import Delta from 'quill-delta'
import * as Y from 'yjs'

import { insertMeetingTranscript } from '../components/NotesView/NotesDV/EditorView/meetingNotePersistence'
import { loadNoteContentWithRetry } from '../components/NotesView/NotesDV/EditorView/noteContentLoader'
import { getNotePreviewText } from '../components/NotesView/NotesHelper'
import { getNoteData } from './backends/firestore'
import { recordNoteTranscription } from './backends/Notes/notesFirestore'
import { isBrowserOffline } from './connectionState'
import { uploadNoteContent } from './Notes/noteContentUpload'
import { requestNoteSaveRecovery } from './Notes/noteSaveRecovery'
import { queueNoteUpload } from './Notes/noteUploadQueue'
import { hasPendingNoteUpload } from './Notes/pendingNoteUploads'

const LOAD_TIMEOUT_MS = 15000
// The editor's own preview, read from the document in place of Quill.
const getPreview = (projectId, document) => {
    const contents = new Delta(document.getText('quill').toDelta())
    return getNotePreviewText(projectId, { getContents: (index, length) => contents.slice(index, index + length) })
}
const codedError = code => Object.assign(new Error(code), { code })

export function createHeadlessNoteWriter({ projectId, noteId }) {
    let document = null
    let updates = []
    // An insertion whose save got no answer: the repeated save changes nothing, but still has to be recorded.
    let unrecorded = false

    const forget = () => {
        document?.destroy()
        document = null
    }

    const load = async () => {
        let data
        try {
            data = await loadNoteContentWithRetry(() => getNoteData(projectId, noteId), {
                attempts: 1,
                attemptTimeoutMs: LOAD_TIMEOUT_MS,
            })
        } catch (error) {
            throw error?.code === 'storage/object-not-found' ? codedError('note-missing') : codedError('unavailable')
        }
        const loaded = new Y.Doc()
        const bytes = new Uint8Array(data)
        if (bytes.length) Y.applyUpdate(loaded, bytes)
        return loaded
    }

    return {
        /** Insertions since the last `forget`, as Yjs updates, for an editor that takes over. */
        getUpdates: () => updates,
        clearUpdates: () => {
            updates = []
        },
        /** Drops the kept copy of the note. While one recording owns the note it saves a download per chunk. */
        forget,
        /** Resolves to whether the transcript is in the stored note. */
        persist: (chunk, isCurrent) => {
            // Nothing was said: there is nothing to write and nothing that could appear twice.
            if (!chunk.text.trim()) return Promise.resolve(true)
            return queueNoteUpload(projectId, noteId, async () => {
                if (!isCurrent()) return false
                if (isBrowserOffline()) throw codedError('offline')
                if (hasPendingNoteUpload(noteId)) {
                    forget()
                    requestNoteSaveRecovery()
                    return false
                }
                if (!document) {
                    const loaded = await load()
                    if (!isCurrent() || hasPendingNoteUpload(noteId)) {
                        loaded.destroy()
                        return false
                    }
                    document = loaded
                }
                const target = document
                const before = Y.encodeStateVector(target)
                try {
                    if (insertMeetingTranscript({ document: target, chunk })) {
                        updates.push(Y.encodeStateAsUpdate(target, before))
                        unrecorded = true
                    }
                } catch (error) {
                    // The place to insert at is not in this copy of the note: load it again next time.
                    forget()
                    throw error
                }
                const changed = await uploadNoteContent({
                    projectId,
                    noteId,
                    encodedState: Y.encodeStateAsUpdate(target),
                    onStoredContent: update => Y.applyUpdate(target, update),
                })
                if (changed || unrecorded) {
                    unrecorded = false
                    recordNoteTranscription(projectId, noteId, getPreview(projectId, target))
                }
                return true
            })
        },
    }
}
