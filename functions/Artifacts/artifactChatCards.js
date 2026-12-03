'use strict'

// Artifacts in chats (AT-3209, docs/claude/artifacts.md "Artifacts in chats"): when an assistant
// creates or changes an artifact in an app chat, the answer shows a live preview of exactly the
// version that call wrote, as a server-attached card (`toolCards`, Assistant/chatUi/chatUiToolCards.js).
//
// The card names the artifact by id and pins the version; the client reads both with the VIEWER's
// own access. Its fallback text carries the in-app URL only. Never put the serve URL
// (`getArtifactServeBaseUrl`, `/a/{projectId}/{artifactId}/{serveSecret}/…`) into a card or a tool
// result: it is a capability, and a chat can be readable by more people than the artifact.

const { getArtifactVersionsCollectionPath } = require('./artifactModel')

const MAX_FALLBACK_TITLE_LENGTH = 300

// What the model is told when the preview is on screen, so it neither pastes the link again nor
// attaches a second card for the same artifact.
const PREVIEW_SHOWN_HINT =
    'A live preview of it is shown under your answer automatically: do not repeat the url and do not call show_ui for it; say in a sentence what you made or changed.'

/** A pinned version must exist, or the card would frame a missing page (show_ui's check). */
async function assertArtifactVersionExists(db, { projectId, objectId, versionId }) {
    const snapshot = await db.doc(`${getArtifactVersionsCollectionPath(projectId, objectId)}/${versionId}`).get()
    if (!snapshot.exists) throw new Error('Version not found')
}

/** The card: one ObjectCard for the artifact, pinned to `versionId` when given. */
function buildArtifactCard({ projectId, artifactId, versionId = null, title, appUrl }) {
    const name =
        String(title || '')
            .trim()
            .slice(0, MAX_FALLBACK_TITLE_LENGTH) || 'Artifact'
    return {
        fallbackText: appUrl ? `${name}: ${appUrl}` : name,
        components: [
            {
                id: 'root',
                component: 'ObjectCard',
                objectType: 'artifact',
                objectId: artifactId,
                projectId,
                ...(versionId ? { versionId } : {}),
            },
        ],
    }
}

/**
 * Attaches the preview card for an artifact a tool call just wrote. Resolves to true when the card
 * is on the answer; false in runs without an answer comment, on WhatsApp, phone and email, with the
 * kill switch on, or when the answer already carries the maximum of cards. Never throws.
 */
async function attachArtifactToolCard({ db, runtime, tool, projectId, artifact, versionId, appUrl }) {
    if (typeof runtime?.onToolCard !== 'function' || !artifact?.id) return false
    const { attachToolCard } = require('../Assistant/chatUi/chatUiToolCards')
    const result = await attachToolCard(
        runtime,
        {
            tool,
            ...buildArtifactCard({ projectId, artifactId: artifact.id, versionId, title: artifact.title, appUrl }),
        },
        { db }
    )
    return result.attached === true
}

module.exports = {
    PREVIEW_SHOWN_HINT,
    assertArtifactVersionExists,
    attachArtifactToolCard,
    buildArtifactCard,
}
