const { KnowledgeFirestoreDouble } = require('../KnowledgeBase/__fixtures__/knowledgeFirestoreDouble')
const {
    parsePartialJson,
    createMcpAppPartialInputRecorder,
    finishPartialInputForCall,
    MAX_PARTIAL_WRITES_PER_VIEW,
} = require('./mcpAppPartialInput')
const { viewIdFor, recordMcpAppView } = require('./mcpAppViews')

describe('arguments from an incomplete JSON object (tool-input-partial)', () => {
    test.each([
        ['{"view":"matches","specialty":"derm', { view: 'matches', specialty: 'derm' }],
        ['{"view":"matches","specialty":', { view: 'matches' }],
        ['{"view":"matches","spec', { view: 'matches' }],
        ['{"view":"matches",', { view: 'matches' }],
        ['{"filters":{"status":["applied","inter', { filters: { status: ['applied', 'inter'] } }],
        ['{"limit":12', { limit: 12 }],
        ['{"limit":1.', { limit: 1 }],
        ['{"weak":tr', {}],
        ['{"note":"line\\', { note: 'line' }],
        ['{"note":"say \\"hi', { note: 'say "hi' }],
        ['{', {}],
        ['{"a":1}', { a: 1 }],
    ])('%s', (text, expected) => {
        expect(parsePartialJson(text)).toEqual(expected)
    })

    test('nothing that is not an object yet', () => {
        expect(parsePartialJson('')).toBeNull()
        expect(parsePartialJson('[1,2')).toBeNull()
        expect(parsePartialJson(null)).toBeNull()
    })

    test('a long key still being written costs one step, not one per character', () => {
        const text = `{"a":1,"${'k'.repeat(5000)}`
        expect(parsePartialJson(text, { maxAttempts: 3 })).toEqual({ a: 1 })
    })
})

describe('the run’s recorder of partial arguments', () => {
    const judyTarget = {
        toolName: 'mcp_team__judy_show',
        serverId: 'team',
        serverLabel: 'alldone.team',
        serverConfig: { url: 'https://alldone.team/mcp', transport: 'http', authType: 'alldone_app' },
        remoteToolName: 'judy_show',
        appName: 'Judy Job',
        uiResourceUri: 'ui://judy/workspace.html',
    }
    const context = overrides => ({
        projectId: 'project',
        assistantId: 'anna',
        requestUserId: 'me',
        assistantCommentId: 'comment-1',
        objectType: 'topics',
        objectId: 'chat-1',
        ...overrides,
    })

    function setup({ runtime = context(), target = judyTarget } = {}) {
        const db = new KnowledgeFirestoreDouble()
        const timers = []
        let clock = 1000
        const updates = []
        const originalUpdate = db.update.bind(db)
        db.update = (path, data) => {
            updates.push(data)
            return originalUpdate(path, data)
        }
        const resolveTarget = jest.fn(async name => (name === target?.toolName ? target : null))
        const recorder = createMcpAppPartialInputRecorder({
            db,
            toolRuntimeContext: runtime,
            resolveTarget,
            now: () => clock,
            schedule: (callback, delayMs) => {
                const timer = { callback, at: clock + delayMs }
                timers.push(timer)
                return timer
            },
            cancelSchedule: timer => timers.splice(timers.indexOf(timer), 1),
            log: { warn: jest.fn() },
        })
        const flush = () => new Promise(resolve => setTimeout(resolve, 0))
        // Runs the timers due by `ms` from now, like the event loop would.
        const advance = async ms => {
            clock += ms
            for (;;) {
                const due = timers.filter(timer => timer.at <= clock)
                if (!due.length) break
                for (const timer of due) {
                    timers.splice(timers.indexOf(timer), 1)
                    timer.callback()
                }
                await flush()
            }
            await flush()
        }
        const viewId = viewIdFor({
            assistantCommentId: 'comment-1',
            serverId: 'team',
            remoteToolName: 'judy_show',
            toolCallId: 'call-1',
        })
        const read = () => db.read(`mcpAppViews/${viewId}`)
        return { db, recorder, resolveTarget, advance, flush, viewId, read, updates, runtime }
    }

    const start = recorder =>
        recorder.onToolCallEvent({ phase: 'start', key: 'item-1', callId: 'call-1', name: 'mcp_team__judy_show' })
    const delta = (recorder, text) => recorder.onToolCallEvent({ phase: 'delta', key: 'item-1', delta: text })

    test('opens the view at the call’s first fragment and streams its arguments, throttled', async () => {
        const { recorder, advance, flush, read, updates } = setup()
        start(recorder)
        await flush()
        expect(read()).toMatchObject({
            userId: 'me',
            assistantCommentId: 'comment-1',
            resourceUri: 'ui://judy/workspace.html',
            status: 'streaming',
            partialArguments: {},
            toolArguments: null,
            toolResult: null,
        })

        delta(recorder, '{"view":"mat')
        await advance(0)
        expect(read().partialArguments).toEqual({ view: 'mat' })
        // Fragments within the interval land together in one write.
        delta(recorder, 'ches","spec')
        delta(recorder, 'ialty":"derm')
        await advance(100)
        expect(updates).toHaveLength(1)
        await advance(600)
        expect(read().partialArguments).toEqual({ view: 'matches', specialty: 'derm' })
        expect(updates).toHaveLength(2)
        // An unchanged parse is not written again.
        delta(recorder, '",')
        await advance(1000)
        expect(updates).toHaveLength(2)

        recorder.onToolCallEvent({ phase: 'done', key: 'item-1', arguments: '{"view":"matches","specialty":"derm"}' })
        await flush()
        expect(read()).toMatchObject({
            status: 'running',
            toolArguments: { view: 'matches', specialty: 'derm' },
            partialArguments: null,
        })
    })

    test('writes at most a bounded number of partials per view', async () => {
        const { recorder, advance, updates } = setup()
        start(recorder)
        delta(recorder, '{"text":"')
        for (let index = 0; index < 100; index++) {
            delta(recorder, `${index} `)
            await advance(1000)
        }
        expect(updates.filter(update => 'partialArguments' in update)).toHaveLength(MAX_PARTIAL_WRITES_PER_VIEW)
    })

    test('the executor’s finish waits for queued writes and stops any later partial', async () => {
        const { recorder, advance, flush, read, viewId, db } = setup()
        start(recorder)
        await flush()
        delta(recorder, '{"view":"matches"')
        const pending = await recorder.finish('call-1')
        expect(pending).toEqual({ viewId })
        delta(recorder, ',"specialty":"x"}')
        await advance(5000)
        // The executor now writes the whole view with its result; nothing from the stream follows it.
        await recordMcpAppView({
            db,
            target: judyTarget,
            toolArgs: { view: 'matches' },
            result: { content: [], structuredContent: { total: 1 } },
            toolRuntimeContext: { ...context(), currentToolCallId: 'call-1' },
            projectId: 'project',
            assistantId: 'anna',
            requestUserId: 'me',
        })
        await advance(5000)
        await flush()
        expect(read().status).toBeUndefined()
        expect(read().partialArguments).toBeUndefined()
        expect(read().toolResult).toMatchObject({ structuredContent: { total: 1 } })
    })

    test('the end of the run cancels a view whose tool never ran, and leaves a finished one alone', async () => {
        const { recorder, flush, read, db } = setup()
        start(recorder)
        recorder.onToolCallEvent({ phase: 'start', key: 'item-2', callId: 'call-2', name: 'mcp_team__judy_show' })
        recorder.onToolCallEvent({ phase: 'delta', key: 'item-2', delta: '{"view":"jobs"' })
        await flush()
        // call-1 ran and was recorded.
        await recorder.finish('call-1')
        await recordMcpAppView({
            db,
            target: judyTarget,
            toolArgs: {},
            result: { content: [] },
            toolRuntimeContext: { ...context(), currentToolCallId: 'call-1' },
            projectId: 'project',
            assistantId: 'anna',
            requestUserId: 'me',
        })
        await recorder.settleUnfinished('The assistant stopped.')
        expect(read().status).toBeUndefined()
        const second = viewIdFor({
            assistantCommentId: 'comment-1',
            serverId: 'team',
            remoteToolName: 'judy_show',
            toolCallId: 'call-2',
        })
        expect(db.read(`mcpAppViews/${second}`)).toMatchObject({
            status: 'cancelled',
            cancelReason: 'The assistant stopped.',
        })
    })

    test('a tool without a view, or a run nobody watches in the app, writes nothing', async () => {
        for (const runtime of [
            context(),
            context({ sourceChannel: 'whatsapp' }),
            context({ channel: 'email' }),
            context({ assistantCommentId: null }),
            context({ bufferModelOutput: true }),
        ]) {
            const { recorder, advance, db, resolveTarget } = setup({
                runtime,
                target: runtime === null ? null : { ...judyTarget, uiResourceUri: null },
            })
            start(recorder)
            delta(recorder, '{"view":"matches"}')
            await advance(1000)
            expect(db.documents.size).toBe(0)
            if (
                runtime.assistantCommentId &&
                !runtime.sourceChannel &&
                !runtime.channel &&
                !runtime.bufferModelOutput
            ) {
                expect(resolveTarget).toHaveBeenCalledTimes(1)
            } else {
                expect(resolveTarget).not.toHaveBeenCalled()
            }
        }
    })

    test('a call id seen again (a retried stream) keeps its first view', async () => {
        const { recorder, flush, read, resolveTarget } = setup()
        start(recorder)
        recorder.onToolCallEvent({ phase: 'start', key: 'retry-1', callId: 'call-1', name: 'mcp_team__judy_show' })
        recorder.onToolCallEvent({ phase: 'delta', key: 'retry-1', delta: '{"view":"other"}' })
        await flush()
        expect(resolveTarget).toHaveBeenCalledTimes(1)
        expect(read().partialArguments).toEqual({})
    })

    test('an event it cannot use never throws into the model stream', async () => {
        const { recorder } = setup()
        expect(() => recorder.onToolCallEvent(null)).not.toThrow()
        expect(() => recorder.onToolCallEvent({ phase: 'delta', key: 'unknown', delta: 'x' })).not.toThrow()
        const failing = createMcpAppPartialInputRecorder({
            db: {
                collection: () => ({
                    doc: () => ({
                        set: async () => {
                            throw new Error('offline')
                        },
                    }),
                }),
            },
            toolRuntimeContext: context(),
            resolveTarget: async () => judyTarget,
            log: { warn: jest.fn() },
        })
        start(failing)
        delta(failing, '{"a":1}')
        await expect(failing.finish('call-1')).resolves.toBeNull()
    })

    test('finishPartialInputForCall answers the pending view of the call that is about to run', async () => {
        const { recorder, flush, viewId, runtime } = setup()
        start(recorder)
        await flush()
        runtime.mcpAppPartialInputs = recorder
        runtime.currentToolCallId = 'call-1'
        await expect(finishPartialInputForCall(runtime)).resolves.toEqual({ pendingViewId: viewId })
        runtime.currentToolCallId = 'other'
        await expect(finishPartialInputForCall(runtime)).resolves.toEqual({ pendingViewId: null })
        await expect(finishPartialInputForCall({})).resolves.toEqual({ pendingViewId: null })
    })
})
