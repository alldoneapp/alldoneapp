'use strict'

const crypto = require('crypto')

const DEFAULT_PUBLIC_EMAIL = 'anna@alldoneapp.com'
const DEFAULT_ASSISTANT_EMAIL_ADDRESSES = [DEFAULT_PUBLIC_EMAIL, 'anna@alldone.app', 'noreply@alldone.app']
const DEFAULT_EMAIL_SIGNATURE = '---\nAnna Alldone\nAI Chief of Staff\nhttps://alldone.app/'
const EMAIL_EXTERNAL_TOOLS_KEY = 'external_tools'
const EMAIL_CREATE_TASK_KEY = 'create_task'
const EMAIL_FIND_CALENDAR_AVAILABILITY_KEY = 'find_calendar_availability'
const EMAIL_SEARCH_CALENDAR_EVENTS_KEY = 'search_calendar_events'
const EMAIL_CREATE_CALENDAR_EVENT_KEY = 'create_calendar_event'
const EMAIL_UPDATE_CALENDAR_EVENT_KEY = 'update_calendar_event'
const EMAIL_CREATE_NOTE_KEY = 'create_note'
const EMAIL_UPDATE_NOTE_KEY = 'update_note'
const EMAIL_UPDATE_HEARTBEAT_SETTINGS_KEY = 'update_heartbeat_settings'
const EMAIL_CREATE_GMAIL_DRAFT_KEY = 'create_gmail_draft'
const EMAIL_CREATE_GMAIL_REPLY_DRAFT_KEY = 'create_gmail_reply_draft'
const EMAIL_SAFE_ACTION_CONTEXT_CALENDAR_AVAILABILITY = 'calendar_availability'
const MAX_EMAIL_CALENDAR_EVENT_RECORDS = 10
const MAX_EMAIL_EXTRACTED_TEXT_LENGTH = 8000
const MAX_QUOTED_REPLY_TEXT_LENGTH = 4000
const QUOTED_REPLY_CONTEXT_HEADER = '--- Quoted earlier message (context only) ---'
const QUOTED_REPLY_TRUNCATION_NOTICE = '[... quoted history truncated ...]'

function normalizeEmailAddress(value = '') {
    const normalized = String(value || '').trim()
    const angleMatch = normalized.match(/<([^>]+)>/)
    const candidate = angleMatch?.[1] || normalized
    return String(candidate || '')
        .trim()
        .toLowerCase()
}

function splitEmailHeaderEntries(value = '') {
    const input = String(value || '').trim()
    if (!input) return []

    const entries = []
    let current = ''
    let insideQuotes = false
    let angleDepth = 0

    for (let index = 0; index < input.length; index += 1) {
        const char = input[index]

        if (char === '"' && input[index - 1] !== '\\') {
            insideQuotes = !insideQuotes
            current += char
            continue
        }

        if (!insideQuotes) {
            if (char === '<') {
                angleDepth += 1
            } else if (char === '>' && angleDepth > 0) {
                angleDepth -= 1
            } else if (char === ',' && angleDepth === 0) {
                const normalizedEntry = current.trim()
                if (normalizedEntry) entries.push(normalizedEntry)
                current = ''
                continue
            }
        }

        current += char
    }

    const normalizedEntry = current.trim()
    if (normalizedEntry) entries.push(normalizedEntry)

    return entries
}

function normalizeEmailDisplayName(value = '') {
    const normalized = String(value || '')
        .trim()
        .replace(/^"(.*)"$/, '$1')
        .replace(/\s+/g, ' ')
        .trim()

    if (!normalized) return ''
    if (/^[^@\s]+@[^@\s]+$/.test(normalized)) return ''
    return normalized
}

function parseEmailHeaderEntry(value = '') {
    const raw = String(value || '').trim()
    if (!raw) return null

    const email = normalizeEmailAddress(raw)
    if (!email) return null

    const angleMatch = raw.match(/^(.*?)<[^>]+>\s*$/)
    const displayName = normalizeEmailDisplayName(angleMatch?.[1] || '')

    return { raw, email, displayName }
}

function parseEmailHeaderAddresses(value = '') {
    return splitEmailHeaderEntries(value).map(parseEmailHeaderEntry).filter(Boolean)
}

function isValidEmailAddress(value = '') {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim())
}

function normalizeEmailAddressList(values = []) {
    const rawValues = Array.isArray(values) ? values : [values]
    const normalized = []

    rawValues.forEach(value => {
        const raw = typeof value === 'object' && value ? value.email || value.address || '' : value
        parseEmailHeaderAddresses(raw).forEach(entry => {
            if (isValidEmailAddress(entry.email) && !normalized.includes(entry.email)) {
                normalized.push(entry.email)
            }
        })
    })

    return normalized
}

function isAssistantBlindCopied({ toEmails = [], ccEmails = [], assistantEmailAddresses = [] } = {}) {
    const assistantEmails = new Set(
        normalizeEmailAddressList([...DEFAULT_ASSISTANT_EMAIL_ADDRESSES, ...assistantEmailAddresses])
    )
    // BCC headers are usually stripped before delivery. An inbound message that does
    // not visibly address Anna must stay private to its sender.
    return ![...normalizeEmailAddressList(toEmails), ...normalizeEmailAddressList(ccEmails)].some(email =>
        assistantEmails.has(email)
    )
}

function buildReplyAllRecipients({ fromEmail, toEmails = [], ccEmails = [], assistantEmailAddresses = [] } = {}) {
    const excluded = new Set(
        normalizeEmailAddressList([...DEFAULT_ASSISTANT_EMAIL_ADDRESSES, ...assistantEmailAddresses])
    )
    const normalizedFrom = normalizeEmailAddressList(fromEmail)[0] || ''
    const replyToEmails = []
    const replyCcEmails = []

    const append = (target, email) => {
        if (!email || excluded.has(email) || replyToEmails.includes(email) || replyCcEmails.includes(email)) return
        target.push(email)
    }

    append(replyToEmails, normalizedFrom)
    if (!isAssistantBlindCopied({ toEmails, ccEmails, assistantEmailAddresses })) {
        normalizeEmailAddressList(toEmails).forEach(email => append(replyToEmails, email))
        normalizeEmailAddressList(ccEmails).forEach(email => append(replyCcEmails, email))
    }

    return {
        toEmails: replyToEmails,
        ccEmails: replyCcEmails,
    }
}

function buildCurrentEmailParticipants({ fromEmail, toEmails = [], ccEmails = [], assistantEmailAddresses = [] } = {}) {
    const excluded = new Set(
        normalizeEmailAddressList([...DEFAULT_ASSISTANT_EMAIL_ADDRESSES, ...assistantEmailAddresses])
    )
    const normalizedToEmails = normalizeEmailAddressList(toEmails).filter(email => !excluded.has(email))
    const normalizedCcEmails = normalizeEmailAddressList(ccEmails).filter(
        email => !excluded.has(email) && !normalizedToEmails.includes(email)
    )

    return {
        senderEmail: normalizeEmailAddressList(fromEmail)[0] || '',
        toEmails: normalizedToEmails,
        ccEmails: normalizedCcEmails,
    }
}

function normalizeSafeEmailActionContext(value = {}) {
    if (value?.type !== EMAIL_SAFE_ACTION_CONTEXT_CALENDAR_AVAILABILITY) return null

    const options = (Array.isArray(value.options) ? value.options : [])
        .map(option => ({
            start: typeof option?.start === 'string' ? option.start : '',
            end: typeof option?.end === 'string' ? option.end : '',
        }))
        .filter(option => option.start && option.end)
        .slice(0, 10)
    if (options.length === 0) return null

    const normalized = {
        type: EMAIL_SAFE_ACTION_CONTEXT_CALENDAR_AVAILABILITY,
        options,
    }
    if (typeof value.timeZone === 'string' && value.timeZone.trim()) normalized.timeZone = value.timeZone.trim()
    if (Number.isFinite(value.durationMinutes)) normalized.durationMinutes = value.durationMinutes
    if (value.requestedRange && typeof value.requestedRange === 'object') {
        const start = typeof value.requestedRange.start === 'string' ? value.requestedRange.start : ''
        const end = typeof value.requestedRange.end === 'string' ? value.requestedRange.end : ''
        if (start && end) normalized.requestedRange = { start, end }
    }
    if (Number.isFinite(value.createdAt)) normalized.createdAt = value.createdAt
    return normalized
}

function trimRecordText(value, maxLength) {
    return typeof value === 'string' ? value.trim().slice(0, maxLength) : ''
}

function normalizeEmailCalendarEventTime(value) {
    if (typeof value === 'string') {
        const dateTime = trimRecordText(value, 64)
        return dateTime ? { dateTime } : null
    }
    if (!value || typeof value !== 'object') return null

    const normalized = {}
    ;['date', 'dateTime', 'timeZone'].forEach(key => {
        const text = trimRecordText(value[key], 64)
        if (text) normalized[key] = text
    })
    return Object.keys(normalized).length > 0 ? normalized : null
}

// A calendar event Anna created over email, remembered on her reply so that a later email in the
// same conversation can correct it. It names the event and nothing else of the user's calendar.
function normalizeEmailCalendarEventRecord(value = {}) {
    const eventId = trimRecordText(value?.eventId, 1024)
    if (!eventId) return null

    const record = { eventId }
    const calendarId = trimRecordText(value.calendarId, 320)
    const calendarEmail = trimRecordText(value.calendarEmail, 320)
    const provider = trimRecordText(value.provider, 32)
    const summary = trimRecordText(value.summary, 300)
    const start = normalizeEmailCalendarEventTime(value.start)
    const end = normalizeEmailCalendarEventTime(value.end)
    if (calendarId) record.calendarId = calendarId
    if (calendarEmail) record.calendarEmail = calendarEmail
    if (provider) record.provider = provider
    if (summary) record.summary = summary
    if (start) record.start = start
    if (end) record.end = end
    if (Number.isFinite(value.updatedAt)) record.updatedAt = value.updatedAt
    return record
}

// One record per event, the latest version of it last; the oldest are dropped past the cap.
function normalizeEmailCalendarEventRecords(values = []) {
    if (!Array.isArray(values)) return []

    const byEventId = new Map()
    values.forEach(value => {
        const record = normalizeEmailCalendarEventRecord(value)
        if (!record) return
        byEventId.delete(record.eventId)
        byEventId.set(record.eventId, record)
    })
    return [...byEventId.values()].slice(-MAX_EMAIL_CALENDAR_EVENT_RECORDS)
}

function buildEmailCalendarEventRecord(toolResult = {}, { eventId = '', previous = null, now = Date.now() } = {}) {
    if (toolResult?.success !== true) return null

    const event = toolResult.event || {}
    const record = normalizeEmailCalendarEventRecord({
        eventId: eventId || event.eventId,
        calendarId: toolResult.calendarId || event.calendarId,
        calendarEmail: toolResult.calendarEmail || event.calendarEmail,
        provider: toolResult.provider,
        summary: event.summary,
        start: event.start,
        end: event.end,
        updatedAt: now,
    })
    if (!record) return null
    return previous ? normalizeEmailCalendarEventRecord({ ...previous, ...record }) : record
}

// The tools a mail always had: they write, or return only what every recipient may see. All others
// read or reach further (AT-3428).
const EMAIL_SAFE_TOOLS = new Set([
    EMAIL_CREATE_TASK_KEY,
    EMAIL_FIND_CALENDAR_AVAILABILITY_KEY,
    EMAIL_CREATE_CALENDAR_EVENT_KEY,
    EMAIL_UPDATE_CALENDAR_EVENT_KEY,
    EMAIL_CREATE_NOTE_KEY,
    EMAIL_UPDATE_NOTE_KEY,
    EMAIL_UPDATE_HEARTBEAT_SETTINGS_KEY,
    EMAIL_CREATE_GMAIL_DRAFT_KEY,
    EMAIL_CREATE_GMAIL_REPLY_DRAFT_KEY,
])

function isEmailSafeTool(toolName = '') {
    return EMAIL_SAFE_TOOLS.has(toolName) || toolName.startsWith('external_tool_')
}

function getEmailSafeAllowedTools(rawTools = []) {
    if (!Array.isArray(rawTools)) return []

    const allowed = []
    if (rawTools.includes(EMAIL_CREATE_TASK_KEY)) allowed.push(EMAIL_CREATE_TASK_KEY)
    if (
        rawTools.includes(EMAIL_FIND_CALENDAR_AVAILABILITY_KEY) ||
        rawTools.includes(EMAIL_SEARCH_CALENDAR_EVENTS_KEY)
    ) {
        allowed.push(EMAIL_FIND_CALENDAR_AVAILABILITY_KEY)
    }
    if (rawTools.includes(EMAIL_CREATE_CALENDAR_EVENT_KEY)) allowed.push(EMAIL_CREATE_CALENDAR_EVENT_KEY)
    // Only for events Anna created over email herself: the email bridge refuses every other eventId.
    if (rawTools.includes(EMAIL_UPDATE_CALENDAR_EVENT_KEY)) allowed.push(EMAIL_UPDATE_CALENDAR_EVENT_KEY)
    if (rawTools.includes(EMAIL_CREATE_NOTE_KEY)) allowed.push(EMAIL_CREATE_NOTE_KEY)
    if (rawTools.includes(EMAIL_UPDATE_NOTE_KEY)) allowed.push(EMAIL_UPDATE_NOTE_KEY)
    if (rawTools.includes(EMAIL_UPDATE_HEARTBEAT_SETTINGS_KEY)) {
        allowed.push(EMAIL_UPDATE_HEARTBEAT_SETTINGS_KEY)
    }
    if (rawTools.includes(EMAIL_CREATE_GMAIL_DRAFT_KEY)) allowed.push(EMAIL_CREATE_GMAIL_DRAFT_KEY)
    if (rawTools.includes(EMAIL_CREATE_GMAIL_REPLY_DRAFT_KEY)) {
        allowed.push(EMAIL_CREATE_GMAIL_REPLY_DRAFT_KEY)
    }
    if (rawTools.includes(EMAIL_EXTERNAL_TOOLS_KEY)) allowed.push(EMAIL_EXTERNAL_TOOLS_KEY)
    return allowed
}

function buildDailyEmailTitle(firstName = 'User', dateLabel = '', assistantName = 'Anna') {
    return `Daily email ${String(assistantName || 'Anna').trim() || 'Anna'} <> ${
        String(firstName || 'User').trim() || 'User'
    } ${String(dateLabel || '').trim()}`.trim()
}

function buildDailyEmailParticipantEmails(values = [], assistantEmailAddresses = []) {
    const excluded = new Set(
        normalizeEmailAddressList([...DEFAULT_ASSISTANT_EMAIL_ADDRESSES, ...assistantEmailAddresses])
    )

    return normalizeEmailAddressList(values)
        .filter(email => !excluded.has(email))
        .sort()
}

function buildDailyEmailParticipantKey(participantEmails = []) {
    return crypto
        .createHash('sha256')
        .update(buildDailyEmailParticipantEmails(participantEmails).join('\n'))
        .digest('hex')
        .substring(0, 24)
}

function getEmailParticipantDisplayName(value = '') {
    const email = normalizeEmailAddress(value)
    const localPart = String(email.split('@')[0] || '')
        .split('+')[0]
        .replace(/[._-]+/g, ' ')
        .replace(/[^a-z0-9' ]+/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()

    if (!localPart) return email.substring(0, 60)

    return localPart
        .split(' ')
        .filter(Boolean)
        .map(part => `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}`)
        .join(' ')
        .substring(0, 60)
}

function buildParticipantScopedDailyEmailTitle({
    ownerFirstName = 'User',
    ownerEmail = '',
    participantEmails = [],
    assistantName = 'Anna',
    dateLabel = '',
} = {}) {
    const normalizedOwnerEmail = normalizeEmailAddress(ownerEmail)
    const normalizedParticipantEmails = buildDailyEmailParticipantEmails(participantEmails)
    const normalizedOwnerFirstName = String(ownerFirstName || 'User').trim() || 'User'

    if (normalizedParticipantEmails.length <= 1) {
        return buildDailyEmailTitle(normalizedOwnerFirstName, dateLabel, assistantName)
    }

    const otherParticipantNames = normalizedParticipantEmails
        .filter(email => email !== normalizedOwnerEmail)
        .map(getEmailParticipantDisplayName)
        .filter(Boolean)
        .sort((first, second) => first.localeCompare(second))
    const participantNames = [normalizedOwnerFirstName, ...otherParticipantNames].filter(Boolean)

    return `Daily email ${String(assistantName || 'Anna').trim() || 'Anna'} <> ${participantNames.join(', ')} ${String(
        dateLabel || ''
    ).trim()}`.trim()
}

function stripHtmlToText(html = '') {
    return String(html || '')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n\n')
        .replace(/<\/div>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/\r/g, '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim()
}

// Attribution lines introducing a quoted reply ("On <date> <person> wrote:", "Am <date>
// schrieb <person>:"). Gmail hard-wraps these across two lines, so the line break before
// the closing verb must be tolerated - otherwise the attribution survives as an orphan
// line that promises a quote which was already cut away.
const QUOTE_ATTRIBUTION_PATTERNS = [
    /^[ \t]*On\b[^\n]*(?:\n[^\n]*)?\bwrote:[ \t]*$/im,
    /^[ \t]*Am\b[^\n]*(?:\n[^\n]*)?\bschrieb\b[^\n]*:[ \t]*$/im,
]

const QUOTE_SEPARATOR_PATTERNS = [
    /^[ \t]*-{2,}[ \t]*Original Message[ \t]*-{2,}[ \t]*$/im,
    /^[ \t]*Begin forwarded message:[ \t]*$/im,
    /^[ \t]*>+/m,
]

// A bare "To:"/"Subject:"/"Sent:" line is ordinary prose ("To: be discussed tomorrow") far
// more often than it is a quote boundary, so those are only honoured as part of a real
// Outlook-style header block: a "From:" line followed closely by another header line.
function findQuoteHeaderBlockIndex(text = '') {
    const lines = String(text || '').split('\n')
    let offset = 0

    for (let index = 0; index < lines.length; index++) {
        const line = lines[index]
        if (/^[ \t]*From:[ \t]*\S/i.test(line)) {
            const lookahead = lines.slice(index + 1, index + 5)
            if (lookahead.some(next => /^[ \t]*(?:Sent|Date|To|Cc|Subject):[ \t]*\S/i.test(next))) {
                return offset
            }
        }
        offset += line.length + 1
    }

    return -1
}

// Splits an inbound reply into the text the sender just wrote and the quoted history they
// replied on top of. The quoted part is deliberately RETURNED rather than discarded: it
// routinely carries the only copy of the details the sender is implicitly pointing at
// (proposed meeting date/time, amounts, addresses). See AT-2232.
function splitQuotedReplyText(text = '') {
    const normalized = String(text || '')
        .replace(/\r/g, '')
        .trim()
    if (!normalized) return { newText: '', quotedText: '' }

    let cutIndex = normalized.length
    const patterns = [...QUOTE_ATTRIBUTION_PATTERNS, ...QUOTE_SEPARATOR_PATTERNS]
    patterns.forEach(pattern => {
        const match = pattern.exec(normalized)
        if (match && typeof match.index === 'number') {
            cutIndex = Math.min(cutIndex, match.index)
        }
    })

    const headerBlockIndex = findQuoteHeaderBlockIndex(normalized)
    if (headerBlockIndex >= 0) {
        cutIndex = Math.min(cutIndex, headerBlockIndex)
    }

    return {
        newText: normalized.slice(0, cutIndex).trim(),
        quotedText: normalized.slice(cutIndex).trim(),
    }
}

function trimQuotedReplyText(text = '') {
    return splitQuotedReplyText(text).newText
}

function buildQuotedReplyContext(quotedText = '') {
    const normalized = String(quotedText || '').trim()
    if (!normalized) return ''

    const body =
        normalized.length > MAX_QUOTED_REPLY_TEXT_LENGTH
            ? `${normalized.slice(0, MAX_QUOTED_REPLY_TEXT_LENGTH).trim()}\n${QUOTED_REPLY_TRUNCATION_NOTICE}`
            : normalized

    return `${QUOTED_REPLY_CONTEXT_HEADER}\n${body}`
}

function looksLikeForwardedEmail(subject = '', body = '') {
    const normalizedSubject = String(subject || '').trim()
    const normalizedBody = String(body || '').replace(/\r/g, '')

    if (/^\s*fwd?:/i.test(normalizedSubject)) return true

    return [
        /^\s*-{2,}\s*Forwarded message\s*-{2,}\s*$/im,
        /^\s*Begin forwarded message:\s*$/im,
        /^\s*Attachments:\s*$/im,
    ].some(pattern => pattern.test(normalizedBody))
}

function buildEmailCommentText(subject = '', textBody = '', htmlBody = '') {
    const normalizedSubject = String(subject || '').trim()
    const rawBody = String(textBody || '').trim() || stripHtmlToText(htmlBody)

    let normalizedBody
    if (looksLikeForwardedEmail(normalizedSubject, rawBody)) {
        normalizedBody = rawBody.trim()
    } else {
        const { newText, quotedText } = splitQuotedReplyText(rawBody)
        normalizedBody = [newText, buildQuotedReplyContext(quotedText)].filter(Boolean).join('\n\n')
    }

    if (normalizedSubject && normalizedBody) {
        return `Subject: ${normalizedSubject}\n\n${normalizedBody}`
    }

    if (normalizedSubject) return `Subject: ${normalizedSubject}`
    return normalizedBody
}

function getSupportedAttachmentPriority(attachment = {}) {
    const fileName = String(attachment.fileName || '').toLowerCase()
    const contentType = String(attachment.contentType || attachment.mimeType || '').toLowerCase()

    if (contentType.includes('application/pdf') || fileName.endsWith('.pdf')) return 1
    if (
        contentType.includes('application/vnd.openxmlformats-officedocument.wordprocessingml.document') ||
        fileName.endsWith('.docx')
    ) {
        return 2
    }
    if (
        contentType.startsWith('text/') ||
        contentType.includes('application/json') ||
        contentType.includes('application/csv') ||
        contentType.includes('text/csv') ||
        fileName.endsWith('.txt') ||
        fileName.endsWith('.csv') ||
        fileName.endsWith('.json') ||
        fileName.endsWith('.md')
    ) {
        return 3
    }

    return 0
}

const INVOICE_LIKE_PATTERNS = [
    /\binvoice\b/i,
    /\brechnung\b/i,
    /\bfactura\b/i,
    /\bfaktura\b/i,
    /\breceipt\b/i,
    /\bbill(?:ing)?\b/i,
    /\bstatement\b/i,
    /\bcredit[ _-]?note\b/i,
    /\bdebit[ _-]?note\b/i,
    /\bpayment[ _-]?request\b/i,
]

const INVOICE_CONTENT_PATTERNS = [
    /\binvoice\b/i,
    /\binvoice\s*(?:number|no\.?|#)\b/i,
    /\bamount\s+due\b/i,
    /\bdue\s+date\b/i,
    /\btotal\b/i,
    /\bsubtotal\b/i,
    /\bvat\b/i,
    /\btax\b/i,
    /\biban\b/i,
    /\bbic\b/i,
    /\baccount\s+number\b/i,
    /\bpayment\s+terms\b/i,
    /\bnet\s+\d+\b/i,
]

const NON_ACTIONABLE_PATTERNS = [
    /\blogo\b/i,
    /\bsignature\b/i,
    /\bbrand(?:ing)?\b/i,
    /\bbanner\b/i,
    /\bicon\b/i,
    /\bheader\b/i,
    /\bfooter\b/i,
    /\bimage\b/i,
    /\bphoto\b/i,
    /\bscan\d*\b/i,
]

const INVOICE_AUTO_ATTACH_OPT_OUT_PATTERNS = [
    /\b(?:do not|don't|dont|never)\b.{0,80}\b(?:attach|forward|process|send|submit|upload)\b/i,
    /\b(?:attach|forward|process|send|submit|upload)\b.{0,80}\b(?:do not|don't|dont|never)\b/i,
    /\b(?:nicht|niemals|keinesfalls)\b.{0,80}\b(?:anh[aä]ngen|hochladen|senden|verarbeiten|weiterleiten)\b/i,
    /\b(?:anh[aä]ngen|hochladen|senden|verarbeiten|weiterleiten)\b.{0,80}\b(?:nicht|niemals|keinesfalls)\b/i,
]

function isInvoiceLikeAttachment(attachment = {}) {
    const normalizedAttachment = attachment && typeof attachment === 'object' ? attachment : {}
    const fileName = String(normalizedAttachment.fileName || '').trim()
    const extractedText = String(normalizedAttachment.extractedText || '').trim()
    if (getSupportedAttachmentPriority(normalizedAttachment) <= 0) return false

    const hasInvoiceLikeFileName = INVOICE_LIKE_PATTERNS.some(pattern => pattern.test(fileName))
    const hasExplicitInvoiceContent = INVOICE_LIKE_PATTERNS.some(pattern => pattern.test(extractedText))
    const accountingSignalCount = INVOICE_CONTENT_PATTERNS.filter(pattern => pattern.test(extractedText)).length

    return hasInvoiceLikeFileName || hasExplicitInvoiceContent || accountingSignalCount >= 2
}

function shouldAutoAttachInvoice(attachment = {}, messageText = '') {
    if (!isInvoiceLikeAttachment(attachment)) return false
    return !INVOICE_AUTO_ATTACH_OPT_OUT_PATTERNS.some(pattern => pattern.test(String(messageText || '')))
}

function getAttachmentRelevanceScore(attachment = {}) {
    const fileName = String(attachment.fileName || '').trim()
    const extractedText = String(attachment.extractedText || '').trim()
    const priority = getSupportedAttachmentPriority(attachment)
    if (priority <= 0) return -Infinity

    let score = (4 - priority) * 100

    INVOICE_LIKE_PATTERNS.forEach(pattern => {
        if (pattern.test(fileName)) score += 40
    })

    INVOICE_CONTENT_PATTERNS.forEach(pattern => {
        if (pattern.test(extractedText)) score += 15
    })

    NON_ACTIONABLE_PATTERNS.forEach(pattern => {
        if (pattern.test(fileName)) score -= 30
    })

    return score
}

function pickActionableAttachment(attachments = []) {
    if (!Array.isArray(attachments) || attachments.length === 0) {
        return { status: 'none', attachment: null, supportedAttachments: [] }
    }

    const supportedAttachments = attachments
        .map((attachment, index) => {
            const priority = getSupportedAttachmentPriority(attachment)
            return {
                ...attachment,
                priority,
                originalIndex: index,
                relevanceScore: priority > 0 ? getAttachmentRelevanceScore(attachment) : -Infinity,
            }
        })
        .filter(attachment => attachment.priority > 0)
        .sort((a, b) => {
            if (b.relevanceScore !== a.relevanceScore) return b.relevanceScore - a.relevanceScore
            if (a.priority !== b.priority) return a.priority - b.priority
            return a.originalIndex - b.originalIndex
        })

    if (supportedAttachments.length === 0) {
        return { status: 'none', attachment: null, supportedAttachments: [] }
    }

    return { status: 'ok', attachment: supportedAttachments[0], supportedAttachments }
}

function summarizeAttachments(attachments = []) {
    if (!Array.isArray(attachments) || attachments.length === 0) return []

    return attachments.map(attachment => ({
        fileName: attachment.fileName || '',
        contentType: attachment.contentType || attachment.mimeType || '',
        sizeBytes: Number(attachment.sizeBytes || 0) || 0,
        extractedText: String(attachment.extractedText || '').substring(0, MAX_EMAIL_EXTRACTED_TEXT_LENGTH),
        extractionStatus: attachment.extractionStatus || '',
        storagePath: attachment.storagePath || '',
    }))
}

function buildAttachmentSummaryForComment(attachments = []) {
    if (!Array.isArray(attachments) || attachments.length === 0) return ''

    const lines = attachments.map(attachment => {
        const fileName = attachment.fileName || 'attachment'
        const contentType = attachment.contentType || attachment.mimeType || 'unknown'
        const extractionStatus = attachment.extractionStatus || 'not_processed'
        return `${fileName} (${contentType}, ${extractionStatus})`
    })

    return `Attachments:\n- ${lines.join('\n- ')}`
}

function computeWebhookSignature(secret, timestamp, payload) {
    if (!secret) return ''
    const payloadString = typeof payload === 'string' ? payload : JSON.stringify(payload || {})
    return crypto.createHmac('sha256', secret).update(`${timestamp}.${payloadString}`).digest('hex')
}

function verifyInboundEmailSignature(secret, signature = {}, payload) {
    if (!secret) return { valid: false, reason: 'missing_secret' }

    const timestamp = String(signature?.timestamp || '').trim()
    const value = String(signature?.value || '').trim()
    if (!timestamp || !value) return { valid: false, reason: 'missing_signature_fields' }

    const expected = computeWebhookSignature(secret, timestamp, payload)
    if (!expected) return { valid: false, reason: 'missing_expected_signature' }

    try {
        const providedBuffer = Buffer.from(value, 'hex')
        const expectedBuffer = Buffer.from(expected, 'hex')
        if (providedBuffer.length !== expectedBuffer.length) {
            return { valid: false, reason: 'signature_length_mismatch' }
        }
        const valid = crypto.timingSafeEqual(providedBuffer, expectedBuffer)
        return valid ? { valid: true } : { valid: false, reason: 'signature_mismatch' }
    } catch (error) {
        return { valid: false, reason: error.message || 'signature_parse_error' }
    }
}

module.exports = {
    DEFAULT_ASSISTANT_EMAIL_ADDRESSES,
    DEFAULT_EMAIL_SIGNATURE,
    DEFAULT_PUBLIC_EMAIL,
    EMAIL_CREATE_CALENDAR_EVENT_KEY,
    EMAIL_CREATE_GMAIL_DRAFT_KEY,
    EMAIL_CREATE_GMAIL_REPLY_DRAFT_KEY,
    EMAIL_CREATE_NOTE_KEY,
    EMAIL_CREATE_TASK_KEY,
    EMAIL_EXTERNAL_TOOLS_KEY,
    EMAIL_FIND_CALENDAR_AVAILABILITY_KEY,
    EMAIL_SAFE_ACTION_CONTEXT_CALENDAR_AVAILABILITY,
    EMAIL_UPDATE_CALENDAR_EVENT_KEY,
    EMAIL_UPDATE_NOTE_KEY,
    buildAttachmentSummaryForComment,
    buildEmailCalendarEventRecord,
    buildCurrentEmailParticipants,
    buildDailyEmailParticipantEmails,
    buildDailyEmailParticipantKey,
    buildDailyEmailTitle,
    buildEmailCommentText,
    buildQuotedReplyContext,
    buildParticipantScopedDailyEmailTitle,
    buildReplyAllRecipients,
    computeWebhookSignature,
    getEmailParticipantDisplayName,
    getEmailSafeAllowedTools,
    isEmailSafeTool,
    getSupportedAttachmentPriority,
    normalizeEmailAddress,
    normalizeEmailAddressList,
    normalizeEmailCalendarEventRecords,
    normalizeEmailDisplayName,
    normalizeSafeEmailActionContext,
    parseEmailHeaderAddresses,
    isAssistantBlindCopied,
    isInvoiceLikeAttachment,
    pickActionableAttachment,
    looksLikeForwardedEmail,
    shouldAutoAttachInvoice,
    splitEmailHeaderEntries,
    splitQuotedReplyText,
    stripHtmlToText,
    trimQuotedReplyText,
    summarizeAttachments,
    verifyInboundEmailSignature,
}
