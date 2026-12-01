'use strict'

// AT-3193: does a message in the thread answer the user's sent email?
//
// Two stages, cheapest first:
// 1. Header and sender rules, no model: auto-replies, out-of-office notices, bounces, mailing-list
//    traffic. These never clear a follow-up, whatever they say.
// 2. A message a person wrote is judged by a small model against the outstanding ask:
//    `answer` (answers it) and `next_step` (a concrete next step: a date, a decision, a handover)
//    clear the waiting; `acknowledgment` ("thanks, will look", "noted") and `unrelated` do not.
// A model that fails or returns nothing usable is an UNKNOWN verdict, never a guess: the caller
// retries later and never treats the thread as silent on the strength of it.

const SUBSTANTIVE_VERDICTS = new Set(['answer', 'next_step'])
const MODEL_VERDICTS = new Set(['answer', 'next_step', 'acknowledgment', 'out_of_office', 'automated', 'unrelated'])

const OUT_OF_OFFICE_SUBJECT =
    /^\s*(?:\[[^\]]*\]\s*)?(?:automatic reply|auto(?:matic)?[- ]?(?:reply|response|antwort)|autoreply|out of (?:the )?office|ooo\b|abwesenheit|abwesenheitsnotiz|automatische antwort|nicht im büro|respuesta autom[aá]tica|fuera de la oficina|ausente)/i
const AUTOMATED_SUBJECT =
    /^\s*(?:undeliverable|undelivered mail|delivery status notification|mail delivery (?:failed|subsystem)|returned mail|delivery failure|unzustellbar|nicht zustellbar|read:|gelesen:|le[ií]do:)/i
const AUTOMATED_SENDER =
    /^(?:mailer-daemon|postmaster|no-?reply|do-?not-?reply|donotreply|notifications?|bounce[s]?)(?:[+.-][^@]*)?@/i

function getHeader(headers = [], name = '') {
    const lower = name.toLowerCase()
    const entry = (Array.isArray(headers) ? headers : []).find(header => String(header?.name).toLowerCase() === lower)
    return entry ? String(entry.value || '').trim() : ''
}

function extractAddress(from = '') {
    const angle = String(from).match(/<([^>]+)>/)
    return (angle ? angle[1] : String(from)).trim().toLowerCase()
}

/**
 * Header/sender/subject rules on a raw Gmail message (`format: 'full'` or `'metadata'`).
 * Returns 'out_of_office' | 'automated' | null (null: a person may have written it).
 */
function classifyReplyByHeaders(rawMessage = {}) {
    const headers = rawMessage?.payload?.headers || []
    const subject = getHeader(headers, 'Subject')
    const autoSubmitted = getHeader(headers, 'Auto-Submitted').toLowerCase()
    const precedence = getHeader(headers, 'Precedence').toLowerCase()
    const isAutoReplyHeader =
        !!getHeader(headers, 'X-Autoreply') ||
        !!getHeader(headers, 'X-Autorespond') ||
        /auto[-_]?repl/.test(autoSubmitted) ||
        precedence === 'auto_reply'

    if (OUT_OF_OFFICE_SUBJECT.test(subject) || (isAutoReplyHeader && /office|abwesen|ausente/i.test(subject))) {
        return 'out_of_office'
    }
    if (isAutoReplyHeader) return 'out_of_office'
    if (autoSubmitted && autoSubmitted !== 'no') return 'automated'
    if (['bulk', 'junk', 'list'].includes(precedence)) return 'automated'
    if (getHeader(headers, 'List-Id') || getHeader(headers, 'List-Unsubscribe')) return 'automated'
    if (AUTOMATED_SUBJECT.test(subject)) return 'automated'
    if (AUTOMATED_SENDER.test(extractAddress(getHeader(headers, 'From')))) return 'automated'
    const contentType = getHeader(headers, 'Content-Type').toLowerCase()
    if (contentType.includes('multipart/report') || contentType.includes('message/delivery-status')) return 'automated'
    return null
}

function isSubstantiveVerdict(verdict) {
    return SUBSTANTIVE_VERDICTS.has(verdict)
}

const REPLY_ASSESSMENT_SYSTEM_PROMPT =
    'The user sent an email that asked the recipient for something (a reply, a decision or a confirmation). ' +
    'You judge ONE later message in the same email thread. Classify it as exactly one verdict:\n' +
    '- "answer": a person answers the outstanding ask, fully or with a clear decision (yes, no, a date, the requested information or file).\n' +
    '- "next_step": a person does not answer yet but commits to a concrete next step that moves the ask forward (a specific date or time they will answer, a handover to a named person, a proposed meeting, a counter-question that the user now has to answer).\n' +
    '- "acknowledgment": a person only acknowledges ("thanks", "got it", "will look into it", "noted") without an answer or a concrete next step.\n' +
    '- "out_of_office": an absence or vacation notice.\n' +
    '- "automated": a machine-generated message (receipt, bounce, ticket confirmation, notification).\n' +
    '- "unrelated": a person writes about something else and does not address the ask.\n' +
    'When uncertain between "acknowledgment" and "answer" or "next_step", choose "acknowledgment". ' +
    'Return strict JSON only: {"verdict":"...","reasoning":"one short sentence"}.'

function truncate(value, max) {
    const text = String(value || '')
    return text.length > max ? `${text.slice(0, max)}…` : text
}

function buildReplyAssessmentInput({ outstandingAsk = '', sentEmail = {}, reply = {} }) {
    return JSON.stringify({
        outstandingAsk: truncate(outstandingAsk, 500),
        sentEmail: {
            to: truncate(sentEmail.to, 300),
            subject: truncate(sentEmail.subject, 300),
            body: truncate(sentEmail.bodyText || sentEmail.snippet, 3000),
        },
        laterMessage: {
            from: truncate(reply.from, 300),
            subject: truncate(reply.subject, 300),
            date: truncate(reply.date, 100),
            body: truncate(reply.bodyText || reply.snippet, 4000),
        },
    })
}

function coerceModelVerdict(parsed) {
    const verdict = typeof parsed?.verdict === 'string' ? parsed.verdict.trim().toLowerCase() : ''
    if (!MODEL_VERDICTS.has(verdict)) return null
    return {
        verdict,
        reasoning: typeof parsed?.reasoning === 'string' ? parsed.reasoning.trim().slice(0, 300) : '',
    }
}

/**
 * Model judgement for a message a person wrote. Resolves { verdict, reasoning, usage, modelKey } or
 * { verdict: null, ... } when the model gave nothing usable (the caller treats that as unknown).
 * Throws when the call itself fails (also unknown, retried by the caller).
 */
async function assessReplyWithModel({ outstandingAsk, sentEmail, reply, modelKey }) {
    const { getCachedEnvFunctions } = require('../../Assistant/assistantHelper')
    const { resolveClassifierClient } = require('../../Assistant/classifierModelClient')
    const {
        mapAssistantModelToOpenAIModel,
        isGpt5ReasoningModel,
        runClassifierCompletion,
    } = require('../gmailPromptClassifier')
    const { DEFAULT_GMAIL_LABELING_MODEL } = require('../gmailLabelingConfig')
    const envFunctions = getCachedEnvFunctions()
    const resolvedModelKey = modelKey || DEFAULT_GMAIL_LABELING_MODEL
    if (!envFunctions?.OPEN_AI_KEY) throw new Error('Reply assessment model unavailable')
    const { client, isOpenRouter } = resolveClassifierClient(resolvedModelKey, {
        openAiKey: envFunctions.OPEN_AI_KEY,
        openRouterKey: envFunctions.OPENROUTER_API_KEY,
    })
    const selectedModel = mapAssistantModelToOpenAIModel(resolvedModelKey)
    const { parsed, usage } = await runClassifierCompletion(client, {
        selectedModel,
        isReasoningModel: isGpt5ReasoningModel(resolvedModelKey),
        systemPrompt: REPLY_ASSESSMENT_SYSTEM_PROMPT,
        staticUserContent: 'Judge the later message against the outstanding ask.',
        dynamicUserContent: buildReplyAssessmentInput({ outstandingAsk, sentEmail, reply }),
        cacheKey: 'email-follow-up-reply',
        cacheRoute: 'email-follow-up-reply-assessment',
        enableCacheWrite: false,
        isOpenRouter,
    })
    const coerced = coerceModelVerdict(parsed)
    return { verdict: coerced?.verdict || null, reasoning: coerced?.reasoning || '', usage, modelKey: resolvedModelKey }
}

module.exports = {
    REPLY_ASSESSMENT_SYSTEM_PROMPT,
    assessReplyWithModel,
    buildReplyAssessmentInput,
    classifyReplyByHeaders,
    coerceModelVerdict,
    extractAddress,
    getHeader,
    isSubstantiveVerdict,
}
