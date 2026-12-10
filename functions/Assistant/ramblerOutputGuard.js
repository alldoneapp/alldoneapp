'use strict'

/**
 * Last line of defence between the rambler's LLM cleanup and the user's input field (AT-3253).
 *
 * The cleanup prompt (`ramblerCleanup.js`) edits with MEDIUM strength (AT-3127, re-confirmed for
 * AT-3253): it may rephrase, drop fillers and state a repeated point once, but it must never lose a
 * statement. A prompt is a request, not a guarantee. Production logs (Nov 2026) showed dictated
 * task titles coming back at 23–57% of the raw length, i.e. summarized, and until now the callable
 * only fell back to the raw transcript when the completion threw or came back empty.
 *
 * `assessCleanupOutput` therefore checks the cleaned text against the raw Deepgram transcript and
 * reports it as unusable when it is CLEARLY damaged. In that case the caller returns the raw
 * transcript (already punctuated by Deepgram's smart_format), so nothing the user said is lost.
 * Product decision (AT-3253): fall back to the raw transcript, with no retry.
 *
 * Every check is written to reject only the obvious cases. A false "unusable" costs only polish
 * (the user gets the punctuated raw text). A missed one costs content. Even so, a guard that trips
 * on every ordinary edit would make the cleanup pointless, hence the deliberate tolerances below.
 *
 * Pure functions only: no I/O and no logging of content. The caller logs the `reason` code only,
 * never the dictated words.
 */

// Pure hesitation sounds the cleanup is told to remove. They carry no content, so they are not
// counted when measuring how much of the dictation survived. Deliberately NOT "also", "halt",
// "like" etc.: those are sometimes meaningful, and counting them only makes the guard more lenient.
const HESITATION_TOKENS = new Set([
    'äh',
    'ähm',
    'öh',
    'öhm',
    'eh',
    'ehm',
    'hm',
    'hmm',
    'mhm',
    'uh',
    'uhm',
    'um',
    'umm',
    'erm',
])

// A dictation shorter than this (in content words) is not length-checked: dropping fillers from
// "Ähm, also, Milch kaufen" legitimately halves it.
const MIN_WORDS_FOR_LENGTH_CHECK = 12
// Below this share of the raw content words the output is treated as a summary. Medium-strength
// edits in production stayed at or above ~0.69 for conversational text. Dropping fillers and a
// repeated point does not halve a dictation of 12+ content words.
const MIN_KEPT_WORD_RATIO = 0.5
// An output that grows far beyond what was said was not edited; the model added content or
// answered the dictation like a chat message.
const MAX_GROWTH_RATIO = 2
const MIN_GROWTH_WORDS = 8

// Spoken self-corrections ("um drei, nein, um vier") are applied by the cleanup on purpose, which
// legitimately removes a number or the corrective "no". When one of these cues is present the
// number check stands down rather than reject a correct edit, and the cue words themselves are
// not counted as negations. English/Spanish "no" only counts as a cue when followed by a comma
// or "wait", because it is also the ordinary negation ("no hay leche", "no milk").
const SELF_CORRECTION_SOURCE =
    '\\b(?:nein|no(?=,)|no wait|nope|wait|warte|moment mal|sorry|pardon|korrektur|correction|scratch that|streich das|vergiss das|i mean|ich meine|ich meinte|besser gesagt|stattdessen|mejor dicho|quiero decir|perdón)\\b'
const SELF_CORRECTION_PATTERN = new RegExp(SELF_CORRECTION_SOURCE, 'i')
const SELF_CORRECTION_PATTERN_GLOBAL = new RegExp(SELF_CORRECTION_SOURCE, 'gi')

// Negation words per supported cleanup language (de, en, es). Only the "every negation vanished"
// case is rejected: medium edits may legitimately merge "nicht, nicht" or turn "nicht ein" into
// "kein", so a lower count alone proves nothing, but going from some to none flips the meaning.
const NEGATION_PATTERN =
    /\b(?:nicht|nichts|kein|keine|keinen|keinem|keiner|keines|nie|niemals|nirgends|niemand|ohne|weder|not|no|never|nothing|none|nobody|nowhere|neither|nor|without|cannot|nunca|nada|nadie|ningún|ninguno|ninguna|sin|tampoco)\b|n['’]t\b/i

// Spelled-out numbers the cleanup may produce in place of digits (or vice versa) — both count as
// "the number is still there". Covers 0–20 plus round tens in de/en/es; beyond that the formats
// are too varied to normalize safely and the digit check simply stands.
const NUMBER_WORDS = {
    0: ['null', 'zero', 'cero'],
    1: ['eins', 'ein', 'eine', 'einen', 'einem', 'einer', 'one', 'uno', 'una', 'un'],
    2: ['zwei', 'two', 'dos'],
    3: ['drei', 'three', 'tres'],
    4: ['vier', 'four', 'cuatro'],
    5: ['fünf', 'five', 'cinco'],
    6: ['sechs', 'six', 'seis'],
    7: ['sieben', 'seven', 'siete'],
    8: ['acht', 'eight', 'ocho'],
    9: ['neun', 'nine', 'nueve'],
    10: ['zehn', 'ten', 'diez'],
    11: ['elf', 'eleven', 'once'],
    12: ['zwölf', 'twelve', 'doce'],
    13: ['dreizehn', 'thirteen', 'trece'],
    14: ['vierzehn', 'fourteen', 'catorce'],
    15: ['fünfzehn', 'fifteen', 'quince'],
    16: ['sechzehn', 'sixteen', 'dieciséis'],
    17: ['siebzehn', 'seventeen', 'diecisiete'],
    18: ['achtzehn', 'eighteen', 'dieciocho'],
    19: ['neunzehn', 'nineteen', 'diecinueve'],
    20: ['zwanzig', 'twenty', 'veinte'],
    30: ['dreißig', 'thirty', 'treinta'],
    40: ['vierzig', 'forty', 'cuarenta'],
    50: ['fünfzig', 'fifty', 'cincuenta'],
    60: ['sechzig', 'sixty', 'sesenta'],
    70: ['siebzig', 'seventy', 'setenta'],
    80: ['achtzig', 'eighty', 'ochenta'],
    90: ['neunzig', 'ninety', 'noventa'],
    100: ['hundert', 'hundred', 'cien'],
}

// The opening of a chat reply rather than an edited dictation ("Sure, here is …", "Gerne! …",
// "As an AI …"). Only checked when the raw transcript does not itself start that way.
const ASSISTANT_REPLY_PATTERN =
    /^(?:sure[,!.]|certainly[,!.]|of course[,!.]|here(?:'s| is| are) (?:the|your)\b|i(?:'m| am) sorry,? but\b|as an ai\b|i can(?:not|'t|’t) (?:help|do|assist)\b|gerne[,!.]|klar[,!.]|selbstverständlich[,!.]|hier (?:ist|sind) (?:der|die|das|dein|deine|ihr|ihre)\b|als (?:ki|künstliche intelligenz)\b|ich kann (?:dir|ihnen) (?:dabei )?nicht\b|entschuldigung, aber\b|claro[,!.]|por supuesto[,!.]|aquí (?:está|tienes)\b)/i

function tokenizeWords(text) {
    if (typeof text !== 'string') return []
    return text
        .toLowerCase()
        .split(/[^\p{L}\p{N}'’]+/u)
        .map(word => word.replace(/^['’]+|['’]+$/g, ''))
        .filter(Boolean)
}

function countContentWords(text) {
    return tokenizeWords(text).filter(word => !HESITATION_TOKENS.has(word)).length
}

// Digit runs with grouping separators removed ("1.000" / "1,000" / "1 000" → "1000"), so a
// reformatted number is not mistaken for a lost one. Runs of zeros only ("15:00") carry no
// information on their own and are ignored, so "15:00" → "15 Uhr" is accepted.
function extractNumbers(text) {
    if (typeof text !== 'string') return []
    const normalized = text.replace(/(\d)[.,\u00a0\u202f'\u2019](?=\d{3}\b)/g, '$1')
    const runs = normalized.match(/\d+/g) || []
    return runs.map(run => run.replace(/^0+(?=\d)/, '')).filter(run => !/^0+$/.test(run))
}

function textMentionsNumber(cleanedText, cleanedNumbers, number) {
    if (cleanedNumbers.includes(number)) return true
    const words = NUMBER_WORDS[Number(number)]
    if (!words) return false
    const cleanedWords = new Set(tokenizeWords(cleanedText))
    return words.some(word => cleanedWords.has(word))
}

function findLostNumbers(transcript, cleanedText) {
    const cleanedNumbers = extractNumbers(cleanedText)
    const lost = []
    for (const number of new Set(extractNumbers(transcript))) {
        if (!textMentionsNumber(cleanedText, cleanedNumbers, number)) lost.push(number)
    }
    return lost
}

function hasSelfCorrectionCue(text) {
    return SELF_CORRECTION_PATTERN.test(typeof text === 'string' ? text : '')
}

function hasNegation(text) {
    return NEGATION_PATTERN.test(typeof text === 'string' ? text : '')
}

function looksLikeAssistantReply(transcript, cleanedText) {
    const cleanedStart = cleanedText.trim()
    if (/^```/.test(cleanedStart)) return !/```/.test(transcript)
    if (!ASSISTANT_REPLY_PATTERN.test(cleanedStart)) return false
    // The speaker may have dictated exactly that opening ("Klar, ich komme morgen").
    const rawStart = transcript.trim().toLowerCase().split(/\s+/).slice(0, 3).join(' ')
    const cleanedFirstWord = cleanedStart.toLowerCase().split(/[\s,!.]+/)[0]
    return !rawStart.includes(cleanedFirstWord)
}

/**
 * Decide whether the cleaned text may replace the raw transcript.
 *
 * Returns `{ usable: true }` or `{ usable: false, reason }`, where `reason` is one of
 * `empty`, `assistant_reply`, `content_dropped`, `content_added`, `numbers_lost`,
 * `negation_lost`. Reasons are safe to log; they contain no dictated content.
 */
function assessCleanupOutput(transcript, cleanedText) {
    const raw = typeof transcript === 'string' ? transcript : ''
    const cleaned = typeof cleanedText === 'string' ? cleanedText.trim() : ''
    if (!cleaned) return { usable: false, reason: 'empty' }
    if (!raw.trim()) return { usable: true }

    if (looksLikeAssistantReply(raw, cleaned)) return { usable: false, reason: 'assistant_reply' }

    const rawWords = countContentWords(raw)
    const cleanedWords = countContentWords(cleaned)
    if (rawWords >= MIN_WORDS_FOR_LENGTH_CHECK && cleanedWords < rawWords * MIN_KEPT_WORD_RATIO) {
        return { usable: false, reason: 'content_dropped' }
    }
    if (cleanedWords > rawWords * MAX_GROWTH_RATIO && cleanedWords - rawWords >= MIN_GROWTH_WORDS) {
        return { usable: false, reason: 'content_added' }
    }

    // A number the speaker corrected away ("um drei, nein, um vier") is legitimately gone.
    if (!hasSelfCorrectionCue(raw) && findLostNumbers(raw, cleaned).length > 0) {
        return { usable: false, reason: 'numbers_lost' }
    }
    // The corrective "nein"/"no," is not a negation of content, so it does not count here.
    const rawWithoutCues = raw.replace(SELF_CORRECTION_PATTERN_GLOBAL, ' ')
    if (hasNegation(rawWithoutCues) && !hasNegation(cleaned)) {
        return { usable: false, reason: 'negation_lost' }
    }

    return { usable: true }
}

module.exports = {
    assessCleanupOutput,
    countContentWords,
    extractNumbers,
    findLostNumbers,
    hasNegation,
    hasSelfCorrectionCue,
    looksLikeAssistantReply,
    MIN_WORDS_FOR_LENGTH_CHECK,
    MIN_KEPT_WORD_RATIO,
    MAX_GROWTH_RATIO,
    MIN_GROWTH_WORDS,
}
