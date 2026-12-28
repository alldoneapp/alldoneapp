'use strict'

/**
 * The object a notice in a conversation is about (AT-3395).
 *
 * Anna's notices ("AT-12 is done", "your VM finished", "I started the template") are written into the
 * conversation the work was asked for in, which can belong to another project than the work itself.
 * The message then names that object in a structured `sourceObject`, so the chat can show the project's
 * colour and name (components/ChatsView/ChatDV/EditorView/messageProject.js) without reading the
 * notice's words or link. It is a reference only: it grants no access and asks for nothing. A notice
 * that asks for an answer in the task carries `replyTarget` as well (noticeReplyTarget.js).
 */

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value)

/**
 * @param {{ projectId: string, objectType?: string, objectId: string }} object
 * @returns {{ sourceObject: object }|undefined} options for createInitialStatusMessage; nothing when
 *          the object is not fully known
 */
function sourceObjectFields({ projectId, objectType = 'tasks', objectId } = {}) {
    if (!validId(projectId) || !validId(objectId) || !validId(objectType)) return undefined
    return { sourceObject: { projectId, objectType, objectId } }
}

module.exports = { sourceObjectFields }
