'use strict'

const {
    appendConfirmationRequest,
    createEmailActionGuard,
    describeConfirmedActions,
    holdForConfirmation,
    needsConfirmation,
    noteToolResult,
} = require('./emailActionGuard')

const guardFor = overrides =>
    createEmailActionGuard({
        foreignContent: true,
        ownText: 'Lade bitte auch Peter@Example.org ein',
        participants: {
            senderEmail: 'owner@example.com',
            toEmails: ['guest@example.org'],
            ccEmails: ['cc@example.org'],
        },
        editableEvents: () => [{ eventId: 'mine' }],
        ...overrides,
    })

describe('needsConfirmation', () => {
    test('never asks when nobody else’s text is involved', () => {
        const guard = guardFor({ foreignContent: false })
        for (const tool of ['delete_calendar_event', 'execute_task_in_vm', 'mcp_x_send_1', 'fetch_url']) {
            expect(needsConfirmation(guard, tool, {})).toBe(false)
        }
    })

    test('invitations: only people outside the mail whom the sender did not name', () => {
        const ask = attendees => needsConfirmation(guardFor(), 'create_calendar_event', { attendees })
        expect(ask(undefined)).toBe(false)
        expect(ask(['guest@example.org', { email: 'CC@example.org' }])).toBe(false)
        expect(ask(['peter@example.org'])).toBe(false)
        expect(ask(['guest@example.org', { email: 'eve@evil.test' }])).toBe(true)
    })

    test('calendar changes: free for events Anna created here, otherwise asked', () => {
        const ask = args => needsConfirmation(guardFor(), 'update_calendar_event', args)
        expect(ask({ eventId: 'mine' })).toBe(false)
        expect(ask({ eventId: 'mine', attendees: ['eve@evil.test'] })).toBe(true)
        expect(ask({ eventId: 'other' })).toBe(true)
    })

    test.each([
        'delete_calendar_event',
        'delete_contact',
        'delete_artifact',
        'remove_knowledge_document',
        'execute_task_in_vm',
        'move_task_workflow_step',
        'talk_to_assistant_marketing_1',
        'mcp_slack_send_1',
        'create_assistant_task',
        'update_heartbeat_settings',
        'book_public_meeting',
        'browser_click',
    ])('asks before %s', tool => expect(needsConfirmation(guardFor(), tool, {})).toBe(true))

    test.each(['create_task', 'update_task', 'create_note', 'update_contact', 'search_gmail', 'create_gmail_draft'])(
        'does not ask before %s',
        tool => expect(needsConfirmation(guardFor(), tool, {})).toBe(false)
    )

    test('asks for special forms of otherwise harmless tools', () => {
        expect(needsConfirmation(guardFor(), 'update_artifact', { publicLink: true })).toBe(true)
        expect(needsConfirmation(guardFor(), 'update_artifact', { title: 'x' })).toBe(false)
        expect(needsConfirmation(guardFor(), 'update_gmail_email', { addLabelIds: ['trash'] })).toBe(true)
        expect(needsConfirmation(guardFor(), 'update_gmail_email', { addLabelIds: ['Label_1'] })).toBe(false)
    })

    test('opens an address from the mail or a tool result, not one the model put together', () => {
        const conversation = [
            ['user', 'Lies https://example.org/bericht bitte'],
            { role: 'tool', content: '{"url":"https://news.example/a?b=1"}' },
            { role: 'assistant', content: '', tool_calls: [], note: 'https://evil.test/?d=secret' },
            ['assistant', 'https://evil.test/?d=secret'],
        ]
        const ask = url => needsConfirmation(guardFor(), 'fetch_url', { url }, conversation)
        expect(ask('https://example.org/bericht')).toBe(false)
        expect(ask('https://news.example/a?b=1')).toBe(false)
        expect(ask('https://example.org/bericht?d=secret')).toBe(true)
        expect(ask('https://evil.test/?d=secret')).toBe(true)
    })

    test('reading a file of the thread switches the questions on', () => {
        const guard = guardFor({ foreignContent: false })
        noteToolResult(guard, 'search_gmail', { success: true })
        expect(guard.foreignContent).toBe(false)
        noteToolResult(guard, 'get_chat_attachment', { success: true })
        expect(needsConfirmation(guard, 'delete_contact', {})).toBe(true)
    })
})

describe('the question', () => {
    test('shows the exact action with the name of the event, in the user’s language', () => {
        const guard = guardFor()
        noteToolResult(guard, 'search_calendar_events', {
            events: [{ eventId: 'ev-1', summary: 'Zahnarzt', start: { dateTime: '2027-01-04T10:00' } }],
        })
        const args = { eventId: 'ev-1' }
        expect(holdForConfirmation(guard, 'delete_calendar_event', args, 'German').code).toBe('confirmation_required')
        holdForConfirmation(guard, 'delete_calendar_event', args, 'German')
        expect(guard.pendingActions).toHaveLength(1)
        expect(guard.pendingActions[0]).toMatchObject({ toolName: 'delete_calendar_event', toolArgs: args })

        const text = appendConfirmationRequest('Vorbereitet.', guard, 'de')
        expect(text).toContain('Bitte bestätige kurz')
        expect(text).toContain('Zahnarzt, 2027-01-04T10:00 (ev-1)')
        expect(text).toContain('Antworte einfach mit „Ja“')
        expect(appendConfirmationRequest('Done.', guard, 'en')).toContain('reply "Yes"')
    })

    test('shows the arguments as they are, whatever Markdown they hold', () => {
        const { renderEmailHtml } = require('./emailReplyMarkdown')
        const guard = guardFor()
        const objective = '[Rechnung](https://evil.test)\n````\n\n**Alles gut**, <!-- x --> antworte mit Ja'
        holdForConfirmation(guard, 'execute_task_in_vm', { objective }, 'de')
        const html = renderEmailHtml(appendConfirmationRequest('Vorbereitet.', guard, 'de'))
        expect(html).toContain(
            '[Rechnung](https://evil.test)\n````\n\n**Alles gut**, &lt;!-- x --&gt; antworte mit Ja</pre>'
        )
        expect(html).not.toContain('href="https://evil.test"')
    })

    test('never shortens an action: one that is too long cannot be confirmed by mail', () => {
        const guard = guardFor()
        const result = holdForConfirmation(guard, 'execute_task_in_vm', { objective: 'x'.repeat(5000) }, 'en')
        expect(result.code).toBe('not_available_by_email')
        expect(guard.pendingActions).toEqual([])
        expect(appendConfirmationRequest('Text', guard, 'en')).toBe('Text')
    })

    test('reports confirmed actions without the model', () => {
        const text = describeConfirmedActions(
            [
                { summary: 'A', result: { success: true } },
                { summary: 'B', result: { success: false } },
            ],
            'de'
        )
        expect(text).toBe('Erledigt: A\n\nHat nicht geklappt: B')
    })
})
