'use strict'

const { canAccessObject, getObjectDocPath, isProjectMemberData } = require('../shared/privacyAccess')
const { chatCommentTextForReaders } = require('../Assistant/chatUi/chatUiText')
const { loadLinkTitles, renderPlainText } = require('../shared/plainText')
const { getBaseUrl } = require('../Utils/HelperFunctionsCloud')

// What a red item says in a push notification (PT-5882), read at the time of sending with the access the
// recipient has now.

const GLOBAL_PROJECT_ID = 'globalProject'
const MAX_NAME_LENGTH = 120
const MAX_TEXT_LENGTH = 300
// These have no visibility of their own: every member of the project sees them.
const PROJECT_WIDE_TYPES = new Set(['projects', 'users', 'assistants'])

const FEED_PATHS = {
    tasks: (projectId, id) => `/projects/${projectId}/tasks/${id}/properties`,
    goals: (projectId, id) => `/projects/${projectId}/goals/${id}/properties`,
    notes: (projectId, id) => `/projects/${projectId}/notes/${id}/editor`,
    contacts: (projectId, id) => `/projects/${projectId}/contacts/${id}/properties`,
    artifacts: (projectId, id) => `/projects/${projectId}/artifacts/${id}`,
    topics: (projectId, id) => `/projects/${projectId}/chats/${id}/chat`,
}

const NO_LINKS = { titles: new Map(), appBaseUrl: '' }

const getRawName = object => object?.extendedName || object?.name || object?.title || object?.displayName || ''
const toName = (raw, links = NO_LINKS) => renderPlainText(raw, { links, maxLength: MAX_NAME_LENGTH }).text
const nameOf = object => toName(getRawName(object))

/** The object's name and the text as the app shows them: mentions, links, hashtags and files as words. */
async function toPlainTexts(read, user, object, rawText) {
    const rawName = getRawName(object)
    const db = {
        doc: path => ({ get: () => read(path).then(data => ({ exists: !!data, data: () => data })) }),
    }
    const links = await loadLinkTitles(db, user.uid, [rawName, rawText], getBaseUrl())
    return {
        objectName: toName(rawName, links),
        text: renderPlainText(rawText, { links, maxLength: MAX_TEXT_LENGTH, isMarkdown: true }).text,
    }
}

/** Reads every document at most once, for all recipients of one run. */
function createReader(db) {
    const reads = new Map()
    return path => {
        if (!reads.has(path)) {
            reads.set(
                path,
                db
                    .doc(path)
                    .get()
                    .then(doc => (doc.exists ? doc.data() : null))
            )
        }
        return reads.get(path)
    }
}

async function getAuthorName(read, projectId, authorId, fromAssistant) {
    if (typeof authorId !== 'string' || !/^[\w@-]+$/.test(authorId)) return ''
    const user = fromAssistant ? null : await read(`users/${authorId}`)
    const author =
        user ||
        (await read(`assistants/${projectId}/items/${authorId}`)) ||
        (await read(`assistants/${GLOBAL_PROJECT_ID}/items/${authorId}`))
    return nameOf(author)
}

async function readRedMessage(read, user, { projectId, commentId }) {
    const notification = await read(`chatNotifications/${projectId}/${user.uid}/${commentId}`)
    if (notification?.followed !== true) return null
    const { chatId, chatType } = notification
    if (!chatId || !chatType) return null
    const [chat, comment] = await Promise.all([
        read(`chatObjects/${projectId}/chats/${chatId}`),
        read(`chatComments/${projectId}/${chatType}/${chatId}/comments/${commentId}`),
    ])
    if (!comment || !canAccessObject(chat, user.uid)) return null
    const { gmailData } = comment
    return {
        // E-mails arrive in numbers, like updates.
        isMessage: !gmailData,
        list: 'chats',
        objectId: chatId,
        ...(await toPlainTexts(read, user, chat, chatCommentTextForReaders(comment, user.uid))),
        author: gmailData
            ? toName(gmailData.fromName || gmailData.fromEmail)
            : await getAuthorName(read, projectId, comment.creatorId, comment.fromAssistant),
        path: `/projects/${projectId}/${chatType === 'topics' ? 'chats' : chatType}/${chatId}/chat`,
    }
}

async function readRedUpdate(read, user, { projectId, objectType, objectId, feedId }) {
    const counter = await read(`feedsCount/${projectId}/${user.uid}/followed`)
    const feeds = counter?.[objectType]?.[objectId]
    const feed = feeds?.[feedId]?.feed
    if (!feed || (feeds.isPrivate && feeds.isPrivate !== user.uid)) return null

    const objectPath = getObjectDocPath(projectId, objectType, objectId)
    let object = objectPath ? await read(objectPath) : null
    if (!PROJECT_WIDE_TYPES.has(objectType)) {
        // A deleted object leaves its last state behind, with the same visibility.
        object = object || (await read(`feedsObjectsLastStates/${projectId}/${objectType}/${objectId}`))
        if (object && !canAccessObject(object, user.uid)) return null
    }
    return {
        isMessage: false,
        list: 'updates',
        objectId,
        ...(await toPlainTexts(read, user, object, feed.entryText)),
        author: await getAuthorName(read, projectId, feed.creatorId, false),
        path: FEED_PATHS[objectType]?.(projectId, objectId) || '/updates/followed',
    }
}

/** The red item behind a queue entry, or null when it is read, gone, or not the recipient's to see. */
async function readRedItem(read, user, entry) {
    const { projectId } = entry
    // The app counts neither of these (utils/notificationBadges.js).
    if ([...(user.archivedProjectIds || []), ...(user.templateProjectIds || [])].includes(projectId)) return null
    const project = await read(`projects/${projectId}`)
    if (!isProjectMemberData(project, user.uid)) return null
    const item = await (entry.kind === 'chat' ? readRedMessage : readRedUpdate)(read, user, entry)
    return item && { ...item, key: `${projectId}/${item.objectId}`, projectName: nameOf(project) }
}

module.exports = { createReader, readRedItem }
