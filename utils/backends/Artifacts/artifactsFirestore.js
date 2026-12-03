import firebase from 'firebase/compat/app'

import store from '../../../redux/store'
import {
    getDb,
    getFirebaseProjectId,
    getFunctionsRegion,
    getLoggedUserAccessReaderId,
    runHttpsCallableFunction,
} from '../firestore'
import { updateQuotaTraffic } from '../Premium/premiumFirestore'
import { awaitWriteAck } from '../offlineWriteAck'
import { shouldUseFirebaseEmulators } from '../../firebaseEmulators'
import { buildBacklinkToken, getBacklinkIdsVisibleToField } from '../firestoreAccess'
import { BatchWrapper } from '../../../functions/BatchWrapper/batchWrapper'
import { updateChatAssistantWithoutFeeds, updateChatPrivacy } from '../Chats/chatsFirestore'
import {
    MAX_ARTIFACT_UPLOAD_BYTES,
    SERVE_ARTIFACT_FUNCTION,
    buildArtifactIsPublicFor,
    buildArtifactPublicUrl,
    buildArtifactServeUrl,
    getArtifactDocPath,
    getArtifactVersionsCollectionPath,
    getArtifactsCollectionPath,
    mapArtifactData,
    mapArtifactVersionData,
    resolveArtifactPublicBaseUrl,
    sortArtifactsByLastEdition,
} from '../../../functions/Artifacts/artifactModel'
import { getArtifactHistoryCollectionPath, mapArtifactHistoryEvent } from '../../../functions/Artifacts/artifactHistory'
import { firstArtifactTimestamp } from '../../../functions/Artifacts/artifactDates'
import {
    ARTIFACT_DELETION_STAMP_FIELD,
    buildArtifactDeletionStamp,
} from '../../../functions/Artifacts/artifactFeedModel'
import { UPLOAD_SOURCES, sourceTitle } from './linkedUploads'
import { ARTIFACT_BRIDGE_QUERY_PARAM } from '../../../functions/Artifacts/artifactDataBridge'

// Artifacts are read straight from Firestore and their metadata is edited there; versions and
// bytes are only ever written by the commitArtifactVersion callable (functions/Artifacts).
//
// The list queries carry a single array-contains on a server-owned projection field and sort on the
// client: that needs no composite index, and a project holds few enough artifacts for it.

const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000

function reportListenerError(scope, projectId, onError) {
    return error => {
        // Offline a listener simply waits; anything else is worth a line in the console.
        if (error?.code !== 'unavailable') console.warn(`[artifacts] ${scope} listener failed`, { projectId, error })
        if (onError) onError(error)
    }
}

export function watchProjectArtifacts(projectId, { followedOnly = false } = {}, onChange, onError) {
    const db = getDb()
    if (!db || !projectId) return () => {}
    const query = followedOnly
        ? db
              .collection(getArtifactsCollectionPath(projectId))
              .where('followedReaderIds', 'array-contains', store.getState().loggedUser.uid)
        : db
              .collection(getArtifactsCollectionPath(projectId))
              .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
    return query.onSnapshot(
        snapshot => onChange(sortArtifactsByLastEdition(snapshot.docs.map(doc => mapArtifactData(doc.id, doc.data())))),
        reportListenerError('list', projectId, onError)
    )
}

// Linked uploads deliberately use the original object views rather than serveArtifact. The server
// finds them (functions/Artifacts/linkedUploadsIndex.js) and answers once per call; the first answer
// for a large project can be partial (`complete: false`) while its one-time scan runs, so the call is
// repeated until it is complete. `onChange(files, { settled })` keeps the contract of the listener
// it replaced: `settled` once the list is complete. No Firestore listener is opened (AT-2860).
export const LINKED_UPLOADS_MAX_POLLS = 30
const LINKED_UPLOADS_CALL_TIMEOUT_MS = 100 * 1000

export function watchProjectUploads(
    projectId,
    onChange,
    onError,
    { setTimer = setTimeout, clearTimer = clearTimeout } = {}
) {
    let stopped = false
    let timer = null
    const ask = async attempt => {
        let result
        try {
            result = await runHttpsCallableFunction(
                'getProjectLinkedUploads',
                { projectId },
                { timeout: LINKED_UPLOADS_CALL_TIMEOUT_MS }
            )
        } catch (error) {
            if (stopped) return
            // Offline the remembered list simply stays; that is not a failure to report.
            if (error?.code === 'offline') return
            console.warn('[artifacts] linked uploads failed', { projectId, code: error?.code })
            if (onError) onError(error)
            return
        }
        if (stopped) return
        const complete = result?.complete !== false
        onChange(Array.isArray(result?.files) ? result.files : [], { settled: complete })
        if (!complete && attempt + 1 < LINKED_UPLOADS_MAX_POLLS)
            timer = setTimer(() => ask(attempt + 1), Math.max(500, Number(result?.retryAfterMs) || 2000))
    }
    if (projectId) ask(0)
    return () => {
        stopped = true
        if (timer) clearTimer(timer)
    }
}

const CONTEXT_OBJECT_PATHS = Object.fromEntries(UPLOAD_SOURCES.map(({ type, path }) => [type, path]))

// The title of the object an artifact was made in (its `parentObject`), read with the viewer's own
// access: `null` when the viewer cannot see that object or it is gone, so no link leads there; ''
// when it has no title of its own or could not be read just now (offline), so the link still shows.
export async function getArtifactContextTitle(projectId, source) {
    const db = getDb()
    if (!db || !projectId || !source?.type || !source?.id) return null
    const paths =
        source.type === 'assistants'
            ? [`assistants/${projectId}/items/${source.id}`, `assistants/globalProject/items/${source.id}`]
            : CONTEXT_OBJECT_PATHS[source.type]
              ? [`${CONTEXT_OBJECT_PATHS[source.type].replace('{p}', projectId)}/${source.id}`]
              : null
    // A user thread has no document to read; it is a conversation with a project member.
    if (!paths) return ''
    for (const path of paths) {
        try {
            const snapshot = await db.doc(path).get()
            if (snapshot.exists) return sourceTitle(snapshot.data() || {})
        } catch (error) {
            // A project assistant's path is denied for a global one; the next path answers for it.
            if (error?.code !== 'permission-denied') return ''
        }
    }
    return null
}

export async function getArtifactData(projectId, artifactId) {
    const db = getDb()
    if (!db || !projectId || !artifactId) return null
    try {
        const snapshot = await db.doc(getArtifactDocPath(projectId, artifactId)).get()
        return snapshot.exists ? mapArtifactData(snapshot.id, snapshot.data()) : null
    } catch (error) {
        // An artifact the viewer cannot read is, for the chat, an artifact that is not there.
        if (error?.code !== 'permission-denied') console.warn('[artifacts] read failed', { projectId, error })
        return null
    }
}

// The artifacts made in one object's thread (a task, a goal…): its results. `parentObject` is
// server-owned, so the list cannot be padded by a client. One equality pair next to the
// array-contains needs no composite index.
export function watchObjectArtifacts(projectId, objectType, objectId, onChange, onError) {
    const db = getDb()
    if (!db || !projectId || !objectType || !objectId) return () => {}
    return db
        .collection(getArtifactsCollectionPath(projectId))
        .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
        .where('parentObject.type', '==', objectType)
        .where('parentObject.id', '==', objectId)
        .onSnapshot(
            snapshot =>
                onChange(sortArtifactsByLastEdition(snapshot.docs.map(doc => mapArtifactData(doc.id, doc.data())))),
            reportListenerError('object results', projectId, onError)
        )
}

// The tasks and notes whose text links to the artifact. Each object carries, per reader, the
// tokens of the objects it links to (backlinkIdsVisibleTo, server-owned), so one array-contains
// proves both the link and that the viewer may read the match; a private task linking the
// artifact never shows up for anybody else.
export const ARTIFACT_BACKLINK_FIELD = 'linkedParentArtifactsIds'

export function watchArtifactBacklinks(projectId, artifactId, onChange, onError) {
    const db = getDb()
    if (!db || !projectId || !artifactId) return () => {}
    const field = getBacklinkIdsVisibleToField(getLoggedUserAccessReaderId())
    const token = buildBacklinkToken(ARTIFACT_BACKLINK_FIELD, artifactId)
    const state = { tasks: [], notes: [] }
    const emit = () => onChange([...state.tasks, ...state.notes].sort((a, b) => b.lastEditionDate - a.lastEditionDate))
    const toLink = (type, doc) => {
        const data = doc.data() || {}
        return {
            type,
            id: doc.id,
            title: type === 'task' ? data.extendedName || data.name || '' : data.extendedTitle || data.title || '',
            done: type === 'task' && data.done === true,
            lastEditionDate: firstArtifactTimestamp(data.lastEditionDate, data.created),
        }
    }
    const watch = (collectionPath, type) =>
        db
            .collection(collectionPath)
            .where(field, 'array-contains', token)
            .onSnapshot(
                snapshot => {
                    state[`${type}s`] = snapshot.docs.map(doc => toLink(type, doc))
                    emit()
                },
                reportListenerError(`${type} backlinks`, projectId, onError)
            )
    const unsubs = [watch(`items/${projectId}/tasks`, 'task'), watch(`noteItems/${projectId}/notes`, 'note')]
    return () => unsubs.forEach(unsub => unsub())
}

// The newest entries of the artifact's history (written by Cloud Functions), newest first.
export const ARTIFACT_HISTORY_PAGE_SIZE = 50

export function watchArtifactHistory(projectId, artifactId, onChange, onError) {
    const db = getDb()
    if (!db || !projectId || !artifactId) return () => {}
    return db
        .collection(getArtifactHistoryCollectionPath(projectId, artifactId))
        .orderBy('date', 'desc')
        .limit(ARTIFACT_HISTORY_PAGE_SIZE)
        .onSnapshot(
            snapshot => onChange(snapshot.docs.map(doc => mapArtifactHistoryEvent(doc.id, doc.data()))),
            reportListenerError('history', projectId, onError)
        )
}

// `null` once the artifact is known not to exist (or not to be readable).
export function watchArtifact(projectId, artifactId, onChange, onError) {
    const db = getDb()
    if (!db || !projectId || !artifactId) return () => {}
    return db.doc(getArtifactDocPath(projectId, artifactId)).onSnapshot(
        snapshot => onChange(snapshot.exists ? mapArtifactData(snapshot.id, snapshot.data()) : null),
        reportListenerError('artifact', projectId, error => {
            onChange(null)
            if (onError) onError(error)
        })
    )
}

// One version, read once (versions are immutable). `null` when it does not exist or cannot be read.
// A chat card pinned to a version reads it for its number and entry file (AT-3209).
export async function getArtifactVersion(projectId, artifactId, versionId) {
    const db = getDb()
    if (!db || !projectId || !artifactId || !versionId) return null
    try {
        const snapshot = await db.doc(`${getArtifactVersionsCollectionPath(projectId, artifactId)}/${versionId}`).get()
        return snapshot.exists ? mapArtifactVersionData(snapshot.id, snapshot.data()) : null
    } catch (_) {
        return null
    }
}

export function watchArtifactVersions(projectId, artifactId, onChange, onError) {
    const db = getDb()
    if (!db || !projectId || !artifactId) return () => {}
    return db
        .collection(getArtifactVersionsCollectionPath(projectId, artifactId))
        .onSnapshot(
            snapshot =>
                onChange(
                    snapshot.docs
                        .map(doc => mapArtifactVersionData(doc.id, doc.data()))
                        .sort((left, right) => right.versionNumber - left.versionNumber)
                ),
            reportListenerError('versions', projectId, onError)
        )
}

// The serveArtifact function's own URL. It is deliberately a different origin from the app's:
// an HTML artifact must never run on my.alldone.app (see functions/Artifacts/serveArtifact.js).
export function getArtifactServeBaseUrl() {
    const projectId = getFirebaseProjectId()
    const region = getFunctionsRegion()
    if (!projectId || !region) return null
    return shouldUseFirebaseEmulators()
        ? `http://127.0.0.1:5001/${projectId}/${region}/${SERVE_ARTIFACT_FUNCTION}`
        : `https://${region}-${projectId}.cloudfunctions.net/${SERVE_ARTIFACT_FUNCTION}`
}

// `bridge` asks for the address the app frames a data-bound page at: serveArtifact answers it with
// the locked-down policy of the live data bridge (functions/Artifacts/artifactDataBridge.js).
export function getArtifactUrl(projectId, artifact, { versionId = null, path, bridge = false } = {}) {
    if (!artifact) return null
    const url = buildArtifactServeUrl(getArtifactServeBaseUrl(), {
        projectId,
        artifactId: artifact.id,
        serveSecret: artifact.serveSecret,
        versionId,
        path: path === undefined ? artifact.entryPath : path,
    })
    return url && bridge ? `${url}?${ARTIFACT_BRIDGE_QUERY_PARAM}=1` : url
}

// The address people share: artifacts.alldone.app/{token}/ in production, serveArtifact's own URL
// elsewhere. Null while the artifact has no public link.
export function getArtifactPublicUrl(artifact) {
    const token = artifact?.publicLink?.token
    if (!token) return null
    return buildArtifactPublicUrl(
        resolveArtifactPublicBaseUrl(getFirebaseProjectId(), getArtifactServeBaseUrl()),
        token
    )
}

// action: 'enable' | 'disable' | 'change' (functions/Artifacts/artifactStore.js).
export function setArtifactPublicLink(projectId, artifactId, action) {
    return runHttpsCallableFunction('setArtifactPublicLink', { projectId, artifactId, action })
}

// "Live project data" on or off; only the owner may (the server checks).
export function setArtifactDataAccess(projectId, artifactId, enabled) {
    return runHttpsCallableFunction('setArtifactDataAccess', { projectId, artifactId, enabled })
}

export function getTotalFileBytes(files) {
    return Array.from(files || []).reduce((total, file) => total + (Number(file?.size) || 0), 0)
}

export function isArtifactUploadTooLarge(files) {
    return getTotalFileBytes(files) > MAX_ARTIFACT_UPLOAD_BYTES
}

export function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
            const result = String(reader.result || '')
            const comma = result.indexOf(',')
            resolve(comma >= 0 ? result.slice(comma + 1) : '')
        }
        reader.onerror = () => reject(reader.error || new Error('Could not read the file'))
        reader.readAsDataURL(file)
    })
}

// One artifact per call. `artifactId` adds a version to an existing artifact instead.
export async function uploadArtifactFiles({ projectId, files, artifactId = null, isPrivate = false, title }) {
    const fileList = Array.from(files || [])
    if (fileList.length === 0) return null
    if (isArtifactUploadTooLarge(fileList)) {
        const error = new Error('The upload is larger than 20 MB.')
        error.code = 'too-large'
        throw error
    }

    const encoded = await Promise.all(
        fileList.map(async file => ({ path: file.name, base64: await readFileAsBase64(file) }))
    )
    const result = await runHttpsCallableFunction(
        'commitArtifactVersion',
        { projectId, artifactId, files: encoded, isPrivate, title },
        { timeout: UPLOAD_TIMEOUT_MS }
    )
    updateQuotaTraffic(projectId, store.getState().loggedUser.uid, getTotalFileBytes(fileList) / 1024 / 1024)
    return result
}

// Metadata edits and deletes work offline like any other Firestore write: the caller continues as
// soon as the write is queued instead of waiting for a server ack that cannot arrive (AT-2340).
export function updateArtifactMetadata(projectId, artifactId, patch) {
    const write = getDb()
        .doc(getArtifactDocPath(projectId, artifactId))
        .update({
            ...patch,
            lastEditorId: store.getState().loggedUser.uid,
            lastEditionDate: Date.now(),
        })
    return awaitWriteAck(write, 'artifact metadata')
}

// Private means visible to the owner only. firestore.rules lets a write through only when the new
// audience still includes the writer, so in practice only the owner can make an artifact private.
export function setArtifactPrivacy(projectId, artifact, isPrivate) {
    const ownerId = artifact.userId || store.getState().loggedUser.uid
    const isPublicFor = buildArtifactIsPublicFor(isPrivate, ownerId)
    // The artifact's chat follows it, like a note's or a skill's: a private artifact has a private
    // conversation. The chat write only happens when that chat exists.
    updateChatPrivacy(projectId, artifact.id, 'artifacts', isPublicFor).catch(error =>
        console.warn('[artifacts] chat privacy update failed', { projectId, error })
    )
    return updateArtifactMetadata(projectId, artifact.id, { isPrivate, isPublicFor })
}

// The assistant that answers in the artifact's chat. Choosing one is not an edit of the artifact,
// so the edition stamps stay where they are.
export async function setArtifactAssistant(projectId, artifactId, assistantId) {
    const batch = new BatchWrapper(getDb())
    batch.update(getDb().doc(getArtifactDocPath(projectId, artifactId)), { assistantId })
    await updateChatAssistantWithoutFeeds(projectId, artifactId, assistantId, batch)
    await awaitWriteAck(batch.commit(), 'artifact assistant')
}

export function updateArtifactLastCommentData(projectId, artifactId, lastComment, lastCommentType) {
    const write = getDb()
        .doc(getArtifactDocPath(projectId, artifactId))
        .update({
            [`commentsData.lastComment`]: lastComment,
            [`commentsData.lastCommentType`]: lastCommentType,
            [`commentsData.amount`]: firebase.firestore.FieldValue.increment(1),
        })
    return awaitWriteAck(write, 'artifact last comment')
}

export async function resetArtifactLastCommentData(projectId, artifactId) {
    const artifact = await getArtifactData(projectId, artifactId)
    if (!(artifact?.commentsData?.amount > 0)) return
    await awaitWriteAck(
        getDb()
            .doc(getArtifactDocPath(projectId, artifactId))
            .update({
                [`commentsData.lastComment`]: null,
                [`commentsData.lastCommentType`]: null,
                [`commentsData.amount`]: 0,
            }),
        'artifact last comment reset'
    )
}

// The deleted document is what the server's delete trigger sees, and it names no deleter, so the
// deleter is stamped first (the "deleted artifact" line in Updates, functions/Artifacts/artifactFeeds.js).
// Two writes, issued in order and neither awaited before the other, so a delete made offline is
// queued like before; one batch would not do, because the trigger sees the document as it was before
// the batch.
export function deleteArtifact(projectId, artifactId) {
    const ref = getDb().doc(getArtifactDocPath(projectId, artifactId))
    ref.update({
        [ARTIFACT_DELETION_STAMP_FIELD]: buildArtifactDeletionStamp({ userId: store.getState().loggedUser.uid }),
    }).catch(error => console.warn('[artifacts] could not stamp the deletion', { projectId, error }))
    return awaitWriteAck(ref.delete(), 'artifact delete')
}

export function restoreArtifactVersion(projectId, artifactId, versionId) {
    return runHttpsCallableFunction('restoreArtifactVersion', { projectId, artifactId, versionId })
}

// Copies a chat or note attachment into a new private artifact. Only the URL travels: the server
// reads the file it already stores, after checking the URL's own download token.
export function saveAttachmentAsArtifact(projectId, url, fileName) {
    return runHttpsCallableFunction('saveAttachmentAsArtifact', { projectId, url, fileName })
}
