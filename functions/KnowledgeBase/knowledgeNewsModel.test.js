const {
    DAY_MS,
    DEFAULT_NEWS_SCREENING_INTERVAL_DAYS,
    MAX_NEWS_TOPICS,
    NEWS_SCREENING_DUE_AFTER_MS,
    getLatestNewsSlotDay,
    getNewsPageTexts,
    getNewsScreeningPausedSince,
    getNewsScreeningScheduledWeekday,
    getNewsSearchMaxLookbackDays,
    isManagedNewsSlug,
    isNewsPageHiddenFromAssistants,
    isNewsScreeningActive,
    isNewsScreeningDue,
    normalizeNewsTopicsInput,
    resolveNewsScreeningIntervalDays,
    resolveNewsScreeningSettings,
    resolveNewsSearchLanguages,
    toNewsScreeningView,
    WEB_SEARCH_GOLD,
} = require('./knowledgeNewsModel')
const { normalizeKnowledgeBaseSettingsInput, toKnowledgeBaseSettingsView } = require('./knowledgeBaseModel')

const NOW = Date.UTC(2026, 10, 23, 12)

describe('news screening settings (AT-3126)', () => {
    it('is on and weekly by default for every wiki that is on, without a migration', () => {
        expect(resolveNewsScreeningSettings({})).toMatchObject({
            enabled: true,
            intervalDays: DEFAULT_NEWS_SCREENING_INTERVAL_DAYS,
            topics: null,
        })
        expect(resolveNewsScreeningIntervalDays(undefined)).toBe(7)
        expect(resolveNewsScreeningIntervalDays(3)).toBe(7)
        expect(resolveNewsScreeningIntervalDays(1)).toBe(1)
        expect(resolveNewsScreeningIntervalDays(14)).toBe(14)
        expect(resolveNewsScreeningIntervalDays(28)).toBe(28)
        expect(isNewsScreeningActive({ enabled: true })).toBe(true)
        // Only while the wiki runs: the screening is a step of the wiki run.
        expect(isNewsScreeningActive({ enabled: false })).toBe(false)
        expect(isNewsScreeningActive({ enabled: true, newsScreening: { enabled: false } })).toBe(false)
    })

    it('is due once a day when configured daily, so an afternoon "Update now" does not search twice', () => {
        expect(isNewsScreeningDue({ enabled: true }, NOW)).toBe(true)
        const daily = { enabled: true, newsScreening: { intervalDays: 1 } }
        const ranTonight = { ...daily, newsScreeningState: { lastRunAt: NOW - 9 * 60 * 60 * 1000 } }
        expect(isNewsScreeningDue(ranTonight, NOW)).toBe(false)
        const ranLastNight = { ...daily, newsScreeningState: { lastRunAt: NOW - NEWS_SCREENING_DUE_AFTER_MS } }
        expect(isNewsScreeningDue(ranLastNight, NOW)).toBe(true)
    })

    it('staggers weekly screenings across different weekdays per project and catches up without drifting', () => {
        // Assign deterministic weekdays in 0..6 and spread different projects across the week.
        const weekdays = new Set(
            Array.from({ length: 30 }, (_, index) => getNewsScreeningScheduledWeekday(`proj-${index}`))
        )
        expect(weekdays.size).toBeGreaterThanOrEqual(5)

        const projectId = 'stagger-project'
        const targetWeekday = getNewsScreeningScheduledWeekday(projectId)
        const baseDay = Math.floor(NOW / DAY_MS)
        const slotDay = getLatestNewsSlotDay(baseDay, projectId, 7)
        expect((((slotDay + 4) % 7) + 7) % 7).toBe(targetWeekday)

        // Ran on its scheduled slot day: not due for the next 6 days, due again on slotDay + 7.
        const ranOnSlot = {
            enabled: true,
            projectId,
            newsScreeningState: { lastRunAt: slotDay * DAY_MS + 2 * 60 * 60 * 1000 },
        }
        for (let offset = 1; offset <= 6; offset++) {
            expect(isNewsScreeningDue(ranOnSlot, (slotDay + offset) * DAY_MS + 2 * 60 * 60 * 1000)).toBe(false)
        }
        expect(isNewsScreeningDue(ranOnSlot, (slotDay + 7) * DAY_MS + 2 * 60 * 60 * 1000)).toBe(true)

        // Missed its slot day (ran 2 days late): catches up on day +9, then snaps right back to day +14.
        expect(isNewsScreeningDue(ranOnSlot, (slotDay + 9) * DAY_MS + 2 * 60 * 60 * 1000)).toBe(true)
        const caughtUpLate = {
            enabled: true,
            projectId,
            newsScreeningState: { lastRunAt: (slotDay + 9) * DAY_MS + 2 * 60 * 60 * 1000 },
        }
        expect(isNewsScreeningDue(caughtUpLate, (slotDay + 13) * DAY_MS + 2 * 60 * 60 * 1000)).toBe(false)
        expect(isNewsScreeningDue(caughtUpLate, (slotDay + 14) * DAY_MS + 2 * 60 * 60 * 1000)).toBe(true)
    })

    it('scales the search lookback cap with the configured interval', () => {
        expect(getNewsSearchMaxLookbackDays(1)).toBe(7)
        expect(getNewsSearchMaxLookbackDays(7)).toBe(8)
        expect(getNewsSearchMaxLookbackDays(14)).toBe(15)
        expect(getNewsSearchMaxLookbackDays(28)).toBe(29)
    })

    it("searches in the payer's app language plus English, English only once", () => {
        expect(resolveNewsSearchLanguages('de')).toEqual(['de', 'en'])
        expect(resolveNewsSearchLanguages('es')).toEqual(['es', 'en'])
        expect(resolveNewsSearchLanguages('pt-BR')).toEqual(['pt', 'en'])
        expect(resolveNewsSearchLanguages('en')).toEqual(['en'])
        expect(resolveNewsSearchLanguages(undefined)).toEqual(['en'])
        expect(getNewsPageTexts('es').title).toBe('¿Qué está pasando? – Entorno externo')
        expect(getNewsPageTexts('fr').title).toBe(getNewsPageTexts('en').title)
    })

    it('validates the topics a member types and goes back to automatic topics with null', () => {
        expect(normalizeNewsTopicsInput([' KI-Agenten ', 'ki-agenten', 'MCP'])).toEqual(['KI-Agenten', 'MCP'])
        expect(normalizeNewsTopicsInput(null)).toBeNull()
        expect(normalizeNewsTopicsInput([])).toBeNull()
        expect(() => normalizeNewsTopicsInput('MCP')).toThrow('list of strings')
        expect(() => normalizeNewsTopicsInput(Array(MAX_NEWS_TOPICS + 1).fill('x'))).toThrow('at most')
        expect(() => normalizeNewsTopicsInput(['x'.repeat(61)])).toThrow('at most 60')
    })

    it('accepts the news fields in the wiki settings save and rejects malformed ones', () => {
        expect(
            normalizeKnowledgeBaseSettingsInput({
                newsScreeningEnabled: false,
                newsScreeningIntervalDays: 14,
                newsScreeningTopics: ['MCP'],
                newsScreeningDisabledReason: 'too_expensive',
            })
        ).toEqual({
            newsScreeningEnabled: false,
            newsScreeningIntervalDays: 14,
            newsScreeningTopics: ['MCP'],
            newsScreeningDisabledReason: 'too_expensive',
        })
        expect(() => normalizeKnowledgeBaseSettingsInput({ newsScreeningEnabled: 'yes' })).toThrow('boolean')
        expect(() => normalizeKnowledgeBaseSettingsInput({ newsScreeningIntervalDays: 3 })).toThrow('one of')
        expect(() => normalizeKnowledgeBaseSettingsInput({ newsScreeningDisabledReason: 'bored' })).toThrow('one of')
    })

    it('marks managed news pages', () => {
        expect(isManagedNewsSlug('external-news')).toBe(true)
        expect(isManagedNewsSlug('external-news-archive')).toBe(true)
        expect(isManagedNewsSlug('kunden')).toBe(false)
    })

    it('prices a web search at cost', () => {
        expect(WEB_SEARCH_GOLD).toBe(20)
    })
})

describe('a switched-off screening (E4)', () => {
    it('keeps the page and takes it out of the assistants 30 days after it was switched off', () => {
        const off = { enabled: true, newsScreening: { enabled: false, disabledAt: NOW - 10 * DAY_MS } }
        expect(getNewsScreeningPausedSince(off)).toBe(NOW - 10 * DAY_MS)
        expect(isNewsPageHiddenFromAssistants(off, NOW)).toBe(false)
        expect(isNewsPageHiddenFromAssistants(off, NOW + 20 * DAY_MS)).toBe(true)
        expect(isNewsPageHiddenFromAssistants({ enabled: true }, NOW)).toBe(false)
    })

    it('counts switching the whole wiki off as switching the screening off', () => {
        const wikiOff = { enabled: false, disabledAt: NOW - 31 * DAY_MS }
        expect(getNewsScreeningPausedSince(wikiOff)).toBe(NOW - 31 * DAY_MS)
        expect(isNewsPageHiddenFromAssistants(wikiOff, NOW)).toBe(true)
        // No recorded time: long ago, the page leaves the assistants at once.
        expect(getNewsScreeningPausedSince({ enabled: false })).toBe(0)
    })

    it('shows the state in the settings view', () => {
        const view = toKnowledgeBaseSettingsView(
            'p1',
            {
                enabled: true,
                newsScreening: { enabled: false, disabledAt: NOW - DAY_MS, disabledReason: 'too_many' },
                newsScreeningState: {
                    derivedTopics: [{ label: 'KI-Agenten', english: 'AI agents' }],
                    languages: ['de', 'en'],
                    lastRunAt: NOW - 2 * DAY_MS,
                },
            },
            NOW
        ).newsScreening
        expect(view).toMatchObject({
            enabled: false,
            active: false,
            intervalDays: 7,
            scheduledWeekday: getNewsScreeningScheduledWeekday('p1'),
            topics: ['KI-Agenten'],
            topicsSource: 'description',
            languages: ['de', 'en'],
            pausedSince: NOW - DAY_MS,
            assistantCutoffAt: NOW + 29 * DAY_MS,
            hiddenFromAssistants: false,
            disabledReason: 'too_many',
        })
    })

    it('says when nothing relevant was found for two weeks', () => {
        const quiet = toNewsScreeningView({
            enabled: true,
            newsScreeningState: { firstRunAt: NOW - 20 * DAY_MS, lastRunAt: NOW },
        })
        expect(quiet.quietForDays).toBe(20)
        const recent = toNewsScreeningView({
            enabled: true,
            newsScreeningState: { firstRunAt: NOW - 20 * DAY_MS, lastPublishedAt: NOW - 2 * DAY_MS, lastRunAt: NOW },
        })
        expect(recent.quietForDays).toBe(0)
    })
})
