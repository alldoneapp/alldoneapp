import {
    BROWSER_TOOL_KEY,
    DEFAULT_ALLOWED_TOOLS,
    OPT_IN_ONLY_TOOLS,
    TOOL_OPTIONS,
    TOOL_LABEL_BY_KEY,
    normalizeAllowedTools,
} from './toolOptions'

test('the default attachment permission covers document reading and search', () => {
    expect(DEFAULT_ALLOWED_TOOLS).toContain('get_chat_attachment')
    expect(TOOL_LABEL_BY_KEY.get_chat_attachment).toBe('Get, read and search chat attachments')
})

describe('assistant tool options', () => {
    test('includes get_updates in the selectable assistant permissions', () => {
        expect(TOOL_OPTIONS).toEqual(expect.arrayContaining([{ key: 'get_updates', labelKey: 'Get updates' }]))
        expect(TOOL_LABEL_BY_KEY.get_updates).toBe('Get updates')
    })

    test('includes project OKRs in the selectable assistant permissions', () => {
        expect(TOOL_OPTIONS).toEqual(
            expect.arrayContaining([{ key: 'get_project_okrs', labelKey: 'Get project OKRs' }])
        )
        expect(TOOL_LABEL_BY_KEY.get_project_okrs).toBe('Get project OKRs')
    })

    test('includes project happiness in the selectable assistant permissions', () => {
        expect(TOOL_OPTIONS).toEqual(
            expect.arrayContaining([{ key: 'get_project_happiness', labelKey: 'Get project happiness' }])
        )
        expect(TOOL_LABEL_BY_KEY.get_project_happiness).toBe('Get project happiness')
    })

    test('includes the inbox days read tool, allowed by default', () => {
        expect(TOOL_OPTIONS).toEqual(expect.arrayContaining([{ key: 'get_inbox_days', labelKey: 'Get inbox days' }]))
        expect(TOOL_LABEL_BY_KEY.get_inbox_days).toBe('Get inbox days')
        expect(DEFAULT_ALLOWED_TOOLS).toContain('get_inbox_days')
    })

    test('includes the day plan preview and its card, allowed by default and switched off on their own (AT-3354)', () => {
        expect(TOOL_LABEL_BY_KEY.get_day_plan).toBe('Get day plan')
        expect(TOOL_LABEL_BY_KEY.show_day_plan_card).toBe('Show day plan card')
        expect(DEFAULT_ALLOWED_TOOLS).toEqual(expect.arrayContaining(['get_day_plan', 'show_day_plan_card']))
    })

    test('includes privacy-safe Calendar availability in selectable permissions', () => {
        expect(TOOL_OPTIONS).toEqual(
            expect.arrayContaining([{ key: 'find_calendar_availability', labelKey: 'Find free Calendar times' }])
        )
        expect(TOOL_LABEL_BY_KEY.find_calendar_availability).toBe('Find free Calendar times')
    })

    test('includes chat comments in selectable assistant permissions', () => {
        expect(TOOL_OPTIONS).toEqual(
            expect.arrayContaining([{ key: 'add_chat_comment', labelKey: 'Add chat comment' }])
        )
        expect(TOOL_LABEL_BY_KEY.add_chat_comment).toBe('Add chat comment')
        expect(DEFAULT_ALLOWED_TOOLS).toContain('add_chat_comment')
    })

    test('includes email classification corrections in selectable assistant permissions', () => {
        expect(TOOL_OPTIONS).toEqual(
            expect.arrayContaining([{ key: 'correct_email_classification', labelKey: 'Correct email classification' }])
        )
        expect(TOOL_LABEL_BY_KEY.correct_email_classification).toBe('Correct email classification')
        expect(DEFAULT_ALLOWED_TOOLS).toContain('correct_email_classification')
        expect(OPT_IN_ONLY_TOOLS.has('correct_email_classification')).toBe(false)
    })

    test('includes the contact research tools in the selectable assistant permissions', () => {
        // Contact enrichment passes these explicitly for its own run; the registry entries are what
        // let an owner enable them for ordinary chats, where the follow-up question is answered.
        expect(TOOL_OPTIONS).toEqual(
            expect.arrayContaining([
                { key: 'fetch_url', labelKey: 'Read a web page' },
                { key: 'find_profile_photo', labelKey: 'Find a profile photo' },
            ])
        )
        expect(DEFAULT_ALLOWED_TOOLS).toContain('fetch_url')
        expect(DEFAULT_ALLOWED_TOOLS).toContain('find_profile_photo')
        expect(OPT_IN_ONLY_TOOLS.has('fetch_url')).toBe(false)
    })

    test('offers the project artifact tools as one permission that is on by default', () => {
        expect(TOOL_OPTIONS).toEqual(
            expect.arrayContaining([{ key: 'artifacts', labelKey: 'Create and edit artifacts' }])
        )
        expect(DEFAULT_ALLOWED_TOOLS).toContain('artifacts')
        expect(normalizeAllowedTools(['artifacts'])).toEqual(['artifacts'])
    })

    test("offers booking on someone else's booking link as one permission that is on by default (AT-3161)", () => {
        expect(TOOL_OPTIONS).toEqual(
            expect.arrayContaining([{ key: 'public_booking', labelKey: 'Book meetings via booking links' }])
        )
        // Like create_calendar_event: on for new assistants; the booking itself still needs the user's
        // confirmed, typed turn (functions/Booking/publicBookingTools.js).
        expect(DEFAULT_ALLOWED_TOOLS).toContain('public_booking')
        expect(OPT_IN_ONLY_TOOLS.has('public_booking')).toBe(false)
    })

    test('keeps get_updates stable during normalization', () => {
        expect(normalizeAllowedTools(['get_updates', 'get_note', 'get_updates'])).toEqual(['get_updates', 'get_notes'])
    })

    test('defaults to every selectable tool except opt-in-only tools', () => {
        expect(DEFAULT_ALLOWED_TOOLS).toEqual(
            TOOL_OPTIONS.map(option => option.key).filter(key => !OPT_IN_ONLY_TOOLS.has(key))
        )
    })

    test('enables the VM task tool by default', () => {
        expect(DEFAULT_ALLOWED_TOOLS).toContain('execute_task_in_vm')
        expect(TOOL_OPTIONS.map(option => option.key)).toContain('execute_task_in_vm')
    })

    test('includes the MCP servers tool as opt-in only', () => {
        expect(TOOL_OPTIONS).toEqual(
            expect.arrayContaining([{ key: 'mcp_servers', labelKey: 'Use connected MCP servers' }])
        )
        expect(OPT_IN_ONLY_TOOLS.has('mcp_servers')).toBe(true)
        expect(DEFAULT_ALLOWED_TOOLS).not.toContain('mcp_servers')
    })
})

describe('browser_automation', () => {
    it('is a selectable tool with a label, so it can be switched on at all', () => {
        expect(TOOL_OPTIONS.some(option => option.key === BROWSER_TOOL_KEY)).toBe(true)
        expect(TOOL_LABEL_BY_KEY[BROWSER_TOOL_KEY]).toBe('Browse a website')
    })

    it('is opt-in only, so a new assistant cannot browse by default', () => {
        expect(OPT_IN_ONLY_TOOLS.has(BROWSER_TOOL_KEY)).toBe(true)
        expect(DEFAULT_ALLOWED_TOOLS).not.toContain(BROWSER_TOOL_KEY)
    })

    it('round-trips through the stored list unchanged', () => {
        // What the checkbox writes is what the server gate reads; a rename or a normalizer that
        // dropped it would leave the box ticked and the tool unavailable.
        const stored = normalizeAllowedTools(['get_tasks', BROWSER_TOOL_KEY, 'get_tasks'])
        expect(stored).toContain(BROWSER_TOOL_KEY)
        expect(normalizeAllowedTools(stored)).toEqual(stored)
    })
})
