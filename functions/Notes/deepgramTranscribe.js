'use strict'

const { DeepgramClient } = require('@deepgram/sdk')
const { getEnvFunctions } = require('../envFunctionsHelper')
const { getTranscriptionKeyterms } = require('../shared/transcriptionVocabulary')

// All Cloud Functions run in `europe-west1`; routing Deepgram traffic to the EU regional endpoint
// eliminates the trans-Atlantic round-trip on every dictation and meeting chunk while keeping EU
// audio processing inside Europe. Deepgram accepts the standard API key on `api.eu.deepgram.com`
// and serves Nova-3 (including multilingual + keyterm) there.
const DEEPGRAM_EU_BASE_URL = 'https://api.eu.deepgram.com'

// Cached per `${baseUrl}:${apiKey}` so repeated dictations reuse the SDK instance and underlying
// HTTP keep-alive connection pool instead of rebuilding it on every request.
const deepgramClients = new Map()

function getDeepgramClient(apiKey, baseUrl = DEEPGRAM_EU_BASE_URL) {
    if (!apiKey) {
        throw new Error('Deepgram API Key is not configured')
    }
    const cacheKey = `${baseUrl}:${apiKey}`
    if (!deepgramClients.has(cacheKey)) {
        deepgramClients.set(cacheKey, new DeepgramClient({ apiKey, baseUrl }))
    }
    return deepgramClients.get(cacheKey)
}

// Deepgram accepts the container format embedded in the audio bytes themselves, so the same call
// serves audio/webm (Chrome/Firefox) and audio/mp4 (Safari/iOS) recordings without a format switch.
//
// `language: 'multi'` replaced the previous `detect_language: true` in PT-4648, and the swap is
// load-bearing rather than cosmetic:
//
//  - Keyterm prompting (the whole point of PT-4648) needs an explicit language. `detect_language`
//    is the one mode Deepgram's docs never bless alongside `keyterm`.
//  - `detect_language` SILENTLY DOWNGRADES THE MODEL. It covers 35 languages, Nova-3 does not, and
//    when the detected language is missing from the requested model Deepgram walks down
//    Nova-3 -> Nova-2 -> Nova-1 -> Enhanced -> Base on its own. Nova-2 does not support keyterm at
//    all, so keyterms would have died on exactly the requests we could not see.
//  - `multi` is the Nova-3 multilingual model: English, Spanish, French, German, Hindi, Russian,
//    Portuguese, Japanese, Italian and Dutch, with WORD-LEVEL code-switching. That matters here
//    because dictation routinely mixes languages inside one sentence, which per-clip detection
//    cannot represent at all — it has to pick one.
//
// The accepted trade-off: a language outside those ten transcribes worse than it did under
// detection. `logDetectedLanguages` below is what makes that visible if it ever happens.
//
// Detection would OVERRIDE `language`, so the two must never both be set.
const DEEPGRAM_TRANSCRIPTION_OPTIONS = {
    model: 'nova-3',
    smart_format: true,
    language: 'multi',
    // Diarization stays off: single-speaker dictation and per-chunk meeting audio alike have no
    // speaker identity that survives across requests. Only `transcribeRecordingStream` turns it on.
    diarize: false,
    punctuate: true,
    paragraphs: true,
}

/**
 * App languages that may be sent to Deepgram as `language_hint` (AT-3335). Microphone dictation only.
 *
 * Deepgram documents `language_hint` for pre-recorded and streaming requests on Nova-3 multilingual
 * (`model=nova-3&language=multi`). A hint biases the per-word language detection without restricting
 * it, and a code outside its Nova-3 multilingual table fails the WHOLE request with HTTP 400
 * `INVALID_QUERY_PARAMETER`. So this is a strict allowlist, not a pass-through of whatever the client
 * sent. It holds the app's three UI languages (`i18n/translations`), and each of them is in
 * Deepgram's table: https://developers.deepgram.com/docs/nova-3-language-prompting (checked
 * 2026-12-21; the SDK's `ListenV1LanguageHint` docs repeat the same rule).
 *
 * Only the BASE code is sent, so `de-AT` and `de_DE` both become `de`. Deepgram would accept some
 * regional English tags but normalizes them to the base language anyway, and a regional tag it does
 * not list (for example `es-MX`) would be a 400.
 *
 * NOT verified: whether the EU endpoint (`api.eu.deepgram.com`) honours the parameter. The docs do
 * not cover regions. The bounded retry in `transcribeAudioBase64` absorbs a rejection, and
 * `languagesHinted` from the response shows whether the hint was applied or silently dropped.
 *
 * The hint goes to EXACTLY one language: the one the user picked for the app. No `en` is added
 * alongside `de` as a default. Deepgram's advice for code-switching is "hint every language you
 * expect, or send no hints", and whether `de` alone costs English technical terms is exactly what
 * the pre-rollout comparison (`Notes/eval/compareDictationLanguageHint.js`) has to show first.
 */
const DICTATION_LANGUAGE_HINTS = Object.freeze(['de', 'en', 'es'])

/**
 * The `language_hint` for a dictation, derived from the app language the client already sends, or
 * null. Null means the request stays exactly as it was before AT-3335: `language=multi`, no hint.
 *
 * Accepts `de`, `DE`, `de-DE` and `de_AT`. Rejects anything that is not a well-formed language tag
 * or whose base language is not in the allowlist above.
 */
function resolveDictationLanguageHint(appLanguage) {
    if (typeof appLanguage !== 'string') return null
    const trimmed = appLanguage.trim()
    if (!/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{1,8})*$/.test(trimmed)) return null
    const base = trimmed.split(/[-_]/)[0].toLowerCase()
    return DICTATION_LANGUAGE_HINTS.includes(base) ? base : null
}

// Dictation (the mic button) asks for the monolingual Nova-3 model of the app language (2026-12-21,
// Karsten's decision after AT-3335 had sent `multi` + `language_hint`): plain German, English or
// Spanish dictation is what users do, and the monolingual model transcribes it better than the
// ten-language code-switching one. Any other or missing language keeps `multi` (where the AT-3335
// `language_hint` still applies), and meeting transcription passes nothing and keeps `multi`.
// All three are Nova-3 monolingual languages with keyterm support; the keyterm retry still covers a
// rejected combination. The kept dictation samples (Assistant/dictationSamples.js) and
// `Notes/eval/compareDictationLanguageHint.js` are how the two choices get compared on real audio.
const NOVA3_MONOLINGUAL_APP_LANGUAGES = Object.freeze(['en', 'de', 'es'])

/**
 * Deepgram `language` for a dictation, from the user's app language (`users/{uid}.language`, e.g.
 * 'de'). Region suffixes ('de-DE') are accepted. Anything else falls back to Nova-3 multilingual.
 */
function resolveDeepgramLanguage(appLanguage) {
    if (typeof appLanguage !== 'string') return DEEPGRAM_TRANSCRIPTION_OPTIONS.language
    const base = appLanguage.trim().toLowerCase().split(/[-_]/)[0]
    return NOVA3_MONOLINGUAL_APP_LANGUAGES.includes(base) ? base : DEEPGRAM_TRANSCRIPTION_OPTIONS.language
}

function stripDataUrlPrefix(base64Audio) {
    return base64Audio.replace(/^data:audio\/[a-zA-Z0-9-+\.]+;.*base64,/, '')
}

/**
 * The BCP-47 tags Deepgram's multilingual model actually detected, sorted by word count descending.
 *
 * This is the counterpart to the `language: 'multi'` decision above: `multi` covers ten languages,
 * and the only way to find out whether real users dictate outside them is to record what came back.
 * Language TAGS are metadata, not content, so this is safe to log where the transcript is not.
 *
 * Returns an empty array on any older/other response shape rather than throwing — an unrecognised
 * payload must never cost the user their transcript.
 */
function extractDetectedLanguages(result) {
    const channel = result?.results?.channels?.[0]
    if (Array.isArray(channel?.languages)) {
        return channel.languages.filter(entry => typeof entry === 'string')
    }
    // Where the API documents them. They can be missing when the audio switches languages; the words still have them.
    const alternative = channel?.alternatives?.[0]
    if (Array.isArray(alternative?.languages) && alternative.languages.length) {
        return alternative.languages.filter(entry => typeof entry === 'string')
    }
    if (Array.isArray(alternative?.words)) {
        const counts = new Map()
        for (const { language } of alternative.words) {
            if (typeof language === 'string') counts.set(language, (counts.get(language) || 0) + 1)
        }
        if (counts.size) return [...counts].sort((a, b) => b[1] - a[1]).map(([language]) => language)
    }
    // `detect_language` responses (and some single-language multi responses) report one tag.
    if (typeof channel?.detected_language === 'string') return [channel.detected_language]
    return []
}

/**
 * The `language_hint` values Deepgram says it applied (`languages_hinted`), or null when the
 * response does not carry the field. Deepgram returns an empty array on Nova-3 multilingual requests
 * that sent no hint. So a hint we sent paired with `[]` or null here means it was IGNORED rather
 * than rejected, which a 200 response would otherwise hide.
 */
function extractHintedLanguages(result) {
    const hinted = result?.results?.channels?.[0]?.languages_hinted
    return Array.isArray(hinted) ? hinted.filter(entry => typeof entry === 'string') : null
}

function formatTranscript(result) {
    const alternative = result?.results?.channels?.[0]?.alternatives?.[0]
    const paragraphs = alternative?.paragraphs?.paragraphs
    if (Array.isArray(paragraphs)) {
        const text = paragraphs
            .map(p =>
                Array.isArray(p?.sentences)
                    ? p.sentences
                          .map(s => (typeof s?.text === 'string' ? s.text : ''))
                          .join(' ')
                          .trim()
                    : ''
            )
            .filter(Boolean)
            .join('\n\n')
        if (text) return text
    }
    // Paragraph formatting is optional. An empty array must not erase recognized speech.
    return typeof alternative?.transcript === 'string' ? alternative.transcript : ''
}

/**
 * Request options for one transcription. Keyterms are only attached when there are any, because the
 * SDK skips null/undefined query values but WOULD serialize an empty array into nothing useful —
 * and an absent parameter is the documented way to opt out.
 *
 * Verified against @deepgram/sdk 5.24.0 (originally 5.7.0): `keyterm` is typed `string | string[]`
 * on this exact request and its query builder serializes arrays in "repeat" style, producing the
 * `?keyterm=Alldone&keyterm=OpenClaw` form Deepgram documents (multi-word terms percent-encoded).
 *
 * `language_hint` is a typed request field of `listen.v1.media.transcribeFile` from SDK 5.16 on. The
 * SDK was raised to 5.24.0 for it in AT-3335, because 5.7.0 dropped the field silently. It is attached
 * only for an allowlisted value, and only together with `language: 'multi'`, the one mode where
 * Deepgram applies it.
 */
function buildTranscriptionOptions({ keyterms, languageHint, language } = {}) {
    const options = { ...DEEPGRAM_TRANSCRIPTION_OPTIONS }
    // Only `multi` or an explicit monolingual code from resolveDeepgramLanguage; never detect_language.
    if (language === 'multi' || NOVA3_MONOLINGUAL_APP_LANGUAGES.includes(language)) options.language = language
    if (Array.isArray(keyterms) && keyterms.length > 0) {
        options.keyterm = [...keyterms]
    }
    if (options.language === 'multi' && DICTATION_LANGUAGE_HINTS.includes(languageHint)) {
        options.language_hint = languageHint
    }
    return options
}

/**
 * Keyterm prompting is a Nova-3 feature and Deepgram documents it as available for monolingual and
 * multilingual transcription — but we send `detect_language`, so the language it is applied to is
 * only known to Deepgram, at request time, and the docs do not enumerate keyterm support per
 * detected language. A rejected parameter would take down dictation for whoever happens to speak
 * that language, which is a far worse outcome than losing the brand-spelling boost.
 *
 * So the failure is absorbed rather than predicted: anything that looks like the request being
 * rejected (a 4xx / validation-shaped error) is retried once without keyterms. A transport or
 * server-side failure is NOT retried — it would just fail twice and double the latency of an
 * outage.
 */
function isLikelyBadRequestError(error) {
    const status = error?.statusCode ?? error?.status ?? error?.response?.status
    if (typeof status === 'number') return status >= 400 && status < 500
    const message = typeof error?.message === 'string' ? error.message.toLowerCase() : ''
    return message.includes('keyterm') || message.includes('invalid') || message.includes('bad request')
}

function getErrorStatus(error) {
    const status = error?.statusCode ?? error?.status ?? error?.response?.status
    return typeof status === 'number' ? status : null
}

function getErrorText(error) {
    const parts = []
    if (typeof error?.message === 'string') parts.push(error.message)
    if (error?.body != null) {
        try {
            parts.push(typeof error.body === 'string' ? error.body : JSON.stringify(error.body))
        } catch (_) {}
    }
    return parts.join(' ').toLowerCase()
}

/**
 * Could the `language_hint` have caused this failure (AT-3335)?
 *
 * Deepgram rejects a bad hint with HTTP 400 `INVALID_QUERY_PARAMETER`, so only a 400 qualifies. 401,
 * 403, 413 and 429 have nothing to do with a query parameter, and 5xx or a transport error is an
 * outage that a second request would only make slower. A 400 whose error text names `keyterm` and not
 * the hint belongs to the keyterm fallback instead, so the hint is not dropped for no reason.
 * Without a status, the hint is blamed only when the error text names it.
 */
function isLikelyLanguageHintError(error) {
    const status = getErrorStatus(error)
    const text = getErrorText(error)
    const namesHint = text.includes('language_hint') || text.includes('language hint')
    if (status === null) return namesHint
    if (status !== 400) return false
    if (namesHint) return true
    return !text.includes('keyterm')
}

// Returns { transcript, durationSeconds, keytermCount, keytermFallback, languageHint,
// languageHintFallback, languagesHinted, ... }. durationSeconds comes from Deepgram's own measurement
// of the decoded audio, so billing cannot be steered by a client-supplied duration hint.
// `keytermFallback` and `languageHintFallback` record that a retry below fired, so a silently
// degraded configuration is visible in the logs instead of only in transcript quality.
//
// `languageHint` is opt-in and only microphone dictation (`processRamble`) passes it. Meeting
// transcription and every other caller send exactly the request they sent before AT-3335.
async function transcribeAudioBase64(
    base64Audio,
    { keyterms = getTranscriptionKeyterms(), retryEmptyTranscript = false, languageHint = null, language } = {}
) {
    const env = getEnvFunctions()
    const apiKey = env.DEEPGRAM_API_KEY
    const deepgram = getDeepgramClient(apiKey)
    const buffer = Buffer.from(stripDataUrlPrefix(base64Audio), 'base64')

    const requestedKeyterms = Array.isArray(keyterms) ? keyterms : []
    // Validated here as well: a caller must not be able to put an unlisted code on the wire.
    const requestedHint = DICTATION_LANGUAGE_HINTS.includes(languageHint) ? languageHint : null
    let useKeyterms = requestedKeyterms.length > 0
    let useHint = requestedHint !== null
    let keytermFallback = false
    let languageHintFallback = false
    const currentOptions = () =>
        buildTranscriptionOptions({
            keyterms: useKeyterms ? requestedKeyterms : [],
            languageHint: useHint ? requestedHint : null,
            language,
        })

    // Bounded: every retry turns one optional parameter off for good, so this makes at most three
    // requests (hint + keyterms -> one of them -> neither) and each fallback fires at most once.
    // Anything that is not a rejected request is thrown on the first attempt, exactly as before.
    let result
    for (;;) {
        try {
            result = await deepgram.listen.v1.media.transcribeFile(buffer, currentOptions())
            break
        } catch (error) {
            if (useHint && isLikelyLanguageHintError(error)) {
                console.warn('[deepgramTranscribe] Language hint request rejected, retrying without hint:', {
                    languageHint: requestedHint,
                    status: getErrorStatus(error),
                })
                useHint = false
                languageHintFallback = true
                continue
            }
            if (useKeyterms && isLikelyBadRequestError(error)) {
                console.warn(
                    '[deepgramTranscribe] Keyterm request rejected, retrying without keyterms:',
                    error?.message || error
                )
                useKeyterms = false
                keytermFallback = true
                continue
            }
            throw error
        }
    }

    let emptyTranscriptRetried = false
    if (retryEmptyTranscript && !formatTranscript(result).trim()) {
        emptyTranscriptRetried = true
        const diagnostic = {
            payloadBytes: buffer.length,
            audioSeconds: Number(result?.metadata?.duration) || 0,
            providerRequestId: result?.metadata?.request_id || null,
        }
        console.warn('[deepgramTranscribe] Empty dictation, retrying saved audio', diagnostic)
        try {
            // Only dictation opts in. Reuse the bytes and the accepted vocabulary and language hint
            // (never one the provider just rejected), before any cleanup or billing. Bound the extra wait and disable the SDK's own retry loop.
            result = await deepgram.listen.v1.media.transcribeFile(buffer, currentOptions(), {
                timeoutInSeconds: 15,
                maxRetries: 0,
            })
        } catch (error) {
            // Keep the original empty result so a failed rescue still takes the no-charge path.
            console.warn('[deepgramTranscribe] Empty dictation retry failed', {
                ...diagnostic,
                status: error?.statusCode ?? error?.status ?? null,
            })
        }
        console.warn('[deepgramTranscribe] Empty dictation retry completed', {
            ...diagnostic,
            retryRequestId: result?.metadata?.request_id || null,
            recovered: !!formatTranscript(result).trim(),
        })
    }

    const metadataDuration = Number(result?.metadata?.duration)
    const confidence = Number(result?.results?.channels?.[0]?.alternatives?.[0]?.confidence)
    const sentOptions = currentOptions()
    return {
        transcript: formatTranscript(result).trim(),
        durationSeconds: Number.isFinite(metadataDuration) && metadataDuration > 0 ? metadataDuration : 0,
        keytermCount: keytermFallback ? 0 : requestedKeyterms.length,
        keytermFallback,
        detectedLanguages: extractDetectedLanguages(result),
        emptyTranscriptRetried,
        language: sentOptions.language,
        model: sentOptions.model,
        confidence: Number.isFinite(confidence) ? confidence : null,
        providerRequestId: result?.metadata?.request_id || null,
        // Only present when the caller asked for a hint, so every other path returns what it did
        // before AT-3335. `languageHint` is the hint the final transcript was produced with.
        ...(requestedHint
            ? {
                  languageHint: useHint ? requestedHint : null,
                  languageHintFallback,
                  languagesHinted: extractHintedLanguages(result),
              }
            : {}),
    }
}

/**
 * Transcribes a whole recording with speakers. `openAudio` returns a new stream for every attempt: a stream
 * that was sent once cannot be sent again, which also rules out the SDK's own retries.
 */
async function transcribeRecordingStream(openAudio, { timeoutInSeconds, keyterms = getTranscriptionKeyterms() } = {}) {
    const deepgram = getDeepgramClient(getEnvFunctions().DEEPGRAM_API_KEY)
    const send = terms =>
        deepgram.listen.v1.media.transcribeFile(
            { data: openAudio(), contentType: 'audio/wav' },
            { ...buildTranscriptionOptions({ keyterms: terms }), diarize: true },
            { timeoutInSeconds, maxRetries: 0 }
        )
    let result
    try {
        result = await send(keyterms)
    } catch (error) {
        if (!keyterms?.length || !isLikelyBadRequestError(error)) throw error
        console.warn('[deepgramTranscribe] Recording rejected, retrying without keyterms:', getErrorStatus(error))
        result = await send([])
    }
    const alternative = result?.results?.channels?.[0]?.alternatives?.[0]
    return {
        words: Array.isArray(alternative?.words) ? alternative.words : [],
        transcript: formatTranscript(result).trim(),
        detectedLanguages: extractDetectedLanguages(result),
        durationSeconds: Number(result?.metadata?.duration) || 0,
    }
}

module.exports = {
    transcribeAudioBase64,
    transcribeRecordingStream,
    getDeepgramClient,
    buildTranscriptionOptions,
    formatTranscript,
    extractDetectedLanguages,
    extractHintedLanguages,
    stripDataUrlPrefix,
    isLikelyBadRequestError,
    isLikelyLanguageHintError,
    resolveDictationLanguageHint,
    resolveDeepgramLanguage,
    DICTATION_LANGUAGE_HINTS,
    NOVA3_MONOLINGUAL_APP_LANGUAGES,
    DEEPGRAM_EU_BASE_URL,
    DEEPGRAM_TRANSCRIPTION_OPTIONS,
}
