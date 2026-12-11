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
        relevance: 2,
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
        'knowledgeBases/alldone/newsItems/a1': entry('a1', { relevance: 3 }),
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
        // Highest relevance first, then the newest event; the fourth is cut.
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
            'knowledgeBases/home/newsItems/h1': entry('h1', { relevance: 3 }),
            'knowledgeBases/unsorted/newsItems/u1': entry('u1', { relevance: 1 }),
            'knowledgeBases/top/newsItems/t1': entry('t1', { relevance: 1 }),
            'knowledgeBases/beta/newsItems/b1': entry('b1', { relevance: 3 }),
            'knowledgeBases/alpha/newsItems/a1': entry('a1', { relevance: 1 }),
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
