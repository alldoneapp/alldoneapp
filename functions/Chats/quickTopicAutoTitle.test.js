'use strict'

const {
    TOPIC_TITLE_GOLD_SOURCE,
    TOPIC_TITLE_LEASE_MS,
    TOPIC_TITLE_MODEL_KEY,
    buildQuickTopicAutoTitleMarker,
    getQuickTopicAutoTitlePath,
    maybeAutoTitleQuickTopic,
    sanitizeTopicSubject,
} = require('./quickTopicAutoTitle')

// In-memory Firestore with optimistic transactions: a transaction whose read documents changed
// before it commits is retried, as Firestore does, so concurrent deliveries race for real here.
function createMemoryDb(initial = {}) {
    const docs = new Map(Object.entries(initial).map(([path, data]) => [path, { data, version: 1 }]))
    const snapshot = (path, entry) => ({
        id: path.split('/').pop(),
        exists: !!entry,
        data: () => (entry ? JSON.parse(JSON.stringify(entry.data)) : undefined),
    })
    const write = (path, data) => {
        const prev = docs.get(path)
        docs.set(path, { data, version: (prev?.version || 0) + 1 })
    }
    const applyUpdate = (path, fields) => {
        const prev = docs.get(path)
        if (!prev) throw new Error(`No document to update: ${path}`)
        write(path, { ...prev.data, ...fields })
    }
    const doc = path => ({
        path,
        get: async () => snapshot(path, docs.get(path)),
        update: async fields => applyUpdate(path, fields),
        set: async data => write(path, data),
    })
    const collection = path => {
        const query = { orderField: null, max: Infinity }
        const api = {
            orderBy: field => ((query.orderField = field), api),
            limit: max => ((query.max = max), api),
            get: async () => {
                const prefix = `${path}/`
                const items = [...docs.entries()]
                    .filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
                    .map(([p, entry]) => snapshot(p, entry))
                if (query.orderField) {
                    const value = s => s.data()[query.orderField]
                    items.sort((a, b) => (value(a) ?? Infinity) - (value(b) ?? Infinity))
                }
                return { docs: items.slice(0, query.max) }
            },
        }
        return api
    }
    const stats = { transactionRetries: 0 }
    const runTransaction = async fn => {
        for (let attempt = 0; attempt < 10; attempt++) {
            const reads = new Map()
            const writes = []
            const transaction = {
                get: async ref => {
                    // Yield first, so concurrent transactions read before any of them commits.
                    await new Promise(resolve => setImmediate(resolve))
                    const entry = docs.get(ref.path)
                    reads.set(ref.path, entry?.version || 0)
                    return snapshot(ref.path, entry)
                },
                update: (ref, fields) => writes.push(() => applyUpdate(ref.path, fields)),
            }
            const result = await fn(transaction)
            // Let other work interleave between the reads and the commit.
            await new Promise(resolve => setImmediate(resolve))
            const stale = [...reads.entries()].some(([path, version]) => (docs.get(path)?.version || 0) !== version)
            if (stale) {
                stats.transactionRetries++
                continue
            }
            writes.forEach(apply => apply())
            return result
        }
        throw new Error('Transaction contention')
    }
    return {
        db: { doc, collection, runTransaction },
        read: path => docs.get(path)?.data,
        write,
        stats,
    }
}

const PROJECT_ID = 'project-1'
const CHAT_ID = 'chat-1'
const USER_ID = 'karsten'
const ASSISTANT_ID = 'assistant-1'
const ORIGINAL_TITLE = 'JTL Assistant <> Karsten 09.12.2026 1'
const CHAT_PATH = `chatObjects/${PROJECT_ID}/chats/${CHAT_ID}`
const MARKER_PATH = getQuickTopicAutoTitlePath(PROJECT_ID, CHAT_ID)
const commentPath = id => `chatComments/${PROJECT_ID}/topics/${CHAT_ID}/comments/${id}`

const userComment = (text, created, creatorId = USER_ID) => ({
    commentText: text,
    created,
    creatorId,
    fromAssistant: false,
})
const assistantComment = (text, created) => ({
    commentText: text,
    created,
    creatorId: ASSISTANT_ID,
    fromAssistant: true,
})

function setup({
    marker = true,
    gold = 50,
    comments = {},
    title = ORIGINAL_TITLE,
    projectUserIds = [USER_ID, 'teammate'],
} = {}) {
    const initial = {
        [CHAT_PATH]: { id: CHAT_ID, title, type: 'topics', creatorId: USER_ID, quickDateId: '20261209' },
        [`users/${USER_ID}`]: { gold },
        [`projects/${PROJECT_ID}`]: { userIds: projectUserIds },
    }
    if (marker) {
        initial[MARKER_PATH] = buildQuickTopicAutoTitleMarker({
            projectId: PROJECT_ID,
            chatId: CHAT_ID,
            userId: USER_ID,
            title: ORIGINAL_TITLE,
            now: 1000,
        })
    }
    Object.entries(comments).forEach(([id, data]) => (initial[commentPath(id)] = data))
    const memory = createMemoryDb(initial)
    const complete = jest.fn(async () => ({ text: 'Closed-Beta-Einladungen planen', totalTokens: 180 }))
    const settle = jest.fn(async () => ({ success: true }))
    const run = (commentId, overrides = {}) =>
        maybeAutoTitleQuickTopic({
            db: memory.db,
            projectId: PROJECT_ID,
            objectType: 'topics',
            objectId: CHAT_ID,
            commentId,
            comment: memory.read(commentPath(commentId)),
            now: () => 5000,
            complete,
            settle,
            tokensPerGold: () => 1000,
            ...overrides,
        })
    return { ...memory, complete, settle, run }
}

const FIRST_PROMPT = 'Wie plane ich die Einladungen für die Closed Beta am Freitag?'

describe('maybeAutoTitleQuickTopic (AT-3249)', () => {
    it('appends a subject from the first prompt after ": " and keeps the prefix unchanged', async () => {
        const env = setup({ comments: { c1: userComment(FIRST_PROMPT, 2000) } })

        await expect(env.run('c1')).resolves.toMatchObject({ status: 'done' })

        expect(env.read(CHAT_PATH).title).toBe('JTL Assistant <> Karsten 09.12.2026 1: Closed-Beta-Einladungen planen')
        expect(env.complete).toHaveBeenCalledTimes(1)
        expect(env.complete.mock.calls[0][0].user).toBe(FIRST_PROMPT)
        expect(env.complete.mock.calls[0][0].system).toMatch(/same language as the message/)
        expect(env.read(MARKER_PATH)).toMatchObject({
            status: 'done',
            subject: 'Closed-Beta-Einladungen planen',
            commentId: 'c1',
        })
        expect(env.settle).toHaveBeenCalledWith(USER_ID, 1, {
            source: TOPIC_TITLE_GOLD_SOURCE,
            channel: 'assistant',
            projectId: PROJECT_ID,
            objectId: CHAT_ID,
            objectType: 'topics',
            model: TOPIC_TITLE_MODEL_KEY,
        })
    })

    it('never changes the title on a follow-up prompt', async () => {
        const env = setup({
            comments: {
                c1: userComment(FIRST_PROMPT, 2000),
                a1: assistantComment('Gern, hier ist ein Plan…', 2500),
                c2: userComment('Now write the invitation email in English please', 3000),
            },
        })
        await env.run('c1')
        const titled = env.read(CHAT_PATH).title

        await expect(env.run('c2')).resolves.toEqual({ status: 'ignored', reason: 'settled' })

        expect(env.read(CHAT_PATH).title).toBe(titled)
        expect(env.complete).toHaveBeenCalledTimes(1)
        expect(env.settle).toHaveBeenCalledTimes(1)
    })

    it('ignores a follow-up delivered before the first prompt, then names the topic from the first one', async () => {
        const env = setup({
            comments: { c1: userComment(FIRST_PROMPT, 2000), c2: userComment('Und die Landingpage?', 3000) },
        })

        await expect(env.run('c2')).resolves.toEqual({ status: 'ignored', reason: 'follow_up' })
        expect(env.complete).not.toHaveBeenCalled()
        expect(env.read(CHAT_PATH).title).toBe(ORIGINAL_TITLE)

        await env.run('c1')
        expect(env.complete.mock.calls[0][0].user).toBe(FIRST_PROMPT)
        expect(env.read(CHAT_PATH).title).toBe(`${ORIGINAL_TITLE}: Closed-Beta-Einladungen planen`)
    })

    it('a redelivered event neither appends the subject twice nor charges twice', async () => {
        const env = setup({ comments: { c1: userComment(FIRST_PROMPT, 2000) } })
        await env.run('c1')
        await env.run('c1')
        await env.run('c1')

        expect(env.read(CHAT_PATH).title).toBe(`${ORIGINAL_TITLE}: Closed-Beta-Einladungen planen`)
        expect(env.complete).toHaveBeenCalledTimes(1)
        expect(env.settle).toHaveBeenCalledTimes(1)
    })

    it('concurrent deliveries of the first prompt run the model once', async () => {
        const env = setup({ comments: { c1: userComment(FIRST_PROMPT, 2000) } })

        const results = await Promise.all([env.run('c1'), env.run('c1'), env.run('c1')])

        expect(results.filter(r => r.status === 'done')).toHaveLength(1)
        expect(env.complete).toHaveBeenCalledTimes(1)
        expect(env.settle).toHaveBeenCalledTimes(1)
        expect(env.read(CHAT_PATH).title).toBe(`${ORIGINAL_TITLE}: Closed-Beta-Einladungen planen`)
        // All three got past the pending check and raced for the claim; the losers retried their
        // transaction against the winner's write and found it claimed.
        expect(results.filter(r => r.reason === 'claimed_elsewhere')).toHaveLength(2)
        expect(env.stats.transactionRetries).toBeGreaterThan(0)
    })

    it('does not overwrite a title the user edited while the subject was generated', async () => {
        const env = setup({ comments: { c1: userComment(FIRST_PROMPT, 2000) } })
        env.complete.mockImplementationOnce(async () => {
            env.write(CHAT_PATH, { ...env.read(CHAT_PATH), title: 'Beta launch (manual)' })
            return { text: 'Closed-Beta-Einladungen planen', totalTokens: 150 }
        })

        await expect(env.run('c1')).resolves.toEqual({ status: 'skipped', reason: 'title_changed' })

        expect(env.read(CHAT_PATH).title).toBe('Beta launch (manual)')
        // The completion ran, so it is paid for, like every other best-effort summary.
        expect(env.settle).toHaveBeenCalledTimes(1)
    })

    it('does not rename a topic whose title was edited before the first prompt', async () => {
        const env = setup({ title: 'Mein eigener Titel', comments: { c1: userComment(FIRST_PROMPT, 2000) } })

        await expect(env.run('c1')).resolves.toEqual({ status: 'skipped', reason: 'title_changed' })
        expect(env.read(CHAT_PATH).title).toBe('Mein eigener Titel')
    })

    it('keeps the original title when generation fails, without a charge, and resolves normally', async () => {
        const env = setup({ comments: { c1: userComment(FIRST_PROMPT, 2000) } })
        env.complete.mockRejectedValueOnce(new Error('timeout'))
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})

        await expect(env.run('c1')).resolves.toEqual({ status: 'failed', reason: 'error' })

        expect(env.read(CHAT_PATH).title).toBe(ORIGINAL_TITLE)
        expect(env.read(MARKER_PATH)).toMatchObject({ status: 'failed', reason: 'error', leaseUntil: null })
        expect(env.settle).not.toHaveBeenCalled()
        warn.mockRestore()
    })

    it.each([
        ['an empty answer', ''],
        ['punctuation only', ' "…" '],
    ])('keeps the original title for %s', async (_label, text) => {
        const env = setup({ comments: { c1: userComment(FIRST_PROMPT, 2000) } })
        env.complete.mockResolvedValueOnce({ text, totalTokens: 90 })

        await expect(env.run('c1')).resolves.toEqual({ status: 'skipped', reason: 'empty_subject' })
        expect(env.read(CHAT_PATH).title).toBe(ORIGINAL_TITLE)
    })

    it('keeps the original title without a model call when the balance is not positive', async () => {
        const env = setup({ gold: 0, comments: { c1: userComment(FIRST_PROMPT, 2000) } })

        await expect(env.run('c1')).resolves.toEqual({ status: 'skipped', reason: 'no_gold' })
        expect(env.complete).not.toHaveBeenCalled()
        expect(env.settle).not.toHaveBeenCalled()
        expect(env.read(CHAT_PATH).title).toBe(ORIGINAL_TITLE)
    })

    it('does not bill or rename for a creator who left the project', async () => {
        const env = setup({ projectUserIds: ['teammate'], comments: { c1: userComment(FIRST_PROMPT, 2000) } })

        await expect(env.run('c1')).resolves.toEqual({ status: 'skipped', reason: 'not_member' })
        expect(env.complete).not.toHaveBeenCalled()
        expect(env.settle).not.toHaveBeenCalled()
        expect(env.read(CHAT_PATH).title).toBe(ORIGINAL_TITLE)
    })

    it('leaves existing topics (no marker) untouched', async () => {
        const env = setup({ marker: false, comments: { c1: userComment(FIRST_PROMPT, 2000) } })

        await expect(env.run('c1')).resolves.toEqual({ status: 'ignored', reason: 'not_eligible' })
        expect(env.complete).not.toHaveBeenCalled()
        expect(env.read(CHAT_PATH).title).toBe(ORIGINAL_TITLE)
    })

    it('ignores assistant comments, other members, and other object types', async () => {
        const env = setup({
            comments: {
                a1: assistantComment('Hallo! Wie kann ich helfen?', 1500),
                m1: userComment('Ich bin ein anderes Mitglied', 1600, 'teammate'),
            },
        })

        await expect(env.run('a1')).resolves.toEqual({ status: 'ignored', reason: 'not_user_prompt' })
        await expect(env.run('m1')).resolves.toEqual({ status: 'ignored', reason: 'not_creator' })
        await expect(env.run('m1', { objectType: 'tasks' })).resolves.toEqual({ status: 'ignored' })
        expect(env.complete).not.toHaveBeenCalled()
        expect(env.read(MARKER_PATH).status).toBe('pending')
    })

    it('an assistant greeting before the first prompt does not make the prompt a follow-up', async () => {
        const env = setup({
            comments: { a1: assistantComment('Hallo Karsten!', 1500), c1: userComment(FIRST_PROMPT, 2000) },
        })

        await expect(env.run('c1')).resolves.toMatchObject({ status: 'done' })
    })

    it('takes over a run whose lease expired, and the stale run neither renames nor charges', async () => {
        const env = setup({ comments: { c1: userComment(FIRST_PROMPT, 2000) } })
        let releaseStale
        let clock = 5000
        env.complete.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    releaseStale = () => resolve({ text: 'Veralteter Titel', totalTokens: 100 })
                })
        )
        const stale = env.run('c1', { now: () => clock })
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(env.read(MARKER_PATH)).toMatchObject({ status: 'generating', attempts: 1 })

        clock = 5000 + TOPIC_TITLE_LEASE_MS + 1
        await expect(env.run('c1', { now: () => clock })).resolves.toMatchObject({ status: 'done' })
        releaseStale()

        await expect(stale).resolves.toEqual({ status: 'lost_lease' })
        expect(env.read(CHAT_PATH).title).toBe(`${ORIGINAL_TITLE}: Closed-Beta-Einladungen planen`)
        expect(env.settle).toHaveBeenCalledTimes(1)
    })

    it('a run that is still within its lease is not duplicated', async () => {
        const env = setup({ comments: { c1: userComment(FIRST_PROMPT, 2000) } })
        env.write(MARKER_PATH, { ...env.read(MARKER_PATH), status: 'generating', leaseUntil: 9999, attempts: 1 })

        await expect(env.run('c1')).resolves.toEqual({ status: 'ignored', reason: 'claimed_elsewhere' })
        expect(env.complete).not.toHaveBeenCalled()
    })

    it('gives up after repeated dead runs and keeps the original title', async () => {
        const env = setup({ comments: { c1: userComment(FIRST_PROMPT, 2000) } })
        env.write(MARKER_PATH, { ...env.read(MARKER_PATH), status: 'generating', leaseUntil: 1, attempts: 3 })

        await expect(env.run('c1')).resolves.toEqual({ status: 'ignored', reason: 'claimed_elsewhere' })
        expect(env.read(MARKER_PATH)).toMatchObject({ status: 'failed', reason: 'too_many_attempts' })
        expect(env.read(CHAT_PATH).title).toBe(ORIGINAL_TITLE)
    })

    it('ends a topic whose first prompt has no text left after cleanup without a model call', async () => {
        const env = setup({ comments: { c1: userComment('<b> </b>', 2000) } })

        await expect(env.run('c1')).resolves.toEqual({ status: 'skipped', reason: 'empty_prompt' })
        expect(env.complete).not.toHaveBeenCalled()
        expect(env.read(CHAT_PATH).title).toBe(ORIGINAL_TITLE)
    })
})

describe('sanitizeTopicSubject', () => {
    it.each([
        ['Closed-Beta-Einladungen planen', 'Closed-Beta-Einladungen planen'],
        ['"Closed-Beta-Einladungen planen."', 'Closed-Beta-Einladungen planen'],
        ['Titel: Budget Q1 prüfen', 'Budget Q1 prüfen'],
        ['Subject: **Quarterly budget review**', 'Quarterly budget review'],
        ['„Umzug organisieren“', 'Umzug organisieren'],
        ['- Planificar el lanzamiento', 'Planificar el lanzamiento'],
        ['First line\nsecond line', 'First line'],
        ['Mail an @Karsten schreiben', 'Mail an Karsten schreiben'],
        ['   ', ''],
        [null, ''],
    ])('%j -> %j', (input, expected) => {
        expect(sanitizeTopicSubject(input)).toBe(expected)
    })

    it('cuts an overlong subject at a word boundary', () => {
        const subject = sanitizeTopicSubject(
            'Die Einladungen für die Closed Beta am Freitag mit allen Händlern und Partnern abstimmen'
        )
        expect(subject.length).toBeLessThanOrEqual(61)
        expect(subject.endsWith('…')).toBe(true)
        expect(subject).not.toMatch(/\s…$/)
    })
})
