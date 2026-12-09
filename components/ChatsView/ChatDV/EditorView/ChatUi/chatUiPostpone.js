import { translate } from '../../../../../i18n/TranslationService'
import { localizedMoment } from '../../../../../i18n/localizedMoment'

// "Verschieben" on a chat task card (AT-3243) opens the app's own Postpone popup for that task
// (DueDateSinglePopup, mounted globally in RootView, the same one a task row opens on swipe), so the
// person picks the date. Opening and cancelling write nothing; the date is saved by the popup's own
// flow (setTaskDueDate / setTaskToBacklog through postponeTaskWithMotion), never by the card. The card
// records no outcome for it, so Done stays available afterwards.

// Lazy for the same reason as ChatUiObjectCard.js: tests that render a message need no full store.
const reduxStore = () => require('../../../../../redux/store').default
const reduxActions = () => require('../../../../../redux/actions')

/** Opens the Postpone popup for `task` (the live task, as `watchTask` maps it). Returns false if it could not. */
export function openTaskPostponePicker({ projectId, task }) {
    if (!projectId || !task?.id) return false
    const { showSwipeDueDatePopup, setSwipeDueDatePopupData } = reduxActions()
    // The task's own due date, as the server's postpone did: not the observer or review date.
    reduxStore().dispatch([
        showSwipeDueDatePopup(),
        setSwipeDueDatePopupData({ projectId, task, isObservedTask: false, isToReviewTask: false }),
    ])
    return true
}

const SOMEDAY = Number.MAX_SAFE_INTEGER

/**
 * The feedback line once a date was picked: '' while the due date is still the one the popup opened
 * with (open, or cancelled), else where the task went. Read from the live task, so it says what was
 * actually stored.
 */
export function postponedText(openedWithDueDate, task) {
    if (!task) return ''
    const now = Number(task.dueDate)
    if (!Number.isFinite(now) || now === Number(openedWithDueDate)) return ''
    if (now >= SOMEDAY) return translate('chat_ui_postponed_someday')
    // In the reader's language ("Mo., 14. Dez. 2026"); the app keeps moment's global locale English.
    return translate('chat_ui_postponed_to', { date: localizedMoment(now).format('ddd, ll') })
}
