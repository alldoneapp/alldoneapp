import { translate } from '../../../../../i18n/TranslationService'

// Why a press on a chat card failed, in the reader's own language (AT-3209). The server names the
// failure with a `reason` (ChatCardActionError in functions/Assistant/chatUi/chatUiActions.js): in the
// callable's error as `details: { reason, vars }`, and on a stored failed outcome as `errorReason` and
// `errorVars`, which every member of the chat reads. Its English `message` / `error` stays for logs,
// the model and MCP readers. `vars.detail` is what a tool or service said; it follows the sentence.
// A reason this app does not know (a newer server) shows the server's own text.
export const CHAT_UI_ERROR_REASONS = new Set([
    'signIn',
    'badRequest',
    'noChatAccess',
    'answerGone',
    'cardGone',
    'pickOption',
    'cannotPress',
    'approveOrReject',
    'formEmpty',
    'askAgain',
    'onlyOwner',
    'onlyOwnerUnknown',
    'nothingToUndo',
    'internal',
    'actionFailed',
    'fieldRequired',
    'fieldTooLong',
    'fieldDate',
    'fieldOption',
    'fieldInvalid',
    'fieldProject',
    'fieldMember',
    'taskUnavailable',
    'projectUnavailable',
    'taskNotCompleted',
    'taskAlreadyDone',
    'taskNotPostponed',
    'taskInWorkflow',
    'taskHasWorkflow',
    'taskNotYourStep',
    'taskMoved',
    'workflowChanged',
    'onlyTaskOwner',
    'workflowNotStarted',
    'taskNameMissing',
    'taskNotCreated',
    'planNotApplied',
    'planNotUndone',
    'planOtherDay',
    'planChanged',
    'undoFailed',
    'slotPassed',
    'eventNotCreated',
    'draftGone',
    'draftChanged',
    'emailNotSent',
    'emailNotArchived',
    'unknownAction',
])

// The disabled button already says this in the app's words.
const KEY_OF_REASON = { onlyOwner: 'chat_ui_only_owner' }

export function chatUiErrorText(reason, vars, fallback = '') {
    if (typeof reason !== 'string' || !CHAT_UI_ERROR_REASONS.has(reason)) return fallback
    const values = {}
    if (vars && typeof vars === 'object') {
        for (const [key, value] of Object.entries(vars)) {
            if (typeof value === 'string' && value) values[key] = value
        }
    }
    const text = translate(KEY_OF_REASON[reason] || `chat_ui_error_${reason}`, values)
    return values.detail ? `${text} (${values.detail})` : text
}
