'use strict'

/**
 * The fixed lines Anna posts about a task in another conversation, in the recipient's language
 * (AT-3082, Karsten 2026-11-18: "überall lokalisieren").
 *
 * These notices (a template's task started/finished, a delegated task ready for review or moved to
 * another step, a VM that needs input or finished) are written by the server, not by the model, so
 * they used to be English for everybody. Functions cannot import the app's `i18n/translations`, so
 * this is a small server-side table for en, de and es. Anything else falls back to English.
 *
 * Only the fixed words are translated. Task names, step names, VM questions and Anna's summaries are
 * inserted as they are (a summary is already written in the user's language by vmResultSummary).
 *
 * The `card.*` keys are the fixed words of the cards the server attaches to an answer from a tool's
 * result (chat cards, AT-3209, Assistant/chatUi/chatUiResultCards.js).
 */

const admin = require('firebase-admin')

const NOTICE_LANGUAGES = ['en', 'de', 'es']
const DEFAULT_NOTICE_LANGUAGE = 'en'

const NOTICE_STRINGS = {
    en: {
        'quote.open': '“',
        'quote.close': '”',
        'task.unnamed': 'Untitled task',

        'preconfig.start': '🚀 I started {label} for you. I will tell you here when it is done.',
        'preconfig.failed': '⚠️ {label} could not finish. The details are in the task.',
        'preconfig.waiting': '💬 {label} is ready and waits for your message in the task.',
        'preconfig.noAnswer': '✅ {label} finished without an answer to report.',
        'preconfig.done': '✅ {label} is done.',
        'preconfig.result': '✅ {label} has its result.',

        'step.open': 'Open',
        'step.done': 'Done',
        'step.review': 'Review',
        'step.workflow': 'Workflow step',
        'handler.assistant': 'assistant',
        'handler.you': 'you',
        'handler.task owner': 'task owner',
        'handler.another member': 'another member',
        'review.ready': '📋 {label} is ready for you at {step}.',
        'review.replyDone': 'Reply “done” to complete it, or tell me what to change.',
        'review.next': 'Next: {next}{who}. Reply here to approve, for example “go ahead”, or tell me what to change.',
        'change.done': '✅ {label} is done (it was at {from}).',
        'change.open': '↩️ {label} is back in Open (it was at {from}).',
        'change.moved': '🔀 {label} moved from {from} to {to}{waiting}.',
        'waiting.assistant': 'the assistant works on it now',
        'waiting.you': 'it waits for you',
        'waiting.another member': 'it waits for another member',
        'actor.completedSelf': 'You completed it yourself.',
        'actor.movedSelf': 'You moved it yourself.',
        'actor.completedBy': '{name} completed it.',
        'actor.movedBy': '{name} moved it.',
        'actor.anotherMember': 'Another member',

        'vmInput.agent': 'The VM',
        'vmInput.on': ' on {subject}',
        'vmInput.plan': '🗒️ {agent} prepared a plan{on} and waits for your review before it runs.',
        'vmInput.approval': '🔐 {agent} needs your approval{on} before it continues{tool}.',
        'vmInput.input': '💬 {agent} needs your input{on} before it continues.',
        'vmInput.answer': 'Answer it in the task chat: {link}',

        'vmResult.subject': 'The VM task {label}',
        'vmResult.subjectGeneric': 'The VM task you requested',
        'vmResult.completed': 'finished',
        'vmResult.cancelled': 'was cancelled',
        'vmResult.interrupted': 'was interrupted',
        'vmResult.failed': 'failed',

        'run.failed': '⚠️ I could not answer this message because of a technical error. Please send it again.',
        'run.tooLarge':
            '⚠️ I could not answer this message: the request was too large. This can happen when many tools are connected to me. Disconnect the ones you do not need, or shorten the message, and send it again.',

        'taskLink.follow': 'Follow it here:',
        'taskLink.followId': 'Follow {id} here:',

        'card.task': 'Task {task}',
        'card.tasks': 'Tasks: {tasks}',
        'card.task.done': 'Done',
        'card.task.postpone': 'Postpone',
        'card.task.startWorkflow': 'Start workflow',
        'card.event.with': 'With {people}',
        'card.event.open': 'Open in calendar',
        'card.event.untitled': '(no title)',
        'card.draft': 'Email draft {subject} to {people}',
        'card.draft.to': 'To: {people}',
        'card.draft.cc': 'Cc: {people}',
        'card.draft.bcc': '{count} Bcc',
        'card.draft.noSubject': '(no subject)',
        'card.draft.send': 'Send',
        'card.draft.openGmail': 'Open in Gmail',
        'card.draft.openOutlook': 'Open in Outlook',
        'card.dayPlan.postpone.title': 'Plan my day: tasks to postpone ({date})',
        'card.dayPlan.postpone.text':
            'Plan my day, {date}: tasks proposed to postpone: {count}. Nothing is changed until you confirm the card in Alldone.',
        'card.dayPlan.must.title': 'Plan my day: Must and Should ({date})',
        'card.dayPlan.must.text':
            'Plan my day, {date}: {must} Must and {should} Should proposed. Nothing is changed until you confirm the card in Alldone.',
    },
    de: {
        'quote.open': '„',
        'quote.close': '“',
        'task.unnamed': 'Unbenannter Task',

        'preconfig.start': '🚀 Ich habe {label} für dich gestartet. Ich melde mich hier, sobald es fertig ist.',
        'preconfig.failed': '⚠️ {label} konnte nicht abgeschlossen werden. Die Details stehen im Task.',
        'preconfig.waiting': '💬 {label} ist bereit und wartet im Task auf deine Nachricht.',
        'preconfig.noAnswer': '✅ {label} ist fertig, ohne Antwort, die ich berichten könnte.',
        'preconfig.done': '✅ {label} ist erledigt.',
        'preconfig.result': '✅ {label} hat ein Ergebnis.',

        'step.open': 'Offen',
        'step.done': 'Erledigt',
        'step.review': 'Prüfung',
        'step.workflow': 'Workflow-Schritt',
        'handler.assistant': 'Assistent',
        'handler.you': 'du',
        'handler.task owner': 'Task-Inhaber',
        'handler.another member': 'anderes Mitglied',
        'review.ready': '📋 {label} ist bei {step} bereit für dich.',
        'review.replyDone': 'Antworte „erledigt“, um ihn abzuschließen, oder sag mir, was ich ändern soll.',
        'review.next':
            'Als Nächstes: {next}{who}. Antworte hier zur Freigabe, zum Beispiel „mach weiter“, oder sag mir, was ich ändern soll.',
        'change.done': '✅ {label} ist erledigt (vorher bei {from}).',
        'change.open': '↩️ {label} ist wieder offen (vorher bei {from}).',
        'change.moved': '🔀 {label} ist von {from} zu {to} gewechselt{waiting}.',
        'waiting.assistant': 'der Assistent arbeitet jetzt daran',
        'waiting.you': 'er wartet auf dich',
        'waiting.another member': 'er wartet auf ein anderes Mitglied',
        'actor.completedSelf': 'Du hast ihn selbst abgeschlossen.',
        'actor.movedSelf': 'Du hast ihn selbst verschoben.',
        'actor.completedBy': '{name} hat ihn abgeschlossen.',
        'actor.movedBy': '{name} hat ihn verschoben.',
        'actor.anotherMember': 'Ein anderes Mitglied',

        'vmInput.agent': 'Die VM',
        'vmInput.on': ' zu {subject}',
        'vmInput.plan': '🗒️ {agent} hat einen Plan{on} vorbereitet und wartet auf deine Prüfung, bevor es losgeht.',
        'vmInput.approval': '🔐 {agent} braucht deine Freigabe{on}, bevor es weitergeht{tool}.',
        'vmInput.input': '💬 {agent} braucht deine Antwort{on}, bevor es weitergeht.',
        'vmInput.answer': 'Antworte im Task-Chat: {link}',

        'vmResult.subject': 'Die VM-Aufgabe {label}',
        'vmResult.subjectGeneric': 'Die angeforderte VM-Aufgabe',
        'vmResult.completed': 'ist abgeschlossen',
        'vmResult.cancelled': 'wurde abgebrochen',
        'vmResult.interrupted': 'wurde unterbrochen',
        'vmResult.failed': 'ist fehlgeschlagen',

        'run.failed':
            '⚠️ Ich konnte diese Nachricht wegen eines technischen Fehlers nicht beantworten. Bitte sende sie noch einmal.',
        'run.tooLarge':
            '⚠️ Ich konnte diese Nachricht nicht beantworten: Die Anfrage war zu groß. Das kann passieren, wenn viele Tools mit mir verbunden sind. Trenne nicht benötigte Tools oder kürze die Nachricht und sende sie noch einmal.',

        'taskLink.follow': 'Hier geht es weiter:',
        'taskLink.followId': 'Hier geht es mit {id} weiter:',

        'card.task': 'Aufgabe {task}',
        'card.tasks': 'Aufgaben: {tasks}',
        'card.task.done': 'Erledigt',
        'card.task.postpone': 'Verschieben',
        'card.task.startWorkflow': 'Workflow starten',
        'card.event.with': 'Mit {people}',
        'card.event.open': 'Im Kalender öffnen',
        'card.event.untitled': '(ohne Titel)',
        'card.draft': 'E-Mail-Entwurf {subject} an {people}',
        'card.draft.to': 'An: {people}',
        'card.draft.cc': 'Cc: {people}',
        'card.draft.bcc': '{count} Bcc',
        'card.draft.noSubject': '(kein Betreff)',
        'card.draft.send': 'Senden',
        'card.draft.openGmail': 'In Gmail öffnen',
        'card.draft.openOutlook': 'In Outlook öffnen',
        'card.dayPlan.postpone.title': 'Tag planen: Aufgaben verschieben ({date})',
        'card.dayPlan.postpone.text':
            'Tag planen, {date}: Aufgaben zum Verschieben: {count}. Geändert wird erst etwas, wenn du die Karte in Alldone bestätigst.',
        'card.dayPlan.must.title': 'Tag planen: Muss und Soll ({date})',
        'card.dayPlan.must.text':
            'Tag planen, {date}: {must} Muss und {should} Soll vorgeschlagen. Geändert wird erst etwas, wenn du die Karte in Alldone bestätigst.',
    },
    es: {
        'quote.open': '“',
        'quote.close': '”',
        'task.unnamed': 'Tarea sin título',

        'preconfig.start': '🚀 He iniciado {label} para ti. Te avisaré aquí cuando esté lista.',
        'preconfig.failed': '⚠️ {label} no pudo terminar. Los detalles están en la tarea.',
        'preconfig.waiting': '💬 {label} está lista y espera tu mensaje en la tarea.',
        'preconfig.noAnswer': '✅ {label} terminó sin una respuesta que comunicar.',
        'preconfig.done': '✅ {label} está terminada.',
        'preconfig.result': '✅ {label} ya tiene su resultado.',

        'step.open': 'Abierta',
        'step.done': 'Hecha',
        'step.review': 'Revisión',
        'step.workflow': 'Paso del flujo',
        'handler.assistant': 'asistente',
        'handler.you': 'tú',
        'handler.task owner': 'responsable de la tarea',
        'handler.another member': 'otro miembro',
        'review.ready': '📋 {label} está lista para ti en {step}.',
        'review.replyDone': 'Responde “hecho” para completarla, o dime qué cambiar.',
        'review.next':
            'Siguiente: {next}{who}. Responde aquí para aprobar, por ejemplo “adelante”, o dime qué cambiar.',
        'change.done': '✅ {label} está terminada (estaba en {from}).',
        'change.open': '↩️ {label} vuelve a estar abierta (estaba en {from}).',
        'change.moved': '🔀 {label} pasó de {from} a {to}{waiting}.',
        'waiting.assistant': 'el asistente trabaja en ella ahora',
        'waiting.you': 'te espera a ti',
        'waiting.another member': 'espera a otro miembro',
        'actor.completedSelf': 'La completaste tú.',
        'actor.movedSelf': 'La moviste tú.',
        'actor.completedBy': '{name} la completó.',
        'actor.movedBy': '{name} la movió.',
        'actor.anotherMember': 'Otro miembro',

        'vmInput.agent': 'La VM',
        'vmInput.on': ' en {subject}',
        'vmInput.plan': '🗒️ {agent} preparó un plan{on} y espera tu revisión antes de ejecutarlo.',
        'vmInput.approval': '🔐 {agent} necesita tu aprobación{on} antes de continuar{tool}.',
        'vmInput.input': '💬 {agent} necesita tu respuesta{on} antes de continuar.',
        'vmInput.answer': 'Respóndela en el chat de la tarea: {link}',

        'vmResult.subject': 'La tarea de VM {label}',
        'vmResult.subjectGeneric': 'La tarea de VM que pediste',
        'vmResult.completed': 'terminó',
        'vmResult.cancelled': 'fue cancelada',
        'vmResult.interrupted': 'fue interrumpida',
        'vmResult.failed': 'falló',

        'run.failed': '⚠️ No pude responder a este mensaje por un error técnico. Envíalo de nuevo, por favor.',
        'run.tooLarge':
            '⚠️ No pude responder a este mensaje: la solicitud era demasiado grande. Puede ocurrir cuando tengo muchas herramientas conectadas. Desconecta las que no necesites o acorta el mensaje y envíalo de nuevo.',

        'taskLink.follow': 'Síguelo aquí:',
        'taskLink.followId': 'Sigue {id} aquí:',

        'card.task': 'Tarea {task}',
        'card.tasks': 'Tareas: {tasks}',
        'card.task.done': 'Hecho',
        'card.task.postpone': 'Posponer',
        'card.task.startWorkflow': 'Iniciar flujo',
        'card.event.with': 'Con {people}',
        'card.event.open': 'Abrir en el calendario',
        'card.event.untitled': '(sin título)',
        'card.draft': 'Borrador de correo {subject} para {people}',
        'card.draft.to': 'Para: {people}',
        'card.draft.cc': 'Cc: {people}',
        'card.draft.bcc': '{count} Cco',
        'card.draft.noSubject': '(sin asunto)',
        'card.draft.send': 'Enviar',
        'card.draft.openGmail': 'Abrir en Gmail',
        'card.draft.openOutlook': 'Abrir en Outlook',
        'card.dayPlan.postpone.title': 'Planificar mi día: tareas para aplazar ({date})',
        'card.dayPlan.postpone.text':
            'Planificar mi día, {date}: tareas propuestas para aplazar: {count}. Nada cambia hasta que confirmes la tarjeta en Alldone.',
        'card.dayPlan.must.title': 'Planificar mi día: «Debe» y «Debería» ({date})',
        'card.dayPlan.must.text':
            'Planificar mi día, {date}: {must} «Debe» y {should} «Debería» propuestos. Nada cambia hasta que confirmes la tarjeta en Alldone.',
    },
}

/** 'de-DE', 'DE', ' es ' → 'de' / 'es'; anything unsupported → 'en'. */
function normalizeNoticeLanguage(language) {
    const code = String(language || '')
        .trim()
        .toLowerCase()
        .split(/[-_]/)[0]
    return NOTICE_LANGUAGES.includes(code) ? code : DEFAULT_NOTICE_LANGUAGE
}

/** The fixed text for `key` in `language`, with `{name}` placeholders filled from `vars`. */
function noticeText(language, key, vars = {}) {
    const table = NOTICE_STRINGS[normalizeNoticeLanguage(language)]
    const template = table[key] ?? NOTICE_STRINGS[DEFAULT_NOTICE_LANGUAGE][key] ?? key
    return template.replace(/\{([^}]+)\}/g, (match, name) =>
        Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name] ?? '') : match
    )
}

/** A user-written name (task, step) in the language's quotation marks. */
function quoteNotice(language, value) {
    return `${noticeText(language, 'quote.open')}${value}${noticeText(language, 'quote.close')}`
}

/** `PT-7 „Name“`, `„Name“`, or the quoted "Untitled task" when the task has no name. */
function buildNoticeTaskLabel(task, language) {
    const name = String(task?.extendedName || task?.name || '').trim()
    const quoted = quoteNotice(language, name || noticeText(language, 'task.unnamed'))
    return name && task?.humanReadableId ? `${task.humanReadableId} ${quoted}` : quoted
}

/** A step name for a notice: Open, Done and unnamed steps are translated, the user's own names kept. */
function noticeStepLabel(language, label) {
    const value = String(label || '').trim()
    if (value === 'Open') return noticeText(language, 'step.open')
    if (value === 'Done') return noticeText(language, 'step.done')
    if (!value || value === 'Workflow step') return noticeText(language, 'step.workflow')
    return value
}

/**
 * The recipient's app language (`users/{uid}.language`), normalized. A notice is never held up by
 * this: a missing user or a read error means English.
 */
async function loadNoticeLanguage(db = admin.firestore(), userId) {
    if (typeof userId !== 'string' || !userId) return DEFAULT_NOTICE_LANGUAGE
    try {
        const snapshot = await db.doc(`users/${userId}`).get()
        return normalizeNoticeLanguage(snapshot?.exists ? snapshot.data()?.language : '')
    } catch (error) {
        return DEFAULT_NOTICE_LANGUAGE
    }
}

module.exports = {
    DEFAULT_NOTICE_LANGUAGE,
    NOTICE_LANGUAGES,
    NOTICE_STRINGS,
    buildNoticeTaskLabel,
    loadNoticeLanguage,
    noticeStepLabel,
    noticeText,
    normalizeNoticeLanguage,
    quoteNotice,
}
