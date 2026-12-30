'use strict'

// A second mail when work asked for by mail is done (2026-12-30). A VM run or a delegated task goes on
// after Anna's answer was sent, so its result used to appear only in Alldone. The route below is made
// from the mail the request came in, travels with the work in server-only documents
// (`pendingWebhooks`, `delegatedTaskOrigins`), and leads back to the sender alone, never to CC.
//
// The notice is the short one every other channel gets (AT-3074): status, summary and link.

const { DEFAULT_EMAIL_SIGNATURE, normalizeEmailAddress } = require('./emailChannelHelpers')

const MAX_REFERENCES = 20

// Message-IDs go into headers, so nothing but complete ids is taken from what a mail carried.
const readMessageIds = value => String(value || '').match(/<[^<>\s]+>/g) || []
const readText = value => (typeof value === 'string' ? value.trim() : '')

function normalizeEmailReplyRoute(route) {
    const toEmail = normalizeEmailAddress(route?.toEmail)
    const projectId = readText(route?.projectId)
    const chatId = readText(route?.chatId)
    if (!toEmail || !projectId || !chatId) return null
    return {
        toEmail,
        projectId,
        chatId,
        assistantId: readText(route.assistantId),
        fromEmail: readText(route.fromEmail),
        subject: readText(route.subject).replace(/\s+/g, ' ').slice(0, 500),
        inReplyTo: readMessageIds(route.inReplyTo)[0] || '',
        references: readMessageIds(route.references).slice(-MAX_REFERENCES).join(' '),
    }
}

/**
 * Sends a finished notice as a reply to the mail the work was asked for in. `heldBy` names the
 * conversations that already show the result, so the email topic gets it exactly once and Anna knows
 * it when the user answers. Never throws: the work is done whether or not the mail goes out.
 */
async function sendEmailResultNotice({ userId, route: rawRoute, text, heldBy = [] }) {
    const route = normalizeEmailReplyRoute(rawRoute)
    const notice = readText(text)
    if (!route || !userId || !notice) return { success: false, reason: 'missing_route' }

    const { projectId, chatId, assistantId } = route
    try {
        const { getAssistantForChat } = require('../Assistant/assistantHelper')
        const { renderEmailText } = require('./emailReplyMarkdown')
        const { sendAnnaEmailReply } = require('./emailReplyService')
        const { saveEmailReplyRecord } = require('./emailReplyRecords')
        const { storeEmailAssistantMessageInTopic } = require('./emailDailyTopic')

        const assistant = await getAssistantForChat(projectId, assistantId, userId).catch(() => null)
        const emailSignature = assistant?.emailSignature
        const delivery = await sendAnnaEmailReply({
            toEmail: route.toEmail,
            subject: route.subject,
            replyText: notice,
            inReplyTo: route.inReplyTo,
            references: route.references,
            fromEmail: route.fromEmail,
            emailSignature,
        })
        if (!delivery?.success) return { success: false, reason: delivery?.reason || 'not_sent' }

        const signature = typeof emailSignature === 'string' ? emailSignature : DEFAULT_EMAIL_SIGNATURE
        const alreadyInTopic = heldBy.some(thread => thread?.projectId === projectId && thread?.objectId === chatId)
        const followUps = await Promise.allSettled([
            // The quote in the user's answer is then known as Anna's own text.
            saveEmailReplyRecord({
                userId,
                senderEmail: route.toEmail,
                outboundMessageId: delivery.messageId,
                replyText: `${renderEmailText(notice)}\n${signature}`,
            }),
            alreadyInTopic
                ? null
                : storeEmailAssistantMessageInTopic(projectId, chatId, assistant?.uid || assistantId, notice, userId, {
                      status: 'completed',
                      subject: route.subject,
                      toEmail: route.toEmail,
                      messageId: delivery.messageId,
                  }),
        ])
        followUps
            .filter(result => result.status === 'rejected')
            .forEach(({ reason }) =>
                console.warn('Email Channel: Result mail sent, but not recorded', { chatId, error: reason?.message })
            )
        console.log('Email Channel: Sent the result of finished work', { userId, projectId, chatId })
        return { success: true, messageId: delivery.messageId || '' }
    } catch (error) {
        console.error('Email Channel: Could not send the result of finished work', {
            userId,
            projectId,
            chatId,
            error: error.message,
        })
        return { success: false, reason: error.message }
    }
}

module.exports = { normalizeEmailReplyRoute, sendEmailResultNotice }
