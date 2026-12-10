/**
 * The rambler output guard (AT-3253): a cleaned dictation that visibly lost content is rejected so
 * processRamble can return the raw transcript instead. Pins both directions: damaged outputs are
 * caught, and ordinary medium-strength edits (fillers dropped, a repeated point stated once, a
 * self-correction applied, numbers reformatted) are not, or the cleanup would never be used.
 */

const {
    assessCleanupOutput,
    countContentWords,
    extractNumbers,
    findLostNumbers,
    hasNegation,
    hasSelfCorrectionCue,
} = require('./ramblerOutputGuard')
const { CLEANUP_FIXTURES } = require('./ramblerCleanupFixtures')

describe('cleanup fixtures (de / en / es)', () => {
    test('the fixture set covers German and English, accepted and rejected outputs', () => {
        const languages = new Set(CLEANUP_FIXTURES.map(fixture => fixture.language))
        expect(languages.has('de')).toBe(true)
        expect(languages.has('en')).toBe(true)
        const reasons = new Set(CLEANUP_FIXTURES.flatMap(fixture => fixture.reject.map(entry => entry.reason)))
        expect([...reasons].sort()).toEqual(
            ['assistant_reply', 'content_added', 'content_dropped', 'negation_lost', 'numbers_lost'].sort()
        )
    })

    describe.each(CLEANUP_FIXTURES.map(fixture => [fixture.name, fixture]))('%s', (_name, fixture) => {
        test.each(fixture.accept.map(output => [output]))('accepts: %s', output => {
            expect(assessCleanupOutput(fixture.transcript, output)).toEqual({ usable: true })
        })

        if (fixture.reject.length > 0) {
            test.each(fixture.reject.map(entry => [entry.reason, entry.output]))(
                'rejects (%s): %s',
                (reason, output) => {
                    expect(assessCleanupOutput(fixture.transcript, output)).toEqual({ usable: false, reason })
                }
            )
        }
    })
})

describe('assessCleanupOutput edge cases', () => {
    test('empty or whitespace output is unusable', () => {
        expect(assessCleanupOutput('buy milk', '')).toEqual({ usable: false, reason: 'empty' })
        expect(assessCleanupOutput('buy milk', '   \n')).toEqual({ usable: false, reason: 'empty' })
        expect(assessCleanupOutput('buy milk', undefined)).toEqual({ usable: false, reason: 'empty' })
    })

    test('short dictations are not length-checked, so dropping fillers is fine', () => {
        expect(assessCleanupOutput('Ähm, also, äh, Milch kaufen', 'Milch kaufen')).toEqual({ usable: true })
    })

    test('the identical text is always usable', () => {
        for (const fixture of CLEANUP_FIXTURES) {
            expect(assessCleanupOutput(fixture.transcript, fixture.transcript)).toEqual({ usable: true })
        }
    })

    test('a negation turned into a different negation is fine', () => {
        expect(assessCleanupOutput('das ist nicht ein Problem', 'Das ist kein Problem.')).toEqual({ usable: true })
    })

    test('the corrective "nein" alone is not treated as content negation', () => {
        expect(assessCleanupOutput('Treffen am Montag, nein, am Dienstag', 'Treffen am Dienstag')).toEqual({
            usable: true,
        })
    })

    test('a real negation is still checked when the speaker also corrected themselves', () => {
        expect(
            assessCleanupOutput('ich komme nicht am Montag, nein, ich meine Dienstag', 'Ich komme am Dienstag.')
        ).toEqual({ usable: false, reason: 'negation_lost' })
    })
})

describe('helpers', () => {
    test('countContentWords ignores pure hesitation sounds only', () => {
        expect(countContentWords('äh ähm uh um Milch also halt kaufen')).toBe(4)
    })

    test('extractNumbers normalizes thousands separators and ignores zero-only runs', () => {
        expect(extractNumbers('12.000 Euro, 1,000 users at 15:00 on 10.12.2026')).toEqual([
            '12000',
            '1000',
            '15',
            '10',
            '12',
            '2026',
        ])
    })

    test('findLostNumbers accepts spelled-out forms of small numbers in de/en/es', () => {
        expect(findLostNumbers('3 Leute', 'drei Leute')).toEqual([])
        expect(findLostNumbers('3 people', 'three people')).toEqual([])
        expect(findLostNumbers('3 personas', 'tres personas')).toEqual([])
        expect(findLostNumbers('37 people', 'thirty-seven people')).toEqual(['37'])
    })

    test('hasNegation covers de, en (including contractions) and es', () => {
        expect(hasNegation('Das geht nicht')).toBe(true)
        expect(hasNegation('Kein Problem')).toBe(true)
        expect(hasNegation("I don't know")).toBe(true)
        expect(hasNegation('I don’t know')).toBe(true)
        expect(hasNegation('never again')).toBe(true)
        expect(hasNegation('no hay leche')).toBe(true)
        expect(hasNegation('Das geht gut')).toBe(false)
    })

    test('hasSelfCorrectionCue does not treat the ordinary negation "no" as a correction', () => {
        expect(hasSelfCorrectionCue('um 3, nein, um 4')).toBe(true)
        expect(hasSelfCorrectionCue('to Mark, no wait, to Julia')).toBe(true)
        expect(hasSelfCorrectionCue('Monday, no, Tuesday')).toBe(true)
        expect(hasSelfCorrectionCue('no hay leche')).toBe(false)
        expect(hasSelfCorrectionCue('there is no milk')).toBe(false)
    })
})
