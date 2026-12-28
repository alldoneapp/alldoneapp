'use strict'

/**
 * Writes to a note's stored Yjs document (AT-3341).
 *
 * `notesData/{projectId}/{noteId}` has two kinds of writers: this server (MCP, assistants, the
 * menubar push) and every editor's save (Notes/saveNoteContent.js). Both store the WHOLE document, so
 * a plain download → edit → upload loses whatever the other side stored in between. The edit is therefore
 * committed only against the generation it was based on, and a conflict is resolved by merging the
 * newer document into ours and trying again. Yjs makes that merge lossless and idempotent, which is
 * why the edit itself is never applied a second time: re-running a prepend would duplicate it.
 */

const Y = require('yjs')

const MAX_COMMIT_ATTEMPTS = 6

/** The bytes are not a Yjs document; storing them would make the note unreadable. */
class InvalidNoteUpdateError extends Error {}

const encode = (doc, since) => Buffer.from(Y.encodeStateAsUpdate(doc, since))

const isStatus = (error, status) => Number(error?.code) === status

/** Merges the stored bytes into `doc`; resolves to the generation read, or 0 when there is no file. */
async function mergeStoredContent(storageRef, doc) {
    let metadata
    try {
        ;[metadata] = await storageRef.getMetadata()
    } catch (error) {
        if (isStatus(error, 404)) return 0
        throw error
    }
    // Read after the generation: if the file changes in between we hold newer content than the
    // generation says, and the commit fails its precondition and merges again.
    const [buffer] = await storageRef.download()
    if (buffer.length > 0) Y.applyUpdate(doc, new Uint8Array(buffer))
    return metadata.generation
}

async function loadNoteContent(storageRef) {
    const doc = new Y.Doc()
    const generation = await mergeStoredContent(storageRef, doc)
    return { doc, generation }
}

/** Stores `doc`, merging in anything stored since `generation`. Resolves to the new generation. */
async function commitNoteContent(storageRef, doc, generation) {
    for (let attempt = 1; ; attempt++) {
        try {
            await storageRef.save(encode(doc), {
                // One request, so the precondition is checked and the object replaced atomically.
                resumable: false,
                metadata: { contentType: 'application/octet-stream' },
                preconditionOpts: { ifGenerationMatch: generation },
            })
            return storageRef.metadata?.generation
        } catch (error) {
            if (!isStatus(error, 412) || attempt >= MAX_COMMIT_ATTEMPTS) throw error
            generation = await mergeStoredContent(storageRef, doc)
        }
    }
}

/**
 * An editor's save: merges its document into the stored one, however old it is by now.
 *
 * `changed` tells whether anything had to be stored. `missing` is what the stored document holds and
 * the editor's does not, or null: the note may be open, and this can be the first it hears of it.
 */
async function mergeIntoStoredNote(storageRef, update) {
    const editorDoc = new Y.Doc()
    try {
        Y.applyUpdate(editorDoc, new Uint8Array(update))
    } catch (error) {
        throw new InvalidNoteUpdateError(`Not a Yjs document: ${error.message}`)
    }
    // Encoded again, because only then do two equal documents have equal bytes.
    const editorState = encode(editorDoc)

    const { doc, generation } = await loadNoteContent(storageRef)
    const stored = encode(doc)
    Y.applyUpdate(doc, new Uint8Array(editorState))
    const changed = !stored.equals(encode(doc))
    if (changed) await commitNoteContent(storageRef, doc, generation)

    // After the commit: a conflict may have merged in even more.
    const missing = encode(doc, Y.encodeStateVector(editorDoc))
    Y.applyUpdate(editorDoc, new Uint8Array(missing))
    return { changed, missing: editorState.equals(encode(editorDoc)) ? null : missing }
}

/**
 * Editors save through mergeIntoStoredNote, but a tab still running a client from before AT-3341
 * uploads to Storage directly, without a precondition, and can replace our commit with bytes that never
 * contained our edit. Checked once more before the change is confirmed; resolves to true when the edit
 * had to be merged back in. Can go once no such client is left.
 */
async function restoreNoteContentIfOverwritten(storageRef, doc, committedGeneration) {
    const [metadata] = await storageRef.getMetadata()
    if (committedGeneration && String(metadata.generation) === String(committedGeneration)) return false

    const stored = await loadNoteContent(storageRef)
    const before = encode(stored.doc)
    Y.applyUpdate(stored.doc, Y.encodeStateAsUpdate(doc))
    if (before.equals(encode(stored.doc))) return false

    await commitNoteContent(storageRef, stored.doc, stored.generation)
    return true
}

module.exports = {
    loadNoteContent,
    commitNoteContent,
    mergeIntoStoredNote,
    restoreNoteContentIfOverwritten,
    InvalidNoteUpdateError,
}
