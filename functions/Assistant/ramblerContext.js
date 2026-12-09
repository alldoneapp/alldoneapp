'use strict'

/**
 * Lightweight cleanup-context loader for the rambler dictation callable.
 *
 * `processRamble.js` previously imported `assistantHelper.js` (~16k lines, inside a 30-module
 * import cycle) solely for `getAssistantForChat`, `getProjectDescriptionContextMessage`, and
 * `getUserDescriptionContextMessage` — and those helpers re-read `users/{uid}` and
 * `projects/{projectId}` several extra times even though `processRamble` had already fetched both
 * documents for access control.
 *
 * This module keeps `processRambleSecondGen` completely out of the assistant core so cold starts
 * stay light, reuses the already-fetched `userData` and `projectData` directly, and collapses the
 * remaining reads (assistant persona + private assistant profile) into a single parallel batch.
 */

const admin = require('firebase-admin')

const GLOBAL_PROJECT_ID = 'globalProject'
// Dictation cleanup only needs brief domain/vocabulary cues (workspace proper nouns are already
// injected via `userVoiceVocabulary`). Capping descriptions and omitting the 4,000-char nightly
// private assistant profile cuts ~2,000+ uncached input tokens and removes an extra Firestore read.
const MAX_PROJECT_DESCRIPTION_CHARS = 500
const MAX_USER_DESCRIPTION_CHARS = 400

function normalizeText(value) {
    return typeof value === 'string' ? value.trim() : ''
}

function truncateText(value, maxChars) {
    const trimmed = normalizeText(value)
    if (!trimmed || trimmed.length <= maxChars) return trimmed
    return `${trimmed.slice(0, maxChars).trimEnd()}…`
}

async function fetchDocsBatch(db, refs) {
    if (!refs.length) return []
    if (typeof db.getAll === 'function') {
        return db.getAll(...refs)
    }
    return Promise.all(refs.map(ref => ref.get()))
}

function buildProjectDescriptionContextMessage(projectId, projectData) {
    if (!projectId || !projectData || typeof projectData !== 'object') return ''

    const description = truncateText(projectData.description, MAX_PROJECT_DESCRIPTION_CHARS)
    return [
        'Project description for this chat/thread:',
        `- Project: ${projectData.name || projectId}`,
        '- Context rule: This shared project description is added to every chat and thread in this project.',
        '- Description:',
        description || '(empty)',
    ].join('\n')
}

function buildUserDescriptionContextMessage(projectId, userId, userData, projectData) {
    if (!userId || !userData || typeof userData !== 'object') return ''

    const project = projectData && typeof projectData === 'object' ? projectData : {}
    const projectUserData = project?.usersData?.[userId] || {}
    const globalDescription = truncateText(
        typeof userData.extendedDescription === 'string' && userData.extendedDescription.trim()
            ? userData.extendedDescription
            : typeof userData.description === 'string'
              ? userData.description
              : '',
        MAX_USER_DESCRIPTION_CHARS
    )
    const projectDescription = truncateText(
        typeof projectUserData.extendedDescription === 'string' && projectUserData.extendedDescription.trim()
            ? projectUserData.extendedDescription
            : typeof projectUserData.description === 'string'
              ? projectUserData.description
              : '',
        MAX_USER_DESCRIPTION_CHARS
    )

    const lines = [
        'Global user description from settings:',
        `- User: ${userData.displayName || userData.name || userId}`,
        '- Context rule: This global user description is added to all chats and threads for this user.',
        '- Description:',
        globalDescription || '(empty)',
    ]

    if (projectId) {
        lines.push(
            '',
            'Project-specific user description for this project:',
            `- Project: ${project.name || projectId}`,
            '- Context rule: This project-specific user description is added on top of the global user description in this project and takes precedence when they conflict.',
            '- Description:',
            projectDescription || '(empty)'
        )
    }

    return lines.join('\n')
}

async function resolveRambleAssistant({ db, projectId, projectData, userData }) {
    if (!projectId) return null

    const candidateIds = []
    const projectAssistantId = normalizeText(projectData?.assistantId)
    const userDefaultAssistantId = normalizeText(userData?.defaultAssistantId)
    if (projectAssistantId) candidateIds.push(projectAssistantId)
    if (userDefaultAssistantId && !candidateIds.includes(userDefaultAssistantId)) {
        candidateIds.push(userDefaultAssistantId)
    }

    const userDefaultProjectId = normalizeText(userData?.defaultProjectId)

    if (candidateIds.length > 0) {
        // Fetch every candidate location in one batched RPC: project override, global assistant,
        // and (if distinct) user's default project for cross-project assistants.
        const lookupPlan = []
        const seenPaths = new Set()
        const addLookup = (candidateId, path) => {
            if (seenPaths.has(path)) return
            seenPaths.add(path)
            lookupPlan.push({ candidateId, path, ref: db.doc(path) })
        }

        for (const candidateId of candidateIds) {
            addLookup(candidateId, `assistants/${projectId}/items/${candidateId}`)
            addLookup(candidateId, `assistants/${GLOBAL_PROJECT_ID}/items/${candidateId}`)
            if (userDefaultProjectId && userDefaultProjectId !== projectId) {
                addLookup(candidateId, `assistants/${userDefaultProjectId}/items/${candidateId}`)
            }
        }

        const snapshots = await fetchDocsBatch(
            db,
            lookupPlan.map(entry => entry.ref)
        ).catch(() => [])

        const byPath = new Map()
        for (let index = 0; index < lookupPlan.length; index += 1) {
            const snap = snapshots[index]
            if (snap?.exists) {
                byPath.set(lookupPlan[index].path, {
                    ...(snap.data() || {}),
                    uid: snap.id || lookupPlan[index].candidateId,
                })
            }
        }

        for (const candidateId of candidateIds) {
            const projectMatch = byPath.get(`assistants/${projectId}/items/${candidateId}`)
            if (projectMatch) return projectMatch
            const globalMatch = byPath.get(`assistants/${GLOBAL_PROJECT_ID}/items/${candidateId}`)
            if (globalMatch) return globalMatch
            if (userDefaultProjectId && userDefaultProjectId !== projectId) {
                const defaultProjectMatch = byPath.get(`assistants/${userDefaultProjectId}/items/${candidateId}`)
                if (defaultProjectMatch) return defaultProjectMatch
            }
        }
    }

    const [projectAssistantsSnap, globalDefaultSnap] = await Promise.all([
        db
            .collection(`assistants/${projectId}/items`)
            .limit(1)
            .get()
            .catch(() => null),
        db
            .collection(`assistants/${GLOBAL_PROJECT_ID}/items`)
            .where('isDefault', '==', true)
            .limit(1)
            .get()
            .catch(() => null),
    ])

    const projectFirstDoc = projectAssistantsSnap?.docs?.[0]
    if (projectFirstDoc) {
        return { ...(projectFirstDoc.data() || {}), uid: projectFirstDoc.id }
    }
    const globalDefaultDoc = globalDefaultSnap?.docs?.[0]
    if (globalDefaultDoc) {
        return { ...(globalDefaultDoc.data() || {}), uid: globalDefaultDoc.id }
    }
    return null
}

/**
 * Loads the rambler cleanup context without ever rejecting — context makes the rewrite better but
 * is never worth failing a dictation over.
 */
async function loadRambleCleanupContext({ db = null, userData, projectData = null, projectId, userId }) {
    try {
        const firestore = db || admin.firestore()
        const assistant = await resolveRambleAssistant({ db: firestore, projectId, projectData, userData }).catch(
            () => null
        )

        const projectContext = buildProjectDescriptionContextMessage(projectId, projectData)
        const userContext = buildUserDescriptionContextMessage(projectId, userId, userData, projectData)

        return { assistant, projectContext, userContext }
    } catch (error) {
        console.error('[processRamble] Context loading failed, cleaning without context:', error)
        return { assistant: null, projectContext: '', userContext: '' }
    }
}

module.exports = {
    loadRambleCleanupContext,
    resolveRambleAssistant,
    buildProjectDescriptionContextMessage,
    buildUserDescriptionContextMessage,
    GLOBAL_PROJECT_ID,
    MAX_PROJECT_DESCRIPTION_CHARS,
    MAX_USER_DESCRIPTION_CHARS,
}
