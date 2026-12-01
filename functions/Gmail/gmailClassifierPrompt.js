'use strict'

const GMAIL_LABELING_PROMPT_MODE_DEFAULT = 'default'
const MAX_CLASSIFIER_BODY_CHARS = 12000

const GMAIL_ACTIONABILITY_GUIDANCE =
    'Classify the follow-up as actionable only when both conditions are met: (1) the email creates a concrete, specific next step for the user, and (2) given the user and matched project context, it is likely something the user genuinely wants to do or should do. Consider the user description, matched project description, participants and relationship, business relevance, and conversation or thread state. A call to action, request, invitation, suggestion, offer, or deadline alone is not enough. Treat unsolicited outreach, promotional asks, optional offers, generic invitations, low-relevance requests, and actions already completed or handled as informational unless the context clearly shows the user would want or need to act. When uncertain whether the user would genuinely act, choose informational.'

// Whether the user owes the sender an answer. Independent of followUpType: a question can need
// a one-line reply without creating any other work, and a task can need no reply at all. It is
// what puts an email into the "Messages" section of the task list (UNIFIED_INBOX_PLAN.md).
// AT-3131: a buyer's question relayed by Kleinanzeigen from a no-reply address was read as an
// "automated notification" and got false, so the person waiting for an answer never reached
// Messages. Relayed person-to-person messages count by the person's message, not by the sender
// address; automated notifications without such a message stay false.
const GMAIL_NEEDS_REPLY_GUIDANCE =
    ' Also decide needsReply (true or false): true only when an incoming email from a real person directly asks the user something or clearly expects a written answer from the user personally (a question, a request for a decision, confirmation or information).' +
    ' This includes a message that a real person wrote to the user and a platform relays, often from a no-reply address: for example a buyer or seller on a marketplace such as Kleinanzeigen or eBay, a direct message on LinkedIn or Xing, a guest or host on Airbnb or Booking.com, or a contact form submission. Judge the person’s message, not the sender address or emailKind; answering through the platform counts as a written answer.' +
    ' It is false for outgoing mail, newsletters, mail where the user is only in Cc, mail that merely informs, and automated or bulk notifications that carry no personal message expecting the user’s answer, such as alerts, receipts, order or shipping updates, reminders, connection requests, likes or profile views. When uncertain, choose false.'

// What kind of sender and mail this is, independent of the label (which in the default mode is a
// project) and of followUpType. It is what the unread list's tags and the user's "show or
// auto-archive newsletters and ads" setting read (users/{uid}.unreadEmailSettings).
const GMAIL_EMAIL_KINDS = ['person', 'newsletter', 'notification', 'ads']
const GMAIL_EMAIL_KIND_GUIDANCE =
    ' Also decide emailKind, exactly one of "person", "newsletter", "notification", "ads": "person" when a real person wrote it to the user (also a reply in a conversation); "newsletter" for recurring editorial, digest or community content the user subscribed to; "notification" for automated messages from a service or system, such as calendar, account, security, billing, receipts, orders, shipping, reminders, or social network alerts; "ads" for promotional, marketing, sales or unsolicited commercial mail, including cold sales outreach. When uncertain between newsletter and ads, choose newsletter; between notification and anything else, choose notification.'

const GMAIL_CLASSIFIER_SYSTEM_PROMPT =
    'You classify Gmail messages into exactly one configured label or no match, and classify the follow-up as actionable or informational. Messages may be incoming or outgoing. Return strict JSON only with keys matched, labelKey, followUpType, needsReply, emailKind, confidence, reasoning. Never invent labels. followUpType must always be either "actionable" or "informational". ' +
    GMAIL_ACTIONABILITY_GUIDANCE +
    GMAIL_NEEDS_REPLY_GUIDANCE +
    GMAIL_EMAIL_KIND_GUIDANCE +
    ' Informational means the email does not meet both actionable conditions, including useful updates, notifications, newsletters, automated messages, and irrelevant email. Confidence must be a number between 0 and 1 and must describe confidence in the returned decision.'

function buildDecisionGuidance(confidenceThreshold) {
    return [
        `Configured confidence threshold: ${confidenceThreshold}.`,
        `Return matched:true only when the best configured label's confidence is at least ${confidenceThreshold}.`,
        'For matched:true, confidence means confidence that the returned labelKey is the correct configured label.',
        'For matched:false, confidence means confidence that no configured label matches.',
        'Use high no-match confidence only when the reasoning explains why the email is unrelated to every configured label.',
        'Do not return matched:false when your reasoning identifies a configured label, project name, client name, sender domain, or project-specific link. In that case return matched:true with that labelKey.',
        'Explicit project names, client names, sender domains, subjects, body references, deadlines, action requests, deliverables, or links to project-specific Alldone URLs are strong match evidence.',
    ].join('\n')
}

function buildClassifierLabelDefinitions(labelDefinitions = []) {
    return (Array.isArray(labelDefinitions) ? labelDefinitions : [])
        .filter(label => label && label.key)
        .map(label => ({
            key: label.key,
            gmailLabelName: label.gmailLabelName || '',
            description: String(label.description || ''),
        }))
        .sort((a, b) => String(a.key).localeCompare(String(b.key)))
}

function compactClassifierBody(body = '') {
    const normalizedBody = String(body || '')
    if (normalizedBody.length <= MAX_CLASSIFIER_BODY_CHARS) return normalizedBody
    return `${normalizedBody.slice(0, MAX_CLASSIFIER_BODY_CHARS)}\n[Older email content truncated]`
}

function buildClassifierMessage(message = {}) {
    return {
        direction: message.direction || '',
        from: message.from || '',
        to: message.to || '',
        cc: message.cc || '',
        bcc: message.bcc || '',
        date: message.date || '',
        subject: message.subject || '',
        snippet: message.snippet || '',
        bodyText: compactClassifierBody(message.bodyText || message.body || ''),
        inReplyTo: message.inReplyTo || '',
        references: message.references || '',
        gmailLabelIds: Array.isArray(message.gmailLabelIds)
            ? message.gmailLabelIds
            : Array.isArray(message.labelIds)
              ? message.labelIds
              : [],
        listUnsubscribe: message.listUnsubscribe || '',
    }
}

function buildUserDescriptionSection(config = {}) {
    const description = typeof config.userDescription === 'string' ? config.userDescription.trim() : ''
    return description ? `About the user (context for judging relevance):\n${description}\n\n` : ''
}

function buildNoMatchResponseGuidance(config = {}) {
    if (config.promptMode === GMAIL_LABELING_PROMPT_MODE_DEFAULT) {
        return 'If the email is work-relevant but no specific non-default project label matches clearly, use the default project label. Use matched:false only when it does not relate to any configured project or Ads label.'
    }

    return 'Use matched:false only when the prompt and configured labels do not provide a suitable label.'
}

// AT-3193: only an outgoing email is asked this, and only in the per-email (uncached) part of the
// prompt, so the system prompt and the cached configuration part stay identical for all mail.
const GMAIL_EXPECTS_REPLY_GUIDANCE =
    'This email is OUTGOING: the user sent it. Also decide expectsReply (true or false) and outstandingAsk. ' +
    'expectsReply is true only when the email clearly asks a recipient for a written reply, a decision or a confirmation ' +
    '(a direct question to them, "please confirm", "let me know by", "can you send", a request to choose or approve). ' +
    'It is false for FYI and status updates, thank-you notes, answers that ask nothing back, forwarded information, ' +
    'automatic or bulk mail, a rhetorical or courtesy question ("let me know if you have questions"), and whenever it is ambiguous. ' +
    'When uncertain, choose false. When true, outstandingAsk is one short sentence (at most 20 words, in the language of the email) ' +
    'naming what the recipient should answer, decide or confirm; otherwise an empty string. ' +
    'Add both keys to the JSON, e.g. "expectsReply":true,"outstandingAsk":"Confirm the delivery date for the March order".'

function buildFirstPassClassifierPromptSections({ config = {}, message = {}, confidenceThreshold }) {
    const classifierLabelDefinitions = buildClassifierLabelDefinitions(config.labelDefinitions)
    const classifierMessage = buildClassifierMessage(message)
    const staticUserContent =
        `Prompt:\n${config.prompt || ''}\n\n` +
        buildUserDescriptionSection(config) +
        `Configured labels:\n${JSON.stringify(classifierLabelDefinitions)}\n\n` +
        `Decision rules:\n${buildDecisionGuidance(confidenceThreshold)}`
    const dynamicUserContent =
        `Email:\n${JSON.stringify(classifierMessage)}\n\n` +
        'Return JSON exactly like {"matched":true,"labelKey":"newsletter","followUpType":"informational","needsReply":false,"emailKind":"newsletter","confidence":0.92,"reasoning":"..."}. ' +
        `${buildNoMatchResponseGuidance(
            config
        )} If returning no match, use JSON like {"matched":false,"labelKey":null,"followUpType":"informational","needsReply":false,"emailKind":"notification","confidence":0.2,"reasoning":"..."}.` +
        (classifierMessage.direction === 'outgoing' ? ` ${GMAIL_EXPECTS_REPLY_GUIDANCE}` : '')

    return {
        systemPrompt: GMAIL_CLASSIFIER_SYSTEM_PROMPT,
        staticUserContent,
        dynamicUserContent,
        classifierLabelDefinitions,
        classifierMessage,
    }
}

module.exports = {
    GMAIL_ACTIONABILITY_GUIDANCE,
    GMAIL_EMAIL_KIND_GUIDANCE,
    GMAIL_EMAIL_KINDS,
    GMAIL_EXPECTS_REPLY_GUIDANCE,
    GMAIL_NEEDS_REPLY_GUIDANCE,
    GMAIL_CLASSIFIER_SYSTEM_PROMPT,
    buildClassifierLabelDefinitions,
    buildClassifierMessage,
    buildDecisionGuidance,
    buildFirstPassClassifierPromptSections,
    buildNoMatchResponseGuidance,
    buildUserDescriptionSection,
}
