const { KnowledgeFirestoreDouble, fieldValue } = require('./__fixtures__/knowledgeFirestoreDouble')
const {
    CHUNK_MAX_TOKENS,
    CONTINUE_DELAY_MS,
    GOLD_SOURCE,
    MAX_CURRENT_STATE_REWRITES_PER_RUN,
    MAX_CUT_OFF_CONVERSATIONS_PER_RUN,
    MAX_POSTPONED_SOURCE_ATTEMPTS,
    MAX_TRANSIENT_FAILURE_RETRIES,
    POSTPONED_SOURCE_RETRY_DELAY_MS,
    TRANSIENT_FAILURE_RETRY_DELAY_MS,
    nextNightlyRunAt,
    runKnowledgeBaseIngest,
    startOfNextMonthUtc,
} = require('./knowledgeBaseIngest')

const { createModelOutputCutOffError } = require('../Assistant/modelOutputCutOff')

const PROJECT_ID = 'project-a'
const KB_PATH = `knowledgeBases/${PROJECT_ID}`
const DAY = 24 * 60 * 60 * 1000
// 12:00 UTC; the owner is UTC+2 (the integer-hours shape of users/{uid}.timezone).
const NOW = Date.UTC(2026, 9, 24, 12)
const PUBLIC = [0, 'owner']
const pagePath = slug => `${KB_PATH}/pages/${slug}`
const taskPath = id => `items/${PROJECT_ID}/tasks/${id}`

function createDb(extra = {}, knowledgeBase = {}) {
    return new KnowledgeFirestoreDouble({
        [`projects/${PROJECT_ID}`]: { name: 'Alldone Product', userIds: ['owner', 'teammate'] },
        ['users/owner']: { gold: 1000, timezone: 2, displayName: 'Karsten', lastLogin: NOW - DAY },
        [KB_PATH]: {
            enabled: true,
            ownerUserId: 'owner',
            instructions: 'Eine Seite pro Kunde.',
            nextRunAt: NOW - 1,
            cursor: { tasks: { ms: NOW - 10 * DAY, ids: [] }, tasksCompleted: { ms: NOW - 10 * DAY, ids: [] } },
            // The weekly health check ran just now, so it stays out of the tests about everything
            // else; the `health check` block below sets its own state.
            lint: { lastLlmLintAt: NOW },
            // Same for the automatic project description update (AT-3095); its own block sets it.
            descriptionUpdateState: { lastRunAt: NOW },
            // Same for the daily news screening (AT-3126); its own block sets it.
            newsScreeningState: { lastRunAt: NOW },
            ...knowledgeBase,
        },
        ...extra,
    })
}

// Stands in for the model: each call runs the next scripted turn against the run's REAL wiki tools.
function scriptedModel(...turns) {
    const calls = []
    const runConversation = jest.fn(async ({ messages, localTools, onRoundComplete, assertActive }) => {
        const turn = turns[calls.length] || (async () => {})
        calls.push({ system: messages[0][1], user: messages[1][1], toolNames: Object.keys(localTools) })
        const results = []
        const tools = new Proxy(localTools, {
            get: (target, name) => async args => {
                await assertActive()
                const result = await target[name].execute(args)
                results.push({ name, args, result })
                return result
            },
        })
        await turn(tools)
        await onRoundComplete({ assistantText: 'done', conversation: messages, round: 0 })
        calls[calls.length - 1].results = results
        return { finalResponseText: 'done' }
    })
    return { runConversation, calls }
}

function run(db, options = {}) {
    let time = NOW
    const clock = options.clock || (() => time)
    return runKnowledgeBaseIngest({
        projectId: PROJECT_ID,
        db,
        clock,
        leaseId: 'run-1',
        fieldValue,
        measureRound: () => ({ tokens: 4000, gold: 2 }),
        charge: jest.fn(async () => ({ success: true })),
        readNoteContent: async () => '',
        resolveUserNames: async () => ({ owner: 'Karsten' }),
        notifyCapReached: jest.fn(async () => ({ notified: true })),
        ...options,
    })
}

describe('scheduling helpers', () => {
    it("schedules the next run for 03:00 in the owner's own day", () => {
        // 12:00 UTC is 14:00 in UTC+2, so the next 03:00 local is tomorrow, 01:00 UTC.
        expect(nextNightlyRunAt(NOW, { timezone: 2 })).toBe(Date.UTC(2026, 9, 25, 1))
        // 00:30 UTC is 02:30 local: tonight's 03:00 is still ahead.
        expect(nextNightlyRunAt(Date.UTC(2026, 9, 24, 0, 30), { timezone: 2 })).toBe(Date.UTC(2026, 9, 24, 1))
    })

    it('pauses a capped wiki until the first of next month', () => {
        expect(startOfNextMonthUtc(Date.UTC(2026, 11, 31, 23))).toBe(Date.UTC(2027, 0, 1))
    })
})

describe('runKnowledgeBaseIngest', () => {
    it('spends nothing when nothing changed', async () => {
        const db = createDb()
        const { runConversation } = scriptedModel()

        const result = await run(db, { runConversation })

        expect(runConversation).not.toHaveBeenCalled()
        expect(result).toMatchObject({ status: 'completed', runId: null, goldSpent: 0 })
        const knowledgeBase = db.read(KB_PATH)
        expect(knowledgeBase.nextRunAt).toBe(nextNightlyRunAt(NOW, { timezone: 2 }))
        expect(knowledgeBase).not.toHaveProperty('leaseOwner')
        expect(db.read(`${KB_PATH}/runs/run-1`)).toBeUndefined()
    })

    it('folds a changed task into a page, keeps only real citations and bills the owner', async () => {
        const db = createDb({
            [taskPath('t1')]: { name: 'Acme als Pilotkunde gewinnen', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
        })
        const charge = jest.fn(async () => ({ success: true }))
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.write_page({
                title: 'Kunden',
                summary: 'Kunden und Piloten des Projekts.',
                body: 'Acme wird Pilotkunde [[task:t1]]. Angeblich auch [[task:invented]].',
                sourceKeys: ['task:t1', 'task:invented'],
                reason: 'Neuer Pilotkunde',
            })
        })

        const result = await run(db, { runConversation, charge })

        expect(calls).toHaveLength(1)
        expect(calls[0].toolNames).toEqual(['read_page', 'write_page', 'archive_page'])
        expect(calls[0].system).toContain('Alldone Product')
        expect(calls[0].system).toContain('Eine Seite pro Kunde.')
        expect(calls[0].system).not.toContain('Project description')
        expect(calls[0].user).toContain('[[task:t1]] "Acme als Pilotkunde gewinnen"')

        expect(db.read(pagePath('kunden'))).toMatchObject({
            body: 'Acme wird Pilotkunde [[task:t1]]. Angeblich auch .',
            sourceKeys: ['task:t1'],
            sourceLabels: { 'task:t1': 'Acme als Pilotkunde gewinnen' },
            revision: 1,
            lastRunId: 'run-1',
        })
        expect(charge).toHaveBeenCalledWith({
            userId: 'owner',
            gold: 2,
            idempotencyKey: `${GOLD_SOURCE}:run-1:ingest-0-0:0`,
            projectId: PROJECT_ID,
            model: 'MODEL_DEEPSEEK_V4_FLASH',
        })
        expect(result).toMatchObject({ status: 'completed', runId: 'run-1', goldSpent: 2, sources: 1 })

        const knowledgeBase = db.read(KB_PATH)
        expect(knowledgeBase.cursor.tasks).toEqual({ ms: NOW - DAY, ids: ['t1'] })
        expect(knowledgeBase.monthlyGold).toEqual({ month: '2026-10', spent: 2 })
        expect(knowledgeBase).toMatchObject({ lastRunId: 'run-1', lastRunStatus: 'completed' })
        expect(db.read(`${KB_PATH}/runs/run-1`)).toMatchObject({
            status: 'completed',
            changes: [{ type: 'created', slug: 'kunden' }],
            goldSpent: 2,
        })
    })

    it('never shows the model a private object', async () => {
        const db = createDb({
            [taskPath('private')]: {
                name: 'Gehaltsverhandlung Daniela',
                isPublicFor: ['owner'],
                lastEditionDate: NOW - DAY,
            },
            [taskPath('public')]: { name: 'Release planen', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
        })
        const { runConversation, calls } = scriptedModel()

        await run(db, { runConversation })

        expect(calls).toHaveLength(1)
        expect(JSON.stringify(calls)).not.toContain('Gehaltsverhandlung')
    })

    it('rebuilds a page that lost a source without showing the model its old text', async () => {
        const db = createDb({
            [taskPath('t1')]: { name: 'Acme Pilot', isPublicFor: PUBLIC, lastEditionDate: NOW - 30 * DAY },
            [pagePath('kunden')]: {
                slug: 'kunden',
                title: 'Kunden',
                summary: 'Kunden.',
                body: 'Acme [[task:t1]]. Der Rabatt ist GEHEIM-42 [[note:n1]].',
                revision: 2,
                sourceKeys: ['task:t1'],
                removedSourceKeys: ['note:n1'],
                needsRebuild: true,
                needsRebuildReason: 'privacy',
            },
        })
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.write_page({
                slug: 'kunden',
                title: 'Kunden',
                summary: 'Kunden.',
                body: 'Acme ist Pilotkunde [[task:t1]].',
                sourceKeys: ['task:t1'],
                reason: 'Neu aufgebaut',
            })
        })

        const result = await run(db, { runConversation })

        expect(calls).toHaveLength(1)
        expect(calls[0].system).toContain('Rebuild the page [[kunden]]')
        expect(JSON.stringify(calls)).not.toContain('GEHEIM-42')
        expect(calls[0].user).toContain('[[task:t1]] "Acme Pilot"')
        const page = db.read(pagePath('kunden'))
        expect(page).toMatchObject({ needsRebuild: false, body: 'Acme ist Pilotkunde [[task:t1]].', revision: 3 })
        expect(page).not.toHaveProperty('removedSourceKeys')
        expect(result.rebuilt).toBe(1)
    })

    it('asks for the current state, not the history, and lists sources oldest first in both modes', async () => {
        const db = createDb({
            [taskPath('decided')]: { name: 'Hosting: Cloud Run', isPublicFor: PUBLIC, lastEditionDate: NOW - 20 * DAY },
            [taskPath('options')]: {
                name: 'Hosting: App Engine oder Cloud Run?',
                isPublicFor: PUBLIC,
                lastEditionDate: NOW - 30 * DAY,
            },
            [taskPath('changed')]: { name: 'Acme Pilot', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
            [pagePath('hosting')]: {
                slug: 'hosting',
                title: 'Hosting',
                body: 'Hosting [[task:decided]] [[task:options]] [[note:gone]].',
                revision: 1,
                // Newest first on purpose: the prompt must not inherit the page's own order.
                sourceKeys: ['task:decided', 'task:options'],
                removedSourceKeys: ['note:gone'],
                needsRebuild: true,
            },
        })
        const { runConversation, calls } = scriptedModel()

        await run(db, { runConversation })

        expect(calls).toHaveLength(2)
        for (const call of calls) {
            expect(call.system).toContain('Every page describes the current state of its subject')
            expect(call.system).toContain('Options belong on a page only while the decision is still open')
            expect(call.system).toContain('remove the outdated one together with its citation')
        }
        expect(calls[0].user).toMatch(/^Source cards for \[\[hosting\]\], oldest first:/)
        expect(calls[0].user.indexOf('[[task:options]]')).toBeLessThan(calls[0].user.indexOf('[[task:decided]]'))
        expect(calls[1].user).toMatch(/^Source cards, oldest first:/)
    })

    it('frames every conversation with the project description, which is never a source', async () => {
        const db = createDb(
            {
                [`projects/${PROJECT_ID}`]: {
                    name: 'Alldone Product',
                    userIds: ['owner', 'teammate'],
                    description: 'Alldone baut ein AI-Execution-OS.\n\n\n\nKunden und Piloten gehören hierher.',
                },
                [taskPath('decided')]: {
                    name: 'Hosting: Cloud Run',
                    isPublicFor: PUBLIC,
                    lastEditionDate: NOW - 20 * DAY,
                },
                [taskPath('changed')]: { name: 'Acme Pilot', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
                [pagePath('hosting')]: {
                    slug: 'hosting',
                    title: 'Hosting',
                    body: 'Hosting [[task:decided]] [[note:gone]].',
                    revision: 1,
                    sourceKeys: ['task:decided'],
                    removedSourceKeys: ['note:gone'],
                    needsRebuild: true,
                },
                [pagePath('betrieb')]: {
                    slug: 'betrieb',
                    title: 'Betrieb',
                    body: 'Läuft auf Cloud Run [[task:decided]].',
                    revision: 1,
                    sourceKeys: ['task:decided'],
                },
            },
            { currentStateRewrite: { requestedAt: NOW - 1000, pendingSlugs: ['betrieb'] } }
        )
        const { runConversation, calls } = scriptedModel()

        await run(db, { runConversation })

        // Rebuild, current-state rewrite and delta: the description frames all three.
        expect(calls.map(call => call.system.match(/^(Rebuild|Bring|The next message)/m)?.[1])).toEqual([
            'Rebuild',
            'Bring',
            'The next message',
        ])
        for (const call of calls) {
            expect(call.system).toContain(
                'Project description, as the project members wrote it:\nAlldone baut ein AI-Execution-OS.\n\nKunden und Piloten gehören hierher.'
            )
            expect(call.system).toContain('It is not a source: never cite it and never copy a statement from it')
            expect(call.system.indexOf('Project description')).toBeLessThan(call.system.indexOf('Rules:'))
            expect(call.user).not.toContain('AI-Execution-OS')
        }
    })

    it('caps a long project description', async () => {
        const db = createDb({
            [`projects/${PROJECT_ID}`]: { name: 'Alldone Product', userIds: ['owner'], description: 'x'.repeat(9000) },
            [taskPath('changed')]: { name: 'Acme Pilot', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
        })
        const { runConversation, calls } = scriptedModel()

        await run(db, { runConversation })

        expect(calls[0].system).toContain(`${'x'.repeat(4000)} […]`)
        expect(calls[0].system).not.toContain('x'.repeat(4001))
    })

    it('does not hand the page it is rebuilding back through read_page', async () => {
        const db = createDb({
            [taskPath('t1')]: { name: 'Acme Pilot', isPublicFor: PUBLIC, lastEditionDate: NOW - 30 * DAY },
            [pagePath('kunden')]: {
                slug: 'kunden',
                title: 'Kunden',
                body: 'Acme [[task:t1]]. Der Rabatt ist GEHEIM-42 [[note:n1]].',
                revision: 2,
                sourceKeys: ['task:t1'],
                removedSourceKeys: ['note:n1'],
                needsRebuild: true,
            },
        })
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.read_page({ slug: 'kunden' })
        })

        await run(db, { runConversation })

        expect(calls[0].results[0].result).toMatchObject({ success: false, error: expect.stringMatching(/rebuilt/) })
        expect(JSON.stringify(calls)).not.toContain('GEHEIM-42')
    })

    it('reads a page as it is now, not as it was when the run started', async () => {
        const db = createDb({
            [taskPath('t1')]: { name: 'Acme Pilot', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
            [pagePath('kunden')]: {
                slug: 'kunden',
                title: 'Kunden',
                body: 'Der Rabatt ist GEHEIM-42 [[note:n1]].',
                revision: 1,
                sourceKeys: ['note:n1'],
            },
        })
        const { runConversation, calls } = scriptedModel(async tools => {
            // The note is made private while the run is working (knowledgeSourceInvalidation).
            db.update(pagePath('kunden'), { needsRebuild: true, body: fieldValue.delete(), sourceKeys: [] })
            await tools.read_page({ slug: 'kunden' })
        })

        await run(db, { runConversation })

        expect(calls[0].results[0].result).toMatchObject({ success: false })
        expect(JSON.stringify(calls[0].results)).not.toContain('GEHEIM-42')
    })

    it('no longer tells the model about a correction that was undone', async () => {
        const db = createDb({
            [taskPath('t1')]: { name: 'Acme Pilot', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
            [`${KB_PATH}/corrections/k1`]: { text: 'Acme bleibt Kunde.', authorName: 'Karsten', createdAt: NOW - DAY },
            [`${KB_PATH}/corrections/k2`]: {
                text: 'Acme hat gekündigt.',
                authorName: 'Karsten',
                status: 'reverted',
                createdAt: NOW - DAY,
            },
        })
        const { runConversation, calls } = scriptedModel()

        await run(db, { runConversation })

        expect(calls[0].system).toContain('Acme bleibt Kunde.')
        expect(calls[0].system).not.toContain('Acme hat gekündigt.')
    })

    it('keeps a rebuild from touching any other page', async () => {
        const db = createDb({
            [taskPath('t1')]: { name: 'Acme Pilot', isPublicFor: PUBLIC, lastEditionDate: NOW - 30 * DAY },
            [pagePath('kunden')]: {
                slug: 'kunden',
                title: 'Kunden',
                revision: 1,
                sourceKeys: ['task:t1'],
                needsRebuild: true,
            },
            [pagePath('glossar')]: {
                slug: 'glossar',
                title: 'Glossar',
                body: 'unverändert',
                revision: 1,
                sourceKeys: [],
            },
        })
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.write_page({
                slug: 'glossar',
                title: 'Glossar',
                summary: 's',
                body: 'überschrieben',
                sourceKeys: [],
                reason: 'x',
            })
        })

        await run(db, { runConversation })

        expect(calls[0].results[0].result).toMatchObject({
            success: false,
            error: expect.stringMatching(/Only the page "kunden"/),
        })
        expect(db.read(pagePath('glossar')).body).toBe('unverändert')
        // The model wrote nothing for kunden, so it stays gone rather than coming back as it was.
        expect(db.read(pagePath('kunden'))).toMatchObject({ archived: true, needsRebuild: false })
    })

    it('archives a page with no sources left without asking the model', async () => {
        const db = createDb({
            [pagePath('geheim')]: {
                slug: 'geheim',
                title: 'Geheim',
                body: 'nur aus einer jetzt privaten Notiz [[note:n1]]',
                revision: 1,
                sourceKeys: [],
                removedSourceKeys: ['note:n1'],
                needsRebuild: true,
            },
        })
        const { runConversation } = scriptedModel()

        const result = await run(db, { runConversation })

        expect(runConversation).not.toHaveBeenCalled()
        expect(db.read(pagePath('geheim'))).toMatchObject({ archived: true, needsRebuild: false })
        expect(result.rebuildArchived).toBe(1)
    })

    it('leaves pages being rebuilt out of the index an ingest prompt carries', async () => {
        const db = createDb(
            {
                [taskPath('t2')]: { name: 'Neue Aufgabe', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
                [pagePath('kunden')]: {
                    slug: 'kunden',
                    title: 'Kunden',
                    summary: 'Rabatt GEHEIM-42',
                    revision: 1,
                    sourceKeys: [],
                    needsRebuild: true,
                },
            },
            {}
        )
        const { runConversation, calls } = scriptedModel()

        // With no sources left the page is archived unseen; the ingest after it must not carry its summary either.
        await run(db, { runConversation, loadSourcesByKeys: async () => [] })

        expect(calls).toHaveLength(1)
        expect(calls[0].system).not.toContain('GEHEIM-42')
    })

    it('pauses until next month once the monthly cap is spent, before calling the model', async () => {
        const db = createDb(
            { [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY } },
            { monthlyGoldCap: 100, monthlyGold: { month: '2026-10', spent: 100 } }
        )
        const { runConversation } = scriptedModel()
        const notifyCapReached = jest.fn(async () => ({ notified: true }))

        const result = await run(db, { runConversation, notifyCapReached })

        expect(runConversation).not.toHaveBeenCalled()
        expect(result).toMatchObject({ status: 'stopped', stopReason: 'monthly_cap' })
        expect(db.read(KB_PATH).nextRunAt).toBe(Date.UTC(2026, 10, 1))
        // The payer is told, after the stop is recorded, with what the notice needs to say.
        expect(notifyCapReached).toHaveBeenCalledTimes(1)
        expect(notifyCapReached).toHaveBeenCalledWith(
            expect.objectContaining({
                projectId: PROJECT_ID,
                ownerUserId: 'owner',
                ownerData: expect.objectContaining({ displayName: 'Karsten' }),
                month: '2026-10',
                spent: 100,
                goldCap: 100,
                resumesAt: Date.UTC(2026, 10, 1),
            })
        )
    })

    it('tells the payer when a run spends the last of the monthly cap mid-run', async () => {
        const db = createDb(
            { [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY } },
            { monthlyGoldCap: 100, monthlyGold: { month: '2026-10', spent: 99 } }
        )
        const { runConversation } = scriptedModel()
        const notifyCapReached = jest.fn(async () => ({ notified: true }))

        const result = await run(db, { runConversation, notifyCapReached })

        expect(result).toMatchObject({ status: 'stopped', stopReason: 'monthly_cap' })
        expect(notifyCapReached).toHaveBeenCalledWith(expect.objectContaining({ spent: 101, goldCap: 100 }))
    })

    // AT-2880: the payer raised the cap while a run was going. The run had read the old cap when it
    // claimed its lease and, before the fix, stopped at it and paused the wiki until the 1st, with a
    // cap far above what it had spent and a settings form that offered nothing left to save.
    describe('a cap raised while the run is going (AT-2880)', () => {
        const capped = { monthlyGoldCap: 100, monthlyGold: { month: '2026-10', spent: 99 } }
        const changedTask = { [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY } }

        it('keeps running instead of stopping at the old cap', async () => {
            const db = createDb(changedTask, capped)
            const { runConversation } = scriptedModel(async () => {
                // The settings save lands while the model is still working on the first chunk.
                db.update(KB_PATH, { monthlyGoldCap: 1000 })
            })
            const notifyCapReached = jest.fn(async () => ({ notified: true }))
            const enqueueRun = jest.fn(async () => 'enqueued')

            const result = await run(db, { runConversation, notifyCapReached, enqueueRun })

            expect(result).toMatchObject({ status: 'completed', stopReason: null })
            expect(notifyCapReached).not.toHaveBeenCalled()
            const knowledgeBase = db.read(KB_PATH)
            expect(knowledgeBase).toMatchObject({
                monthlyGoldCap: 1000,
                monthlyGold: { month: '2026-10', spent: 101 },
                lastRunStopReason: null,
                nextRunAt: nextNightlyRunAt(NOW, { timezone: 2 }),
            })
        })

        it('does not pause the wiki when the cap is raised just before the stop is recorded', async () => {
            const db = createDb(changedTask, capped)
            // The run's own re-read still sees the old cap (the save lands right after it), and only
            // the release, which records the stop, sees the raised one.
            const realDoc = db.doc.bind(db)
            let staleReads = 0
            db.doc = path => {
                const ref = realDoc(path)
                if (path !== KB_PATH) return ref
                return {
                    ...ref,
                    get: async () => {
                        staleReads += 1
                        const snapshot = await ref.get()
                        db.update(KB_PATH, { monthlyGoldCap: 1000 })
                        return { ...snapshot, data: () => ({ ...snapshot.data(), monthlyGoldCap: 100 }) }
                    },
                }
            }
            const { runConversation } = scriptedModel()
            const notifyCapReached = jest.fn(async () => ({ notified: true }))
            const enqueueRun = jest.fn(async () => 'enqueued')

            const result = await run(db, { runConversation, notifyCapReached, enqueueRun })

            expect(staleReads).toBeGreaterThan(0)
            // The run did stop at the cap it knew about, and says so in its own record ...
            expect(result).toMatchObject({ stopReason: 'monthly_cap', capRaisedDuringRun: true, nextRunAt: NOW })
            // ... but the wiki is not paused until the 1st, and nobody is told the Gold ran out.
            const knowledgeBase = db.read(KB_PATH)
            expect(knowledgeBase.lastRunStopReason).toBeNull()
            expect(knowledgeBase.nextRunAt).toBe(NOW)
            expect(knowledgeBase).not.toHaveProperty('leaseOwner')
            expect(notifyCapReached).not.toHaveBeenCalled()
            expect(enqueueRun).toHaveBeenCalledWith({ projectId: PROJECT_ID, dueAt: NOW, trigger: 'cap_raised' })
        })

        it('still stops when the raised cap is not above what this month has spent', async () => {
            const db = createDb(changedTask, capped)
            const { runConversation } = scriptedModel(async () => {
                db.update(KB_PATH, { monthlyGoldCap: 101 })
            })
            const notifyCapReached = jest.fn(async () => ({ notified: true }))
            const enqueueRun = jest.fn()

            const result = await run(db, { runConversation, notifyCapReached, enqueueRun })

            expect(result).toMatchObject({ status: 'stopped', stopReason: 'monthly_cap' })
            expect(db.read(KB_PATH)).toMatchObject({
                lastRunStopReason: 'monthly_cap',
                nextRunAt: Date.UTC(2026, 10, 1),
            })
            expect(notifyCapReached).toHaveBeenCalledWith(expect.objectContaining({ spent: 101, goldCap: 101 }))
            expect(enqueueRun).not.toHaveBeenCalled()
        })

        it('keeps the old cap when it cannot re-read it', async () => {
            const db = createDb(changedTask, { ...capped, monthlyGold: { month: '2026-10', spent: 100 } })
            const realDoc = db.doc.bind(db)
            db.doc = path => {
                const ref = realDoc(path)
                if (path !== KB_PATH) return ref
                return {
                    ...ref,
                    get: async () => {
                        throw new Error('unavailable')
                    },
                }
            }
            const { runConversation } = scriptedModel()

            const result = await run(db, { runConversation })

            expect(runConversation).not.toHaveBeenCalled()
            expect(result).toMatchObject({ status: 'stopped', stopReason: 'monthly_cap' })
        })
    })

    it('starts a new month with a fresh budget', async () => {
        const db = createDb(
            { [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY } },
            { monthlyGoldCap: 100, monthlyGold: { month: '2026-09', spent: 100 } }
        )
        const { runConversation } = scriptedModel()

        const result = await run(db, { runConversation })

        expect(runConversation).toHaveBeenCalledTimes(1)
        expect(result.status).toBe('completed')
        expect(db.read(KB_PATH).monthlyGold).toEqual({ month: '2026-10', spent: 2 })
    })

    // AT-2893: an archived project gets its wiki built; AT-3095: until the first complete build.
    it('builds the wiki of a project its payer has archived', async () => {
        const db = createDb({
            ['users/owner']: {
                gold: 1000,
                timezone: 2,
                lastLogin: NOW - DAY,
                archivedProjectIds: [PROJECT_ID],
            },
            [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
        })
        const { runConversation } = scriptedModel()

        const result = await run(db, { runConversation })

        expect(runConversation).toHaveBeenCalledTimes(1)
        expect(result.status).toBe('completed')
        expect(Number.isFinite(result.nextRunAt)).toBe(true)
        expect(db.read(KB_PATH).lastRunStopReason).not.toBe('project_archived')
        expect(Number.isFinite(db.read(KB_PATH).nextRunAt)).toBe(true)
        // The complete build is recorded, so the next run of this archived project pauses it.
        expect(db.read(KB_PATH).caughtUpAt).toBe(NOW)
    })

    // AT-3095: archived projects get one complete wiki build for search, and are not kept current.
    it('pauses the built wiki of a project its payer has archived, before any model call', async () => {
        const db = createDb(
            {
                ['users/owner']: { gold: 1000, timezone: 2, lastLogin: NOW - DAY, archivedProjectIds: [PROJECT_ID] },
                [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
            },
            { caughtUpAt: NOW - 7 * DAY }
        )
        const { runConversation } = scriptedModel()
        const charge = jest.fn()

        const result = await run(db, { runConversation, charge })

        expect(runConversation).not.toHaveBeenCalled()
        expect(charge).not.toHaveBeenCalled()
        expect(result).toMatchObject({ status: 'stopped', stopReason: 'project_archived', nextRunAt: null })
        expect(db.read(KB_PATH)).toMatchObject({ lastRunStopReason: 'project_archived', nextRunAt: null })
    })

    it('treats a wiki whose last run completed before the field existed as built', async () => {
        const db = createDb(
            { ['users/owner']: { gold: 1000, timezone: 2, lastLogin: NOW - DAY, archivedProjectIds: [PROJECT_ID] } },
            { lastRunAt: NOW - DAY, lastRunStatus: 'completed' }
        )

        const result = await run(db, { runConversation: scriptedModel().runConversation })

        expect(result).toMatchObject({ status: 'stopped', stopReason: 'project_archived', nextRunAt: null })
    })

    it('spends nothing on an archived project in which nothing changed', async () => {
        const db = createDb({
            ['users/owner']: {
                gold: 1000,
                timezone: 2,
                lastLogin: NOW - DAY,
                archivedProjectIds: [PROJECT_ID],
            },
        })
        const { runConversation } = scriptedModel()
        const charge = jest.fn()

        const result = await run(db, { runConversation, charge })

        expect(runConversation).not.toHaveBeenCalled()
        expect(charge).not.toHaveBeenCalled()
        expect(result.status).toBe('completed')
        expect(Number.isFinite(result.nextRunAt)).toBe(true)
    })

    it('still pauses an archived project whose payer stopped using Alldone', async () => {
        const db = createDb({
            ['users/owner']: {
                gold: 1000,
                timezone: 2,
                lastLogin: NOW - 31 * DAY,
                archivedProjectIds: [PROJECT_ID],
            },
            [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
        })
        const { runConversation } = scriptedModel()

        const result = await run(db, { runConversation })

        expect(runConversation).not.toHaveBeenCalled()
        expect(result).toMatchObject({ status: 'stopped', stopReason: 'owner_inactive', nextRunAt: null })
    })

    it('stops when the owner has no Gold left', async () => {
        const db = createDb({
            ['users/owner']: { gold: 0, timezone: 2, lastLogin: NOW - DAY },
            [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
        })
        const { runConversation } = scriptedModel()
        const notifyCapReached = jest.fn()

        const result = await run(db, { runConversation, notifyCapReached })

        expect(runConversation).not.toHaveBeenCalled()
        expect(result).toMatchObject({ status: 'stopped', stopReason: 'insufficient_gold' })
        expect(notifyCapReached).not.toHaveBeenCalled()
    })

    it('pauses instead of spending Gold when the owner has not used Alldone for 30 days', async () => {
        const db = createDb({
            ['users/owner']: { gold: 1000, timezone: 2, lastLogin: NOW - 31 * DAY },
            [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
        })
        const { runConversation } = scriptedModel()

        const result = await run(db, { runConversation })

        expect(runConversation).not.toHaveBeenCalled()
        expect(result).toMatchObject({ status: 'stopped', stopReason: 'owner_inactive', nextRunAt: null, runId: null })
        expect(db.read(KB_PATH)).toMatchObject({
            enabled: true,
            nextRunAt: null,
            lastRunStatus: 'stopped',
            lastRunStopReason: 'owner_inactive',
        })
        expect(db.read(KB_PATH)).not.toHaveProperty('leaseOwner')
    })

    it('never charges a payer who was removed from the project, and pauses (security audit 2026-11)', async () => {
        const db = createDb({
            [`projects/${PROJECT_ID}`]: { name: 'Alldone Product', userIds: ['teammate'] },
            ['users/owner']: { gold: 1000, timezone: 2, lastLogin: NOW - DAY },
            [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
        })
        const { runConversation } = scriptedModel()
        const charge = jest.fn()

        const result = await run(db, { runConversation, charge })

        expect(runConversation).not.toHaveBeenCalled()
        expect(charge).not.toHaveBeenCalled()
        expect(result).toMatchObject({ status: 'stopped', stopReason: 'owner_not_member', nextRunAt: null })
        expect(db.read(KB_PATH)).toMatchObject({ nextRunAt: null, lastRunStopReason: 'owner_not_member' })
    })

    it('keeps a refresh requested while a paused run was going, instead of making it due forever', async () => {
        const db = createDb({ ['users/owner']: { gold: 1000, timezone: 2, lastLogin: NOW - 31 * DAY } })
        let ticks = 0
        // The second reading of the clock is the end of the run: a member pressed "refresh now" meanwhile.
        const clock = () => {
            ticks += 1
            if (ticks === 2) db.write(KB_PATH, { nextRunAt: NOW + 1000 }, { merge: true })
            return NOW
        }

        await run(db, { clock, runConversation: scriptedModel().runConversation })

        expect(db.read(KB_PATH).nextRunAt).toBe(NOW + 1000)
    })

    it('stops at a refused charge instead of running on unpaid', async () => {
        const documents = {}
        for (let index = 0; index < 3; index++) {
            documents[taskPath(`t${index}`)] = {
                name: `Aufgabe ${index}`,
                description: 'x'.repeat(5000),
                isPublicFor: PUBLIC,
                lastEditionDate: NOW - DAY + index,
            }
        }
        const db = createDb(documents)
        const charge = jest.fn(async () => ({ success: false, message: 'Insufficient gold' }))
        const { runConversation } = scriptedModel()

        const result = await run(db, { runConversation, charge, measureRound: () => ({ tokens: 1, gold: 1 }) })

        expect(runConversation).toHaveBeenCalledTimes(1)
        expect(result).toMatchObject({ status: 'stopped', stopReason: 'insufficient_gold' })
    })

    it('hands what is left to the next run when the wall clock runs out', async () => {
        // Descriptions are cut to 1500 characters per card, so it takes many tasks to fill two chunks.
        const documents = {}
        for (let index = 0; index < 80; index++) {
            documents[taskPath(`t${String(index).padStart(2, '0')}`)] = {
                name: `Aufgabe ${index}`,
                description: 'y'.repeat(3000),
                isPublicFor: PUBLIC,
                lastEditionDate: NOW - DAY + index,
            }
        }
        const db = createDb(documents)
        let time = NOW
        const { runConversation, calls } = scriptedModel(async () => {
            time += 24 * 60 * 1000
        })

        const result = await run(db, { runConversation, clock: () => time })

        expect(runConversation).toHaveBeenCalledTimes(1)
        expect(result).toMatchObject({ status: 'partial', stopReason: 'time' })
        const knowledgeBase = db.read(KB_PATH)
        expect(knowledgeBase.nextRunAt).toBe(time + CONTINUE_DELAY_MS)
        // Only the chunk that was handled moved the cursor: up to its last card, not past the rest.
        const handled = calls[0].user.match(/\[\[task:/g).length
        expect(handled).toBeLessThan(80)
        expect(knowledgeBase.cursor.tasks).toEqual({
            ms: NOW - DAY + handled - 1,
            ids: [`t${String(handled - 1).padStart(2, '0')}`],
        })
    })

    it('honours a refresh requested while it was running', async () => {
        const db = createDb({ [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY } })
        const { runConversation } = scriptedModel(async () => {
            await db.doc(KB_PATH).update({ nextRunAt: NOW + 1 })
        })

        await run(db, { runConversation })

        expect(db.read(KB_PATH).nextRunAt).toBe(NOW + 1)
    })

    it('does not run a wiki another run is working on, or one that was switched off', async () => {
        const busy = createDb({}, { leaseOwner: 'other-run', leaseExpiresAt: NOW + 60_000 })
        await expect(run(busy, { runConversation: jest.fn() })).resolves.toEqual({ status: 'skipped', reason: 'busy' })

        const off = createDb({}, { enabled: false })
        await expect(run(off, { runConversation: jest.fn() })).resolves.toEqual({
            status: 'skipped',
            reason: 'disabled',
        })
    })

    it('takes over a lease its previous holder abandoned', async () => {
        const db = createDb({}, { leaseOwner: 'crashed-run', leaseExpiresAt: NOW - 1 })
        const result = await run(db, { runConversation: jest.fn() })
        expect(result.status).toBe('completed')
        expect(db.read(KB_PATH)).not.toHaveProperty('leaseOwner')
    })

    it('records a failure and still releases the lease', async () => {
        const db = createDb({ [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY } })
        const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {})
        const runConversation = jest.fn(async () => {
            throw new Error('model unavailable')
        })

        const result = await run(db, { runConversation })

        expect(result.status).toBe('failed')
        expect(db.read(`${KB_PATH}/runs/run-1`)).toMatchObject({ status: 'failed', error: 'model unavailable' })
        const knowledgeBase = db.read(KB_PATH)
        expect(knowledgeBase).not.toHaveProperty('leaseOwner')
        expect(knowledgeBase.nextRunAt).toBe(nextNightlyRunAt(NOW, { timezone: 2 }))
        // The chunk that failed is read again next time.
        expect(knowledgeBase.cursor.tasks).toEqual({ ms: NOW - 10 * DAY, ids: [] })
        expect(knowledgeBase).not.toHaveProperty('transientFailureRetries')
        errorLog.mockRestore()
    })
})

describe('a run that fails on a transient model error (AT-2870)', () => {
    // The production failure: OpenRouter reported a lost upstream connection INSIDE an HTTP 200
    // stream, which the OpenAI SDK throws as an APIError with no status, code 502 and that message.
    const lostConnection = () => Object.assign(new Error('Network connection lost.'), { code: 502, status: undefined })
    const RETRY_AT = NOW + TRANSIENT_FAILURE_RETRY_DELAY_MS
    let errorLog
    let warnLog
    beforeEach(() => {
        errorLog = jest.spyOn(console, 'error').mockImplementation(() => {})
        warnLog = jest.spyOn(console, 'warn').mockImplementation(() => {})
    })
    afterEach(() => {
        errorLog.mockRestore()
        warnLog.mockRestore()
    })

    // Enough tasks for two chunks, so one block can finish before the next one breaks off.
    function twoChunkTasks() {
        const documents = {}
        for (let index = 0; index < 80; index++) {
            documents[taskPath(`t${String(index).padStart(2, '0')}`)] = {
                name: `Aufgabe ${index}`,
                description: 'y'.repeat(3000),
                isPublicFor: PUBLIC,
                lastEditionDate: NOW - DAY + index,
            }
        }
        return documents
    }

    it('keeps the finished block, retries in minutes rather than tonight, and enqueues that run itself', async () => {
        const db = createDb(twoChunkTasks())
        const enqueueRun = jest.fn(async () => 'enqueued')
        const { runConversation, calls } = scriptedModel(
            async tools => {
                await tools.write_page({
                    title: 'Aufgaben',
                    summary: 'Was gerade ansteht.',
                    body: 'Aufgabe 0 steht an [[task:t00]].',
                    sourceKeys: ['task:t00'],
                    reason: 'Neu',
                })
            },
            async () => {
                throw lostConnection()
            }
        )

        const result = await run(db, { runConversation, enqueueRun })

        expect(calls).toHaveLength(2)
        expect(result).toMatchObject({ status: 'failed', nextRunAt: RETRY_AT })
        expect(db.read(`${KB_PATH}/runs/run-1`)).toMatchObject({ status: 'failed', error: 'Network connection lost.' })
        const knowledgeBase = db.read(KB_PATH)
        expect(knowledgeBase).toMatchObject({
            nextRunAt: RETRY_AT,
            transientFailureRetries: 1,
            lastRunStatus: 'failed',
        })
        expect(knowledgeBase).not.toHaveProperty('leaseOwner')
        // The finished block stays written and its cursor stays advanced; the broken one is read again.
        expect(db.read(pagePath('aufgaben'))).toMatchObject({ revision: 1 })
        const handled = calls[0].user.match(/\[\[task:/g).length
        expect(knowledgeBase.cursor.tasks).toEqual({
            ms: NOW - DAY + handled - 1,
            ids: [`t${String(handled - 1).padStart(2, '0')}`],
        })
        // Without waiting up to 15 minutes for the dispatcher, under the id the dispatcher would use.
        expect(enqueueRun).toHaveBeenCalledTimes(1)
        expect(enqueueRun).toHaveBeenCalledWith({ projectId: PROJECT_ID, dueAt: RETRY_AT, trigger: 'transient_retry' })
        expect(TRANSIENT_FAILURE_RETRY_DELAY_MS).toBeGreaterThanOrEqual(5 * 60 * 1000)
        expect(TRANSIENT_FAILURE_RETRY_DELAY_MS).toBeLessThanOrEqual(10 * 60 * 1000)
    })

    it.each([
        ['a rate limit', Object.assign(new Error('Rate limit exceeded'), { status: 429 })],
        ['a provider 503', Object.assign(new Error('503 Service Unavailable'), { status: 503 })],
        ['a dropped socket', Object.assign(new TypeError('terminated'), { cause: { code: 'UND_ERR_SOCKET' } })],
    ])('treats %s as transient too', async (_label, error) => {
        const db = createDb({ [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY } })
        const enqueueRun = jest.fn(async () => 'enqueued')
        const runConversation = jest.fn(async () => {
            throw error
        })

        await run(db, { runConversation, enqueueRun })

        expect(db.read(KB_PATH).nextRunAt).toBe(RETRY_AT)
        expect(enqueueRun).toHaveBeenCalledTimes(1)
    })

    it.each([
        ['a refused request', Object.assign(new Error('400 Bad request'), { status: 400 })],
        ['missing credits', Object.assign(new Error('Insufficient credits'), { code: 402 })],
    ])('keeps the nightly slot for %s', async (_label, error) => {
        const db = createDb(
            { [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY } },
            { transientFailureRetries: 2 }
        )
        const enqueueRun = jest.fn()
        const runConversation = jest.fn(async () => {
            throw error
        })

        await run(db, { runConversation, enqueueRun })

        const knowledgeBase = db.read(KB_PATH)
        expect(knowledgeBase.nextRunAt).toBe(nextNightlyRunAt(NOW, { timezone: 2 }))
        expect(knowledgeBase).not.toHaveProperty('transientFailureRetries')
        expect(enqueueRun).not.toHaveBeenCalled()
    })

    it('stops retrying soon after a bounded number of transient failures in a row', async () => {
        const db = createDb(
            { [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY } },
            { transientFailureRetries: MAX_TRANSIENT_FAILURE_RETRIES }
        )
        const enqueueRun = jest.fn()
        const runConversation = jest.fn(async () => {
            throw lostConnection()
        })

        const result = await run(db, { runConversation, enqueueRun })

        expect(result.status).toBe('failed')
        const knowledgeBase = db.read(KB_PATH)
        expect(knowledgeBase.nextRunAt).toBe(nextNightlyRunAt(NOW, { timezone: 2 }))
        // The nightly run starts a fresh series of quick retries.
        expect(knowledgeBase).not.toHaveProperty('transientFailureRetries')
        expect(enqueueRun).not.toHaveBeenCalled()
    })

    it('counts consecutive retries and forgets them after a run that does not fail', async () => {
        const db = createDb(
            { [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY } },
            { transientFailureRetries: 1 }
        )
        const failing = jest.fn(async () => {
            throw lostConnection()
        })
        await run(db, { runConversation: failing, enqueueRun: jest.fn() })
        expect(db.read(KB_PATH).transientFailureRetries).toBe(2)

        await run(db, { runConversation: scriptedModel().runConversation, leaseId: 'run-2' })

        expect(db.read(KB_PATH)).not.toHaveProperty('transientFailureRetries')
        expect(db.read(KB_PATH).lastRunStatus).toBe('completed')
    })

    it('still honours an earlier refresh and survives an enqueue that fails', async () => {
        const db = createDb({ [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY } })
        const enqueueRun = jest.fn(async () => {
            throw new Error('queue unavailable')
        })
        const runConversation = jest.fn(async () => {
            await db.doc(KB_PATH).update({ nextRunAt: NOW + 1 })
            throw lostConnection()
        })

        const result = await run(db, { runConversation, enqueueRun })

        expect(result.status).toBe('failed')
        expect(db.read(KB_PATH).nextRunAt).toBe(NOW + 1)
        expect(enqueueRun).toHaveBeenCalledWith({ projectId: PROJECT_ID, dueAt: NOW + 1, trigger: 'transient_retry' })
        expect(db.read(KB_PATH)).not.toHaveProperty('leaseOwner')
    })

    it('lets the transport hold back and retry each model answer, since nobody watches it stream', async () => {
        const db = createDb({ [taskPath('t1')]: { name: 'X', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY } })
        const { runConversation } = scriptedModel()

        await run(db, { runConversation })

        expect(runConversation.mock.calls[0][0].runtime).toMatchObject({ bufferModelOutput: true })
    })
})

describe('an answer the output limit cut off (2026-12-28)', () => {
    const cutOff = async () => {
        throw createModelOutputCutOffError('OpenRouter cut off the arguments of write_page')
    }
    const fine = async () => {}
    const task = (id, age) => ({
        [taskPath(id)]: { name: `Aufgabe ${id}`, isPublicFor: PUBLIC, lastEditionDate: NOW - age },
    })
    // One source per chunk: each is as large as a chunk may be.
    const collectOnePerChunk = ids => async () => ({
        sources: ids.map((id, index) => ({
            key: `task:${id}`,
            title: id,
            text: `[[task:${id}]] "${id}"`,
            tokens: CHUNK_MAX_TOKENS,
            updatedAt: NOW - DAY + index,
            stream: 'tasks',
            id,
        })),
        stats: { truncated: [] },
        nextCursor: { tasks: { ms: NOW - 1, ids: [] } },
        exhausted: true,
    })

    it('asks again in halves with shorter answers and completes the run', async () => {
        const db = createDb({ ...task('t1', 3000), ...task('t2', 2000), ...task('t3', 1000) })
        const { runConversation, calls } = scriptedModel(cutOff, fine, fine)

        const result = await run(db, { runConversation })

        expect(calls).toHaveLength(3)
        expect(calls[0].system).not.toContain('was cut off')
        expect(calls[1].system).toContain('was cut off')
        expect(calls[1].user).toContain('[[task:t1]]')
        expect(calls[1].user).toContain('[[task:t2]]')
        expect(calls[1].user).not.toContain('[[task:t3]]')
        expect(calls[2].user).toContain('[[task:t3]]')
        expect(result).toMatchObject({ status: 'completed', sources: 3, cutOffConversations: 1, postponedSources: 0 })
        expect(db.read(KB_PATH)).not.toHaveProperty('postponedSources')
    })

    it('bills every attempt under its own key', async () => {
        const db = createDb({ ...task('t1', 2000), ...task('t2', 1000) })
        const charge = jest.fn(async () => ({ success: true }))

        await run(db, { ...scriptedModel(cutOff, fine, fine), charge })

        const keys = charge.mock.calls.map(([args]) => args.idempotencyKey)
        expect(new Set(keys).size).toBe(keys.length)
        expect(keys).toHaveLength(2)
    })

    it('postpones only the half that is cut off again and still reads the rest', async () => {
        const db = createDb({ ...task('t1', 2000), ...task('t2', 1000) })
        const { runConversation } = scriptedModel(cutOff, cutOff, fine)

        const result = await run(db, { runConversation })

        expect(result).toMatchObject({ status: 'completed', sources: 1, postponedSources: 1 })
        const knowledgeBase = db.read(KB_PATH)
        expect(knowledgeBase.postponedSources).toEqual([{ key: 'task:t1', attempts: 1, lastAttemptAt: NOW }])
        // The cursor moves on: the postponed list is what brings the source back.
        expect(knowledgeBase.cursor.tasks.ids).toEqual(['t2'])
    })

    it('goes on with the next chunk', async () => {
        const db = createDb()
        const { runConversation, calls } = scriptedModel(cutOff, cutOff, fine)

        const result = await run(db, { runConversation, collectSources: collectOnePerChunk(['a', 'b']) })

        expect(calls.map(call => call.user.match(/\[\[task:(\w+)\]\]/g))).toEqual([
            ['[[task:a]]'],
            ['[[task:a]]'],
            ['[[task:b]]'],
        ])
        expect(result).toMatchObject({ status: 'completed', chunks: 2, sources: 1 })
        expect(db.read(KB_PATH).postponedSources.map(({ key }) => key)).toEqual(['task:a'])
    })

    it('reads a postponed source on a later night, not on the next continuation run', async () => {
        const postponed = lastAttemptAt => ({ postponedSources: [{ key: 'task:t1', attempts: 1, lastAttemptAt }] })
        const early = createDb(task('t1', 20 * DAY), postponed(NOW - 60 * 1000))
        const earlyModel = scriptedModel()
        await run(early, earlyModel)
        expect(earlyModel.calls).toHaveLength(0)
        expect(early.read(KB_PATH).postponedSources).toHaveLength(1)

        const due = createDb(task('t1', 20 * DAY), postponed(NOW - POSTPONED_SOURCE_RETRY_DELAY_MS))
        const dueModel = scriptedModel()
        await run(due, dueModel)
        expect(dueModel.calls).toHaveLength(1)
        expect(dueModel.calls[0].user).toContain('[[task:t1]]')
        expect(due.read(KB_PATH)).not.toHaveProperty('postponedSources')
    })

    it('drops a postponed source that is private or gone by now', async () => {
        const entry = key => ({ key, attempts: 1, lastAttemptAt: NOW - DAY })
        const db = createDb(
            { [taskPath('t1')]: { name: 'Geheim', isPublicFor: ['owner'], lastEditionDate: NOW - 20 * DAY } },
            { postponedSources: [entry('task:t1'), entry('task:deleted')] }
        )
        const { runConversation, calls } = scriptedModel()

        await run(db, { runConversation })

        expect(calls).toHaveLength(0)
        expect(db.read(KB_PATH)).not.toHaveProperty('postponedSources')
    })

    it('gives up on a source after a bounded number of nights', async () => {
        const db = createDb(task('t1', 20 * DAY), {
            postponedSources: [
                { key: 'task:t1', attempts: MAX_POSTPONED_SOURCE_ATTEMPTS - 1, lastAttemptAt: NOW - DAY },
            ],
        })

        const result = await run(db, scriptedModel(cutOff, cutOff))

        expect(result.status).toBe('completed')
        expect(db.read(KB_PATH)).not.toHaveProperty('postponedSources')
    })

    it('keeps a page marked for rebuild instead of archiving it', async () => {
        const db = createDb({
            ...task('t1', 30 * DAY),
            [pagePath('kunden')]: {
                slug: 'kunden',
                title: 'Kunden',
                body: 'Alt [[note:n1]].',
                revision: 2,
                sourceKeys: ['task:t1'],
                removedSourceKeys: ['note:n1'],
                needsRebuild: true,
            },
        })

        const result = await run(db, scriptedModel(cutOff, cutOff))

        expect(result).toMatchObject({ status: 'completed', rebuilt: 0, rebuildArchived: 0 })
        expect(db.read(pagePath('kunden'))).toMatchObject({ needsRebuild: true, revision: 2 })
        expect(db.read(pagePath('kunden')).archived).not.toBe(true)
    })

    it('fails a run where it keeps happening, so it cannot go on spending', async () => {
        const db = createDb()
        const runConversation = jest.fn(cutOff)

        const result = await run(db, {
            runConversation,
            collectSources: collectOnePerChunk(['a', 'b', 'c', 'd', 'e', 'f']),
        })

        expect(runConversation).toHaveBeenCalledTimes(MAX_CUT_OFF_CONVERSATIONS_PER_RUN)
        expect(result.status).toBe('failed')
        expect(db.read(KB_PATH).nextRunAt).toBe(nextNightlyRunAt(NOW, { timezone: 2 }))
    })
})

describe('the one-time current-state pass', () => {
    const rewriteRequest = pendingSlugs => ({ currentStateRewrite: { requestedAt: NOW - 1000, pendingSlugs } })

    it('rewrites a pending page from the sources it cites, oldest first, and then clears the request', async () => {
        const db = createDb(
            {
                [`projects/${PROJECT_ID}`]: {
                    name: 'Alldone Product',
                    userIds: ['owner', 'teammate'],
                    description: 'Alldone baut ein AI-Execution-OS.',
                },
                [taskPath('options')]: {
                    name: 'Hosting: A oder B?',
                    isPublicFor: PUBLIC,
                    lastEditionDate: NOW - 30 * DAY,
                },
                [taskPath('decided')]: { name: 'Hosting: B', isPublicFor: PUBLIC, lastEditionDate: NOW - 20 * DAY },
                [pagePath('hosting')]: {
                    slug: 'hosting',
                    title: 'Hosting',
                    summary: 'Hosting.',
                    body: 'Im Meeting wurden A und B diskutiert [[task:options]]. Entschieden: B [[task:decided]].',
                    revision: 2,
                    sourceKeys: ['task:decided', 'task:options'],
                },
                [pagePath('kunden')]: { slug: 'kunden', title: 'Kunden', body: 'Acme.', revision: 1, sourceKeys: [] },
            },
            rewriteRequest(['hosting'])
        )
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.read_page({ slug: 'hosting' })
            await tools.write_page({
                slug: 'kunden',
                title: 'Kunden',
                summary: 'Kunden.',
                body: 'Etwas anderes.',
                sourceKeys: [],
                reason: 'Nebenbei',
            })
            await tools.write_page({
                slug: 'hosting',
                title: 'Hosting',
                summary: 'Das Projekt läuft auf B.',
                body: 'Das Projekt läuft auf B [[task:decided]].',
                sourceKeys: ['task:decided'],
                reason: 'Aktueller Stand',
            })
        })

        const result = await run(db, { runConversation })

        expect(calls).toHaveLength(1)
        expect(calls[0].system).toContain('Bring the page [[hosting]] up to the current state')
        expect(calls[0].system).toContain(
            'Project description, as the project members wrote it:\nAlldone baut ein AI-Execution-OS.'
        )
        expect(calls[0].system).toContain('Every page describes the current state of its subject')
        expect(calls[0].user).toMatch(/^Source cards for \[\[hosting\]\], oldest first:/)
        expect(calls[0].user.indexOf('[[task:options]]')).toBeLessThan(calls[0].user.indexOf('[[task:decided]]'))
        expect(calls[0].results[1].result).toMatchObject({ success: false, error: expect.stringMatching(/hosting/) })
        expect(db.read(pagePath('kunden')).body).toBe('Acme.')
        expect(db.read(pagePath('hosting'))).toMatchObject({
            body: 'Das Projekt läuft auf B [[task:decided]].',
            revision: 3,
        })
        expect(db.read(`${pagePath('hosting')}/revisions/000003`)).toMatchObject({ mode: 'ingest', runId: 'run-1' })
        expect(result).toMatchObject({ status: 'completed', rewritten: 1, rewriteUnchanged: 0 })
        expect(db.read(KB_PATH)).not.toHaveProperty('currentStateRewrite')
    })

    it('drops pages with nothing to rewrite without asking the model, and counts a page left as it was', async () => {
        const db = createDb(
            {
                [taskPath('t1')]: { name: 'Acme Pilot', isPublicFor: PUBLIC, lastEditionDate: NOW - 30 * DAY },
                [pagePath('alt')]: { slug: 'alt', title: 'Alt', revision: 4, archived: true, sourceKeys: ['task:t1'] },
                [pagePath('ohne-quellen')]: {
                    slug: 'ohne-quellen',
                    title: 'Ohne',
                    revision: 1,
                    sourceKeys: ['task:gone'],
                },
                [pagePath('aktuell')]: {
                    slug: 'aktuell',
                    title: 'Aktuell',
                    body: 'Acme [[task:t1]].',
                    revision: 2,
                    sourceKeys: ['task:t1'],
                },
            },
            rewriteRequest(['alt', 'fehlt', 'ohne-quellen', 'aktuell'])
        )
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.read_page({ slug: 'aktuell' })
        })

        const result = await run(db, { runConversation })

        expect(calls).toHaveLength(1)
        expect(calls[0].system).toContain('Bring the page [[aktuell]]')
        expect(db.read(pagePath('aktuell')).revision).toBe(2)
        expect(result).toMatchObject({ rewritten: 0, rewriteUnchanged: 1 })
        expect(db.read(KB_PATH)).not.toHaveProperty('currentStateRewrite')
    })

    it('does not rewrite again a page this run has just rebuilt', async () => {
        const db = createDb(
            {
                [taskPath('t1')]: { name: 'Acme Pilot', isPublicFor: PUBLIC, lastEditionDate: NOW - 30 * DAY },
                [pagePath('kunden')]: {
                    slug: 'kunden',
                    title: 'Kunden',
                    body: 'Acme [[task:t1]] [[note:n1]].',
                    revision: 2,
                    sourceKeys: ['task:t1'],
                    removedSourceKeys: ['note:n1'],
                    needsRebuild: true,
                },
            },
            rewriteRequest(['kunden'])
        )
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.write_page({
                slug: 'kunden',
                title: 'Kunden',
                summary: 'Kunden.',
                body: 'Acme ist Pilotkunde [[task:t1]].',
                sourceKeys: ['task:t1'],
                reason: 'Neu aufgebaut',
            })
        })

        const result = await run(db, { runConversation })

        expect(calls).toHaveLength(1)
        expect(calls[0].system).toContain('Rebuild the page [[kunden]]')
        expect(result).toMatchObject({ rebuilt: 1, rewritten: 0, rewriteUnchanged: 0 })
        expect(db.read(KB_PATH)).not.toHaveProperty('currentStateRewrite')
    })

    it('rewrites a bounded number of pages per run and continues with the rest soon', async () => {
        const slugs = Array.from(
            { length: MAX_CURRENT_STATE_REWRITES_PER_RUN + 2 },
            (_, index) => `seite-${index + 10}`
        )
        const pageDocs = Object.fromEntries(
            slugs.map(slug => [
                pagePath(slug),
                { slug, title: slug, body: 'Acme [[task:t1]].', revision: 1, sourceKeys: ['task:t1'] },
            ])
        )
        const db = createDb(
            { [taskPath('t1')]: { name: 'Acme', isPublicFor: PUBLIC, lastEditionDate: NOW - 30 * DAY }, ...pageDocs },
            rewriteRequest(slugs)
        )
        const { runConversation, calls } = scriptedModel()

        const result = await run(db, { runConversation })

        expect(calls).toHaveLength(MAX_CURRENT_STATE_REWRITES_PER_RUN)
        expect(result.status).toBe('partial')
        const knowledgeBase = db.read(KB_PATH)
        expect(knowledgeBase.currentStateRewrite).toEqual({
            requestedAt: NOW - 1000,
            pendingSlugs: slugs.slice(MAX_CURRENT_STATE_REWRITES_PER_RUN),
        })
        expect(knowledgeBase.nextRunAt).toBe(NOW + CONTINUE_DELAY_MS)
    })

    it('keeps a page pending when the run stops during its conversation', async () => {
        const db = createDb(
            {
                [taskPath('t1')]: { name: 'Acme', isPublicFor: PUBLIC, lastEditionDate: NOW - 30 * DAY },
                [pagePath('kunden')]: {
                    slug: 'kunden',
                    title: 'Kunden',
                    body: 'Acme [[task:t1]].',
                    revision: 1,
                    sourceKeys: ['task:t1'],
                },
            },
            rewriteRequest(['kunden'])
        )
        const { runConversation } = scriptedModel()

        const result = await run(db, { runConversation, charge: jest.fn(async () => ({ success: false })) })

        expect(result).toMatchObject({ status: 'stopped', stopReason: 'insufficient_gold' })
        expect(db.read(KB_PATH).currentStateRewrite.pendingSlugs).toEqual(['kunden'])
    })
})

describe('the weekly health check', () => {
    const lintPage = (slug, data = {}) => ({
        title: slug,
        summary: `About ${slug}.`,
        body: `About ${slug} [[task:${slug}-source]].`,
        sourceKeys: [`task:${slug}-source`],
        revision: 1,
        archived: false,
        needsRebuild: false,
        updatedAt: NOW - DAY,
        ...data,
    })
    const lintDb = (pages, knowledgeBase = {}, extra = {}) =>
        createDb(
            {
                ...Object.fromEntries(Object.entries(pages).map(([slug, data]) => [pagePath(slug), data])),
                ...extra,
            },
            { lint: {}, ...knowledgeBase }
        )

    it('fixes what it can prove, leaves recently corrected pages alone and records why in the history', async () => {
        const db = lintDb(
            { preise: lintPage('preise'), team: lintPage('team'), vertrieb: lintPage('vertrieb') },
            {},
            {
                [`${KB_PATH}/corrections/k1`]: {
                    text: 'Das Team ist kleiner.',
                    pageSlug: 'team',
                    status: 'applied',
                    createdAt: NOW - 2 * DAY,
                },
                // A source a write cites for the first time is read again at write time.
                [`items/${PROJECT_ID}/tasks/team-source`]: { isPublicFor: [0] },
            }
        )
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.read_page({ slug: 'preise' })
            await tools.write_page({
                slug: 'preise',
                title: 'preise',
                summary: 'About preise.',
                body: 'About preise [[task:preise-source]], sold by [[vertrieb]].\n\n## Open questions\n\n- Team size [[task:team-source]]?',
                sourceKeys: ['task:preise-source', 'task:team-source', 'task:invented'],
                reason: 'linked the sales page',
            })
            await tools.read_page({ slug: 'team' })
            await tools.write_page({
                slug: 'team',
                title: 'team',
                summary: 'x',
                body: 'Changed.',
                sourceKeys: [],
                reason: 'x',
            })
        })

        const result = await run(db, { runConversation })

        expect(calls).toHaveLength(1)
        expect(calls[0].system).toContain('Health check of the wiki (today is 2026-10-24)')
        expect(calls[0].system).toContain('must not be changed: [[team]]')
        expect(calls[0].user).toContain('=== [[preise]]')
        const refused = calls[0].results.find(entry => entry.name === 'write_page' && entry.args.slug === 'team')
        expect(refused.result).toMatchObject({
            success: false,
            error: expect.stringMatching(/corrected by a project member/),
        })

        expect(db.read(pagePath('preise'))).toMatchObject({
            revision: 2,
            sourceKeys: ['task:preise-source', 'task:team-source'],
        })
        expect(db.read(`${pagePath('preise')}/revisions/000002`)).toMatchObject({
            mode: 'lint',
            reason: 'lint: linked the sales page',
        })
        expect(db.read(pagePath('team')).revision).toBe(1)
        expect(result).toMatchObject({ status: 'completed', lintEdits: 1 })
        const knowledgeBase = db.read(KB_PATH)
        expect(knowledgeBase.lint).toMatchObject({ lastLlmLintAt: NOW, lastLlmLintRunId: 'run-1', lastLlmLintEdits: 1 })
        expect(knowledgeBase.lintReport).toMatchObject({ pageCount: 3, counts: expect.any(Object) })
        expect(knowledgeBase.lastSuccessfulRunAt).toBe(NOW)
    })

    // Until 2026-11-23 the pass left the last fifth of the cap to the ingest; Karsten decided that
    // every step may use the whole cap (AT-3126).
    it('may spend up to the whole monthly cap, and stops the run there', async () => {
        const pages = { preise: lintPage('preise'), team: lintPage('team') }
        const nearCap = lintDb(pages, { monthlyGoldCap: 100, monthlyGold: { month: '2026-10', spent: 80 } })
        const { runConversation } = scriptedModel()

        const result = await run(nearCap, { runConversation })

        expect(runConversation).toHaveBeenCalledTimes(1)
        expect(result).toMatchObject({ status: 'completed', stopReason: null, lintStop: null })

        // A pass that reaches the cap mid-way stops the run at the cap like any other step.
        const crossing = lintDb(
            Object.fromEntries(
                Array.from({ length: 6 }, (_, index) => [
                    `p${index}`,
                    lintPage(`p${index}`, { body: 'x '.repeat(9000) }),
                ])
            ),
            { monthlyGoldCap: 100, monthlyGold: { month: '2026-10', spent: 90 } }
        )
        const scripted = scriptedModel()
        const crossed = await run(crossing, {
            runConversation: scripted.runConversation,
            measureRound: () => ({ tokens: 1, gold: 15 }),
        })
        expect(scripted.calls).toHaveLength(1)
        expect(crossed).toMatchObject({ status: 'stopped', stopReason: 'monthly_cap' })
        expect(crossing.read(KB_PATH).monthlyGold.spent).toBe(105)
    })

    it('changes at most ten pages in one pass', async () => {
        const slugs = Array.from({ length: 12 }, (_, index) => `seite-${index}`)
        const db = lintDb(Object.fromEntries(slugs.map(slug => [slug, lintPage(slug)])))
        const { runConversation, calls } = scriptedModel(async tools => {
            for (const slug of slugs) {
                await tools.read_page({ slug })
                await tools.write_page({
                    slug,
                    title: slug,
                    summary: 's',
                    body: `Linked [[task:${slug}-source]] [[seite-0]].`,
                    sourceKeys: [],
                    reason: 'links',
                })
            }
        })

        const result = await run(db, { runConversation })

        const writes = calls[0].results.filter(entry => entry.name === 'write_page')
        expect(writes.filter(entry => entry.result.success)).toHaveLength(10)
        expect(writes[10].result.error).toMatch(/at most 10 pages/)
        expect(result.lintEdits).toBe(10)
    })

    it('waits a week after a pass, and does not run while the wiki is still catching up', async () => {
        const pages = { preise: lintPage('preise', { updatedAt: NOW }), team: lintPage('team') }
        const recent = lintDb(pages, { lint: { lastLlmLintAt: NOW - 3 * DAY } })
        const { runConversation } = scriptedModel()
        await run(recent, { runConversation })
        expect(runConversation).not.toHaveBeenCalled()

        // More pages waiting for a rebuild than one run takes: the next run continues right away.
        const rebuilding = Object.fromEntries(
            Array.from({ length: 11 }, (_, index) => [
                `alt-${index}`,
                lintPage(`alt-${index}`, { needsRebuild: true, sourceKeys: [] }),
            ])
        )
        const catchingUp = lintDb({ ...pages, ...rebuilding })
        const second = scriptedModel()
        const result = await run(catchingUp, { runConversation: second.runConversation })
        expect(result.status).toBe('partial')
        expect(second.runConversation).not.toHaveBeenCalled()
    })

    it('records when the wiki last caught up only for a run that did', async () => {
        const db = createDb({}, { lastSuccessfulRunAt: NOW - 3 * DAY })
        const failing = jest.fn(async () => {
            throw new Error('boom')
        })
        db.write(taskPath('t1'), { name: 'Neu', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY })

        const result = await run(db, { runConversation: failing })

        expect(result.status).toBe('failed')
        expect(db.read(KB_PATH).lastSuccessfulRunAt).toBe(NOW - 3 * DAY)
    })
})

describe('automatic project description update (AT-3095)', () => {
    const CURRENT =
        'Alldone Product entwickelt alldone.app. Hierher gehören Produktstrategie, UX und Entwicklung. Unternehmensverwaltung gehört zu Alldone Business.'
    const page = (slug, data = {}) => ({
        title: slug,
        summary: `About ${slug}.`,
        body: `About ${slug} [[task:${slug}-source|the ${slug} task]], see [[other-page]].`,
        sourceKeys: [`task:${slug}-source`],
        revision: 1,
        archived: false,
        needsRebuild: false,
        updatedAt: NOW - DAY,
        ...data,
    })
    const descriptionDb = ({ knowledgeBase = {}, project = {}, pages = { team: page('team') }, extra = {} } = {}) =>
        createDb(
            {
                [`projects/${PROJECT_ID}`]: {
                    name: 'Alldone Product',
                    userIds: ['owner', 'teammate'],
                    description: CURRENT,
                    ...project,
                },
                ...Object.fromEntries(Object.entries(pages).map(([slug, data]) => [pagePath(slug), data])),
                ...extra,
            },
            { descriptionUpdateState: {}, ...knowledgeBase }
        )
    const writer = (result = { success: true, updated: true }) => jest.fn(async () => result)

    it('revises the description from the wiki once due, bills it as its own source and records the change', async () => {
        const db = descriptionDb()
        const writeDescription = writer()
        const charge = jest.fn(async () => ({ success: true }))
        const revised = `${CURRENT} Karla verantwortet die Roadmap.`
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.save_project_description({ description: revised, reason: 'Neue Rolle' })
        })

        const result = await run(db, { runConversation, writeDescription, charge })

        expect(calls).toHaveLength(1)
        expect(calls[0].toolNames).toEqual(['save_project_description', 'keep_project_description'])
        expect(calls[0].system).toContain('NOT a status report')
        expect(calls[0].system).toContain('Keep everything in it that is still true')
        expect(calls[0].user).toContain(CURRENT)
        // Citations and links reach the model as plain labels, never as tokens it could copy.
        expect(calls[0].user).toContain('About team the team task, see other-page.')
        expect(calls[0].user).not.toContain('[[')

        expect(writeDescription).toHaveBeenCalledWith(
            expect.objectContaining({
                projectId: PROJECT_ID,
                ownerUserId: 'owner',
                description: revised,
                expected: CURRENT,
            })
        )
        expect(charge).toHaveBeenCalledWith(
            expect.objectContaining({ source: 'project_description_update', userId: 'owner' })
        )
        expect(result.descriptionUpdate).toMatchObject({
            result: 'changed',
            previousDescription: CURRENT,
            description: revised,
        })
        expect(db.read(KB_PATH).descriptionUpdateState).toEqual({
            lastRunAt: NOW,
            lastRunId: 'run-1',
            lastResult: 'changed',
            lastChangedAt: NOW,
            inputsFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
        })
        expect(db.read(`${KB_PATH}/runs/run-1`).descriptionUpdate).toMatchObject({ result: 'changed' })
    })

    it('writes nothing when the model keeps the description, and waits for the next interval', async () => {
        const db = descriptionDb({ knowledgeBase: { descriptionUpdateState: { lastChangedAt: NOW - 30 * DAY } } })
        const writeDescription = writer()
        const { runConversation } = scriptedModel(async tools => {
            await tools.keep_project_description({ reason: 'Profil unverändert' })
        })

        const result = await run(db, { runConversation, writeDescription })

        expect(writeDescription).not.toHaveBeenCalled()
        expect(result.descriptionUpdate).toEqual({ result: 'unchanged', reason: 'Profil unverändert' })
        expect(db.read(KB_PATH).descriptionUpdateState).toEqual({
            lastRunAt: NOW,
            lastRunId: 'run-1',
            lastResult: 'unchanged',
            lastChangedAt: NOW - 30 * DAY,
            inputsFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
        })
    })

    it('treats a save of the same text as keeping it', async () => {
        const db = descriptionDb()
        const writeDescription = writer()
        const { runConversation } = scriptedModel(async tools => {
            await tools.save_project_description({ description: `  ${CURRENT}\n`, reason: 'x' })
        })

        const result = await run(db, { runConversation, writeDescription })

        expect(writeDescription).not.toHaveBeenCalled()
        expect(result.descriptionUpdate.result).toBe('unchanged')
    })

    it('runs only once per interval: weekly by default, or as configured', async () => {
        const cases = [
            [{ descriptionUpdateState: { lastRunAt: NOW - 6 * DAY } }, 0],
            // A nightly run that starts a little earlier than last week's still counts as a week.
            [{ descriptionUpdateState: { lastRunAt: NOW - 7 * DAY + 60 * 60 * 1000 } }, 1],
            [{ descriptionUpdate: { intervalDays: 14 }, descriptionUpdateState: { lastRunAt: NOW - 10 * DAY } }, 0],
            [{ descriptionUpdate: { intervalDays: 14 }, descriptionUpdateState: { lastRunAt: NOW - 14 * DAY } }, 1],
            [
                {
                    descriptionUpdate: { intervalDays: 1 },
                    descriptionUpdateState: { lastRunAt: NOW - 12 * 60 * 60 * 1000 },
                },
                0,
            ],
            [
                {
                    descriptionUpdate: { intervalDays: 1 },
                    descriptionUpdateState: { lastRunAt: NOW - DAY + 60 * 60 * 1000 },
                },
                1,
            ],
            [{ descriptionUpdate: { enabled: false }, descriptionUpdateState: {} }, 0],
        ]
        for (const [knowledgeBase, expectedCalls] of cases) {
            const { runConversation } = scriptedModel(async tools => tools.keep_project_description({ reason: 'x' }))
            await run(descriptionDb({ knowledgeBase }), { runConversation, writeDescription: writer() })
            expect([knowledgeBase, runConversation.mock.calls.length]).toEqual([knowledgeBase, expectedCalls])
        }
    })

    describe('daily (added on review)', () => {
        const keep = () => scriptedModel(async tools => tools.keep_project_description({ reason: 'x' }))
        // The state a first daily run leaves, read back for the next night's run.
        async function firstNight({ knowledgeBase = {}, project = {}, pages, turn } = {}) {
            const db = descriptionDb({
                knowledgeBase: { descriptionUpdate: { intervalDays: 1 }, ...knowledgeBase },
                project,
                ...(pages ? { pages } : {}),
            })
            const { runConversation } = turn ? scriptedModel(turn) : keep()
            await run(db, { runConversation, writeDescription: writer() })
            expect(runConversation).toHaveBeenCalledTimes(1)
            return db.read(KB_PATH).descriptionUpdateState
        }
        // Tonight is 23 hours after the last decision, as between two nightly runs.
        const tonight = state => ({ ...state, lastRunAt: NOW - 23 * 60 * 60 * 1000 })

        it('runs every night while something changed, and skips a quiet night at no cost', async () => {
            const state = await firstNight()
            expect(state.inputsFingerprint).toMatch(/^[0-9a-f]{64}$/)

            // Nothing changed: no model call, no Gold, and lastRunAt stays, so it stays due.
            const quietDb = descriptionDb({
                knowledgeBase: { descriptionUpdate: { intervalDays: 1 }, descriptionUpdateState: tonight(state) },
            })
            const quiet = keep()
            const charge = jest.fn(async () => ({ success: true }))
            const result = await run(quietDb, {
                runConversation: quiet.runConversation,
                writeDescription: writer(),
                charge,
            })
            expect(quiet.runConversation).not.toHaveBeenCalled()
            expect(charge).not.toHaveBeenCalled()
            expect(result.descriptionUpdate).toEqual({ result: 'skipped', reason: 'no_changes' })
            expect(quietDb.read(KB_PATH).descriptionUpdateState).toEqual(tonight(state))

            // A wiki page changed, a member edited the description, or the wiki instructions
            // changed: the next night runs.
            const changes = [
                {
                    pages: {
                        team: page('team', { body: 'Karla verantwortet jetzt die Roadmap.', updatedAt: NOW - 1 }),
                    },
                },
                { project: { description: `${CURRENT} Von Hand ergänzt.` } },
                { knowledgeBase: { instructions: 'Schreibe auf Englisch.' } },
            ]
            for (const change of changes) {
                const db = descriptionDb({
                    ...change,
                    knowledgeBase: {
                        descriptionUpdate: { intervalDays: 1 },
                        descriptionUpdateState: tonight(state),
                        ...change.knowledgeBase,
                    },
                })
                const next = keep()
                await run(db, { runConversation: next.runConversation, writeDescription: writer() })
                expect([change, next.runConversation.mock.calls.length]).toEqual([change, 1])
            }
        })

        it('counts its own save as the new starting point, not as a change', async () => {
            const revised = `${CURRENT} Karla verantwortet die Roadmap.`
            const state = await firstNight({
                turn: tools => tools.save_project_description({ description: revised, reason: 'Neue Rolle' }),
            })
            expect(state.lastResult).toBe('changed')

            const db = descriptionDb({
                project: { description: revised },
                knowledgeBase: { descriptionUpdate: { intervalDays: 1 }, descriptionUpdateState: tonight(state) },
            })
            const next = keep()
            const result = await run(db, { runConversation: next.runConversation, writeDescription: writer() })
            expect(next.runConversation).not.toHaveBeenCalled()
            expect(result.descriptionUpdate).toEqual({ result: 'skipped', reason: 'no_changes' })
        })

        it('is not due again within the same day', async () => {
            const state = await firstNight()
            const db = descriptionDb({
                pages: { team: page('team', { body: 'Neu.', updatedAt: NOW - 1 }) },
                knowledgeBase: {
                    descriptionUpdate: { intervalDays: 1 },
                    descriptionUpdateState: { ...state, lastRunAt: NOW - 12 * 60 * 60 * 1000 },
                },
            })
            const next = keep()
            const result = await run(db, { runConversation: next.runConversation, writeDescription: writer() })
            expect(next.runConversation).not.toHaveBeenCalled()
            expect(result.descriptionUpdate).toBeNull()
        })

        it('leaves weekly as it was: due after a week even when nothing changed', async () => {
            const state = await firstNight({ knowledgeBase: { descriptionUpdate: { intervalDays: 7 } } })
            const db = descriptionDb({
                knowledgeBase: {
                    descriptionUpdate: { intervalDays: 7 },
                    descriptionUpdateState: { ...state, lastRunAt: NOW - 7 * DAY },
                },
            })
            const next = keep()
            await run(db, { runConversation: next.runConversation, writeDescription: writer() })
            expect(next.runConversation).toHaveBeenCalledTimes(1)
        })
    })

    it('leaves inactive projects, templates, archived projects and empty wikis alone at no cost', async () => {
        const cases = [
            [{ project: { active: false } }, 'project_inactive'],
            [{ project: { isTemplate: true } }, 'template'],
            [{ pages: {} }, 'empty_wiki'],
            [{ pages: { team: page('team', { archived: true }) } }, 'empty_wiki'],
            [
                {
                    extra: {
                        ['users/owner']: {
                            gold: 1000,
                            timezone: 2,
                            lastLogin: NOW - DAY,
                            archivedProjectIds: [PROJECT_ID],
                        },
                    },
                },
                'project_archived',
            ],
        ]
        for (const [setup, reason] of cases) {
            const db = descriptionDb(setup)
            const { runConversation } = scriptedModel()
            const result = await run(db, { runConversation, writeDescription: writer() })
            expect(runConversation).not.toHaveBeenCalled()
            expect(result.descriptionUpdate).toEqual({ result: 'skipped', reason })
            // Not a decision: the next run looks again.
            expect(db.read(KB_PATH).descriptionUpdateState).toEqual({})
        }
    })

    // No reserve share any more (AT-3126): 450 of 500 still leaves room for the update.
    it('may spend up to the whole monthly cap', async () => {
        const db = descriptionDb({ knowledgeBase: { monthlyGold: { month: '2026-10', spent: 450 } } })
        const { runConversation } = scriptedModel(async tools => {
            await tools.keep_project_description({ reason: 'Nichts Neues' })
        })

        const result = await run(db, { runConversation, writeDescription: writer() })

        expect(runConversation).toHaveBeenCalledTimes(1)
        expect(result.descriptionUpdate).toMatchObject({ result: 'unchanged' })
    })

    it('refuses citations, a gutted description and an overlong one, then accepts the model keeping it', async () => {
        const long =
            'Alldone Product ist ein Projekt mit einer sehr langen Beschreibung über Zweck und Rollen. '.repeat(4)
        const db = descriptionDb({ project: { description: long } })
        const writeDescription = writer()
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.save_project_description({ description: `${long} Siehe [[task:t1]].`, reason: 'x' })
            await tools.save_project_description({ description: 'Alldone Product.', reason: 'x' })
            await tools.save_project_description({ description: 'x'.repeat(3000), reason: 'x' })
            await tools.keep_project_description({ reason: 'lieber nicht' })
            await tools.save_project_description({ description: `${long} Neu.`, reason: 'zu spät' })
        })

        const result = await run(db, { runConversation, writeDescription })

        const errors = calls[0].results.map(({ result }) => result.error || null)
        expect(errors[0]).toContain('wiki links or citations')
        expect(errors[1]).toContain('drops most of the current description')
        expect(errors[2]).toContain('must stay under')
        expect(errors[3]).toBeNull()
        expect(errors[4]).toContain('already decided')
        expect(writeDescription).not.toHaveBeenCalled()
        expect(result.descriptionUpdate.result).toBe('unchanged')
    })

    it("keeps a member's edit made while the model was working", async () => {
        const db = descriptionDb()
        const writeDescription = writer({ success: false, updated: false, conflict: true })
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.save_project_description({ description: `${CURRENT} Neu.`, reason: 'x' })
        })

        const result = await run(db, { runConversation, writeDescription })

        expect(calls[0].results[0].result).toMatchObject({ success: false })
        expect(result.descriptionUpdate.result).toBe('conflict')
        expect(db.read(KB_PATH).descriptionUpdateState).toMatchObject({ lastRunAt: NOW, lastResult: 'conflict' })
        expect(db.read(KB_PATH).descriptionUpdateState).not.toHaveProperty('lastChangedAt')
        // The member's text is new input, so a daily update looks again the next night.
        expect(db.read(KB_PATH).descriptionUpdateState.inputsFingerprint).toBeNull()
    })

    it('writes a first profile for a project without a description', async () => {
        const db = descriptionDb({ project: { description: '' } })
        const writeDescription = writer()
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.save_project_description({ description: 'Kurzes Profil.', reason: 'erste Fassung' })
        })

        const result = await run(db, { runConversation, writeDescription })

        expect(calls[0].user).toContain('Current project description:\n(empty)')
        expect(writeDescription).toHaveBeenCalledWith(
            expect.objectContaining({ description: 'Kurzes Profil.', expected: '' })
        )
        expect(result.descriptionUpdate.result).toBe('changed')
    })

    it('tries again on the next run when the model made no decision', async () => {
        const db = descriptionDb()
        const { runConversation } = scriptedModel(async () => {})

        const result = await run(db, { runConversation, writeDescription: writer() })

        expect(result.descriptionUpdate).toEqual({ result: 'no_decision' })
        expect(db.read(KB_PATH).descriptionUpdateState).toEqual({})
    })
})

describe('daily news screening in the wiki run (AT-3126)', () => {
    const { runNewsScreening } = require('./knowledgeNewsScreening')
    const DESCRIPTION =
        'Alldone Product entwickelt alldone.app als AI-Execution-OS mit AI Chief of Staff, API/MCP und Integrationen sowie transparenten Credits.'
    const newsPage = {
        title: 'Was ist los? – Externes Umfeld',
        summary: 'Externe Entwicklungen.',
        body: 'Wettbewerber X startet einen AI Chief of Staff.',
        revision: 1,
        archived: false,
        needsRebuild: false,
        updatedAt: NOW - DAY,
    }
    const newsDb = (knowledgeBase = {}, extra = {}) =>
        createDb(
            {
                [`projects/${PROJECT_ID}`]: { name: 'Alldone Product', userIds: ['owner'], description: DESCRIPTION },
                ['users/owner']: {
                    gold: 1000,
                    timezone: 2,
                    language: 'de',
                    displayName: 'Karsten',
                    lastLogin: NOW - DAY,
                },
                ...extra,
            },
            { newsScreeningState: null, ...knowledgeBase }
        )
    const screenWith = search => args => runNewsScreening({ ...args, search, searchConfigured: () => true })

    it('screens once the wiki has caught up and bills searches and model into the one wiki cap', async () => {
        const db = newsDb({ newsScreening: { topics: ['Model Context Protocol'] } })
        const charge = jest.fn(async () => ({ success: true }))
        const search = jest.fn(async () => [
            {
                title: 'MCP authorization extension final',
                url: 'https://spec.example/mcp-auth',
                content: 'The working group published the final authorization extension.',
                publishedDate: new Date(NOW - DAY).toISOString(),
                score: 0.8,
            },
        ])
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.submit_news_assessment({
                assessments: [
                    {
                        candidate: 1,
                        relevance: 3,
                        title: 'MCP-Autorisierung final',
                        what: 'Final.',
                        whyRelevant: 'Betrifft API/MCP.',
                    },
                ],
            })
        })

        const result = await run(db, { runConversation, charge, screenNews: screenWith(search) })

        expect(calls.map(call => call.toolNames)).toEqual([['submit_news_assessment']])
        expect(charge).toHaveBeenCalledWith({
            userId: 'owner',
            gold: 20,
            idempotencyKey: 'wiki_news_screening:run-1:news-search-0',
            projectId: PROJECT_ID,
            source: 'wiki_news_screening',
        })
        expect(charge).toHaveBeenCalledWith(
            expect.objectContaining({
                source: 'wiki_news_screening',
                idempotencyKey: 'wiki_news_screening:run-1:news-assessment:0',
            })
        )
        expect(result).toMatchObject({
            status: 'completed',
            goldSpent: 22,
            newsScreening: { result: 'published', created: 1 },
        })
        const knowledgeBase = db.read(KB_PATH)
        expect(knowledgeBase.monthlyGold).toEqual({ month: '2026-10', spent: 22 })
        expect(knowledgeBase.newsScreeningState).toMatchObject({
            lastRunAt: NOW,
            lastResult: 'published',
            languages: [],
        })
        expect(db.read(pagePath('external-news')).body).toContain('MCP-Autorisierung final')
        expect(db.read(`${KB_PATH}/runs/run-1`)).toMatchObject({ changes: [{ type: 'news', slug: 'external-news' }] })

        // Same day: "Update now" does not search again.
        search.mockClear()
        db.update(KB_PATH, { nextRunAt: NOW, leaseOwner: null })
        await run(db, {
            runConversation: scriptedModel().runConversation,
            charge,
            screenNews: screenWith(search),
            clock: () => NOW + 6 * 60 * 60 * 1000,
        })
        expect(search).not.toHaveBeenCalled()

        // Default cadence is weekly (staggered per project): does not run on non-scheduled days,
        // runs again on the project's next scheduled weekday.
        const { getLatestNewsSlotDay } = require('./knowledgeNewsModel')
        const startDay = Math.floor(NOW / DAY)
        const latestSlot = getLatestNewsSlotDay(startDay, PROJECT_ID, 7)
        const nextSlotDay = latestSlot > startDay ? latestSlot : latestSlot + 7
        if (nextSlotDay - startDay > 1) {
            db.update(KB_PATH, { nextRunAt: NOW, leaseOwner: null })
            await run(db, {
                runConversation: scriptedModel().runConversation,
                charge,
                screenNews: screenWith(search),
                clock: () => (startDay + 1) * DAY + 12 * 60 * 60 * 1000,
            })
            expect(search).not.toHaveBeenCalled()
        }
        db.update(KB_PATH, { nextRunAt: NOW, leaseOwner: null })
        await run(db, {
            runConversation: scriptedModel().runConversation,
            charge,
            screenNews: screenWith(search),
            clock: () => nextSlotDay * DAY + 12 * 60 * 60 * 1000,
        })
        expect(search).toHaveBeenCalledTimes(1)
    })

    it('stops at the shared monthly cap like every other step', async () => {
        const db = newsDb({
            newsScreening: { topics: ['MCP', 'KI-Agenten'] },
            monthlyGoldCap: 100,
            monthlyGold: { month: '2026-10', spent: 90 },
        })
        const search = jest.fn(async () => [])
        const result = await run(db, {
            runConversation: scriptedModel().runConversation,
            screenNews: screenWith(search),
        })
        expect(search).toHaveBeenCalledTimes(1)
        expect(result).toMatchObject({ status: 'stopped', stopReason: 'monthly_cap' })
        expect(db.read(KB_PATH).monthlyGold.spent).toBe(110)
    })

    it('keeps a failing screening from failing the wiki run', async () => {
        const db = newsDb()
        const result = await run(db, {
            runConversation: scriptedModel().runConversation,
            screenNews: async () => {
                throw new Error('provider exploded')
            },
        })
        expect(result).toMatchObject({
            status: 'completed',
            newsScreening: { result: 'failed', error: 'provider exploded' },
        })
        expect(db.read(KB_PATH).newsScreeningState).toMatchObject({ lastResult: 'failed', lastRunAt: NOW })
    })

    it('does not screen while the wiki has a switched-off screening', async () => {
        const db = newsDb({ newsScreening: { enabled: false, disabledAt: NOW - DAY } })
        const screenNews = jest.fn()
        await run(db, { runConversation: scriptedModel().runConversation, screenNews })
        expect(screenNews).not.toHaveBeenCalled()
    })

    // E3: external news never changes internal pages or the project description.
    it('keeps the news pages out of the ingest: not in the index, not readable, not writable', async () => {
        const db = newsDb(
            { newsScreeningState: { lastRunAt: NOW } },
            {
                [pagePath('external-news')]: newsPage,
                [taskPath('t1')]: { name: 'Pricing überarbeiten', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
            }
        )
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.read_page({ slug: 'external-news' })
            await tools.write_page({
                slug: 'external-news',
                title: 'x',
                summary: 'x',
                body: 'x',
                sourceKeys: [],
                reason: 'x',
            })
            await tools.archive_page({ slug: 'external-news', reason: 'x' })
        })

        await run(db, { runConversation })

        expect(calls[0].system).not.toContain('external-news')
        expect(calls[0].system).not.toContain('Was ist los?')
        expect(calls[0].results.map(({ result }) => result.success)).toEqual([false, false, false])
        expect(calls[0].results[0].result.error).toContain('managed by the news screening')
        expect(db.read(pagePath('external-news'))).toEqual(newsPage)
    })

    it('keeps the news pages out of the automatic description update', async () => {
        const db = newsDb(
            { newsScreeningState: { lastRunAt: NOW }, descriptionUpdateState: {} },
            {
                [pagePath('external-news')]: newsPage,
                [pagePath('team')]: {
                    title: 'Team',
                    summary: 'Wer macht was.',
                    body: 'Karla verantwortet die Roadmap.',
                    revision: 1,
                    archived: false,
                    needsRebuild: false,
                    updatedAt: NOW - DAY,
                },
            }
        )
        const { runConversation, calls } = scriptedModel(async tools => {
            await tools.keep_project_description({ reason: 'ok' })
        })
        await run(db, { runConversation, writeDescription: jest.fn() })
        expect(calls).toHaveLength(1)
        expect(calls[0].user).toContain('Karla verantwortet die Roadmap.')
        expect(calls[0].user).not.toContain('Wettbewerber X')
        expect(calls[0].user).toContain('Project wiki: 1 pages.')
    })

    it('handles read_page on missing slugs without failing and bounds repeated reads of an unchanged revision', async () => {
        const db = createDb({
            [taskPath('t1')]: { name: 'Roadmap update', isPublicFor: PUBLIC, lastEditionDate: NOW - DAY },
            [pagePath('roadmap')]: {
                slug: 'roadmap',
                title: 'Roadmap',
                summary: 'Plan',
                body: 'Original body [[task:t1]].',
                revision: 3,
                archived: false,
                needsRebuild: false,
            },
        })
        let capturedRuntime = null
        const { runConversation: innerRun, calls } = scriptedModel(async tools => {
            await tools.read_page({ slug: 'does-not-exist' })
            await tools.read_page({ slug: 'roadmap' })
            await tools.read_page({ slug: 'roadmap' })
            await tools.read_page({ slug: 'roadmap' })
            await tools.write_page({
                slug: 'roadmap',
                title: 'Roadmap',
                summary: 'Plan',
                body: 'Updated body [[task:t1]].',
                sourceKeys: ['task:t1'],
                reason: 'update',
            })
            await tools.read_page({ slug: 'roadmap' })
        })
        const runConversation = jest.fn(async args => {
            capturedRuntime = args.runtime
            return innerRun(args)
        })

        await run(db, { runConversation })

        const results = calls[0].results.map(({ result }) => result)
        expect(results[0]).toMatchObject({ success: true, exists: false, slug: 'does-not-exist' })
        expect(results[1]).toMatchObject({
            success: true,
            exists: true,
            body: 'Original body [[task:t1]].',
            revision: 3,
        })
        expect(results[2]).toMatchObject({
            success: true,
            exists: true,
            body: 'Original body [[task:t1]].',
            revision: 3,
        })
        expect(results[3]).toMatchObject({ success: true, exists: true, alreadyRead: true, revision: 3 })
        expect(results[3].body).toBeUndefined()
        expect(results[4]).toMatchObject({ success: true, revision: 4 })
        expect(results[5]).toMatchObject({ success: true, body: 'Updated body [[task:t1]].', revision: 4 })
        expect(capturedRuntime).toMatchObject({
            maxToolCallIterations: 25,
            researchContextByteLimit: 400000,
            maxOutputTokens: 49152,
        })
    })
})
