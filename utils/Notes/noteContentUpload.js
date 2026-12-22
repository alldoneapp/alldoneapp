/**
 * Upload a note's content without erasing what somebody else stored (AT-3341).
 *
 * A save uploads the editor's WHOLE document, and an MCP client or an assistant edits the same
 * Storage object from the server. Whatever they stored after this editor last looked used to be
 * replaced by the next autosave, without a trace. So every upload first asks for the generation of
 * the stored object, and when it is not the one this editor stored last, merges that content in.
 *
 * `base` is one editor session's memory of its own last upload. It is only trusted when that upload
 * held nothing the editor itself did not have: otherwise the next save, encoded from an editor that
 * may not have received the merged part yet, would drop it.
 *
 * The browser SDK has no upload preconditions, so a server edit can still land between the check and
 * the end of the upload. NoteService re-checks its edit for exactly that, and an editor that is still
 * open receives the edit through `serverContentRevision` and stores it with its next save.
 */
import * as Y from 'yjs'

const readGeneration = async storageRef => {
    try {
        return (await storageRef.getMetadata()).generation
    } catch (error) {
        if (error?.code === 'storage/object-not-found') return null
        throw error
    }
}

/** The union of both states, or null when `stored` holds nothing that `encodedState` lacks. */
export const mergeStoredNoteContent = (encodedState, stored) => {
    if (!stored || stored.length === 0) return null
    const document = new Y.Doc()
    try {
        Y.applyUpdate(document, encodedState)
        const before = Y.encodeStateAsUpdate(document)
        Y.applyUpdate(document, stored)
        const merged = Y.encodeStateAsUpdate(document)
        const same = before.length === merged.length && before.every((byte, index) => byte === merged[index])
        return same ? null : merged
    } finally {
        document.destroy()
    }
}

export const uploadNoteContent = async ({ storageRef, encodedState, loadStored, base = {}, onStoredContent }) => {
    const generation = await readGeneration(storageRef)
    let merged = null
    if (generation !== null && (!base.generation || generation !== base.generation)) {
        const stored = new Uint8Array(await loadStored())
        merged = mergeStoredNoteContent(encodedState, stored)
        // Show it as well: the note may be open, and this can be the first we hear of the edit.
        if (merged) onStoredContent?.(stored)
    }
    base.generation = null
    const result = await storageRef.put(merged || encodedState)
    if (!merged) base.generation = result?.metadata?.generation || null
}
