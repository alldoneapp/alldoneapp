const { createFakeFirestore } = require('../../Tests/fakeFirestore')
const { CHAT_UI_CATALOG_ID } = require('./chatUiCatalog')
const { ROLLOUT_DOC_PATH, resetChatUiRolloutCacheForTests } = require('./chatUiTool')
const { buildCommentCard, isMcpCommentCard } = require('./chatUiCommentCard')

const MCP_MARKER = { via: 'mcp', viaClient: 'Claude' }

const card = (components = null) => ({
    fallbackText: 'Release notes done? Yes / Not yet',
    components: components || [
        { id: 'root', component: 'Card', child: 'col' },
        { id: 'col', component: 'Column', children: ['task', 'row'] },
        { id: 'task', component: 'ObjectCard', objectType: 'task', objectId: 'T1', projectId: 'p1' },
        { id: 'row', component: 'Row', children: ['yes', 'no'] },
        {
            id: 'yes',
            component: 'Button',
            child: 'yes_l',
            variant: 'primary',
            action: { event: { name: 'completeTask', context: { projectId: 'p1', taskId: 'T1' } } },
        },
        { id: 'yes_l', component: 'Text', text: 'Done' },
        { id: 'no', component: 'Button', child: 'no_l', action: { event: { name: 'reply' } } },
        { id: 'no_l', component: 'Text', text: 'Not yet' },
    ],
})

const world = (extra = {}) =>
    createFakeFirestore({
        'users/u1': { displayName: 'Karsten' },
        'users/u2': { displayName: 'Tina' },
        'projects/p1': { name: 'Alldone', userIds: ['u1', 'u2'] },
        'projects/p2': { name: 'Privat', userIds: ['u2'] },
        'items/p1/tasks/T1': { name: 'Release notes', isPublicFor: [0] },
        'items/p1/tasks/T2': { name: 'Tina only', isPublicFor: ['u2'] },
        'items/p2/tasks/T3': { name: 'Elsewhere', isPublicFor: [0] },
        ...extra,
    })

// The comment an MCP client posts: the user's own, with the MCP marker (assistantHelper.js).
const overMcp = (db, input, more = {}) =>
    buildCommentCard({ db, input, userId: 'u1', projectId: 'p1', authorChannelFields: MCP_MARKER, ...more })

beforeEach(() => {
    resetChatUiRolloutCacheForTests()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
    console.warn.mockRestore()
})

describe('a card on a comment an MCP client posts', () => {
    test('is built by show_ui’s code, as the user, and carries the server’s stamp', async () => {
        const db = world()
        const built = await overMcp(db, card())

        expect(built.surfaceId).toMatch(/^card_[0-9a-f]{16}$/)
        expect(built.ui).toEqual(
            expect.objectContaining({
                version: 1,
                catalogId: CHAT_UI_CATALOG_ID,
                fallbackText: 'Release notes done? Yes / Not yet',
                toolCallId: null,
                assistantId: null,
                author: { via: 'mcp', viaClient: 'Claude', uid: 'u1' },
                createdAt: expect.any(Number),
            })
        )
        expect(built.ui.surface.createSurface).toEqual(
            expect.objectContaining({ surfaceId: built.surfaceId, catalogId: CHAT_UI_CATALOG_ID })
        )
        // The host wording is the server's, and the action belongs to the person the call acts for.
        expect(built.ui.actions).toEqual({
            yes: expect.objectContaining({
                name: 'completeTask',
                personal: false,
                ownerUserId: 'u1',
                ownerName: 'Karsten',
                host: expect.objectContaining({ text: 'Complete "Release notes"' }),
            }),
        })
        expect(isMcpCommentCard(built.ui, { creatorId: 'u1', ...MCP_MARKER })).toBe(true)
    })

    test('the stamp counts only on a comment by the same user with the MCP marker', async () => {
        const { ui } = await overMcp(world(), card())
        expect(isMcpCommentCard(ui, { creatorId: 'u2', ...MCP_MARKER })).toBe(false)
        expect(isMcpCommentCard(ui, { creatorId: 'u1' })).toBe(false)
        expect(isMcpCommentCard({ ...ui, author: undefined }, { creatorId: 'u1', ...MCP_MARKER })).toBe(false)
        expect(isMcpCommentCard({ ...ui, author: { uid: 'u1' } }, { creatorId: 'u1', ...MCP_MARKER })).toBe(false)
        expect(isMcpCommentCard(null, { creatorId: 'u1', ...MCP_MARKER })).toBe(false)
    })

    test('an invalid card is refused with what to fix, before anything is written', async () => {
        const db = world()
        const missingRoot = card([{ id: 'top', component: 'Text', text: 'Hi' }])
        const refused = await overMcp(db, missingRoot)
        expect(refused).toEqual({
            refused: {
                success: false,
                error: 'The card is not valid.',
                errors: [expect.stringMatching(/root/)],
                hint: expect.stringMatching(/add_chat_comment/),
            },
        })
        for (const input of ['card', [card()], 42]) {
            expect((await overMcp(db, input)).refused).toEqual(expect.objectContaining({ success: false }))
        }
        expect(db.writes || []).toEqual([])
    })

    test.each([
        ['a task the user cannot see', 'p1', 'T2'],
        ['a task in a project the user is not in', 'p2', 'T3'],
        ['a task that does not exist', 'p1', 'T404'],
    ])('refuses %s, as the user', async (_, projectId, objectId) => {
        const components = card().components.map(component =>
            component.id === 'task' ? { ...component, projectId, objectId } : component
        )
        const refused = await overMcp(world(), card(components))
        expect(refused.refused).toEqual(
            expect.objectContaining({
                success: false,
                error: 'The card refers to objects that cannot be shown.',
                errors: [expect.stringMatching(/^task: task/)],
            })
        )
    })

    test('respects the kill switch, and the people it leaves cards on for', async () => {
        const off = world({ [ROLLOUT_DOC_PATH]: { enabled: false } })
        expect(await overMcp(off, card())).toEqual({ notice: { shown: false, reason: 'cards_switched_off' } })

        resetChatUiRolloutCacheForTests()
        const testers = world({ [ROLLOUT_DOC_PATH]: { enabled: false, userIds: ['u1'] } })
        expect((await overMcp(testers, card())).ui).toBeDefined()
    })

    test('is never offered on a comment nobody would see it on', async () => {
        const db = world()
        // Neither an assistant nor an MCP client: a member's own comment never shows a card.
        expect(await buildCommentCard({ db, input: card(), userId: 'u1', projectId: 'p1' })).toEqual({
            notice: { shown: false, reason: 'not_shown_on_this_comment' },
        })
        // The Gmail labeling run posts text only.
        expect(
            await overMcp(db, card(), { toolRuntimeContext: { gmailContext: { origin: 'gmail_label_follow_up' } } })
        ).toEqual({ notice: { shown: false, reason: 'not_in_email_runs' } })
    })
})

describe('a card on a comment an assistant posts', () => {
    test('belongs to the assistant, with no MCP stamp', async () => {
        const built = await buildCommentCard({
            db: world(),
            input: card(),
            userId: 'u1',
            projectId: 'p1',
            assistantId: 'anna',
            toolRuntimeContext: { currentToolCallId: 'call_7' },
        })
        expect(built.ui).toEqual(expect.objectContaining({ assistantId: 'anna', toolCallId: 'call_7' }))
        expect(built.ui.author).toBeUndefined()
    })
})
