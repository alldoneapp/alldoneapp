/**
 * Saves a note's content without erasing what somebody else stored (AT-3341).
 *
 * A save carries the editor's WHOLE document, and an MCP client or an assistant edits the same stored
 * document from the server. The browser must therefore never write it to Storage itself: its SDK has no
 * upload precondition, so whatever was checked beforehand, an upload that is slow enough replaces an
 * edit that was stored and confirmed in the meantime. `saveNoteContent` (functions/Notes) merges the
 * save into the stored document at the moment it is committed, however late it arrives.
 *
 * Rejects when the content may not have been stored. Saving it again is always safe.
 */
import { runHttpsCallableFunction } from '../backends/firestore'

const SAVE_TIMEOUT_MS = 60000
const CHUNK_BYTES = 0x8000

const toBase64 = bytes => {
    let binary = ''
    for (let start = 0; start < bytes.length; start += CHUNK_BYTES) {
        binary += String.fromCharCode.apply(null, bytes.subarray(start, start + CHUNK_BYTES))
    }
    return btoa(binary)
}
const fromBase64 = text => Uint8Array.from(atob(text), character => character.charCodeAt(0))

/**
 * Resolves to whether the server had to store anything. `onStoredContent` receives, as a Yjs update,
 * what the stored note holds and `encodedState` lacks.
 */
export const uploadNoteContent = async ({ projectId, noteId, encodedState, onStoredContent }) => {
    const { changed, missing } = await runHttpsCallableFunction(
        'saveNoteContent',
        { projectId, noteId, content: toBase64(encodedState) },
        { timeout: SAVE_TIMEOUT_MS }
    )
    // Show it as well: the note may be open, and this can be the first we hear of the edit.
    if (missing) onStoredContent?.(fromBase64(missing))
    return changed
}
