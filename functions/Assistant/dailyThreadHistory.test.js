const {
    canUseAnnaWorkspaceTools,
    buildEmailAttachmentContext,
    appendCrossChannelUserContext,
    getAssistantContextText,
    isMessageBeforeCompactionCutoff,
} = require('./dailyThreadHistory')

describe('dailyThreadHistory (AT-3225)', () => {
    describe('canUseAnnaWorkspaceTools', () => {
        it('allows workspace tools for web app and browser_call runtimes', () => {
            expect(canUseAnnaWorkspaceTools(null)).toBe(true)
            expect(canUseAnnaWorkspaceTools({})).toBe(true)
            expect(canUseAnnaWorkspaceTools({ sourceChannel: 'browser_call' })).toBe(true)
            expect(canUseAnnaWorkspaceTools({ channel: 'assistant' })).toBe(true)
        })

        it('blocks workspace tools on headless channels sharing the unified daily thread', () => {
            for (const channel of [
                'whatsapp',
                'whatsapp_call',
                'phone_call',
                'email',
                'menubar',
                'menubar_app',
                'heartbeat',
                'mcp',
            ]) {
                expect(canUseAnnaWorkspaceTools({ sourceChannel: channel })).toBe(false)
                expect(canUseAnnaWorkspaceTools({ channel })).toBe(false)
            }
        })
    })

    describe('appendCrossChannelUserContext', () => {
        it('appends extracted email attachments and WhatsApp reply context', () => {
            const text = appendCrossChannelUserContext('Can you handle this?', {
                emailAttachments: [
                    { fileName: 'invoice.pdf', contentType: 'application/pdf', extractedText: 'Total: 120 EUR' },
                ],
                whatsAppReplyContext: {
                    sender: 'assistant',
                    text: 'Previous answer',
                    resolved: true,
                },
            })
            expect(text).toContain('Can you handle this?')
            expect(text).toContain('[FILE: invoice.pdf, type=application/pdf]')
            expect(text).toContain('Total: 120 EUR')
            expect(text).toContain('Previous answer')
        })

        it('returns empty string for empty email attachments', () => {
            expect(buildEmailAttachmentContext([])).toBe('')
            expect(buildEmailAttachmentContext([{ fileName: 'empty.txt', extractedText: '   ' }])).toBe('')
        })
    })

    describe('getAssistantContextText', () => {
        it('prefers header-free contextCommentText over commentText (AT-2387)', () => {
            expect(
                getAssistantContextText({
                    commentText: '📋 From your recurring task "Briefing"\nhttps://my.alldone.app/...\n\nActual answer',
                    contextCommentText: 'Actual answer',
                })
            ).toBe('Actual answer')
            expect(getAssistantContextText({ commentText: 'Plain answer' })).toBe('Plain answer')
        })
    })

    describe('isMessageBeforeCompactionCutoff', () => {
        it('filters messages strictly before cutoff and tie-breaks by document id', () => {
            expect(isMessageBeforeCompactionCutoff('m1', 100, 200, 'm5')).toBe(true)
            expect(isMessageBeforeCompactionCutoff('m4', 200, 200, 'm5')).toBe(true)
            expect(isMessageBeforeCompactionCutoff('m5', 200, 200, 'm5')).toBe(true)
            expect(isMessageBeforeCompactionCutoff('m6', 200, 200, 'm5')).toBe(false)
            expect(isMessageBeforeCompactionCutoff('m1', 300, 200, 'm5')).toBe(false)
            expect(isMessageBeforeCompactionCutoff('m1', 100, 0, 'm5')).toBe(false)
        })
    })
})
