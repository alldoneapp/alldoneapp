const { KnowledgeFirestoreDouble, fieldValue } = require('./__fixtures__/knowledgeFirestoreDouble')
const {
    sendDailyBriefingForUser,
    sendDueDailyBriefings,
    isDailyBriefingEnabled,
    __private__,
} = require('./dailyNewsBriefing')

const HOUR = 60 * 60 * 1000
// 07:30 in Berlin (UTC+1 in December).
const NOW = Date.UTC(2026, 11, 5, 6, 30)
const CHAT_ID = 'DailyBriefing_karsten_2026-12-05'
const COMMENT_PATH = `chatComments/home/topics/${CHAT_ID}/comments/daily-briefing-2026-12-05`

const USER = {
    language: 'de',
    timezone: 1,
    defaultProjectId: 'home',
    assistantId: 'anna',
    archivedProjectIds: ['archived'],
    lastLogin: NOW - HOUR,
}

function entry(id, overrides = {}) {
    return {
        status: 'active',
        title: `Meldung ${id}`,
        what: `Was bei ${id} passiert ist.`,
        whyRelevant: 'Weil.',
        relevance: 3,
        publishedAt: NOW - 10 * HOUR,
        lastEventAt: NOW - 10 * HOUR,
        createdAt: NOW - 4 * HOUR,
        updatedAt: NOW - 4 * HOUR,
        sources: [{ url: `https://news.example/${id}`, domain: 'news.example', title: id }],
        ...overrides,
    }
}

function createDb(extra = {}) {
    return new KnowledgeFirestoreDouble({
        'users/karsten': USER,
        'projects/home': { name: 'Privat', userIds: ['karsten'] },
        'projects/alldone': { name: 'Alldone', userIds: ['karsten', 'other'] },
        'projects/archived': { name: 'Altes Projekt', userIds: ['karsten'] },
        'projects/template': { name: 'Vorlage', userIds: ['karsten'], isTemplate: true },
        'projects/foreign': { name: 'Fremd', userIds: ['other'] },
        'knowledgeBases/alldone/newsItems/a1': entry('a1', { lastEventAt: NOW - HOUR }),
        'knowledgeBases/alldone/newsItems/a2': entry('a2'),
        'knowledgeBases/alldone/newsItems/a3': entry('a3', { lastEventAt: NOW - 2 * HOUR }),
        'knowledgeBases/alldone/newsItems/a4': entry('a4', { lastEventAt: NOW - 20 * HOUR }),
        'knowledgeBases/alldone/newsItems/old': entry('old', {
            createdAt: NOW - 30 * HOUR,
            updatedAt: NOW - 30 * HOUR,
        }),
        'knowledgeBases/alldone/newsItems/gone': entry('gone', { status: 'dismissed', relevance: 3 }),
        'knowledgeBases/archived/newsItems/x': entry('x'),
        'knowledgeBases/template/newsItems/t': entry('t'),
        'knowledgeBases/foreign/newsItems/f': entry('f'),
        ...extra,
    })
}

function storeOnceDouble(db) {
    return jest.fn(async ({ projectId, chatId, commentId, responseText, assistantId, extraCommentFields }) => {
        const path = `chatComments/${projectId}/topics/${chatId}/comments/${commentId}`
        if (db.read(path)) return { commentId, stored: false }
        await db.doc(path).set({ commentText: responseText, creatorId: assistantId, ...extraCommentFields })
        return { commentId, stored: true }
    })
}

function send(db, overrides = {}) {
    return sendDailyBriefingForUser({
        userId: 'karsten',
        userData: USER,
        db,
        fieldValue,
        now: NOW,
        resolveAssistantId: async data => data.defaultAssistantId,
        storeAssistantMessageInTopicOnce: storeOnceDouble(db),
        getBaseUrl: () => 'https://my.alldone.app',
        ...overrides,
    })
}

describe('daily briefing', () => {
    it('is on unless the user switched it off', () => {
        expect(isDailyBriefingEnabled({})).toBe(true)
        expect(isDailyBriefingEnabled({ dailyBriefingEnabled: true })).toBe(true)
        expect(isDailyBriefingEnabled({ dailyBriefingEnabled: false })).toBe(false)
    })

    it("posts the top three new entries per project as the default assistant's private topic in the default project", async () => {
        const db = createDb()

        const result = await send(db)

        expect(result).toEqual({ sent: true, reason: 'sent', chatId: CHAT_ID })
        expect(db.read(`chatObjects/home/chats/${CHAT_ID}`)).toMatchObject({
            type: 'topics',
            title: 'Daily Briefing (5. Dezember 2026)',
            isPublicFor: ['karsten'],
            assistantId: 'anna',
        })
        const comment = db.read(COMMENT_PATH)
        expect(comment).toMatchObject({ creatorId: 'anna', source: 'daily_briefing', briefingDate: '2026-12-05' })
        const text = comment.commentText
        expect(text).toContain('**Alldone**')
        // Newest event first among the high ones; the fourth is cut.
        const order = ['a1', 'a3', 'a2'].map(id => text.indexOf(`**Meldung ${id}**`))
        expect(order.every(index => index > 0)).toBe(true)
        expect(order).toEqual([...order].sort((left, right) => left - right))
        expect(text).not.toContain('Meldung a4')
        expect(text).toContain('([news.example](https://news.example/a1))')
        expect(text).toContain('[Alle Meldungen im Wiki](https://my.alldone.app/projects/alldone/wiki/external-news)')
        expect(text).toContain(
            '*Aus dem täglichen News-Screening deiner Projekt-Wikis. Abschalten kannst du das Briefing unter Einstellungen → Anpassungen: https://my.alldone.app/settings/customizations*'
        )
        // Old, dismissed, archived, template and foreign entries stay out.
        for (const id of ['old', 'gone', 'x', 't', 'f']) expect(text).not.toContain(`Meldung ${id}`)
        expect(text).not.toContain('Altes Projekt')
        expect(db.read(`chatNotifications/home/karsten/daily-briefing-2026-12-05`)).toMatchObject({ chatId: CHAT_ID })
        expect(db.read('dailyNewsBriefings/karsten')).toMatchObject({ lastDateKey: '2026-12-05', lastSentAt: NOW })
    })

    it('sends once per local day, and the next day only what is new since', async () => {
        const db = createDb()
        await send(db)
        expect(await send(db, { now: NOW + HOUR })).toMatchObject({ sent: false, reason: 'already_done' })

        const nextDay = NOW + 24 * HOUR
        expect(await send(db, { now: nextDay })).toMatchObject({ sent: false, reason: 'no_news' })

        await db
            .doc('knowledgeBases/alldone/newsItems/a5')
            .set(entry('a5', { createdAt: nextDay + HOUR, updatedAt: nextDay + HOUR }))
        const result = await send(db, { now: nextDay + 24 * HOUR })
        expect(result.sent).toBe(true)
        const text = db.read(
            'chatComments/home/topics/DailyBriefing_karsten_2026-12-07/comments/daily-briefing-2026-12-07'
        ).commentText
        expect(text).toContain('Meldung a5')
        expect(text).not.toContain('Meldung a1')
    })

    it("waits for 07:00 in the user's own day", async () => {
        const db = createDb()
        expect(await send(db, { now: Date.UTC(2026, 11, 5, 5, 30) })).toEqual({ sent: false, reason: 'too_early' })
        expect(db.read(COMMENT_PATH)).toBeUndefined()
    })

    it('sends nothing when switched off, or when nothing is new', async () => {
        const db = createDb()
        expect(await send(db, { userData: { ...USER, dailyBriefingEnabled: false } })).toEqual({
            sent: false,
            reason: 'disabled',
        })
        const quiet = new KnowledgeFirestoreDouble({ 'projects/home': { name: 'Privat', userIds: ['karsten'] } })
        expect(await send(quiet)).toEqual({ sent: false, reason: 'no_news' })
        expect(quiet.read(`chatObjects/home/chats/${CHAT_ID}`)).toBeUndefined()
    })

    it('never posts into a default project the user no longer belongs to', async () => {
        const db = createDb({ 'projects/home': { name: 'Privat', userIds: ['other'] } })
        expect(await send(db)).toEqual({ sent: false, reason: 'no_default_project' })
        expect(db.read(`chatObjects/home/chats/${CHAT_ID}`)).toBeUndefined()
    })

    it('sweeps the active users who have it on', async () => {
        const db = createDb({
            'users/away': { ...USER, lastLogin: NOW - 40 * 24 * HOUR },
            'users/off': { ...USER, dailyBriefingEnabled: false },
        })
        const stats = await sendDueDailyBriefings({
            db,
            now: NOW,
            fieldValue,
            resolveAssistantId: async data => data.defaultAssistantId,
            storeAssistantMessageInTopicOnce: storeOnceDouble(db),
            getBaseUrl: () => 'https://my.alldone.app',
        })
        expect(stats).toMatchObject({ users: 1, sent: 1 })
    })

    it('orders projects strictly like the left sidebar instead of by default project or entry relevance', async () => {
        const db = new KnowledgeFirestoreDouble({
            'users/karsten': USER,
            // Default project sits at the bottom of the sidebar despite high-relevance news.
            'projects/home': { name: 'Privat', userIds: ['karsten'], sortIndexByUser: { karsten: 1 } },
            // Missing sort index for this user (even if another user has one) goes to the top, like the sidebar.
            'projects/unsorted': { name: 'Zeta', userIds: ['karsten'], sortIndexByUser: { other: 1 } },
            // Higher sort index comes before lower sort index, regardless of entry relevance.
            'projects/top': { name: 'Wichtig', userIds: ['karsten'], sortIndexByUser: { karsten: 30 } },
            // Equal sort index breaks ties by name (case-insensitive).
            'projects/beta': { name: 'beta', userIds: ['karsten'], sortIndexByUser: { karsten: 20 } },
            'projects/alpha': { name: 'Alpha', userIds: ['karsten'], sortIndexByUser: { karsten: 20 } },
            'knowledgeBases/home/newsItems/h1': entry('h1', { lastEventAt: NOW - HOUR }),
            'knowledgeBases/unsorted/newsItems/u1': entry('u1', { lastEventAt: NOW - 9 * HOUR }),
            'knowledgeBases/top/newsItems/t1': entry('t1', { lastEventAt: NOW - 9 * HOUR }),
            'knowledgeBases/beta/newsItems/b1': entry('b1', { lastEventAt: NOW - HOUR }),
            'knowledgeBases/alpha/newsItems/a1': entry('a1', { lastEventAt: NOW - 9 * HOUR }),
        })

        const result = await send(db)

        expect(result).toEqual({ sent: true, reason: 'sent', chatId: CHAT_ID })
        const text = db.read(COMMENT_PATH).commentText
        const positions = ['**Zeta**', '**Wichtig**', '**Alpha**', '**beta**', '**Privat**'].map(heading =>
            text.indexOf(heading)
        )
        expect(positions.every(index => index > 0)).toBe(true)
        expect(positions).toEqual([...positions].sort((left, right) => left - right))
    })

    describe('reading time first: no forced item per project (AT-3258)', () => {
        // A wiki whose news screening is on and looked last night (03:00 run, before the 07:30 send).
        const screened = (overrides = {}) => ({
            enabled: true,
            newsScreeningState: { lastRunAt: NOW - 5 * HOUR, lastResult: 'quiet' },
            ...overrides,
        })
        const QUIET_LINE_DE = /^Okay, nichts Spannendes passiert in: (.*)\.$/m

        it('sends nothing when the screened projects have only medium entries or none', async () => {
            const db = new KnowledgeFirestoreDouble({
                'projects/home': { name: 'Privat', userIds: ['karsten'] },
                'knowledgeBases/home': screened({
                    newsScreeningState: { lastRunAt: NOW - 5 * HOUR, lastResult: 'published' },
                }),
                'knowledgeBases/home/newsItems/m1': entry('m1', { relevance: 2 }),
                'knowledgeBases/home/newsItems/m2': entry('m2', { relevance: 2 }),
                // A second screened project with nothing at all: still no "nothing happened" message.
                'projects/alldone': { name: 'Alldone', userIds: ['karsten'] },
                'knowledgeBases/alldone': screened(),
            })

            expect(await send(db)).toEqual({ sent: false, reason: 'no_news' })
            expect(db.read(`chatObjects/home/chats/${CHAT_ID}`)).toBeUndefined()
            expect(db.read(COMMENT_PATH)).toBeUndefined()
            expect(db.read('dailyNewsBriefings/karsten')).toMatchObject({ lastReason: 'no_news', lastCheckedAt: NOW })
        })

        it('shows only the high entries of a mixed project and names the quiet projects on one line', async () => {
            const db = new KnowledgeFirestoreDouble({
                'projects/home': { name: 'Privat', userIds: ['karsten'], sortIndexByUser: { karsten: 1 } },
                'projects/alldone': { name: 'Alldone', userIds: ['karsten'], sortIndexByUser: { karsten: 9 } },
                'projects/family': { name: 'Familie', userIds: ['karsten'], sortIndexByUser: { karsten: 5 } },
                'projects/nowiki': { name: 'Ohne Wiki', userIds: ['karsten'], sortIndexByUser: { karsten: 4 } },
                'projects/off': { name: 'Screening aus', userIds: ['karsten'], sortIndexByUser: { karsten: 3 } },
                'projects/stale': { name: 'Lief nicht', userIds: ['karsten'], sortIndexByUser: { karsten: 2 } },
                // Mixed: two high, three medium candidates.
                'knowledgeBases/alldone': screened(),
                'knowledgeBases/alldone/newsItems/h1': entry('h1'),
                'knowledgeBases/alldone/newsItems/h2': entry('h2', { lastEventAt: NOW - HOUR }),
                'knowledgeBases/alldone/newsItems/m1': entry('m1', { relevance: 2, lastEventAt: NOW - HOUR }),
                'knowledgeBases/alldone/newsItems/m2': entry('m2', { relevance: 2 }),
                'knowledgeBases/alldone/newsItems/m3': entry('m3', { relevance: 2 }),
                // Screened, only medium: quiet.
                'knowledgeBases/family': screened(),
                'knowledgeBases/family/newsItems/f1': entry('f1', { relevance: 2 }),
                // Screened, nothing at all: quiet.
                'knowledgeBases/home': screened(),
                // Not mentioned: no wiki, screening switched off, or the screening did not run since.
                'knowledgeBases/off': screened({ newsScreening: { enabled: false } }),
                'knowledgeBases/stale': screened({
                    newsScreeningState: { lastRunAt: NOW - 40 * HOUR, lastResult: 'quiet' },
                }),
            })

            const result = await send(db)

            expect(result).toEqual({ sent: true, reason: 'sent', chatId: CHAT_ID })
            const text = db.read(COMMENT_PATH).commentText
            expect(text).toContain('(1 Projekt):')
            expect(text).toContain('**Alldone**')
            expect(text.indexOf('**Meldung h2**')).toBeGreaterThan(0)
            expect(text.indexOf('**Meldung h2**')).toBeLessThan(text.indexOf('**Meldung h1**'))
            for (const id of ['m1', 'm2', 'm3', 'f1']) expect(text).not.toContain(`Meldung ${id}`)
            // Quiet projects get no heading and no item, only their name on the one shared line.
            expect(text).not.toContain('**Familie**')
            expect(text).not.toContain('**Privat**')
            expect(text.match(QUIET_LINE_DE)[1]).toBe('Familie, Privat')
            expect(text.match(/nichts Spannendes/g)).toHaveLength(1)
            for (const name of ['Ohne Wiki', 'Screening aus', 'Lief nicht']) expect(text).not.toContain(name)
            expect(text.indexOf('**Alldone**')).toBeLessThan(text.search(QUIET_LINE_DE))
            expect(text.search(QUIET_LINE_DE)).toBeLessThan(text.indexOf('*Aus dem täglichen News-Screening'))
            expect(db.read('dailyNewsBriefings/karsten')).toMatchObject({
                lastProjectCount: 1,
                lastQuietProjectCount: 2,
            })
        })

        it('never repeats an older entry that only got a further source', async () => {
            const db = new KnowledgeFirestoreDouble({
                'projects/home': { name: 'Privat', userIds: ['karsten'] },
                'projects/alldone': { name: 'Alldone', userIds: ['karsten'] },
                'knowledgeBases/home': screened(),
                // Shown in an earlier briefing; tonight's screening added a source (sameEventAs).
                'knowledgeBases/home/newsItems/old': entry('old', {
                    createdAt: NOW - 10 * 24 * HOUR,
                    updatedAt: NOW - 4 * HOUR,
                    updateCount: 4,
                }),
                'knowledgeBases/alldone': screened(),
                'knowledgeBases/alldone/newsItems/n1': entry('n1'),
            })

            await send(db)

            const text = db.read(COMMENT_PATH).commentText
            expect(text).toContain('Meldung n1')
            expect(text).not.toContain('Meldung old')
            expect(text.match(QUIET_LINE_DE)[1]).toBe('Privat')

            // The next day, a source added to yesterday's entry does not bring it back either.
            const nextDay = NOW + 24 * HOUR
            await db
                .doc('knowledgeBases/alldone/newsItems/n1')
                .set(entry('n1', { updatedAt: nextDay - 4 * HOUR, updateCount: 1 }))
            expect(await send(db, { now: nextDay })).toMatchObject({ sent: false, reason: 'no_news' })
        })

        it('selects zero entries when none is new and high, and never more than three', () => {
            const since = NOW - 24 * HOUR
            expect(
                __private__.selectBriefingEntries(
                    [
                        entry('m', { relevance: 2 }),
                        entry('r', { createdAt: since - 1 }),
                        entry('d', { status: 'dismissed' }),
                    ],
                    since
                )
            ).toEqual([])
            expect(
                __private__.selectBriefingEntries(
                    ['1', '2', '3', '4'].map(id => entry(id)),
                    since
                )
            ).toHaveLength(3)
        })

        it('writes the shared quiet line in the user language', async () => {
            const db = new KnowledgeFirestoreDouble({
                'projects/home': { name: 'Home', userIds: ['karsten'] },
                'projects/alldone': { name: 'Alldone', userIds: ['karsten'] },
                'knowledgeBases/home': screened(),
                'knowledgeBases/alldone': screened(),
                'knowledgeBases/alldone/newsItems/n1': entry('n1'),
            })
            await send(db, { userData: { ...USER, language: 'en' } })
            expect(db.read(COMMENT_PATH).commentText).toContain('\n\nOkay, nothing exciting happened in: Home.\n\n')

            const texts = name => ({ name, id: name, entries: [] })
            const es = __private__.buildBriefing({
                language: 'es',
                dateLabel: 'x',
                baseUrl: 'https://my.alldone.app',
                projects: [{ id: 'a', name: 'A', entries: [entry('n')] }, texts('B'), texts('C')],
            })
            expect(es.text).toContain('Vale, nada interesante en: B, C.')
            const many = Array.from({ length: 22 }, (_, index) => texts(`P${index}`))
            expect(
                __private__.formatQuietLine(
                    { quiet: ({ names }) => names, quietMore: ({ count }) => `+${count}` },
                    many
                )
            ).toMatch(/P19, \+2$/)
        })
    })

    it('keeps links and texts from breaking the Markdown', () => {
        expect(__private__.toMarkdownUrl('https://a.example/x_(y)')).toBe('https://a.example/x_%28y%29')
        expect(__private__.toMarkdownUrl('javascript:alert(1)')).toBeNull()
        const line = __private__.formatEntry(
            entry('z', {
                title: 'Big **news** [click](https://evil.example)',
                sources: [{ url: 'ftp://x', domain: 'x' }],
            })
        )
        expect(line).toBe('- **Big news click**: Was bei z passiert ist.')
    })
})
