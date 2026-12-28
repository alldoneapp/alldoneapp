/**
 * AT-3335: the pre-rollout comparison script. The network half needs a real key and recordings; these
 * pin the parts that decide what the comparison claims: the three request configurations and the
 * scoring of raw transcripts.
 */

const {
    buildComparisonConfigs,
    wordErrorRate,
    scoreEnglishTerms,
    renderHtml,
    summarize,
} = require('./compareDictationLanguageHint')
const { DEEPGRAM_TRANSCRIPTION_OPTIONS } = require('../deepgramTranscribe')
const sentences = require('./dictationHintSentences.de.json')

describe('buildComparisonConfigs', () => {
    const keyterms = ['Alldone', 'Firestore']
    const [multi, hinted, german] = buildComparisonConfigs(keyterms)

    test('multi is exactly the production request without a hint', () => {
        expect(multi.options).toEqual({ ...DEEPGRAM_TRANSCRIPTION_OPTIONS, keyterm: keyterms })
    })

    test('multi+hint=de adds only language_hint=de', () => {
        expect(hinted.options).toEqual({ ...multi.options, language_hint: 'de' })
    })

    test('de+keyterms is monolingual German with the same keyterms and no hint', () => {
        expect(german.options).toEqual({ ...multi.options, language: 'de' })
        expect(german.options).not.toHaveProperty('language_hint')
    })
})

describe('scoring', () => {
    test('word error rate counts word edits against the reference', () => {
        expect(wordErrorRate('Der Deploy ist fertig.', 'der deploy ist fertig')).toBe(0)
        expect(wordErrorRate('Der Deploy ist fertig', 'Der Dieploi ist fertig')).toBe(0.25)
        expect(wordErrorRate('a b c d', 'a c d')).toBe(0.25)
        expect(wordErrorRate('', 'anything')).toBeNull()
    })

    test('English terms must appear as written, multi-word terms in sequence', () => {
        const transcript = 'Bitte erstelle einen Merge Request für den Hot Fix und das Review.'
        expect(scoreEnglishTerms(transcript, ['Merge Request', 'Hotfix', 'Review'])).toEqual({
            hits: ['Merge Request', 'Review'],
            misses: ['Hotfix'],
        })
        expect(scoreEnglishTerms('Request Merge', ['Merge Request']).misses).toEqual(['Merge Request'])
    })
})

describe('test sentence script', () => {
    test('is labeled as a test script and every term occurs in its own reference', () => {
        expect(sentences.label).toMatch(/TEST RECORDING/)
        const ids = sentences.items.map(item => item.id)
        expect(new Set(ids).size).toBe(ids.length)
        for (const item of sentences.items) {
            expect(scoreEnglishTerms(item.reference, item.englishTerms).misses).toEqual([])
        }
    })
})

describe('report', () => {
    test('labels the input source and escapes transcripts', () => {
        const configs = buildComparisonConfigs(['Alldone'])
        const report = {
            source: 'test-recording',
            baseUrl: 'https://api.eu.deepgram.com',
            keytermCount: 1,
            startedAt: '2026-12-21T00:00:00Z',
            configs,
            items: [
                {
                    id: 'de-01',
                    reference: 'Ein Merge Request',
                    englishTerms: ['Merge Request'],
                    runs: {
                        multi: {
                            ok: true,
                            transcript: '<b>Ein Merge Request</b>',
                            wer: 0,
                            englishTermHits: ['Merge Request'],
                            englishTermMisses: [],
                            detectedLanguages: ['de'],
                            languagesHinted: [],
                        },
                        multi_hint_de: { ok: false, error: { status: 400, errCode: 'INVALID_QUERY_PARAMETER' } },
                        de_keyterms: {
                            ok: true,
                            transcript: 'Ein Mörtsch Request',
                            wer: 1 / 3,
                            englishTermHits: [],
                            englishTermMisses: ['Merge Request'],
                            detectedLanguages: [],
                            languagesHinted: null,
                        },
                    },
                },
            ],
        }
        report.summary = summarize(report)

        expect(report.summary.find(row => row.key === 'multi_hint_de')).toMatchObject({ failed: 1 })
        const html = renderHtml(report)
        expect(html).toContain('TEST RECORDINGS (read-aloud script, not real dictations)')
        expect(html).toContain('&lt;b&gt;Ein Merge Request&lt;/b&gt;')
        expect(html).not.toContain('<b>Ein Merge Request</b>')
        expect(html).toContain('INVALID_QUERY_PARAMETER')
    })
})
