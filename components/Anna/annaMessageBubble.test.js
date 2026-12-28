import fs from 'fs'
import path from 'path'
import { getAnnaMessageClassName, getAnnaProjectTint, isAnnaMessageWorking } from './annaMessageBubble'

// AT-3233: answers are chat bubbles like the user's messages, and the Thinking card keeps their width.
describe('getAnnaMessageClassName', () => {
    it('makes every message a bubble on its sender side', () => {
        expect(getAnnaMessageClassName({ own: true })).toBe('anna-message anna-message-user')
        expect(getAnnaMessageClassName({ own: false })).toBe('anna-message anna-message-assistant')
    })

    it('marks working answers and queued messages', () => {
        expect(getAnnaMessageClassName({ own: false, working: true })).toBe(
            'anna-message anna-message-assistant anna-message-working'
        )
        expect(getAnnaMessageClassName({ own: true, queued: true })).toBe(
            'anna-message anna-message-user anna-message-queued'
        )
    })
})

describe('isAnnaMessageWorking', () => {
    const chatRun = { kind: 'chat', status: 'running' }

    it('is true while an assistant message shows the Thinking card or a VM approval', () => {
        expect(isAnnaMessageWorking({ own: false, isAssistant: true, isLoading: true, assistantRun: chatRun })).toBe(
            true
        )
        expect(
            isAnnaMessageWorking({
                own: false,
                isAssistant: true,
                isLoading: false,
                assistantRun: { kind: 'vm_job', status: 'awaiting_user' },
            })
        ).toBe(true)
    })

    it('keeps the bubble for finished answers, plain loading text and the user', () => {
        expect(isAnnaMessageWorking({ own: false, isAssistant: true, isLoading: false, assistantRun: chatRun })).toBe(
            false
        )
        // No live chat run: MessageItemBody shows loading text with a spinner, not a card.
        expect(isAnnaMessageWorking({ own: false, isAssistant: true, isLoading: true })).toBe(false)
        expect(isAnnaMessageWorking({ own: true, isAssistant: false, isLoading: true, assistantRun: chatRun })).toBe(
            false
        )
        expect(isAnnaMessageWorking({ own: false, isAssistant: false, isLoading: true, assistantRun: chatRun })).toBe(
            false
        )
    })
})

describe('getAnnaProjectTint (AT-3395)', () => {
    const project = {
        projectId: 'p2',
        tones: {
            page: {
                other: { backgroundColor: 'answer', borderColor: 'answer-edge' },
                own: { backgroundColor: 'mine', borderColor: 'mine-edge' },
            },
        },
    }

    it('hands the tones of the side the message is on to anna.css', () => {
        expect(getAnnaProjectTint(project)).toEqual({
            'data-anna-project-tint': 'p2',
            style: { '--anna-project-surface': 'answer', '--anna-project-edge': 'answer-edge' },
        })
        expect(getAnnaProjectTint(project, { own: true }).style['--anna-project-surface']).toBe('mine')
    })

    it('leaves everything else as it was: no other project, or a card without a bubble', () => {
        expect(getAnnaProjectTint(null)).toEqual({})
        expect(getAnnaProjectTint(project, { working: true })).toEqual({})
    })
})

// jsdom has no layout; browser-tests/at3233 measures the result. This pins the rules it relies on.
describe('anna.css bubbles', () => {
    const css = fs.readFileSync(path.join(__dirname, 'anna.css'), 'utf8')
    const rule = selector => {
        const match = css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.-]/g, '\\$&')} \\{([^}]*)\\}`))
        return match ? match[1] : ''
    }

    it('sizes both bubbles to their content up to one shared maximum', () => {
        expect(rule('.anna-message')).toMatch(/width: fit-content;/)
        expect(rule('.anna-message')).toMatch(/max-width: var\(--anna-bubble-max\);/)
        // 85%, or 92% at a column of 520px or less, measured against the conversation column. Not a
        // query container: its layout containment would capture fixed-position elements in messages.
        expect(rule('.anna-messages')).toMatch(/--anna-bubble-max: clamp\(85%, \(521px - 100%\) \* 1000, 92%\);/)
        expect(rule('.anna-messages')).not.toMatch(/container:/)
    })

    it('puts answers left in light blue and the user right in strong blue, with theme variables only', () => {
        expect(rule('.anna-message-assistant')).toMatch(/margin-right: auto;/)
        expect(rule('.anna-message-assistant')).toMatch(/background: var\(--anna-answer\);/)
        expect(rule('.anna-message-user')).toMatch(/margin-left: auto;/)
        expect(rule('.anna-message-user')).toMatch(/background: var\(--anna-own\);/)
        for (const selector of ['.anna-message-assistant', '.anna-message-user'])
            expect(rule(selector)).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    })

    it('gives the Thinking card the full answer width without a second bubble', () => {
        expect(rule('.anna-message-working')).toMatch(/width: var\(--anna-bubble-max\);/)
        expect(rule('.anna-message-working')).toMatch(/background: none;/)
        expect(rule('.anna-message-working')).toMatch(/border: 0;/)
    })

    // AT-3376: measured by browser-tests/at3376.
    it('sizes activity cards by the same rule as the bubbles, on the answer side', () => {
        const sizing = selector => rule(selector).match(/^\s*(?:max-)?width:.*$/gm)
        expect(sizing('.anna-activity-notice')).toHaveLength(2)
        expect(sizing('.anna-activity-notice')).toEqual(sizing('.anna-message'))
        // No auto or left margin that would move it off the answers' left edge.
        expect(rule('.anna-activity-notice')).toMatch(/margin: 8px 0;/)
    })
})
