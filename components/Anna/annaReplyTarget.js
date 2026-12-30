// AT-3244: what opens the task's comment popup instead of its detail view.
//
// The comment popup (RichCommentModal) shows the whole task chat, its VM question/approval card and
// the workflow buttons, so the user can answer right where they are instead of leaving the current
// view for the task detail view. Two Anna entry points use it:
//
// - an activity card about new messages in a task chat (its target is `/projects/p/tasks/t/chat`;
//   cards about task changes only, without a message, keep opening the task's properties), and
// - the task link in a server notice that asks the user to answer in the task (a VM waiting for
//   input/approval, a template waiting for a message, a delegated task ready for review). Those
//   notices carry a structured `replyTarget` (functions/Assistant/noticeReplyTarget.js), so the
//   decision never depends on the notice's localized wording. Every other task link in a message
//   keeps opening the detail view.
//
// AT-3252 (decided with the product owner, 2026-12-10): every activity card about a chat TOPIC opens
// that topic's comment popup too, e.g. the Daily Briefing (`DailyBriefing_<uid>_<date>`), the Gold
// notice or a WhatsApp day topic. The assistant line already opened the same topic in the popup,
// so the card opening the topic's detail view read as "sometimes the popup, sometimes the details".
// A topic is recognised by its chat object's stored `type` (checked by resolveAnnaActivityPath),
// or, when that read could not answer (offline), by the type the card itself shows. Goal, note and
// contact cards keep opening their object.
//
// AT-3373 (decided with the product owner, 2026-12-27): on a phone, where a screen replaces the
// chat, every activity card about an artifact itself ("created artifact", a new version, …) opens the
// artifact in a popup over the chat (ArtifactPopup). Since AT-3426 so does the chat alone in a wide window.
// In Both it opens beside the chat as before. A card with a message in the artifact's chat (`…/chat`)
// opens that chat's screen everywhere.

const id = '[a-zA-Z0-9_-]{1,200}'
const TASK_CHAT_PATH = new RegExp(`^/projects/(${id})/tasks/(${id})/chat$`)
const TOPIC_CHAT_PATH = new RegExp(`^/projects/(${id})/chats/(${id})/chat$`)
const ARTIFACT_PATH = new RegExp(`^/projects/(${id})/artifacts/(${id})$`)
const validId = value => typeof value === 'string' && new RegExp(`^${id}$`).test(value)

/** `{ projectId, objectType: 'tasks', objectId }` for a task chat path, else null. */
export function parseTaskChatPath(path) {
    const match = typeof path === 'string' ? path.match(TASK_CHAT_PATH) : null
    return match ? { projectId: match[1], objectType: 'tasks', objectId: match[2] } : null
}

export const getTaskChatPath = (projectId, objectId) => `/projects/${projectId}/tasks/${objectId}/chat`

/**
 * The task chat a message asks the user to answer in (its structured `replyTarget`), as a path,
 * or '' when the message asks for nothing.
 */
export function getAnnaReplyPath(message) {
    const target = message?.replyTarget
    if (!target || typeof target !== 'object') return ''
    if ((target.objectType || 'tasks') !== 'tasks') return ''
    if (!validId(target.projectId) || !validId(target.objectId)) return ''
    return getTaskChatPath(target.projectId, target.objectId)
}

/**
 * Whether a click on `path` should open the task's comment popup.
 * @param {string} path the (resolved) path the link opens
 * @param {{ activityCard?: boolean, replyPath?: string }} source where the link was clicked
 */
export function opensInTaskChatPopup(path, { activityCard = false, replyPath = '' } = {}) {
    if (!parseTaskChatPath(path)) return false
    if (activityCard) return true
    return !!replyPath && replyPath === path
}

/** `{ projectId, objectType: 'topics', objectId }` for a chat object path, else null. */
export function parseTopicChatPath(path) {
    const match = typeof path === 'string' ? path.match(TOPIC_CHAT_PATH) : null
    return match ? { projectId: match[1], objectType: 'topics', objectId: match[2] } : null
}

/**
 * What a click on `path` opens in a comment popup instead of a detail view, or null to navigate.
 * @param {string} path the (resolved) path the link opens
 * @param {{ activityCard?: boolean, replyPath?: string, objectType?: string, cardType?: string }} source
 *        where the link was clicked: `objectType` is the type resolveAnnaActivityPath read from the
 *        target, `cardType` the type the activity card shows (only used when the read could not tell)
 * @returns {{ projectId: string, objectType: 'tasks'|'topics', objectId: string } | null}
 */
export function getAnnaChatPopupTarget(path, source = {}) {
    if (opensInTaskChatPopup(path, source)) return parseTaskChatPath(path)
    if (!source.activityCard) return null
    const topic = parseTopicChatPath(path)
    if (!topic) return null
    const type = source.objectType || source.cardType
    return type === 'topics' ? topic : null
}

/**
 * The artifact a click on `path` opens in a popup over the chat, or null to navigate (AT-3373, AT-3426).
 * @param {string} path the (resolved) path the link opens
 * @param {{ activityCard?: boolean, overChat?: boolean }} source where the link was clicked; `overChat`: the
 *        chat stands alone there (a phone, or the assistant alone in a wide window)
 * @returns {{ projectId: string, artifactId: string } | null}
 */
export function getAnnaArtifactPopupTarget(path, { activityCard = false, overChat = false } = {}) {
    if (!activityCard || !overChat) return null
    const match = typeof path === 'string' ? path.match(ARTIFACT_PATH) : null
    return match ? { projectId: match[1], artifactId: match[2] } : null
}
