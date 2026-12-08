'use strict'

const { appendWhatsAppReplyContext } = require('../WhatsApp/whatsAppReplyContext')

const NON_WORKSPACE_CHANNELS = new Set([
    'whatsapp',
    'whatsapp_call',
    'phone_call',
    'email',
    'menubar',
    'menubar_app',
    'heartbeat',
    'mcp',
])

/**
 * Workspace UI tools (`show_workspace`, `highlight_workspace`, and visual workspace change cues)
 * only make sense on surfaces where an Alldone workspace pane is open next to the conversation
 * (web/PWA assistant mode and in-app browser voice calls). Headless channels sharing the unified
 * daily thread (WhatsApp, phone/WhatsApp calls, email, Mac app, heartbeats, MCP) must never offer
 * or execute workspace UI actions.
 */
function canUseAnnaWorkspaceTools(runtime = null) {
    if (!runtime || typeof runtime !== 'object') return true
    const candidates = [runtime.sourceChannel, runtime.channel]
    for (const candidate of candidates) {
        if (typeof candidate !== 'string') continue
        const normalized = candidate.trim().toLowerCase()
        if (normalized && NON_WORKSPACE_CHANNELS.has(normalized)) return false
    }
    return true
}

/**
 * Format extracted email attachment summaries stored on inbound email comments so any channel
 * reading the unified daily thread (web app, WhatsApp, heartbeat, email) sees the same context.
 */
function buildEmailAttachmentContext(emailAttachments = []) {
    if (!Array.isArray(emailAttachments) || emailAttachments.length === 0) return ''

    const parts = emailAttachments
        .map(attachment => {
            const extractedText = String(attachment?.extractedText || '').trim()
            if (!extractedText) return ''
            const fileName = attachment.fileName || 'attachment'
            const contentType = attachment.contentType || 'unknown'
            return `[FILE: ${fileName}, type=${contentType}]\n${extractedText}`
        })
        .filter(Boolean)

    return parts.join('\n\n')
}

/**
 * Append cross-channel user metadata (WhatsApp quoted-reply context and email attachment excerpts)
 * onto a comment's base text for model context assembly.
 */
function appendCrossChannelUserContext(baseText, messageData = {}) {
    let text = String(baseText || '').trim()
    const emailFileContext = buildEmailAttachmentContext(messageData.emailAttachments)
    if (emailFileContext) {
        text = text ? `${text}\n\n${emailFileContext}` : emailFileContext
    }
    text = appendWhatsAppReplyContext(text, messageData.whatsAppReplyContext)
    return text
}

/**
 * Prefer the header-free `contextCommentText` when present on a prior assistant turn (AT-2387:
 * mirrored task/VM results lead with a UI provenance header that models must not mimic).
 */
function getAssistantContextText(messageData = {}) {
    const contextText = typeof messageData.contextCommentText === 'string' ? messageData.contextCommentText.trim() : ''
    if (contextText) return contextText
    return typeof messageData.commentText === 'string' ? messageData.commentText : ''
}

function isMessageBeforeCompactionCutoff(
    docId,
    messageTimestamp,
    trimHistoryBeforeMs,
    trimHistoryBeforeMessageId = ''
) {
    if (!trimHistoryBeforeMs || !Number.isFinite(messageTimestamp)) return false
    if (messageTimestamp < trimHistoryBeforeMs) return true
    if (trimHistoryBeforeMessageId && messageTimestamp === trimHistoryBeforeMs) {
        return String(docId || '').localeCompare(trimHistoryBeforeMessageId) <= 0
    }
    return false
}

module.exports = {
    NON_WORKSPACE_CHANNELS,
    canUseAnnaWorkspaceTools,
    buildEmailAttachmentContext,
    appendCrossChannelUserContext,
    getAssistantContextText,
    isMessageBeforeCompactionCutoff,
}
