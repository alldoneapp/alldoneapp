const { onCall, HttpsError } = require('firebase-functions/v2/https')

// AT-3341: the only way an editor's save reaches `notesData/{projectId}/{noteId}`.
//
// The browser used to upload the whole document to Storage itself. The browser SDK has no upload
// precondition, so an upload that had been on its way for a while replaced whatever was stored in
// between, also an edit an MCP client had already been told is saved, and with the note closed nobody
// was left to repair it. Here the save is merged into the stored document and committed only against
// the generation it was merged with, so it does not matter how late it arrives.
//
// Idempotent: a save whose answer was lost, or that is retried from the local copy, changes nothing.

// Modules load on first use: index.js requires this file on the cold start of every function (AT-3156).

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
// Cloud Run refuses requests above 32 MiB; stay below it so the client gets a readable error.
const MAX_BASE64_LENGTH = 30 * 1024 * 1024

exports.saveNoteContent = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async ({ auth, data }) => {
        if (!auth) throw new HttpsError('unauthenticated', 'Authentication required')
        const { projectId, noteId, content } = data || {}
        if (!ID_PATTERN.test(String(projectId || '')) || !ID_PATTERN.test(String(noteId || ''))) {
            throw new HttpsError('invalid-argument', 'projectId and noteId are required')
        }
        if (typeof content !== 'string' || !content || content.length > MAX_BASE64_LENGTH) {
            throw new HttpsError('invalid-argument', 'content must be a base64 encoded Yjs update')
        }

        const admin = require('firebase-admin')
        const { decideNoteRoomAccess } = require('./notesCollabAccess')
        const { mergeIntoStoredNote, InvalidNoteUpdateError } = require('../shared/noteContentStorage')
        const { getNotesBucketName } = require('../shared/notesStorageBucket')

        // The Admin SDK is not bound by storage.notes.rules, so the same decision is made here.
        const db = admin.firestore()
        const [project, note] = await Promise.all([
            db.doc(`projects/${projectId}`).get(),
            db.doc(`noteItems/${projectId}/notes/${noteId}`).get(),
        ])
        const { write } = decideNoteRoomAccess({
            uid: auth.uid,
            project: project.exists ? project.data() || {} : null,
            note: note.exists ? note.data() || {} : null,
        })
        if (!write) throw new HttpsError('permission-denied', 'No write access to this note')

        const file = admin.storage().bucket(getNotesBucketName()).file(`notesData/${projectId}/${noteId}`)
        try {
            const { changed, missing } = await mergeIntoStoredNote(file, Buffer.from(content, 'base64'))
            return { changed, missing: missing && missing.toString('base64') }
        } catch (error) {
            if (error instanceof InvalidNoteUpdateError) throw new HttpsError('invalid-argument', error.message)
            // Nothing was stored: the client keeps its local copy and tries again.
            console.error(`[saveNoteContent] Could not store note ${projectId}/${noteId}:`, error)
            throw new HttpsError('unavailable', 'The note could not be stored')
        }
    }
)
