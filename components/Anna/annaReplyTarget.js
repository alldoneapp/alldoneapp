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

const id = '[a-zA-Z0-9_-]{1,200}'
const TASK_CHAT_PATH = new RegExp(`^/projects/(${id})/tasks/(${id})/chat$`)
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
