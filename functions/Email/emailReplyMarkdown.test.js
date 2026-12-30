'use strict'

const { renderEmailHtml, renderEmailText } = require('./emailReplyMarkdown')
const { isQuoteOfAnnaReply } = require('./emailForeignContent')

const bare = markdown => renderEmailHtml(markdown).replace(/ (?:style|cellpadding|cellspacing|align)="[^"]*"/g, '')

describe('renderEmailHtml', () => {
    test.each([
        ['**fett** und *kursiv*, ~~weg~~', '<p><strong>fett</strong> und <em>kursiv</em>, <s>weg</s></p>'],
        ['***beides***', '<p><strong><em>beides</em></strong></p>'],
        ['## Titel ##', '<h2>Titel</h2>'],
        ['Eins\nZwei\n\nDrei', '<p>Eins<br />Zwei</p>\n<p>Drei</p>'],
        ['Nimm `a **b**`', '<p>Nimm <code>a **b**</code></p>'],
        ['```js\nif (a < b) {}\n```', '<pre>if (a &lt; b) {}</pre>'],
        ['> Zitat', '<blockquote><p>Zitat</p></blockquote>'],
        ['A\n\n---\n\nB', '<p>A</p>\n<hr />\n<p>B</p>'],
        ['Zeile<br>zwei', '<p>Zeile<br />zwei</p>'],
        ['\\*kein Kursiv\\*', '<p>*kein Kursiv*</p>'],
    ])('%j', (markdown, html) => expect(bare(markdown)).toBe(html))

    test.each(['2 * 3 * 4', 'snake_case_name', '*.js und *.ts', '30. Dezember ist frei', 'Preis 5*', '+49 30 123'])(
        'leaves %j alone',
        text => expect(bare(text)).toBe(`<p>${text}</p>`)
    )

    test('lists: nested, loose, and going on after a paragraph', () => {
        expect(bare('- a\n  - b\n    - c\n- d')).toBe(
            '<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li><li>d</li></ul>'
        )
        expect(bare('1. a\n\n2. b\n\n30. Dezember')).toBe('<ol><li>a</li><li>b</li></ol>\n<p>30. Dezember</p>')
        expect(bare('1. a\n\nText\n\n2. b')).toBe('<ol><li>a</li></ol>\n<p>Text</p>\n<ol start="2"><li>b</li></ol>')
        expect(bare('Liste:\n- a\n- b')).toBe('<p>Liste:</p>\n<ul><li>a</li><li>b</li></ul>')
    })

    test('tables become real tables', () => {
        expect(bare('| A | B |\n|---|--:|\n| 1 | **2** |\n| x \\| y |')).toBe(
            '<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td><strong>2</strong></td></tr><tr><td>x | y</td><td></td></tr></table>'
        )
        expect(bare('a | b')).toBe('<p>a | b</p>')
    })

    test('links: named, bare and inside bold', () => {
        expect(bare('[Task](https://my.alldone.app/a_b_c?x=1&y=2)')).toBe(
            '<p><a href="https://my.alldone.app/a_b_c?x=1&amp;y=2">Task</a></p>'
        )
        expect(bare('(siehe https://example.com/a).')).toBe(
            '<p>(siehe <a href="https://example.com/a">https://example.com/a</a>).</p>'
        )
        expect(bare('**https://example.com**')).toContain('<strong><a href="https://example.com">')
        expect(bare('[Wiki](https://de.wikipedia.org/wiki/A_(B))')).toContain(
            'href="https://de.wikipedia.org/wiki/A_(B)"'
        )
    })

    test('never passes on HTML, scripts or images', () => {
        const html = renderEmailHtml(
            '<img src=x onerror=alert(1)> [a](javascript:alert(1)) ![b](https://evil.test/p.png?d=1) [c](https://x.test/"onclick="y)'
        )
        expect(html).not.toMatch(/<img|<script|href="javascript|" ?onclick="/)
        expect(html).toContain('<a href="https://evil.test/p.png?d=1"')
    })

    test('a label that names another site shows the real address', () => {
        expect(bare('[www.bank.de](https://evil.test/x)')).toContain('</a> (https://evil.test/x)')
        expect(bare('[bank.de](https://www.bank.de/x)')).not.toContain('(https')
    })

    test('stays fast on hostile input', () => {
        const start = Date.now()
        for (const part of ['*a ', '[', '`', '**a', '_a ', '- ', '> ', '| a ', '<br', '~~a']) {
            renderEmailHtml(part.repeat(5000))
        }
        renderEmailHtml('- a\n\n'.repeat(3000))
        expect(Date.now() - start).toBeLessThan(5000)
    })
})

describe('renderEmailText', () => {
    const markdown =
        '## Heute\n\n1. **Release** prüfen\n1. [Demo](https://x.test/a) vorbereiten\n\n| A | B |\n|---|---|\n| 1 | 2 |'

    test('is what the reader sees', () => {
        expect(renderEmailText(markdown)).toBe(
            'Heute\n\n1. Release prüfen\n2. Demo <https://x.test/a> vorbereiten\n\nA | B\n1 | 2'
        )
    })

    test('a quote of the formatted mail is recognised as Anna’s own text', () => {
        const quote =
            '> *Heute*\n>\n>    1. *Release* prüfen\n>    2. Demo <https://x.test/a> vorbereiten\n>\n> A B\n> 1 2'
        expect(isQuoteOfAnnaReply(quote, renderEmailText(markdown))).toBe(true)
        expect(isQuoteOfAnnaReply(quote, markdown)).toBe(false)
    })
})
