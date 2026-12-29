'use strict'

const { canAccessObject, getObjectDocPath, isProjectMemberData } = require('../shared/privacyAccess')
const { chatCommentTextForReaders } = require('../Assistant/chatUi/chatUiText')
const { cleanTextMetaData, removeFormatTagsFromText, stripMarkdownForPreview } = require('../Utils/parseTextUtils')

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

function toPlainText(value, maxLength) {
    const text = stripMarkdownForPreview(cleanTextMetaData(removeFormatTagsFromText(String(value || '')), true))
    return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text
}

const nameOf = object =>
    toPlainText(object?.extendedName || object?.name || object?.title || object?.displayName, MAX_NAME_LENGTH)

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
        objectName: nameOf(chat),
        author: gmailData
            ? toPlainText(gmailData.fromName || gmailData.fromEmail, MAX_NAME_LENGTH)
            : await getAuthorName(read, projectId, comment.creatorId, comment.fromAssistant),
        text: toPlainText(chatCommentTextForReaders(comment, user.uid), MAX_TEXT_LENGTH),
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
        objectName: nameOf(object),
        author: await getAuthorName(read, projectId, feed.creatorId, false),
        text: toPlainText(feed.entryText, MAX_TEXT_LENGTH),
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
