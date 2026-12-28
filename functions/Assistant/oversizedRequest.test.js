'use strict'

const { MIN_KEPT_BYTES, shrinkOversizedInput } = require('./oversizedRequest')

const limit = 200000
const shrink = (input, estimatedInputTokens = 230000) => shrinkOversizedInput(input, { estimatedInputTokens, limit })

describe('shrinkOversizedInput', () => {
    test('cuts only the longest context and keeps the request, short messages and tool results whole', () => {
        const input = [
            { role: 'system', content: `START${'a'.repeat(700000)}END` },
            { role: 'system', content: 'Short instructions' },
            { type: 'function_call_output', call_id: 'c1', output: 'x'.repeat(50000) },
            { role: 'user', content: 'q'.repeat(20000) },
        ]
        const original = JSON.stringify(input)
        const result = shrink(input)
        expect(result.shortenedCount).toBe(1)
        expect(result.input[0].content).toMatch(/^START/)
        expect(result.input[0].content).toMatch(/END$/)
        expect(result.input[0].content).toContain('characters left out')
        // 230,000 tokens down to 180,000 at 4 bytes per token.
        expect(result.input[0].content.length).toBeLessThan(701000 - 200000)
        expect(result.input[0].content.length).toBeGreaterThan(490000)
        expect(result.input.slice(1)).toEqual(input.slice(1))
        expect(JSON.stringify(input)).toBe(original)
    })

    test('cuts the newest user message only when nothing else is left to cut', () => {
        const pasted = shrink([
            { role: 'system', content: 'Instructions' },
            { role: 'user', content: `Summarize: ${'p'.repeat(900000)}` },
        ])
        expect(pasted.input[0].content).toBe('Instructions')
        expect(pasted.input[1].content).toMatch(/^Summarize: /)
        expect(pasted.input[1].content).toContain('characters left out')
    })

    test('keeps images and other part fields', () => {
        const image = { type: 'input_image', image_url: 'https://example.com/a.png' }
        const text = { type: 'input_text', text: 'b'.repeat(900000), prompt_cache_breakpoint: { mode: 'explicit' } }
        const { input } = shrink([
            { role: 'user', content: [text, image] },
            { role: 'user', content: 'Go' },
        ])
        expect(input[0].content[1]).toBe(image)
        expect(input[0].content[0].prompt_cache_breakpoint).toEqual({ mode: 'explicit' })
        expect(input[0].content[0].text.length).toBeLessThan(900000)
    })

    test('never leaves half an emoji behind', () => {
        const { input } = shrink([
            { role: 'system', content: `x${'😀'.repeat(200000)}` },
            { role: 'user', content: 'Hi' },
        ])
        expect(input[0].content.isWellFormed()).toBe(true)
        expect(input[0].content).not.toContain('😀�😀')
    })

    test('changes nothing when no message is long enough to help', () => {
        const input = [{ role: 'user', content: 'x'.repeat(MIN_KEPT_BYTES) }]
        expect(shrink(input)).toEqual({ input, shortenedCount: 0 })
    })
})
