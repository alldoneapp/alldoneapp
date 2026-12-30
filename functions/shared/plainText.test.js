'use strict'

const { renderPlainText } = require('./plainText')

const TASK_URL = 'https://my.alldone.app/projects/p1/tasks/t1'
const links = { titles: new Map([[TASK_URL, 'Ship it']]), appBaseUrl: 'https://my.alldone.app' }
const render = (raw, options) => renderPlainText(raw, { links, maxLength: 1000, ...options })
const message = raw => render(raw, { isMarkdown: true, keepLines: true }).text
const tags = raw => (render(raw).parts || []).filter(({ kind }) => kind).map(({ kind, text }) => [kind, text])

const ATTACHMENT = 'EbDsQTD14ahtSR5'
const IMAGE = 'O2TI5plHBf1QfdY'

describe('text for the widgets, the watch and push notifications', () => {
    it.each([
        ['@SamM2mVOSjAVPPKweLHill#uid-1', '@Sam Hill'],
        ['hi (@SamM2mVOSjAVPPKweLHill#uid-1), bye', 'hi (@Sam Hill), bye'],
        ['@SamM2mVOSjAVPPKweLHill###https://example.com/a.png ok', '@Sam Hill ok'],
        ['ask @Anna, please', 'ask @Anna, please'],
        ['mail sam@example.com', 'mail sam@example.com'],
        ['5 @ 3', '5 @ 3'],
    ])('mention: %s', (raw, text) => expect(render(raw).text).toBe(text))

    it.each([
        ['see https://www.example.com/a/b?c=1.', 'see example.com….'],
        ['see https://example.com', 'see example.com'],
        ['(https://en.wikipedia.org/wiki/A_(b))', '(en.wikipedia.org…)'],
        [`(${TASK_URL})`, '(Ship it)'],
        [`Is it ${TASK_URL}?`, 'Is it Ship it?'],
        ['capacitor://localhost/projects/p1/tasks/t1 now', 'Ship it now'],
        [`<${TASK_URL}>`, 'Ship it'],
        [`[our **plan**](${TASK_URL})!`, 'our plan!'],
        ['[https://example.com/x](https://example.com/x)', 'example.com…'],
        ['[W](https://en.wikipedia.org/wiki/A_(b)) x', 'W x'],
        ['[#12 fix](https://example.com) and [x] done', '#12 fix and [x] done'],
        ['open notes.md', 'open notes.md'],
    ])('link: %s', (raw, text) => expect(render(raw).text).toBe(text))

    it('names files and pictures, and hashtags without their stored color', () => {
        const file = `${ATTACHMENT}https://x.y/f${ATTACHMENT}plan__v2.pdf${ATTACHMENT}false`
        const image = `${IMAGE}https://x.y/i${IMAGE}https://x.y/r${IMAGE}cat.png${IMAGE}false`
        expect(message(`${file}\n${image}`)).toBe('plan__v2.pdf\ncat.png')
        expect(tags(`${file} ${image} #ai#0070E0 #todo, ![](https://x.y/z)`)).toEqual([
            ['file', 'plan__v2.pdf'],
            ['file', 'cat.png'],
            ['hashtag', '#ai'],
            ['hashtag', '#todo'],
            ['file', 'Image'],
        ])
    })

    it('takes the Markdown signs out of a message, but not out of what a tag says', () => {
        expect(message(`# Plan\n\n\n- **@SamM2mVOSjAVPPKweLHill#uid-1**: ${TASK_URL}\n* **https://example.com**`)).toBe(
            'Plan\n\n• @Sam Hill: Ship it\n• example.com'
        )
        expect(message('a < b and c > d <b>e</b>')).toBe('a < b and c > d e')
    })

    it.each([
        ['*one* and _two_, ***three*** ~~four~~', 'one and two, three four'],
        ['2 * 3 * 4, snake_case_name and *.js', '2 * 3 * 4, snake_case_name and *.js'],
        [`*see ${TASK_URL}*`, 'see Ship it'],
        ['- [ ] open\n- [x] done', '☐ open\n☑ done'],
        ['above\n\n---\nbelow', 'above\n\nbelow'],
        ['| Name | Value |\n|:---|---:|\n| a | **1** |', 'Name · Value\na · 1'],
        ['Run `npm test`:\n```js\nrun(a || b)\n```', 'Run npm test:\nrun(a || b)'],
    ])('Markdown: %s', (raw, text) => expect(message(raw)).toBe(text))

    it('stays fast with a long text full of signs', () => {
        const start = Date.now()
        for (const sign of ['*', '_a', '|-', '- ', '`', '[(', '*a ']) message(sign.repeat(20000))
        expect(Date.now() - start).toBeLessThan(3000)
    })

    it('shortens text and parts alike, and has no parts without a tag', () => {
        const { text, parts } = render('Ask @SamM2mVOSjAVPPKweLHill#uid-1 now', { maxLength: 9 })
        expect(text).toBe('Ask @Sam…')
        expect(parts).toEqual([{ text: 'Ask ' }, { text: '@Sam…', kind: 'mention' }])
        expect(render('Just words')).toEqual({ text: 'Just words' })
        expect(render('')).toEqual({ text: '' })
    })
})
