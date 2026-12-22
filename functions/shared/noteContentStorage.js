'use strict'

/**
 * Server-side writes to a note's stored Yjs document (AT-3341).
 *
 * `notesData/{projectId}/{noteId}` has two kinds of writers: this server (MCP, assistants, the
 * menubar push) and every open editor's autosave. Both upload the WHOLE document, so a plain
 * download → edit → upload loses whatever the other side stored in between. The edit is therefore
 * committed only against the generation it was based on, and a conflict is resolved by merging the
 * newer document into ours and trying again. Yjs makes that merge lossless and idempotent, which is
 * why the edit itself is never applied a second time: re-running a prepend would duplicate it.
 */

const Y = require('yjs')

const MAX_COMMIT_ATTEMPTS = 6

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
            await storageRef.save(Buffer.from(Y.encodeStateAsUpdate(doc)), {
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
 * The browser's Storage SDK has no preconditions: an editor that read the generation just before our
 * commit can still replace it with bytes that never contained our edit. Checked once more before the
 * change is confirmed; resolves to true when the edit had to be merged back in.
 */
async function restoreNoteContentIfOverwritten(storageRef, doc, committedGeneration) {
    const [metadata] = await storageRef.getMetadata()
    if (committedGeneration && String(metadata.generation) === String(committedGeneration)) return false

    const stored = await loadNoteContent(storageRef)
    const before = Buffer.from(Y.encodeStateAsUpdate(stored.doc))
    Y.applyUpdate(stored.doc, Y.encodeStateAsUpdate(doc))
    if (before.equals(Buffer.from(Y.encodeStateAsUpdate(stored.doc)))) return false

    await commitNoteContent(storageRef, stored.doc, stored.generation)
    return true
}

module.exports = { loadNoteContent, commitNoteContent, restoreNoteContentIfOverwritten }
