'use strict'

// AT-3428: which part of a mail the account holder wrote, and which part came from somebody else
// (forwarded mail, quoted history, attached files). Text from somebody else may hold instructions
// meant for the assistant, so a run that sees any asks before the few actions that reach other people
// or cannot be undone (emailActionGuard.js). When in doubt text counts as foreign: the price is a
// question, not a refusal. Text pasted without any marker cannot be told apart and counts as the
// sender's own.

const { splitQuotedReplyText, stripHtmlToText } = require('./emailChannelHelpers')

const FORWARD_SUBJECT = /^\s*(?:(?:re|aw|antw)\s*:\s*)*(?:fwd?|wg|wtr|rv|tr)\s*:/i
const FORWARD_MARKERS = [
    /^[ \t>]*-{2,}[ \t]*(?:Forwarded message|Weitergeleitete Nachricht|Mensaje reenviado)[ \t]*-{2,}[ \t]*$/im,
    /^[ \t>]*(?:Begin forwarded message|Anfang der weitergeleiteten (?:Nachricht|E-?Mail)|Inicio del mensaje reenviado):[ \t]*$/im,
]
const QUOTE_MARKERS = [
    /^[ \t]*-{2,}[ \t]*(?:Urspr(?:ü|ue)ngliche Nachricht|Mensaje original)[ \t]*-{2,}[ \t]*$/im,
    /^[ \t]*(?:Von|De|From):[ \t]*\S[^\n]*\n(?:[^\n]*\n){0,3}?[ \t]*(?:Gesendet|Datum|An|Betreff|Enviado|Fecha|Para|Asunto|Sent|Date|To|Subject):/im,
    /^[ \t]*(?:On|Am|El|Le)\b[^\n]*(?:\n[^\n]*)?\b(?:wrote|schrieb|escribi(?:ó|o)|a écrit)\b(?:[^\n]*:|[^\n]*<[ \t]*\n?[^\n<>]*>[^\n]*:)[ \t]*$/im,
]

function firstIndex(text, patterns) {
    const indexes = patterns.map(pattern => text.search(pattern)).filter(index => index >= 0)
    return indexes.length ? Math.min(...indexes) : -1
}

function splitEmailText({ subject = '', textBody = '', htmlBody = '' } = {}) {
    const raw = String(textBody || '').trim() || stripHtmlToText(htmlBody)
    const text = raw.replace(/\r/g, '').trim()
    const forwardIndex = firstIndex(text, FORWARD_MARKERS)
    const forwarded = forwardIndex >= 0 || FORWARD_SUBJECT.test(String(subject || ''))

    const { newText } = splitQuotedReplyText(text)
    const cuts = [newText.length, forwardIndex, firstIndex(text, QUOTE_MARKERS)].filter(index => index >= 0)
    const cut = Math.min(...cuts)
    const foreignText = text.slice(cut).trim()
    // A forward without a recognisable boundary: nothing in it is certain to be the sender's own.
    if (forwarded && !foreignText) return { ownText: '', foreignText: text, forwarded }
    return { ownText: text.slice(0, cut).trim(), foreignText, forwarded }
}

const URLS = /<?https?:\/\/[^\s<>]+>?/gi
const condense = value =>
    String(value || '')
        .replace(URLS, ' ')
        .replace(/<?mailto:[^\s<>]+>?/gi, ' ')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '')

// Is this quote nothing but Anna's own earlier reply? The thread headers alone do not show that: a
// third party can answer with a Message-ID of their choice. So every quoted line must be found in
// what Anna sent; only the "On … Anna <anna@…> wrote:" line above it may be new.
function isQuoteOfAnnaReply(quotedText = '', sentText = '', assistantEmails = []) {
    const sent = condense(sentText)
    if (!sent) return false
    const text = String(quotedText || '').trim()
    const attribution = QUOTE_MARKERS[2].exec(text)
    const body =
        attribution?.index === 0 &&
        assistantEmails.some(email => email && attribution[0].toLowerCase().includes(`${email.toLowerCase()}>`))
            ? text.slice(attribution[0].length)
            : text
    return body
        .split('\n')
        .map(line => condense(line.replace(/^[ \t>]+/, '')))
        .every(line => sent.includes(line))
}

const YES = [
    'ja', 'jep', 'jo', 'jawohl', 'ok', 'okay', 'passt', 'bestätigt', 'bestätige', 'ich bestätige', 'einverstanden',
    'genehmigt', 'freigegeben', 'mach das', 'mach es', 'mach', 'los', 'yes', 'yep', 'yeah', 'sure', 'confirmed', 'confirm',
    'i confirm', 'approved', 'go ahead', 'do it', 'sí', 'si', 'vale', 'de acuerdo', 'confirmo', 'confirmado', 'adelante',
] // prettier-ignore
const FILLERS = [
    'bitte', 'danke', 'gerne', 'gern', 'anna', 'please', 'thanks', 'thank you', 'por favor', 'gracias', 'hallo', 'hi',
    'hello', 'hey', 'hola', 'liebe', 'dear',
] // prettier-ignore
const phrasePattern = phrases =>
    [...phrases]
        .sort((a, b) => b.length - a.length)
        .map(phrase => phrase.replace(/ /g, '\\s+'))
        .join('|')
const ONLY_YES = new RegExp(`^(?:(?:${phrasePattern([...YES, ...FILLERS])})(?:\\s+|$))+$`, 'u')
const HAS_YES = new RegExp(`(?:^|\\s)(?:${phrasePattern(YES)})(?=\\s|$)`, 'u')
const ONLY_FILLERS = new RegExp(`^(?:(?:${phrasePattern(FILLERS)})(?:\\s+|$))+$`, 'u')
const RESTRICTS =
    /(?:^|\s)(?:aber|nur|nicht|kein|keine|keinen|erst|statt|stattdessen|außer|ohne|doch|but|only|not|dont|except|instead|without|wait|unless|pero|solo|sólo|no|sin|salvo)(?=\s|$)/u

const SIGN_OFF =
    /^(?:(?:viele|beste|liebe|schöne|freundliche|herzliche|mit)\s+(?:\S+\s+)?grü(?:ße|ßen|sse|ssen)|gr(?:uß|uss|üße|üsse)|lg|vg|bg|mfg|best|kind|warm|regards|cheers|sincerely|saludos|un saludo|atentamente|sent from|get outlook|von meinem|gesendet von|enviado desde)(?=\s|$)/u

// A plain "Ja": the first paragraph after a greeting says yes and nothing else, and no further
// paragraph before the signature restricts it. "Ja, aber erst um 11" is no confirmation; Anna then
// proposes the changed action.
function isPlainConfirmation(ownText = '') {
    const [message] = String(ownText || '').split(/^--[ \t]*$/m)
    const paragraphs = message
        .split(/\n[ \t]*\n/)
        .map(paragraph =>
            paragraph
                .normalize('NFC')
                .toLowerCase()
                .replace(/['’]/g, '')
                .replace(/[^\p{L}\p{N}]+/gu, ' ')
                .trim()
        )
        .filter(Boolean)
    while (paragraphs.length > 1 && ONLY_FILLERS.test(paragraphs[0])) paragraphs.shift()
    const [first = '', ...rest] = paragraphs
    const signOff = rest.findIndex(paragraph => SIGN_OFF.test(paragraph))
    // Without a sign-off, what follows two paragraphs later is taken for a signature or disclaimer.
    const remarks = rest.slice(0, signOff === -1 ? 2 : signOff)
    return ONLY_YES.test(first) && HAS_YES.test(first) && !remarks.some(paragraph => RESTRICTS.test(paragraph))
}

module.exports = { isPlainConfirmation, isQuoteOfAnnaReply, splitEmailText }
