/**
 * Tests for the Deepgram transcription call (PT-4648).
 *
 * These drive the REAL @deepgram/sdk against a mocked `fetch` rather than mocking the SDK itself.
 * The thing most likely to break here is the wire format — whether a `string[]` of keyterms is
 * serialized as the repeated `?keyterm=a&keyterm=b` params Deepgram documents, or quietly
 * comma-joined into one literal term. Deepgram does NOT error on the comma form: it accepts it,
 * treats it as a single keyterm and boosts nothing, so a mocked SDK would happily pass a test for
 * a configuration that silently does nothing in production.
 */

jest.mock('../envFunctionsHelper', () => ({
    getEnvFunctions: () => ({ DEEPGRAM_API_KEY: 'test-key' }),
}))

const {
    transcribeAudioBase64,
    getDeepgramClient,
    buildTranscriptionOptions,
    resolveDeepgramLanguage,
    formatTranscript,
    extractDetectedLanguages,
    extractHintedLanguages,
    stripDataUrlPrefix,
    isLikelyBadRequestError,
    isLikelyLanguageHintError,
    resolveDictationLanguageHint,
    DICTATION_LANGUAGE_HINTS,
    DEEPGRAM_EU_BASE_URL,
    DEEPGRAM_TRANSCRIPTION_OPTIONS,
} = require('./deepgramTranscribe')
const { getTranscriptionKeyterms } = require('../shared/transcriptionVocabulary')

const TRANSCRIPT_BODY = {
    results: { channels: [{ alternatives: [{ transcript: 'hello world' }] }] },
    metadata: { duration: 12.5 },
}

// jsdom does not expose the WHATWG `Response` global, so the fetch result is duck-typed to the
// members the SDK's fetcher actually reads: `status`, `text()` and a `headers` object supporting
// `get`/`entries`.
function jsonResponse(body, status = 200) {
    const headers = new Map([['content-type', 'application/json']])
    return {
        status,
        ok: status >= 200 && status < 300,
        headers,
        body: null,
        text: async () => JSON.stringify(body),
        json: async () => body,
    }
}

let requestUrls
let originalFetch

beforeEach(() => {
    requestUrls = []
    originalFetch = globalThis.fetch
    globalThis.fetch = jest.fn(async url => {
        requestUrls.push(String(url))
        return jsonResponse(TRANSCRIPT_BODY)
    })
})

afterEach(() => {
    globalThis.fetch = originalFetch
    jest.restoreAllMocks()
})

function queryOf(url) {
    return new URL(url).searchParams
}

describe('buildTranscriptionOptions', () => {
    test('keeps the base options untouched when there are no keyterms', () => {
        expect(buildTranscriptionOptions()).toEqual(DEEPGRAM_TRANSCRIPTION_OPTIONS)
        expect(buildTranscriptionOptions({ keyterms: [] })).not.toHaveProperty('keyterm')
    })

    test('attaches keyterms without mutating the shared base options', () => {
        const options = buildTranscriptionOptions({ keyterms: ['Alldone'] })
        expect(options.keyterm).toEqual(['Alldone'])
        expect(DEEPGRAM_TRANSCRIPTION_OPTIONS).not.toHaveProperty('keyterm')
    })

    test('pins the model to Nova-3, the only model that supports keyterm prompting', () => {
        expect(DEEPGRAM_TRANSCRIPTION_OPTIONS.model).toBe('nova-3')
    })

    // PT-4648. Both halves of this matter and they are easy to regress independently.
    test('sets an explicit multilingual language and never detect_language', () => {
        // `keyterm` requires an explicit language, and `detect_language` would silently downgrade
        // Nova-3 -> Nova-2 for languages Nova-3 lacks. Nova-2 does not support keyterm at all, so
        // reintroducing detection would kill the brand boost on exactly the requests nobody sees.
        expect(DEEPGRAM_TRANSCRIPTION_OPTIONS.language).toBe('multi')
        expect(DEEPGRAM_TRANSCRIPTION_OPTIONS).not.toHaveProperty('detect_language')
    })
})

describe('wire format', () => {
    test('serializes keyterms as repeated params, not a comma-joined literal', async () => {
        await transcribeAudioBase64('AAAA', { keyterms: ['Alldone', 'OpenClaw'] })

        expect(requestUrls).toHaveLength(1)
        const params = queryOf(requestUrls[0])
        expect(params.getAll('keyterm')).toEqual(['Alldone', 'OpenClaw'])
        // The silent-failure form: one keyterm containing a comma boosts nothing.
        expect(requestUrls[0]).not.toContain('keyterm=Alldone%2COpenClaw')
    })

    test('percent-encodes multi-word keyterms so they stay one phrase', async () => {
        await transcribeAudioBase64('AAAA', { keyterms: ['Karsten Wysk'] })

        expect(requestUrls[0]).toContain('keyterm=Karsten%20Wysk')
        expect(queryOf(requestUrls[0]).getAll('keyterm')).toEqual(['Karsten Wysk'])
    })

    // PT-4648 (per-user vocabulary): the earlier cases prove the SHAPE on two or three terms. A real
    // request now carries the static glossary plus up to 30 workspace terms — multi-word names with
    // non-ASCII letters among them — and that is the payload that actually goes out.
    test('serializes a full static + per-user vocabulary without dropping or mangling a term', async () => {
        const dynamic = [
            'Anna Somova',
            'Ralf Lämmel',
            "O'Brien",
            'Signal Iduna',
            'JTL Project Juno',
            ...Array.from({ length: 25 }, (_, index) => `Distinctname${index}`),
        ]
        const keyterms = getTranscriptionKeyterms(dynamic)
        await transcribeAudioBase64('AAAA', { keyterms })

        // Every term survives the round trip, in order, decoded back to exactly what was sent.
        expect(queryOf(requestUrls[0]).getAll('keyterm')).toEqual(keyterms)
        // Non-ASCII letters must be percent-encoded rather than sent raw or transliterated.
        expect(requestUrls[0]).toContain('keyterm=Ralf%20L%C3%A4mmel')
    })

    test('keeps a full vocabulary request well inside practical URL limits', async () => {
        // Keyterms ride in the query string, so an unbounded list would eventually produce a URL
        // servers reject (~8KB is the usual ceiling). The caps exist partly for this reason; this
        // pins that the realistic worst case is nowhere near it.
        const keyterms = getTranscriptionKeyterms(
            Array.from({ length: 30 }, (_, index) => `Verylongworkspacename Number${index}`)
        )
        await transcribeAudioBase64('AAAA', { keyterms })

        expect(requestUrls[0].length).toBeLessThan(4000)
    })

    test('sends the curated product vocabulary by default', async () => {
        await transcribeAudioBase64('AAAA')

        expect(queryOf(requestUrls[0]).getAll('keyterm')).toEqual(getTranscriptionKeyterms())
        expect(queryOf(requestUrls[0]).getAll('keyterm')).toContain('Alldone')
    })

    test('omits the parameter entirely when there are no keyterms', async () => {
        await transcribeAudioBase64('AAAA', { keyterms: [] })

        expect(requestUrls[0]).not.toContain('keyterm')
    })

    test('requests Nova-3 with the multilingual language, and no detect_language', async () => {
        await transcribeAudioBase64('AAAA')

        const params = queryOf(requestUrls[0])
        expect(params.get('model')).toBe('nova-3')
        expect(params.get('language')).toBe('multi')
        expect(params.get('detect_language')).toBeNull()
    })

    test('routes requests to the EU endpoint co-located with europe-west1 and caches the client', async () => {
        await transcribeAudioBase64('AAAA')

        expect(new URL(requestUrls[0]).origin).toBe(DEEPGRAM_EU_BASE_URL)
        expect(getDeepgramClient('test-key')).toBe(getDeepgramClient('test-key'))
        expect(getDeepgramClient('test-key')).not.toBe(getDeepgramClient('other-key'))
    })
})

describe('extractDetectedLanguages', () => {
    test('reads the word-level code-switching language list', () => {
        expect(extractDetectedLanguages({ results: { channels: [{ languages: ['de', 'en'] }] } })).toEqual(['de', 'en'])
    })

    test('reads the list where the API documents it, else the words', () => {
        const languagesOf = alternative =>
            extractDetectedLanguages({ results: { channels: [{ alternatives: [alternative] }] } })
        const words = ['en', 'de', undefined, 'de'].map(language => ({ language }))
        expect(languagesOf({ languages: ['de', 'en'], words: [] })).toEqual(['de', 'en'])
        expect(languagesOf({ words })).toEqual(['de', 'en'])
        expect(languagesOf({ words: [{}] })).toEqual([])
    })

    test('falls back to a single detected_language tag', () => {
        expect(extractDetectedLanguages({ results: { channels: [{ detected_language: 'es' }] } })).toEqual(['es'])
    })

    test('returns an empty array on an unrecognised payload rather than throwing', () => {
        // An unexpected response shape must never cost the user their transcript.
        expect(extractDetectedLanguages({})).toEqual([])
        expect(extractDetectedLanguages(undefined)).toEqual([])
        expect(extractDetectedLanguages({ results: { channels: [{ languages: 'de' }] } })).toEqual([])
    })

    test('surfaces the detected languages on the transcription result', async () => {
        globalThis.fetch = jest.fn(async () =>
            jsonResponse({
                results: { channels: [{ alternatives: [{ transcript: 'hallo world' }], languages: ['de', 'en'] }] },
                metadata: { duration: 3 },
            })
        )

        expect((await transcribeAudioBase64('AAAA')).detectedLanguages).toEqual(['de', 'en'])
    })
})

describe('keyterm rejection fallback', () => {
    test('retries once without keyterms when the request is rejected', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        globalThis.fetch = jest.fn(async url => {
            requestUrls.push(String(url))
            if (String(url).includes('keyterm')) {
                return jsonResponse({ err_code: 'Bad Request', err_msg: 'keyterm not supported' }, 400)
            }
            return jsonResponse(TRANSCRIPT_BODY)
        })

        const result = await transcribeAudioBase64('AAAA', { keyterms: ['Alldone'] })

        expect(requestUrls).toHaveLength(2)
        expect(requestUrls[0]).toContain('keyterm')
        expect(requestUrls[1]).not.toContain('keyterm')
        // The transcript still lands: losing the brand boost must never lose the dictation.
        expect(result.transcript).toBe('hello world')
        expect(result.keytermFallback).toBe(true)
        expect(result.keytermCount).toBe(0)
    })

    test('does NOT retry a transport failure', async () => {
        // A dropped connection is not the keyterms' fault; retrying just fails twice and doubles
        // the latency of an outage. (5xx is deliberately not used here: the SDK retries those
        // itself, so it would not isolate our own retry.)
        globalThis.fetch = jest.fn(async url => {
            requestUrls.push(String(url))
            throw new Error('socket hang up')
        })

        await expect(transcribeAudioBase64('AAAA', { keyterms: ['Alldone'] })).rejects.toThrow('socket hang up')
        expect(requestUrls).toHaveLength(1)
    })

    test('does not retry when there were no keyterms to blame', async () => {
        globalThis.fetch = jest.fn(async url => {
            requestUrls.push(String(url))
            return jsonResponse({ err_msg: 'bad request' }, 400)
        })

        await expect(transcribeAudioBase64('AAAA', { keyterms: [] })).rejects.toBeDefined()
        expect(requestUrls).toHaveLength(1)
    })

    test('reports keyterm count on the happy path', async () => {
        const result = await transcribeAudioBase64('AAAA', { keyterms: ['Alldone', 'OpenClaw'] })

        expect(result.keytermCount).toBe(2)
        expect(result.keytermFallback).toBe(false)
    })
})

describe('isLikelyBadRequestError', () => {
    test('treats 4xx as a rejected request and 5xx as an outage', () => {
        expect(isLikelyBadRequestError({ statusCode: 400 })).toBe(true)
        expect(isLikelyBadRequestError({ status: 422 })).toBe(true)
        expect(isLikelyBadRequestError({ response: { status: 400 } })).toBe(true)
        expect(isLikelyBadRequestError({ statusCode: 500 })).toBe(false)
        expect(isLikelyBadRequestError({ statusCode: 503 })).toBe(false)
    })

    test('falls back to the message when no status is available', () => {
        expect(isLikelyBadRequestError({ message: 'Keyterm limit exceeded' })).toBe(true)
        expect(isLikelyBadRequestError({ message: 'socket hang up' })).toBe(false)
        expect(isLikelyBadRequestError(undefined)).toBe(false)
    })
})

describe('response handling', () => {
    test.each([
        { paragraphs: [] },
        { paragraphs: [{ sentences: [] }] },
        { paragraphs: [{ sentences: [{ text: '   ' }] }] },
        { paragraphs: [null, { sentences: null }] },
    ])('keeps recognized speech when paragraph formatting is empty or incomplete: %j', ({ paragraphs }) => {
        const result = {
            results: {
                channels: [{ alternatives: [{ transcript: 'Please call Anna.', paragraphs: { paragraphs } }] }],
            },
        }
        expect(formatTranscript(result)).toBe('Please call Anna.')
    })

    test('reports the duration Deepgram measured, not a client hint', async () => {
        const result = await transcribeAudioBase64('AAAA')
        expect(result.durationSeconds).toBe(12.5)
    })

    test('falls back to zero when the duration is missing or nonsensical', async () => {
        globalThis.fetch = jest.fn(async () => jsonResponse({ ...TRANSCRIPT_BODY, metadata: { duration: -1 } }))
        expect((await transcribeAudioBase64('AAAA')).durationSeconds).toBe(0)
    })

    test('prefers paragraphs over the flat transcript', () => {
        const withParagraphs = {
            results: {
                channels: [
                    {
                        alternatives: [
                            {
                                transcript: 'flat',
                                paragraphs: {
                                    paragraphs: [
                                        { sentences: [{ text: 'One.' }, { text: 'Two.' }] },
                                        { sentences: [{ text: 'Three.' }] },
                                    ],
                                },
                            },
                        ],
                    },
                ],
            },
        }
        expect(formatTranscript(withParagraphs)).toBe('One. Two.\n\nThree.')
    })

    test('returns an empty string rather than throwing on an empty result', () => {
        expect(formatTranscript({})).toBe('')
        expect(formatTranscript(undefined)).toBe('')
    })
})

describe('empty dictation recovery', () => {
    const empty = {
        results: { channels: [{ alternatives: [{ transcript: '', paragraphs: { paragraphs: [] } }] }] },
        metadata: { duration: 12.5, request_id: 'empty-request' },
    }

    beforeEach(() => {
        jest.spyOn(console, 'warn').mockImplementation(() => {})
    })

    test('reuses the same audio and vocabulary once, returning recovered speech', async () => {
        globalThis.fetch = jest
            .fn()
            .mockResolvedValueOnce(jsonResponse(empty))
            .mockResolvedValueOnce(jsonResponse(TRANSCRIPT_BODY))

        const result = await transcribeAudioBase64('data:audio/webm;base64,QUJD', {
            keyterms: ['Alldone'],
            retryEmptyTranscript: true,
        })

        expect(result).toMatchObject({ transcript: 'hello world', emptyTranscriptRetried: true, durationSeconds: 12.5 })
        expect(globalThis.fetch).toHaveBeenCalledTimes(2)
        const [first, second] = globalThis.fetch.mock.calls
        expect(second[0]).toBe(first[0])
        expect(Buffer.from(second[1].body)).toEqual(Buffer.from(first[1].body))
        expect(Buffer.from(second[1].body).toString()).toBe('ABC')
        expect(JSON.stringify(console.warn.mock.calls)).not.toContain('hello world')
        expect(JSON.stringify(console.warn.mock.calls)).not.toContain('QUJD')
    })

    test('does not retry a usable flat transcript hidden behind an empty paragraph array', async () => {
        globalThis.fetch = jest.fn(async () =>
            jsonResponse({
                ...empty,
                results: {
                    channels: [{ alternatives: [{ transcript: 'Call Anna.', paragraphs: { paragraphs: [] } }] }],
                },
            })
        )
        expect((await transcribeAudioBase64('AAAA', { retryEmptyTranscript: true })).transcript).toBe('Call Anna.')
        expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    })

    test('stops after two empty responses', async () => {
        globalThis.fetch = jest.fn(async () => jsonResponse(empty))
        expect(await transcribeAudioBase64('AAAA', { retryEmptyTranscript: true })).toMatchObject({
            transcript: '',
            emptyTranscriptRetried: true,
        })
        expect(globalThis.fetch).toHaveBeenCalledTimes(2)
    })

    test('does not add retries to meeting transcription', async () => {
        globalThis.fetch = jest.fn(async () => jsonResponse(empty))
        expect((await transcribeAudioBase64('AAAA')).emptyTranscriptRetried).toBe(false)
        expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    })

    test('keeps the no-speech result when recovery fails, without SDK retries', async () => {
        globalThis.fetch = jest
            .fn()
            .mockResolvedValueOnce(jsonResponse(empty))
            .mockResolvedValue(jsonResponse({ err_msg: 'unavailable' }, 503))
        expect(await transcribeAudioBase64('AAAA', { retryEmptyTranscript: true })).toMatchObject({
            transcript: '',
            durationSeconds: 12.5,
        })
        expect(globalThis.fetch).toHaveBeenCalledTimes(2)
    })

    test('does not reintroduce keyterms rejected by the provider', async () => {
        globalThis.fetch = jest
            .fn()
            .mockResolvedValueOnce(jsonResponse({ err_msg: 'keyterm not supported' }, 400))
            .mockResolvedValueOnce(jsonResponse(empty))
            .mockResolvedValueOnce(jsonResponse(TRANSCRIPT_BODY))
        const result = await transcribeAudioBase64('AAAA', { keyterms: ['Alldone'], retryEmptyTranscript: true })
        expect(globalThis.fetch).toHaveBeenCalledTimes(3)
        expect(queryOf(globalThis.fetch.mock.calls[2][0]).getAll('keyterm')).toEqual([])
        expect(result).toMatchObject({ transcript: 'hello world', keytermFallback: true, keytermCount: 0 })
    })
})

// AT-3335: microphone dictation sends the app language as Deepgram's `language_hint`.
describe('dictation language hint', () => {
    // Deepgram's Nova-3 multilingual `language_hint` table (docs/nova-3-language-prompting, checked
    // 2026-12-21), base codes only. Every allowlisted value must be in it: a code outside it fails
    // the WHOLE request with HTTP 400.
    const DEEPGRAM_NOVA3_MULTI_HINT_BASE_CODES = [
        'af',
        'ar',
        'be',
        'bn',
        'bs',
        'bg',
        'ca',
        'zh',
        'hr',
        'cs',
        'da',
        'nl',
        'en',
        'et',
        'fi',
        'fr',
        'gl',
        'de',
        'el',
        'gu',
        'he',
        'hi',
        'hu',
        'id',
        'it',
        'ja',
        'kn',
        'ko',
        'lv',
        'lt',
        'mk',
        'ms',
        'mr',
        'no',
        'fa',
        'pl',
        'pt',
        'ro',
        'ru',
        'sr',
        'sk',
        'sl',
        'es',
        'sv',
        'tl',
        'ta',
        'te',
        'th',
        'tr',
        'uk',
        'vi',
        'xh',
        'zu',
    ]

    const hintedBody = hinted => ({
        ...TRANSCRIPT_BODY,
        results: {
            channels: [{ ...TRANSCRIPT_BODY.results.channels[0], languages: ['de', 'en'], languages_hinted: hinted }],
        },
    })

    test('the allowlist is exactly the app languages, each one documented by Deepgram', () => {
        expect(DICTATION_LANGUAGE_HINTS).toEqual(['de', 'en', 'es'])
        for (const code of DICTATION_LANGUAGE_HINTS) {
            expect(DEEPGRAM_NOVA3_MULTI_HINT_BASE_CODES).toContain(code)
        }
    })

    test.each([
        ['de', 'de'],
        ['DE', 'de'],
        [' de ', 'de'],
        ['de-DE', 'de'],
        ['de_AT', 'de'],
        ['en', 'en'],
        ['en-GB', 'en'],
        ['es', 'es'],
        ['es-MX', 'es'],
    ])('resolves app language %j to %j', (input, expected) => {
        expect(resolveDictationLanguageHint(input)).toBe(expected)
    })

    test.each([undefined, null, '', '   ', 42, {}, ['de'], 'fr', 'ja', 'deu', 'd', 'de;x', 'de de', 'multi', 'xx-DE'])(
        'resolves %j to no hint',
        input => {
            expect(resolveDictationLanguageHint(input)).toBeNull()
        }
    )

    test('German dictation sends language=multi, language_hint=de and the full keyterm list', async () => {
        const keyterms = getTranscriptionKeyterms(['Anna Somova'])
        globalThis.fetch = jest.fn(async url => {
            requestUrls.push(String(url))
            return jsonResponse(hintedBody(['de']))
        })

        const result = await transcribeAudioBase64('AAAA', { keyterms, languageHint: 'de' })

        expect(requestUrls).toHaveLength(1)
        const params = queryOf(requestUrls[0])
        expect(new URL(requestUrls[0]).origin).toBe(DEEPGRAM_EU_BASE_URL)
        expect(params.get('model')).toBe('nova-3')
        expect(params.get('language')).toBe('multi')
        expect(params.getAll('language_hint')).toEqual(['de'])
        // English product terms and the personal ones stay on the request.
        expect(params.getAll('keyterm')).toEqual(keyterms)
        expect(result).toMatchObject({
            transcript: 'hello world',
            languageHint: 'de',
            languageHintFallback: false,
            languagesHinted: ['de'],
            keytermCount: keyterms.length,
            keytermFallback: false,
        })
    })

    test('no hint requested: the request and the result shape are the pre-AT-3335 ones', async () => {
        const result = await transcribeAudioBase64('AAAA')

        const params = queryOf(requestUrls[0])
        expect(params.get('language')).toBe('multi')
        expect(params.has('language_hint')).toBe(false)
        expect(result).not.toHaveProperty('languageHint')
        expect(result).not.toHaveProperty('languageHintFallback')
        expect(result).not.toHaveProperty('languagesHinted')
    })

    test.each(['fr', 'de-DE', 'DE', 'multi', '', 42])(
        'a caller cannot put the unlisted hint %j on the wire',
        async languageHint => {
            const result = await transcribeAudioBase64('AAAA', { languageHint })
            expect(queryOf(requestUrls[0]).has('language_hint')).toBe(false)
            expect(result).not.toHaveProperty('languageHint')
        }
    )

    test('buildTranscriptionOptions attaches the hint only for an allowlisted value', () => {
        expect(buildTranscriptionOptions({ languageHint: 'de' })).toMatchObject({
            language: 'multi',
            language_hint: 'de',
        })
        expect(buildTranscriptionOptions({ languageHint: 'fr' })).not.toHaveProperty('language_hint')
        expect(buildTranscriptionOptions()).toEqual(DEEPGRAM_TRANSCRIPTION_OPTIONS)
        expect(DEEPGRAM_TRANSCRIPTION_OPTIONS).not.toHaveProperty('language_hint')
    })

    test('reports a hint the endpoint accepted but did not apply', async () => {
        globalThis.fetch = jest.fn(async () => jsonResponse(TRANSCRIPT_BODY))
        const result = await transcribeAudioBase64('AAAA', { languageHint: 'de' })
        // No `languages_hinted` in the response: sent, not rejected, but not confirmed either.
        expect(result).toMatchObject({ languageHint: 'de', languageHintFallback: false, languagesHinted: null })
        expect(extractHintedLanguages(hintedBody([]))).toEqual([])
        expect(extractHintedLanguages({})).toBeNull()
    })

    describe('fallbacks', () => {
        beforeEach(() => {
            jest.spyOn(console, 'warn').mockImplementation(() => {})
        })

        const respond = (...responses) => {
            globalThis.fetch = jest.fn(async url => {
                requestUrls.push(String(url))
                return responses.length > 1 ? responses.shift() : responses[0]
            })
        }

        test('a 400 INVALID_QUERY_PARAMETER retries once without the hint, keeping the keyterms', async () => {
            respond(
                jsonResponse({ err_code: 'INVALID_QUERY_PARAMETER', err_msg: 'Invalid language_hint' }, 400),
                jsonResponse(TRANSCRIPT_BODY)
            )

            const result = await transcribeAudioBase64('AAAA', { keyterms: ['Alldone'], languageHint: 'de' })

            expect(requestUrls).toHaveLength(2)
            expect(queryOf(requestUrls[0]).getAll('language_hint')).toEqual(['de'])
            expect(queryOf(requestUrls[1]).has('language_hint')).toBe(false)
            expect(queryOf(requestUrls[1]).getAll('keyterm')).toEqual(['Alldone'])
            expect(result).toMatchObject({
                transcript: 'hello world',
                languageHint: null,
                languageHintFallback: true,
                keytermFallback: false,
                keytermCount: 1,
            })
        })

        test('a 400 that names keyterm drops the keyterms and keeps the hint', async () => {
            respond(jsonResponse({ err_msg: 'keyterm limit exceeded' }, 400), jsonResponse(TRANSCRIPT_BODY))

            const result = await transcribeAudioBase64('AAAA', { keyterms: ['Alldone'], languageHint: 'de' })

            expect(requestUrls).toHaveLength(2)
            expect(queryOf(requestUrls[1]).getAll('language_hint')).toEqual(['de'])
            expect(queryOf(requestUrls[1]).has('keyterm')).toBe(false)
            expect(result).toMatchObject({ languageHint: 'de', languageHintFallback: false, keytermFallback: true })
        })

        test('a 400 that persists without the hint then takes the existing keyterm fallback, three requests at most', async () => {
            respond(jsonResponse({ err_msg: 'bad request' }, 400))

            await expect(
                transcribeAudioBase64('AAAA', { keyterms: ['Alldone'], languageHint: 'de' })
            ).rejects.toBeDefined()

            expect(requestUrls).toHaveLength(3)
            expect(queryOf(requestUrls[0]).has('language_hint')).toBe(true)
            expect(queryOf(requestUrls[0]).has('keyterm')).toBe(true)
            expect(queryOf(requestUrls[1]).has('language_hint')).toBe(false)
            expect(queryOf(requestUrls[1]).has('keyterm')).toBe(true)
            expect(queryOf(requestUrls[2]).has('language_hint')).toBe(false)
            expect(queryOf(requestUrls[2]).has('keyterm')).toBe(false)
        })

        test('hint without keyterms: one retry without the hint, then give up', async () => {
            respond(jsonResponse({ err_msg: 'bad request' }, 400))

            await expect(transcribeAudioBase64('AAAA', { keyterms: [], languageHint: 'de' })).rejects.toBeDefined()
            expect(requestUrls).toHaveLength(2)
        })

        test.each([401, 403, 429])('a %s is not blamed on the hint', async status => {
            respond(jsonResponse({ err_msg: 'nope' }, status))

            await expect(transcribeAudioBase64('AAAA', { keyterms: [], languageHint: 'de' })).rejects.toBeDefined()
            // 429 is retried by the SDK itself; what matters is that every attempt kept the hint,
            // i.e. our own hint fallback never fired.
            for (const url of requestUrls) expect(queryOf(url).getAll('language_hint')).toEqual(['de'])
            expect(console.warn).not.toHaveBeenCalledWith(
                expect.stringContaining('Language hint request rejected'),
                expect.anything()
            )
        })

        test('a transport failure is not retried without the hint', async () => {
            globalThis.fetch = jest.fn(async url => {
                requestUrls.push(String(url))
                throw new Error('socket hang up')
            })

            await expect(transcribeAudioBase64('AAAA', { keyterms: ['Alldone'], languageHint: 'de' })).rejects.toThrow(
                'socket hang up'
            )
            expect(requestUrls).toHaveLength(1)
        })

        test('the empty-dictation retry keeps the accepted hint and never re-sends a rejected one', async () => {
            const empty = {
                results: { channels: [{ alternatives: [{ transcript: '' }] }] },
                metadata: { duration: 3 },
            }
            respond(jsonResponse(empty), jsonResponse(TRANSCRIPT_BODY))
            await transcribeAudioBase64('AAAA', {
                keyterms: ['Alldone'],
                languageHint: 'de',
                retryEmptyTranscript: true,
            })
            expect(requestUrls).toHaveLength(2)
            expect(queryOf(requestUrls[1]).getAll('language_hint')).toEqual(['de'])

            requestUrls = []
            respond(
                jsonResponse({ err_code: 'INVALID_QUERY_PARAMETER' }, 400),
                jsonResponse(empty),
                jsonResponse(TRANSCRIPT_BODY)
            )
            const result = await transcribeAudioBase64('AAAA', {
                keyterms: ['Alldone'],
                languageHint: 'de',
                retryEmptyTranscript: true,
            })
            expect(requestUrls).toHaveLength(3)
            expect(queryOf(requestUrls[2]).has('language_hint')).toBe(false)
            expect(queryOf(requestUrls[2]).getAll('keyterm')).toEqual(['Alldone'])
            expect(result).toMatchObject({ transcript: 'hello world', languageHintFallback: true })
        })

        test('the warning names the hint and status, never audio or transcript', async () => {
            respond(jsonResponse({ err_code: 'INVALID_QUERY_PARAMETER' }, 400), jsonResponse(TRANSCRIPT_BODY))
            await transcribeAudioBase64('data:audio/webm;base64,QUJD', { languageHint: 'de' })
            expect(console.warn).toHaveBeenCalledWith(
                '[deepgramTranscribe] Language hint request rejected, retrying without hint:',
                { languageHint: 'de', status: 400 }
            )
        })
    })

    test('isLikelyLanguageHintError only blames the hint for a 400 that could be about it', () => {
        expect(isLikelyLanguageHintError({ statusCode: 400, body: { err_code: 'INVALID_QUERY_PARAMETER' } })).toBe(true)
        expect(isLikelyLanguageHintError({ statusCode: 400, message: 'bad request' })).toBe(true)
        expect(
            isLikelyLanguageHintError({ statusCode: 400, body: { err_msg: 'Invalid language_hint and keyterm' } })
        ).toBe(true)
        expect(isLikelyLanguageHintError({ statusCode: 400, body: { err_msg: 'keyterm limit exceeded' } })).toBe(false)
        for (const statusCode of [401, 402, 403, 413, 422, 429, 500, 503]) {
            expect(isLikelyLanguageHintError({ statusCode })).toBe(false)
        }
        expect(isLikelyLanguageHintError({ message: 'socket hang up' })).toBe(false)
        expect(isLikelyLanguageHintError({ message: 'unsupported language_hint' })).toBe(true)
        expect(isLikelyLanguageHintError(undefined)).toBe(false)
    })
})

describe('stripDataUrlPrefix', () => {
    test('strips the browser data-URL prefix, including codec parameters', () => {
        expect(stripDataUrlPrefix('data:audio/webm;codecs=opus;base64,QUJD')).toBe('QUJD')
        expect(stripDataUrlPrefix('data:audio/mp4;base64,QUJD')).toBe('QUJD')
    })

    test('leaves a bare base64 payload alone', () => {
        expect(stripDataUrlPrefix('QUJD')).toBe('QUJD')
    })
})

describe('dictation language (2026-12-21)', () => {
    test('a hint goes out only under multi, never next to a monolingual model', () => {
        const { buildTranscriptionOptions } = require('./deepgramTranscribe')
        expect(buildTranscriptionOptions({ language: 'de', languageHint: 'de' })).not.toHaveProperty('language_hint')
        expect(buildTranscriptionOptions({ language: 'multi', languageHint: 'de' })).toMatchObject({
            language: 'multi',
            language_hint: 'de',
        })
        // Anything that is neither multi nor an app-language model is ignored, never sent.
        expect(buildTranscriptionOptions({ language: 'detect' }).language).toBe('multi')
    })

    test('maps the app languages to the monolingual Nova-3 model', () => {
        expect(resolveDeepgramLanguage('de')).toBe('de')
        expect(resolveDeepgramLanguage('en')).toBe('en')
        expect(resolveDeepgramLanguage('es')).toBe('es')
        expect(resolveDeepgramLanguage('de-DE')).toBe('de')
        expect(resolveDeepgramLanguage(' DE ')).toBe('de')
    })

    test('anything else keeps multilingual', () => {
        expect(resolveDeepgramLanguage('fr')).toBe('multi')
        expect(resolveDeepgramLanguage('')).toBe('multi')
        expect(resolveDeepgramLanguage(undefined)).toBe('multi')
        expect(resolveDeepgramLanguage(42)).toBe('multi')
    })

    test('an explicit language reaches the wire, together with the keyterms', async () => {
        const result = await transcribeAudioBase64('AAAA', { language: 'de' })

        const params = queryOf(requestUrls[0])
        expect(params.get('model')).toBe('nova-3')
        expect(params.get('language')).toBe('de')
        expect(params.get('detect_language')).toBeNull()
        expect(params.getAll('keyterm')).toContain('Alldone')
        expect(result).toEqual(expect.objectContaining({ language: 'de', model: 'nova-3' }))
    })

    test('the keyterm-free retry keeps the requested language', async () => {
        globalThis.fetch = jest
            .fn()
            .mockImplementationOnce(async url => {
                requestUrls.push(String(url))
                return jsonResponse({ err_msg: 'bad keyterm' }, 400)
            })
            .mockImplementation(async url => {
                requestUrls.push(String(url))
                return jsonResponse(TRANSCRIPT_BODY)
            })
        jest.spyOn(console, 'warn').mockImplementation(() => {})

        const result = await transcribeAudioBase64('AAAA', { language: 'es' })

        expect(requestUrls).toHaveLength(2)
        expect(queryOf(requestUrls[1]).get('language')).toBe('es')
        expect(queryOf(requestUrls[1]).getAll('keyterm')).toEqual([])
        expect(result.keytermFallback).toBe(true)
    })

    test('reports confidence and the provider request id for later comparison', async () => {
        globalThis.fetch = jest.fn(async url => {
            requestUrls.push(String(url))
            return jsonResponse({
                results: { channels: [{ alternatives: [{ transcript: 'hallo', confidence: 0.91 }] }] },
                metadata: { duration: 3, request_id: 'req-1' },
            })
        })

        const result = await transcribeAudioBase64('AAAA', { language: 'de' })

        expect(result.confidence).toBe(0.91)
        expect(result.providerRequestId).toBe('req-1')
    })

    test('meeting transcription, which passes no language, still gets multi', async () => {
        const result = await transcribeAudioBase64('AAAA')
        expect(queryOf(requestUrls[0]).get('language')).toBe('multi')
        expect(result.language).toBe('multi')
        expect(result.confidence).toBeNull()
    })
})

describe('transcribeRecordingStream', () => {
    const { Readable } = require('stream')
    const { transcribeRecordingStream } = require('./deepgramTranscribe')

    test('asks for speakers and opens the audio again for the attempt without keyterms', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        const words = [{ word: 'moin', punctuated_word: 'Moin.', start: 1, end: 2, speaker: 1 }]
        globalThis.fetch.mockImplementationOnce(async url => {
            requestUrls.push(String(url))
            return jsonResponse({ err_msg: 'keyterm' }, 400)
        })
        globalThis.fetch.mockImplementationOnce(async url => {
            requestUrls.push(String(url))
            return jsonResponse({
                metadata: { duration: 9.5 },
                results: { channels: [{ alternatives: [{ transcript: 'Moin.', languages: ['de'], words }] }] },
            })
        })
        const openAudio = jest.fn(() => Readable.from([Buffer.from('audio')]))
        expect(await transcribeRecordingStream(openAudio, { timeoutInSeconds: 5, keyterms: ['Alldone'] })).toEqual({
            words,
            transcript: 'Moin.',
            detectedLanguages: ['de'],
            durationSeconds: 9.5,
        })
        expect(openAudio).toHaveBeenCalledTimes(2)
        expect(requestUrls.map(url => queryOf(url).get('diarize'))).toEqual(['true', 'true'])
        expect(requestUrls.map(url => queryOf(url).getAll('keyterm'))).toEqual([['Alldone'], []])
    })
})
