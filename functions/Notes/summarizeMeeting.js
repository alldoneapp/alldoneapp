'use strict'

const { onCall, HttpsError } = require('firebase-functions/v2/https')

// Asks the user's assistant to summarize a finished recording in its note: a comment in the note's chat that
// the assistant answers, exactly as the Anna menubar app does it after its sync. The client calls this once all
// text of the recording is in the note (`meetingRecorderService.js`), so nothing here waits for a transcript.

// Modules load on first use: index.js requires this file on the cold start of every function (AT-3156).

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
const SESSION_PATTERN = /^[A-Za-z0-9-]{1,80}$/
const MAX_CHUNKS = 10000
const READ_BATCH = 100
const REQUEST_LEASE_MS = 2 * 60 * 1000

// Read from the server's own transcripts, not taken from the client. A recording of silence has nothing to
// summarize and must not cost Gold.
async function hasTranscript(db, { userId, sessionId, chunkCount }) {
    const { getMeetingChunkKey } = require('./meetingTranscriptionCache')
    for (let start = 0; start < chunkCount; start += READ_BATCH) {
        const refs = []
        for (let index = start; index < Math.min(start + READ_BATCH, chunkCount); index++) {
            refs.push(db.doc(`meetingTranscriptionResults/${getMeetingChunkKey(userId, sessionId, index)}`))
        }
        const snapshots = await db.getAll(...refs)
        if (snapshots.some(snapshot => snapshot.data()?.text?.trim())) return true
    }
    return false
}

// Only a title nobody chose is replaced: none at all, or the one the recording gave its note.
function mayRename(note, placeholderTitle) {
    const title = String(note.extendedTitle || note.title || '').trim()
    return !title || (!!placeholderTitle && title === placeholderTitle)
}

function buildPrompt({ startedAt, timezone, rename }) {
    const moment = require('moment-timezone')
    const { MEETING_SUMMARY_PROMPT } = require('./meetingSummaryPrompt')
    const zone = moment.tz.zone(String(timezone || '')) ? timezone : 'UTC'
    const context = [
        `- The recording started on ${moment.tz(startedAt, zone).format('YYYY-MM-DD [at] HH:mm')} (${zone}).`,
        '- Summarize the transcript of this recording. Leave everything else in the note as it is.',
    ]
    if (!rename) context.push('- Keep the note title. The title format above does not apply to this note.')
    return `${MEETING_SUMMARY_PROMPT}\n\nAbout this note:\n${context.join('\n')}`
}

// One summary per recording, also when the answer to the first request was lost.
async function claimRequest(db, ref, userId, requestId) {
    return db.runTransaction(async transaction => {
        const existing = (await transaction.get(ref)).data()
        if (existing?.status === 'completed') return false
        if (existing?.status === 'pending' && Date.now() - existing.createdAt < REQUEST_LEASE_MS) {
            throw new HttpsError('aborted', 'This summary is already being requested')
        }
        transaction.set(ref, { userId, requestId, status: 'pending', createdAt: Date.now() })
        return true
    })
}

async function requestMeetingSummary(db, userId, data) {
    const { projectId, noteId, sessionId, chunkCount, startedAt, timezone, language, placeholderTitle } = data || {}
    if (!ID_PATTERN.test(String(projectId || '')) || !ID_PATTERN.test(String(noteId || ''))) {
        throw new HttpsError('invalid-argument', 'projectId and noteId are required')
    }
    if (
        !SESSION_PATTERN.test(String(sessionId || '')) ||
        !Number.isInteger(chunkCount) ||
        chunkCount < 1 ||
        chunkCount > MAX_CHUNKS ||
        !Number.isFinite(startedAt)
    ) {
        throw new HttpsError('invalid-argument', 'The recording is not described')
    }

    const { decideNoteRoomAccess } = require('./notesCollabAccess')
    const { isMeetingSummaryEnabled } = require('./meetingSummaryPrompt')
    const [userDoc, projectDoc, noteDoc] = await Promise.all([
        db.doc(`users/${userId}`).get(),
        db.doc(`projects/${projectId}`).get(),
        db.doc(`noteItems/${projectId}/notes/${noteId}`).get(),
    ])
    if (!noteDoc.exists) throw new HttpsError('not-found', 'The note does not exist')
    const note = noteDoc.data() || {}
    const project = projectDoc.exists ? projectDoc.data() || {} : null
    if (!decideNoteRoomAccess({ uid: userId, project, note }).write) {
        throw new HttpsError('permission-denied', 'No write access to this note')
    }
    const userData = userDoc.data()
    if (!isMeetingSummaryEnabled(userData)) return { started: false, reason: 'disabled' }
    if (!(await hasTranscript(db, { userId, sessionId, chunkCount }))) return { started: false, reason: 'empty' }

    const menubar = require('../MenubarApp/menubarApp')
    const actor = await menubar.__private__.getMenubarAssistantActor(db, userData)
    const target = { projectId, objectId: noteId, objectType: 'notes' }
    let conversation = await menubar.__private__.resolveMenubarConversationTarget(db, userId, target)
    const assistantId = conversation?.assistantId || actor.assistantId
    if (!assistantId) return { started: false, reason: 'no-assistant' }

    const requestId = `meeting-summary-${sessionId}`
    const requestRef = menubar.getAssistantMessageRef(db, userId, requestId)
    if (!(await claimRequest(db, requestRef, userId, requestId))) return { started: true, deduplicated: true }
    try {
        if (!conversation) {
            const chat = await db.doc(`chatObjects/${projectId}/chats/${noteId}`).get()
            if (chat.exists) throw new HttpsError('permission-denied', 'No access to the chat of this note')
            await menubar.__private__.enableNoteAssistantChat(db, {
                projectId,
                noteId,
                title: note.title,
                userId,
                assistantId,
                isPublicFor: note.isPublicFor,
            })
            conversation = await menubar.__private__.resolveMenubarConversationTarget(db, userId, target)
        }
        const comment = buildPrompt({ startedAt, timezone, rename: mayRename(note, placeholderTitle) })
        const { commentId } = await menubar.postObjectAssistantMessage(db, {
            userId,
            conversation,
            // Asked for by the setting, so also in a note whose chat does not answer every comment.
            assistantId,
            comment,
            commentText: comment,
            language: /^[A-Za-z-]{2,10}$/.test(String(language || '')) ? language : 'en',
            requestId,
        })
        await requestRef.set({ status: 'completed', commentId, updatedAt: Date.now() }, { merge: true })
        return { started: true }
    } catch (error) {
        await requestRef.set({ status: 'failed', updatedAt: Date.now() }, { merge: true }).catch(() => {})
        throw error
    }
}

exports.requestMeetingSummary = requestMeetingSummary

exports.summarizeMeeting = onCall(
    {
        timeoutSeconds: 60,
        memory: '512MiB',
        region: 'europe-west1',
        cors: true,
    },
    async ({ auth, data }) => {
        if (!auth) throw new HttpsError('unauthenticated', 'Authentication required')
        try {
            return await requestMeetingSummary(require('firebase-admin').firestore(), auth.uid, data)
        } catch (error) {
            if (error instanceof HttpsError) throw error
            console.error('[summarizeMeeting] Could not request the summary:', error)
            throw new HttpsError('unavailable', 'The summary could not be requested')
        }
    }
)
