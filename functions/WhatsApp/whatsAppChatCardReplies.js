// Chat cards on WhatsApp (AT-3209), the inbound half: a tap on a card's button or list row (or a bare
// number answering its numbered list) becomes the person's own text reply, exactly as a tap in the app
// posts the option's label. whatsAppIncomingHandler.js calls `resolveInboundChatCardReply` and then
// queues the label like any typed message, so the next run reads the label.
//
// Tamper-safe: the payload only NAMES the card (chat, answer comment, surface, option index). The
// chat must be this person's own WhatsApp daily topic in their default project, and the label is read
// from the card stored on that answer comment, never from the payload or the tapped text.

const admin = require('firebase-admin')
const { getUserLocalDateContext } = require('../Assistant/contextTimestampHelper')
const {
    PAYLOAD_SEARCH_PATTERN,
    extractWhatsAppCardChoices,
    isChatCardPayloadLike,
    parseChatCardPayload,
} = require('./whatsAppChatCards')

// Comments after the card that are looked at to tell whether it is still open.
const LATER_COMMENTS_SCAN_LIMIT = 50
const NUMBER_REPLY_PATTERN = /^\s*(\d{1,2})\s*[.)]?\s*$/

const sameText = (a, b) =>
    String(a || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase() ===
    String(b || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()

/**
 * The tap handling: the label of option `optionIndex` of the card `surfaceId` on the answer comment
 * at `commentPath`, as `{ ok: true, label }`, or `{ ok: false, reason }` with reason `not_found`,
 * `invalid_option`, `outdated` (a newer card in the thread, or the card was replaced) or `answered`
 * (a later message in the thread is one of its labels). Records nothing yet.
 *
 * MERGE POINT (AT-3209 phase 1, `uiState` on the answer comment): record the answer here, after the
 * checks below and before returning `ok: true`, with the same rule the action callable uses (e.g. a
 * transaction that sets `uiState` for `uid` and refuses a card that already has an answer, returning
 * `{ ok: false, reason: 'answered' }`). The `answered` heuristic below can then give way to `uiState`.
 *
 * @param {Object} params
 * @param {string} params.commentPath - chatComments/{projectId}/topics/{chatId}/comments/{commentId}
 * @param {string} params.surfaceId
 * @param {number} params.optionIndex
 * @param {string} params.uid - The person answering
 * @param {Object} [params.db] - Firestore, for tests
 */
async function resolveWhatsAppCardTap({ commentPath, surfaceId, optionIndex, uid, db = admin.firestore() }) {
    const segments = String(commentPath || '').split('/')
    if (segments.length !== 6 || segments[0] !== 'chatComments' || segments[4] !== 'comments' || !uid) {
        return { ok: false, reason: 'not_found' }
    }
    const snapshot = await db.doc(commentPath).get()
    const comment = snapshot.exists ? snapshot.data() || {} : null
    if (!comment || comment.fromAssistant !== true || !comment.ui) return { ok: false, reason: 'not_found' }

    const choices = extractWhatsAppCardChoices(comment.ui)
    if (!choices || choices.surfaceId !== surfaceId) return { ok: false, reason: 'outdated' }
    if (
        !choices.options ||
        !Number.isInteger(optionIndex) ||
        optionIndex < 0 ||
        optionIndex >= choices.options.length
    ) {
        return { ok: false, reason: 'invalid_option' }
    }

    const later = await db
        .collection(segments.slice(0, 5).join('/'))
        .where('created', '>', Number(comment.created) || 0)
        .orderBy('created', 'asc')
        .limit(LATER_COMMENTS_SCAN_LIMIT)
        .get()
    if (later.docs.length >= LATER_COMMENTS_SCAN_LIMIT) return { ok: false, reason: 'outdated' }
    for (const doc of later.docs) {
        const data = doc.data() || {}
        if (doc.id === segments[5]) continue
        if (data.ui) return { ok: false, reason: 'outdated' }
        if (data.fromAssistant !== true && choices.options.some(label => sameText(label, data.commentText))) {
            return { ok: false, reason: 'answered' }
        }
    }

    return { ok: true, label: choices.options[optionIndex], optionIndex, surfaceId, commentPath }
}

/**
 * The card payload of a tap webhook. Twilio documents `ButtonPayload` (quick reply) and
 * `InteractiveData` (rich replies as JSON); a list row's id is read from `ListId` as well. Returns
 * null for an ordinary message or a payload this app did not write (e.g. a template button), and
 * `{ invalid: true }` for one that looks like ours but does not parse.
 */
function readChatCardPayloadFromWebhook(body) {
    const candidates = [body?.ButtonPayload, body?.ListId]
    if (typeof body?.InteractiveData === 'string') {
        const found = body.InteractiveData.match(PAYLOAD_SEARCH_PATTERN)
        if (found) candidates.push(found[0])
    }
    let sawOurs = false
    for (const candidate of candidates) {
        const parsed = parseChatCardPayload(candidate)
        if (parsed) return parsed
        if (isChatCardPayloadLike(candidate)) sawOurs = true
    }
    return sawOurs ? { invalid: true } : null
}

// A WhatsApp daily topic is `BotChat<YYYYMMDD><userId>` (whatsAppDailyTopic.js).
function isUsersWhatsAppTopic(chatId, userId) {
    if (typeof chatId !== 'string' || !userId || !chatId.startsWith('BotChat') || !chatId.endsWith(userId)) {
        return false
    }
    return /^\d{8}$/.test(chatId.slice('BotChat'.length, chatId.length - userId.length))
}

const NOTICES = {
    outdated: {
        en: 'That choice belongs to an earlier question, so I did not send it. Please answer the latest question or write your reply.',
        de: 'Diese Auswahl gehört zu einer früheren Frage, deshalb habe ich sie nicht übernommen. Bitte beantworte die letzte Frage oder schreib deine Antwort.',
        es: 'Esa opción pertenece a una pregunta anterior, así que no la he enviado. Responde a la última pregunta o escribe tu respuesta.',
    },
    answered: {
        en: 'You already answered this question. Write a message if you want to change your answer.',
        de: 'Diese Frage hast du schon beantwortet. Schreib eine Nachricht, wenn du deine Antwort ändern möchtest.',
        es: 'Ya respondiste a esta pregunta. Escribe un mensaje si quieres cambiar tu respuesta.',
    },
}

function getChatCardTapNotice(reason, language) {
    const code = String(language || '').toLowerCase()
    const lang = code.startsWith('de') ? 'de' : code.startsWith('es') ? 'es' : 'en'
    return (NOTICES[reason] || NOTICES.outdated)[lang]
}

/**
 * A bare number ("2", "2.") answering the card on the newest comment of today's WhatsApp topic,
 * mapped to that option's label. Only when the card is the very last thing in the thread, the number
 * is in range and the text is not itself one of the labels; otherwise null and the text stays as
 * typed.
 */
async function resolveNumberReply({ db, userId, user, messageText }) {
    const match = typeof messageText === 'string' ? messageText.match(NUMBER_REPLY_PATTERN) : null
    if (!match || !user?.defaultProjectId) return null
    const { dateKey } = getUserLocalDateContext(user)
    const commentsPath = `chatComments/${user.defaultProjectId}/topics/BotChat${dateKey}${userId}/comments`
    const newest = await db.collection(commentsPath).orderBy('created', 'desc').limit(1).get()
    const doc = newest.docs[0]
    const data = doc ? doc.data() || {} : null
    if (!data || data.fromAssistant !== true || !data.ui) return null
    const choices = extractWhatsAppCardChoices(data.ui)
    if (!choices?.options || choices.options.some(label => sameText(label, messageText))) return null
    const optionIndex = Number(match[1]) - 1
    if (optionIndex < 0 || optionIndex >= choices.options.length) return null
    const result = await resolveWhatsAppCardTap({
        db,
        commentPath: `${commentsPath}/${doc.id}`,
        surfaceId: choices.surfaceId,
        optionIndex,
        uid: userId,
    })
    return result.ok ? { ok: true, label: result.label, source: 'number' } : null
}

/**
 * What an inbound WhatsApp message means for a chat card:
 * - null: not a card reply, handle the message as it is;
 * - `{ ok: true, label, source }`: queue `label` as the person's text (source `tap` or `number`);
 * - `{ ok: false, reason, notice }`: a tap on a card that is no longer open; send `notice` and stop.
 * Never throws: a failed lookup leaves a typed number alone and answers a tap with the notice.
 */
async function resolveInboundChatCardReply({
    body,
    userId,
    user,
    messageText,
    hasMedia = false,
    db = admin.firestore(),
}) {
    const tap = readChatCardPayloadFromWebhook(body)
    const interactiveFields = Object.keys(body || {}).filter(key => /^(Button|List|Interactive|MessageType)/.test(key))
    if (!tap && interactiveFields.some(key => key !== 'MessageType')) {
        // Which fields Twilio sends for a tap is only partly documented; the names (never values) show
        // where a payload this module does not read yet arrived. The tapped text is queued as typed.
        console.log('WhatsApp chat card: interactive reply without a card payload', { userId, interactiveFields })
    }
    if (tap) {
        let reason = 'outdated'
        try {
            if (!tap.invalid && user?.defaultProjectId && isUsersWhatsAppTopic(tap.chatId, userId)) {
                const result = await resolveWhatsAppCardTap({
                    db,
                    commentPath: `chatComments/${user.defaultProjectId}/topics/${tap.chatId}/comments/${tap.commentId}`,
                    surfaceId: tap.surfaceId,
                    optionIndex: tap.optionIndex,
                    uid: userId,
                })
                if (result.ok) return { ok: true, label: result.label, source: 'tap' }
                reason = result.reason === 'answered' ? 'answered' : 'outdated'
            }
        } catch (error) {
            console.error('WhatsApp chat card: could not resolve a tap', { userId, error: error?.message })
        }
        console.log('WhatsApp chat card: tap on a card that is not open', { userId, reason, interactiveFields })
        return { ok: false, reason, notice: getChatCardTapNotice(reason, user?.language) }
    }

    if (hasMedia) return null
    try {
        return await resolveNumberReply({ db, userId, user, messageText })
    } catch (error) {
        console.warn('WhatsApp chat card: could not check a number reply', { userId, error: error?.message })
        return null
    }
}

module.exports = {
    getChatCardTapNotice,
    readChatCardPayloadFromWebhook,
    resolveInboundChatCardReply,
    resolveWhatsAppCardTap,
    __private__: { isUsersWhatsAppTopic, LATER_COMMENTS_SCAN_LIMIT },
}
