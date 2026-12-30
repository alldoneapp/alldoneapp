'use strict'

// AT-3428: the few actions Anna confirms by mail before doing them.
//
// Only a run that has read text from somebody else (emailForeignContent.js) asks at all, because such
// text can hold instructions the account holder never saw. It then asks before what reaches people
// outside the mail, cannot be taken back, or starts a run that would no longer be watched:
//   - calendar invitations to people who are neither in the mail nor named by the sender, changes to
//     calendar events Anna did not create in this conversation, public bookings
//   - deletions, and publishing an artifact by link
//   - VM runs, workflow moves, other assistants, scheduled assistant work and assistant settings
//   - tools of connected MCP servers and typing or clicking in the browser (their effect is unknown)
//   - opening an address that neither the mail nor a tool result contains: private data could be in it
// Everything else (tasks, notes, contacts, goals, drafts, reading) runs without a question.
//
// The question is written here, not by the model: the sender must see the exact action that a "Ja"
// will run.

const { normalizeEmailAddressList } = require('./emailChannelHelpers')

const CONFIRMATION_REQUIRED = 'confirmation_required'
const MAX_PENDING_ACTIONS = 5
const MAX_DETAILS_LENGTH = 4000

const TOOLS_THAT_START_RUNS = new Set([
    'execute_task_in_vm',
    'move_task_workflow_step',
    'create_assistant',
    'update_assistant_settings',
    'create_assistant_task',
    'update_assistant_task',
    'update_heartbeat_settings',
])
const TOOLS_WITH_UNKNOWN_EFFECT = new Set(['book_public_meeting', 'browser_click', 'browser_type'])
const TOOLS_THAT_OPEN_ADDRESSES = new Set(['fetch_url', 'browser_navigate'])
const REMOVING_LABELS = new Set(['TRASH', 'SPAM'])
// Reading a file of the thread brings in foreign text even when the mail itself had none (an image).
const TOOLS_THAT_READ_FILES = new Set(['get_chat_attachment', 'read_chat_document', 'search_chat_document'])

function createEmailActionGuard({ foreignContent = false, ownText = '', participants = {}, editableEvents } = {}) {
    return {
        foreignContent,
        ownText: String(ownText || '').toLowerCase(),
        knownEmails: normalizeEmailAddressList([
            participants.senderEmail,
            ...(participants.toEmails || []),
            ...(participants.ccEmails || []),
        ]),
        isEditableEvent: eventId => (editableEvents?.() || []).some(event => event.eventId === eventId),
        labels: new Map(),
        pendingActions: [],
    }
}

function listOutsideAttendees(guard, attendees) {
    return normalizeEmailAddressList(Array.isArray(attendees) ? attendees : []).filter(
        email => !guard.knownEmails.includes(email) && !guard.ownText.includes(email)
    )
}

// Only text the model did not write itself counts, otherwise its own refused call would vouch for the
// address on the second try.
function isAddressInConversation(url, conversation = []) {
    const address = String(url || '')
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '')
    if (!address) return false
    return conversation.some(entry => {
        const [role, content] = Array.isArray(entry) ? entry : [entry?.role, entry?.content]
        if (role === 'assistant') return false
        const text = typeof content === 'string' ? content : JSON.stringify(content || '')
        const index = text.indexOf(address)
        // The whole address, not the beginning of a longer one the model shortened or extended.
        return index >= 0 && !/[\w%=&?#-]/.test(text[index + address.length] || '')
    })
}

function needsConfirmation(guard, toolName, toolArgs = {}, conversation = []) {
    if (!guard?.foreignContent) return false
    if (toolName === 'create_calendar_event') return listOutsideAttendees(guard, toolArgs.attendees).length > 0
    if (toolName === 'update_calendar_event') {
        return !guard.isEditableEvent(toolArgs.eventId) || listOutsideAttendees(guard, toolArgs.attendees).length > 0
    }
    if (toolName === 'update_artifact') return toolArgs.publicLink === true
    if (toolName === 'update_gmail_email') {
        return (toolArgs.addLabelIds || []).some(label => REMOVING_LABELS.has(String(label).toUpperCase()))
    }
    if (TOOLS_THAT_OPEN_ADDRESSES.has(toolName)) return !isAddressInConversation(toolArgs.url, conversation)
    return (
        TOOLS_THAT_START_RUNS.has(toolName) ||
        TOOLS_WITH_UNKNOWN_EFFECT.has(toolName) ||
        /^(?:delete_|remove_knowledge_|talk_to_assistant_|mcp_)/.test(toolName)
    )
}

const LANGUAGES = {
    en: {
        intro: 'Please confirm before I do this:',
        outro: 'Just reply "Yes". I ask because this conversation contains forwarded, quoted or attached text that somebody else wrote.',
        done: 'Done',
        failed: 'Did not work',
        senderOnly:
            '(I sent this answer only to you: the email contains text from somebody else, and I used your private data for it.)',
        actions: {
            create_calendar_event: 'Create a calendar event and send the invitations',
            update_calendar_event: 'Change a calendar event',
            delete: 'Delete',
            execute_task_in_vm: 'Start work in a VM',
            other: 'Run',
        },
    },
    de: {
        intro: 'Bitte bestätige kurz, bevor ich das mache:',
        outro: 'Antworte einfach mit „Ja“. Ich frage nach, weil in dieser Unterhaltung weitergeleiteter, zitierter oder angehängter Text von jemand anderem steckt.',
        done: 'Erledigt',
        failed: 'Hat nicht geklappt',
        senderOnly:
            '(Diese Antwort geht nur an dich: Die E-Mail enthält Text von jemand anderem, und ich habe dafür deine privaten Daten benutzt.)',
        actions: {
            create_calendar_event: 'Termin anlegen und Einladungen verschicken',
            update_calendar_event: 'Termin ändern',
            delete: 'Löschen',
            execute_task_in_vm: 'Arbeit in einer VM starten',
            other: 'Ausführen',
        },
    },
    es: {
        intro: 'Confirma, por favor, antes de que lo haga:',
        outro: 'Responde simplemente «Sí». Pregunto porque esta conversación contiene texto reenviado, citado o adjunto de otra persona.',
        done: 'Hecho',
        failed: 'No ha funcionado',
        senderOnly:
            '(Esta respuesta es solo para ti: el correo contiene texto de otra persona y he usado tus datos privados.)',
        actions: {
            create_calendar_event: 'Crear un evento y enviar las invitaciones',
            update_calendar_event: 'Cambiar un evento',
            delete: 'Eliminar',
            execute_task_in_vm: 'Iniciar un trabajo en una VM',
            other: 'Ejecutar',
        },
    },
}

// `users.language` holds a code or an English language name.
function getLanguageCode(language = '') {
    const value = String(language || '').toLowerCase()
    if (/^(?:de|ger)/.test(value)) return 'de'
    return /^(?:es|spa)/.test(value) ? 'es' : 'en'
}

const textsFor = language => LANGUAGES[getLanguageCode(language)]

const LABEL_ID_KEYS = [
    'eventId',
    'id',
    'contactId',
    'artifactId',
    'taskId',
    'documentId',
    'contributionId',
    'messageId',
]
const LABEL_NAME_KEYS = ['summary', 'title', 'name', 'displayName', 'fileName', 'subject']

// Remembers what the ids in tool results are called, so "delete event x7f3" can name the event.
function rememberLabels(guard, value, depth = 0) {
    if (!guard || !value || typeof value !== 'object' || depth > 6) return
    if (!Array.isArray(value)) {
        const name = LABEL_NAME_KEYS.map(key => value[key]).find(text => typeof text === 'string' && text.trim())
        const start = value.start?.dateTime || value.start?.date || (typeof value.start === 'string' ? value.start : '')
        LABEL_ID_KEYS.forEach(key => {
            if (name && typeof value[key] === 'string' && value[key]) {
                guard.labels.set(value[key], [name.trim().slice(0, 200), start].filter(Boolean).join(', '))
            }
        })
    }
    Object.values(value).forEach(child => rememberLabels(guard, child, depth + 1))
}

function formatValue(value) {
    if (Array.isArray(value)) return value.map(formatValue).join(', ')
    if (value && typeof value === 'object') return value.email || value.dateTime || value.date || JSON.stringify(value)
    return String(value)
}

function summarizeAction(guard, toolName, toolArgs = {}, language = '') {
    const { actions } = textsFor(language)
    const action =
        actions[toolName] || (/^(?:delete_|remove_)/.test(toolName) ? `${actions.delete} (${toolName})` : null)
    const details = Object.entries(toolArgs)
        .filter(([, value]) => value !== undefined && value !== null && value !== '')
        .map(([key, value]) => {
            const text = formatValue(value)
            const label = guard.labels.get(text)
            return `   ${key}: ${label ? `${label} (${text})` : text}`
        })
    return [action || `${actions.other}: ${toolName}`, ...details].join('\n')
}

// Refuses the call for now and keeps it for the question. The result tells the model to go on.
function holdForConfirmation(guard, toolName, toolArgs, language) {
    const summary = summarizeAction(guard, toolName, toolArgs, language)
    if (summary.length > MAX_DETAILS_LENGTH || guard.pendingActions.length >= MAX_PENDING_ACTIONS) {
        return {
            success: false,
            code: 'not_available_by_email',
            message:
                'Not executed: this action is too large, or there are too many, to be confirmed by email. Tell the sender to ask for it in the Alldone app.',
        }
    }
    if (!guard.pendingActions.some(action => action.summary === summary)) {
        guard.pendingActions.push({ toolName, toolArgs, summary })
    }
    return {
        success: false,
        code: CONFIRMATION_REQUIRED,
        message:
            'Not executed yet: the sender has to confirm this action first. The server adds the question with all details to your reply. Do not repeat the call and do not say that it was done; finish the rest and say in one short sentence what you prepared.',
    }
}

// The arguments can hold anything, also Markdown from somebody else's text. A code block shows them as
// they are; its fence is longer than any inside it, so they cannot end it.
function formatSummary(summary) {
    const [action, ...details] = String(summary || '').split('\n')
    if (details.length === 0) return action
    const longest = Math.max(2, ...(summary.match(/`+/g) || []).map(ticks => ticks.length))
    const fence = '`'.repeat(longest + 1)
    return [action, fence, ...details.map(line => line.replace(/^ {3}/, '')), fence].join('\n')
}

function appendConfirmationRequest(responseText, guard, language) {
    if (!guard?.pendingActions.length) return responseText
    const texts = textsFor(language)
    const list = guard.pendingActions
        .map((action, index) => `**${index + 1}.** ${formatSummary(action.summary)}`)
        .join('\n\n')
    return [responseText, texts.intro, list, texts.outro].filter(Boolean).join('\n\n')
}

function appendSenderOnlyNote(responseText, language) {
    return [responseText, textsFor(language).senderOnly].filter(Boolean).join('\n\n')
}

// The answer when the actions ran but the model could not write one.
function describeConfirmedActions(results = [], language = '') {
    const texts = textsFor(language)
    return results
        .map(
            ({ summary, result }) =>
                `${result?.success === false ? texts.failed : texts.done}: ${formatSummary(summary)}`
        )
        .join('\n\n')
}

function noteToolResult(guard, toolName, toolResult) {
    if (!guard) return
    if (TOOLS_THAT_READ_FILES.has(toolName) && toolResult?.success !== false) guard.foreignContent = true
    rememberLabels(guard, toolResult)
}

module.exports = {
    CONFIRMATION_REQUIRED,
    appendConfirmationRequest,
    appendSenderOnlyNote,
    createEmailActionGuard,
    describeConfirmedActions,
    getLanguageCode,
    holdForConfirmation,
    needsConfirmation,
    noteToolResult,
}
