// Chat cards on WhatsApp (AT-3209), the outbound half: what a WhatsApp reader gets of the card
// (`show_ui`, Assistant/chatUi/) stored on a WhatsApp answer. The answer text is always sent first and
// on its own; this runs afterwards and can only add a message, never lose or repeat the answer.
//
// - One ChoicePicker, or one to three Buttons (and nothing else that answers): the options become a
//   WhatsApp interactive message through Twilio's Content API. Up to three options whose labels fit
//   20 characters are quick-reply buttons (`twilio/quick-reply`); up to ten options whose labels fit
//   24 characters are a list (`twilio/list-picker`). A label is never cut: one that does not fit
//   sends the numbered text list instead, and so does any Twilio failure.
// - Anything else (ObjectCards only, a picker plus buttons, four or more buttons): the card's
//   fallbackText, as text.
//
// Content is created once per SHAPE (kind and option count, every text a variable) and reused, see
// TwilioWhatsAppService.getSessionContentSid. Session content needs no WhatsApp approval, but may only
// be sent inside the 24-hour customer service window; a card always follows the person's own message.
//
// Each button or row carries a payload naming the card (chat, answer comment, surface, option index).
// A tap comes back to whatsAppIncomingHandler.js, which reads the label from the STORED card
// (whatsAppChatCardReplies.js), never from the payload or the tapped text.

const { CHAT_UI_CATALOG_ID } = require('../Assistant/chatUi/chatUiCatalog')

const LIMITS = Object.freeze({
    quickReplyOptions: 3,
    quickReplyTitle: 20,
    listOptions: 10,
    listItem: 24,
    body: 1024,
    payload: 200,
    renderDepth: 8,
})

const CARD_PAYLOAD_PREFIX = 'ac1'
// Bump when a content definition below changes, so new content is created instead of reusing the old.
const CONTENT_SHAPE_VERSION = 'v1'
// Twilio does not promise that two messages sent back to back arrive in order; a short pause keeps the
// choices from overtaking the answer they belong to.
const CARD_SEND_DELAY_MS = 1000

const PAYLOAD_PATTERN =
    /^ac1:((?:AnnaChat|BotChat)[A-Za-z0-9_-]{1,120}):([A-Za-z0-9_-]{1,128}):([A-Za-z0-9_-]{1,64}):(\d{1,2})$/
const PAYLOAD_SEARCH_PATTERN =
    /ac1:(?:AnnaChat|BotChat)[A-Za-z0-9_-]{1,120}:[A-Za-z0-9_-]{1,128}:[A-Za-z0-9_-]{1,64}:\d{1,2}/

const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value)

// A2UI interpolation as the app reads it (ChatUi/chatUiModel.js): a `{ "@path": "/…" }` binding reads
// the data model; numbers and booleans as text; anything else is no text.
function resolvePointer(dataModel, pointer) {
    if (typeof pointer !== 'string' || !pointer.startsWith('/')) return undefined
    return pointer
        .slice(1)
        .split('/')
        .map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))
        .reduce((value, key) => (value !== null && typeof value === 'object' ? value[key] : undefined), dataModel)
}

function resolveText(value, dataModel) {
    const resolved =
        isPlainObject(value) && typeof value['@path'] === 'string' ? resolvePointer(dataModel, value['@path']) : value
    if (typeof resolved === 'string') return resolved
    if (typeof resolved === 'number' || typeof resolved === 'boolean') return String(resolved)
    return ''
}

// One line: WhatsApp shows button and row titles on one line, and template variables are safest
// without line breaks.
const oneLine = text =>
    String(text || '')
        .replace(/\s+/g, ' ')
        .trim()

const childIdsOf = component => {
    if (Array.isArray(component?.children)) return component.children.filter(id => typeof id === 'string')
    if (typeof component?.child === 'string') return [component.child]
    return []
}

function readSurface(ui) {
    const surface = ui?.surface?.createSurface
    if (!surface || surface.catalogId !== CHAT_UI_CATALOG_ID || !Array.isArray(surface.components)) return null
    const byId = new Map()
    surface.components.forEach(component => {
        if (isPlainObject(component) && typeof component.id === 'string' && typeof component.component === 'string') {
            if (!byId.has(component.id)) byId.set(component.id, component)
        }
    })
    if (!byId.has('root')) return null
    return {
        byId,
        dataModel: isPlainObject(surface.dataModel) ? surface.dataModel : {},
        surfaceId: typeof surface.surfaceId === 'string' ? surface.surfaceId : '',
    }
}

// The components in the order the app draws them: depth first from root.
function componentsInOrder(surface) {
    const ordered = []
    const seen = new Set()
    const walk = (id, depth) => {
        if (seen.has(id) || depth > LIMITS.renderDepth) return
        const component = surface.byId.get(id)
        if (!component) return
        seen.add(id)
        ordered.push(component)
        childIdsOf(component).forEach(childId => walk(childId, depth + 1))
    }
    walk('root', 1)
    return ordered
}

/**
 * What a card offers on WhatsApp: its question (the Text components that are not button labels), its
 * options in the order the app shows them, or `options: null` when the card is not a single choice
 * (then only its fallbackText is sent). The option index is the position in `options`; the outbound
 * payload and the inbound tap both use this function on the same stored card, so they agree.
 */
function extractWhatsAppCardChoices(ui) {
    const surface = readSurface(ui)
    if (!surface) return null
    const { byId, dataModel } = surface
    const ordered = componentsInOrder(surface)
    const pickers = ordered.filter(component => component.component === 'ChoicePicker')
    const buttons = ordered.filter(component => component.component === 'Button')
    const buttonLabelIds = new Set(buttons.map(button => button.child))
    const prompt = oneLine(
        ordered
            .filter(component => component.component === 'Text' && !buttonLabelIds.has(component.id))
            .map(component => oneLine(resolveText(component.text, dataModel)))
            .filter(Boolean)
            .join(' ')
    )

    let options = null
    if (pickers.length === 1 && buttons.length === 0) {
        const pickerOptions = Array.isArray(pickers[0].options) ? pickers[0].options : []
        options = pickerOptions.map(option => oneLine(resolveText(option?.label, dataModel))).filter(Boolean)
    } else if (pickers.length === 0 && buttons.length >= 1 && buttons.length <= LIMITS.quickReplyOptions) {
        options = buttons
            .map(button => {
                const label = byId.get(button.child)
                return label?.component === 'Text' ? oneLine(resolveText(label.text, dataModel)) : ''
            })
            .filter(Boolean)
    }

    return {
        surfaceId: surface.surfaceId,
        prompt,
        options: options && options.length ? options : null,
        fallbackText: typeof ui?.fallbackText === 'string' ? ui.fallbackText.trim() : '',
    }
}

/** How the card goes out: `quick-reply`, `list-picker`, `numbered`, `text` (fallbackText) or `none`. */
function planWhatsAppCardDelivery(choices) {
    if (!choices) return 'none'
    const { options } = choices
    if (!options) return choices.fallbackText ? 'text' : 'none'
    const fit = max => options.every(label => label.length <= max)
    if (options.length <= LIMITS.quickReplyOptions && fit(LIMITS.quickReplyTitle)) return 'quick-reply'
    if (options.length <= LIMITS.listOptions && fit(LIMITS.listItem)) return 'list-picker'
    return 'numbered'
}

/** The id a button or row carries back; null when it would not fit WhatsApp's 200 characters. */
function buildChatCardPayload({ chatId, commentId, surfaceId, optionIndex }) {
    const payload = [CARD_PAYLOAD_PREFIX, chatId, commentId, surfaceId, optionIndex].join(':')
    if (payload.length > LIMITS.payload || !PAYLOAD_PATTERN.test(payload)) return null
    return payload
}

/** `{ chatId, commentId, surfaceId, optionIndex }` from a payload this module wrote, else null. */
function parseChatCardPayload(raw) {
    const match = typeof raw === 'string' ? raw.trim().match(PAYLOAD_PATTERN) : null
    if (!match) return null
    return { chatId: match[1], commentId: match[2], surfaceId: match[3], optionIndex: Number(match[4]) }
}

const isChatCardPayloadLike = raw => typeof raw === 'string' && raw.trim().startsWith(`${CARD_PAYLOAD_PREFIX}:`)

// Content shapes: every text is a variable, so one content resource per kind and option count serves
// every card (3 quick-reply and 10 list shapes at most, per environment).
function buildQuickReplyContent(count) {
    const actions = []
    const variables = { 1: 'Which one?' }
    for (let index = 0; index < count; index++) {
        const titleVar = 2 + index * 2
        actions.push({ title: `{{${titleVar}}}`, id: `{{${titleVar + 1}}}` })
        variables[titleVar] = `Option ${index + 1}`
        variables[titleVar + 1] = `option_${index + 1}`
    }
    const key = `${CONTENT_SHAPE_VERSION}_quick_reply_${count}`
    return {
        key,
        definition: {
            friendly_name: `alldone_chat_card_${key}`,
            language: 'en',
            variables: stringValues(variables),
            types: { 'twilio/quick-reply': { body: '{{1}}', actions } },
        },
    }
}

function buildListPickerContent(count) {
    const items = []
    const variables = { 1: 'Which one?', 2: 'Choose' }
    for (let index = 0; index < count; index++) {
        const itemVar = 3 + index * 2
        items.push({ item: `{{${itemVar}}}`, id: `{{${itemVar + 1}}}` })
        variables[itemVar] = `Option ${index + 1}`
        variables[itemVar + 1] = `option_${index + 1}`
    }
    const key = `${CONTENT_SHAPE_VERSION}_list_picker_${count}`
    return {
        key,
        definition: {
            friendly_name: `alldone_chat_card_${key}`,
            language: 'en',
            variables: stringValues(variables),
            types: { 'twilio/list-picker': { body: '{{1}}', button: '{{2}}', items } },
        },
    }
}

const stringValues = object => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, String(value)]))

function buildContentVariables(kind, { body, button, labels, payloads }) {
    const variables = { 1: body }
    const first = kind === 'list-picker' ? 3 : 2
    if (kind === 'list-picker') variables[2] = button
    labels.forEach((label, index) => {
        variables[first + index * 2] = label
        variables[first + index * 2 + 1] = payloads[index]
    })
    return stringValues(variables)
}

const languageOf = language => {
    const code = String(language || '').toLowerCase()
    if (code.startsWith('de')) return 'de'
    if (code.startsWith('es')) return 'es'
    return 'en'
}

const TEXTS = {
    en: { prompt: 'Tap your answer:', listButton: 'Choose', numberedHint: 'Reply with the number or your answer.' },
    de: {
        prompt: 'Tippe auf deine Antwort:',
        listButton: 'Auswählen',
        numberedHint: 'Antworte mit der Nummer oder deiner Antwort.',
    },
    es: { prompt: 'Toca tu respuesta:', listButton: 'Elegir', numberedHint: 'Responde con el número o tu respuesta.' },
}

function clip(text, max) {
    if (text.length <= max) return text
    return `${text.slice(0, max - 1).trimEnd()}…`
}

/** The interactive message's text above the choices: the card's question, else a short prompt. */
function buildCardBody(choices, language) {
    return clip(choices.prompt || TEXTS[languageOf(language)].prompt, LIMITS.body)
}

/** The choices as a numbered list, for labels that do not fit and for every Twilio failure. */
function buildNumberedChoicesText(choices, language) {
    const texts = TEXTS[languageOf(language)]
    return [
        choices.prompt,
        choices.options.map((label, index) => `${index + 1}. ${label}`).join('\n'),
        texts.numberedHint,
    ]
        .filter(Boolean)
        .join('\n\n')
}

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Sends a stored card's choices after its answer. Never throws: the answer is already out, so any
 * problem here ends in the numbered text list (or in a log line when even that cannot be sent).
 *
 * @returns {Promise<{ kind: string, sent: boolean, fallbackFrom?: string }>}
 */
async function deliverWhatsAppChatCard({
    service,
    to,
    ui,
    projectId,
    chatId,
    commentId,
    language,
    delayMs = CARD_SEND_DELAY_MS,
    sleep = defaultSleep,
}) {
    const linkOptions = { projectId, objectId: chatId, objectType: 'topics' }
    let plannedKind = 'none'
    try {
        const choices = extractWhatsAppCardChoices(ui)
        plannedKind = planWhatsAppCardDelivery(choices)
        if (plannedKind === 'none') return { kind: 'none', sent: false }

        let payloads = []
        if (plannedKind === 'quick-reply' || plannedKind === 'list-picker') {
            payloads = choices.options.map((_, optionIndex) =>
                buildChatCardPayload({ chatId, commentId, surfaceId: choices.surfaceId, optionIndex })
            )
            if (payloads.some(payload => !payload)) plannedKind = 'numbered'
        }

        if (delayMs > 0) await sleep(delayMs)

        if (plannedKind === 'text') {
            const result = await service.sendWhatsAppMessage(to, choices.fallbackText, linkOptions)
            return { kind: 'text', sent: result?.success === true }
        }

        let fallbackFrom
        if (plannedKind === 'quick-reply' || plannedKind === 'list-picker') {
            try {
                const content =
                    plannedKind === 'quick-reply'
                        ? buildQuickReplyContent(choices.options.length)
                        : buildListPickerContent(choices.options.length)
                const contentSid = await service.getSessionContentSid(content.key, content.definition)
                const variables = buildContentVariables(plannedKind, {
                    body: buildCardBody(choices, language),
                    button: TEXTS[languageOf(language)].listButton,
                    labels: choices.options,
                    payloads,
                })
                const result = await service.sendWhatsAppContentMessage(to, contentSid, variables, {
                    contentKey: content.key,
                })
                if (result?.success === true) return { kind: plannedKind, sent: true }
                console.warn('WhatsApp chat card: interactive message failed, sending the numbered list', {
                    kind: plannedKind,
                    code: result?.code || null,
                    error: result?.error || null,
                })
            } catch (error) {
                console.warn('WhatsApp chat card: interactive message failed, sending the numbered list', {
                    kind: plannedKind,
                    error: error?.message || String(error),
                })
            }
            fallbackFrom = plannedKind
        }

        const result = await service.sendWhatsAppMessage(to, buildNumberedChoicesText(choices, language), linkOptions)
        return { kind: 'numbered', sent: result?.success === true, ...(fallbackFrom ? { fallbackFrom } : {}) }
    } catch (error) {
        console.error('WhatsApp chat card: could not send the card', {
            kind: plannedKind,
            error: error?.message || String(error),
        })
        return { kind: plannedKind, sent: false }
    }
}

module.exports = {
    CARD_PAYLOAD_PREFIX,
    CARD_SEND_DELAY_MS,
    LIMITS,
    PAYLOAD_SEARCH_PATTERN,
    buildChatCardPayload,
    buildListPickerContent,
    buildNumberedChoicesText,
    buildQuickReplyContent,
    deliverWhatsAppChatCard,
    extractWhatsAppCardChoices,
    isChatCardPayloadLike,
    parseChatCardPayload,
    planWhatsAppCardDelivery,
    __private__: { buildCardBody, buildContentVariables, languageOf },
}
