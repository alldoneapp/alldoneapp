import moment from 'moment'

import { translate } from '../../../../../i18n/TranslationService'
import { getMustApplyText } from '../../../../TaskListView/DailyPlan/dailyPlanText'

// What an action on a chat card will do, in the reader's language. The facts come from the HOST
// wording the server wrote when it stored the card (`ui.actions[componentId].host`, derived from the
// real task, draft, event or plan, never from the model's label; functions/Assistant/chatUi/
// chatUiActions.js). The server's English `host.text` is the fallback for a kind this app does not
// know yet.

const MAX_NAMES = 3

const list = (values, max = MAX_NAMES) => {
    const items = (Array.isArray(values) ? values : []).filter(value => typeof value === 'string' && value)
    const shown = items.slice(0, max).join(', ')
    return items.length > max ? `${shown} +${items.length - max}` : shown
}

const day = dateKey => moment(dateKey, 'YYYY-MM-DD').format('ddd D MMM YYYY')

const when = to =>
    to === 'tomorrow'
        ? translate('chat_ui_when_tomorrow')
        : to === 'nextWeek'
          ? translate('chat_ui_when_nextWeek')
          : typeof to === 'string'
            ? day(to)
            : ''

const eventWindow = (start, end) => {
    const from = moment(Number(start))
    const to = moment(Number(end))
    if (!from.isValid() || !to.isValid()) return ''
    return `${from.format('ddd D MMM YYYY, HH:mm')}–${to.format(from.isSame(to, 'day') ? 'HH:mm' : 'ddd D MMM, HH:mm')}`
}

const join = parts => parts.filter(Boolean).join(' ')

/** `result`: what an action that ran did, where that can differ from what the card offered. */
export function describeHostAction(spec, result = null) {
    const host = spec?.host
    if (!host || typeof host !== 'object') return ''
    switch (host.kind) {
        case 'completeTask':
            return translate('chat_ui_host_completeTask', { task: host.taskName })
        case 'startTaskWorkflow':
            return translate('chat_ui_host_startTaskWorkflow', { task: host.taskName, step: host.stepName || '–' })
        case 'postponeTask':
            return translate('chat_ui_host_postponeTask', { task: host.taskName, when: when(host.to) })
        case 'createTask':
            return join([
                host.name
                    ? translate('chat_ui_host_createTask', { name: host.name, project: host.projectName })
                    : translate('chat_ui_host_createTaskIn', { project: host.projectName }),
                host.dueDate ? `(${translate('chat_ui_host_due', { date: day(host.dueDate) })})` : '',
            ])
        case 'applyDailyPlan':
            return join([
                translate('chat_ui_host_applyDailyPlan', {
                    planned: host.plannedCount ?? 0,
                    postponed: host.postponedCount ?? 0,
                }),
                list(host.plannedNames) ? `(${list(host.plannedNames)})` : '',
            ])
        case 'undoDailyPlan':
            return translate('chat_ui_host_undoDailyPlan', {
                planned: host.plannedCount ?? 0,
                postponed: host.postponedCount ?? 0,
            })
        case 'applyDayPlan':
            // AT-3354: the words of the dialog's own button, "Postpone 12" / "Set 5 Must and 3 Should".
            return host.step === 'postpone'
                ? translate('dailyPlan suggestion apply', { count: result?.appliedCount ?? host.postponeCount ?? 0 })
                : host.mustCount || host.shouldCount
                  ? getMustApplyText({ mustCount: host.mustCount ?? 0, shouldCount: host.shouldCount ?? 0 })
                  : translate('dailyPlan must clear')
        case 'createCalendarEvent':
            return join([
                translate('chat_ui_host_createCalendarEvent', {
                    summary: host.summary,
                    when: eventWindow(host.start, host.end),
                }),
                list(host.attendees, 5) ? translate('chat_ui_host_with', { people: list(host.attendees, 5) }) : '',
            ])
        case 'sendEmailDraft': {
            const recipients = list([...(host.to || []), ...(host.cc || []).map(address => `${address} (cc)`)], 5)
            return join([
                translate('chat_ui_host_sendEmailDraft', {
                    subject: host.subject || '–',
                    recipients: recipients || 'Bcc',
                }),
                host.bccCount ? translate('chat_ui_host_bcc', { count: host.bccCount }) : '',
                host.account ? translate('chat_ui_host_from', { account: host.account }) : '',
            ])
        }
        case 'archiveEmail':
            return translate('chat_ui_host_archiveEmail', { subject: host.subject || '–', from: host.from || '–' })
        default:
            return typeof host.text === 'string' ? host.text : ''
    }
}

/**
 * The fixed label of an action's button, from the translation files, never the model's words. Handing
 * a task to its first workflow step names that step (server-derived `host.stepName`, AT-3241), so the
 * button never reads like a completion.
 */
export const actionLabel = (name, spec) =>
    name === 'startTaskWorkflow' && spec?.host?.stepName
        ? translate('chat_ui_action_startTaskWorkflow_to', { step: spec.host.stepName })
        : translate(`chat_ui_action_${name}`)
