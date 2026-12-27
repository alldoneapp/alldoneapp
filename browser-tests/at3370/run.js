/**
 * AT-3370: the clear × of the assistant mode composer sits on the first line of the text.
 *
 *   node browser-tests/at3370/run.js [--webkit] [--before] [--skip-build] [--build=<dir>] [--shots=<dir>]
 *
 * Drives the REAL AnnaShell, composer (Quill) and anna.css with the entry of at3346 on synthetic data.
 * In every layout, for one line, a wrapped draft and one that scrolls: the × is centred on the first
 * line, covers no text, is clear of Send and keeps its whole hit area; it empties the field without
 * sending, by mouse/tap and by keyboard, and Send still sends.
 * `--before` only reports the geometry, for a build of the old code (`--build`).
 * Every request that leaves the local server is aborted. Requirements: browser-tests/README.md.
 */
const path = require('path')
const fs = require('fs')
const http = require('http')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const ROOT = path.resolve(__dirname, '../..')
const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const BEFORE = process.argv.includes('--before')
const BUILD = path.resolve(option('build') || path.join(__dirname, '.build'))
const SHOTS = path.resolve(option('shots') || path.join(BUILD, 'screenshots'))

const SCENARIOS = [
    { name: 'desktop-both', width: 1440, height: 900, mode: '1' },
    { name: 'desktop-chat', width: 1280, height: 800, mode: 'chat' },
    { name: 'desktop-chat-dark', width: 1280, height: 800, mode: 'chat', dark: true },
    { name: 'phone-390', width: 390, height: 844, mode: 'chat', touch: true },
    { name: 'phone-320', width: 320, height: 568, mode: 'chat', touch: true },
    { name: 'phone-landscape', width: 568, height: 320, mode: 'chat', touch: true },
]
const DRAFTS = {
    line: 'Neuer Task',
    wrapped: 'Neuer Task für Alldone Product: Idee: Focus-Zeile und Co mit '.repeat(4).trim(),
    long: 'Neuer Task für Alldone Product: Idee: Focus-Zeile und Co mit '.repeat(40).trim(),
}

if (!process.argv.includes('--skip-build') && !option('build'))
    execFileSync(
        path.join(ROOT, 'web-bundler/node_modules/.bin/webpack'),
        [
            '--config',
            path.join(ROOT, 'browser-tests/webpack.harness.js'),
            '--mode',
            'development',
            '--no-cache',
            '--env',
            `harnessEntry=${path.join(ROOT, 'browser-tests/at3346/harness.entry.js')}`,
            '--env',
            `harnessOut=${BUILD}`,
            '--env',
            `harnessSetup=${path.join(ROOT, 'browser-tests/anna-workspace/webpack.setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
fs.mkdirSync(SHOTS, { recursive: true })

// The flex-basis reset is that of web-bundler/index.html.
const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3370 | Alldone</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex}
*{flex-basis:auto!important}</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost')
    if (!pathname.includes('.')) return res.setHeader('Content-Type', 'text/html').end(HTML)
    const file = path.join(BUILD, pathname)
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) return res.writeHead(404).end()
    res.setHeader('Content-Type', file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript')
    res.end(fs.readFileSync(file))
})

const measure = page =>
    page.evaluate(() => {
        const button = document.querySelector('.anna-rich-composer [data-testid="clear-text-button"]')
        const editor = document.querySelector('.anna-rich-composer .ql-editor')
        const box = button.getBoundingClientRect()
        const icon = button.querySelector('svg').getBoundingClientRect()
        const send = document.querySelector('.anna-composer-actions .anna-send').getBoundingClientRect()
        const field = document.querySelector('.anna-composer-field').getBoundingClientRect()
        const paragraph = editor.querySelector('p')
        const lineTop = paragraph.getBoundingClientRect().top
        // The band's parent is the visible frame of the text, which clips and scrolls it.
        const frame = button.parentElement.parentElement.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(paragraph)
        const lines = [...range.getClientRects()].filter(rect => rect.width > 0)
        const middle = rect => rect.top + rect.height / 2
        const centre = icon.left + icon.width / 2
        // The rows of the button that take a press (the field's frame clips what sticks out).
        let hit = 0
        for (let y = Math.floor(box.top); y < box.bottom; y++)
            if (button.contains(document.elementFromPoint(centre, y + 0.5))) hit++
        const round = value => Math.round(value * 10) / 10
        return {
            // From the centre of the first 24px line; a scrolled draft has it above the frame.
            belowLine: round(middle(icon) - (lineTop + 12)),
            belowFrameLine: round(middle(icon) - (frame.top + 12)),
            scrolled: lineTop < frame.top - 1,
            gapToText: round(icon.left - Math.max(...lines.map(line => line.right))),
            gapToSend: round(send.top - icon.bottom),
            besideSend: round(centre - (send.left + send.width / 2)),
            insideField: icon.top >= field.top && icon.right <= field.right,
            iconVisible: [icon.top + 1, icon.bottom - 1].every(y =>
                button.contains(document.elementFromPoint(centre, y))
            ),
            hitHeight: hit,
            fieldHeight: round(field.height),
            sendOnScreen: send.bottom <= window.innerHeight,
        }
    })

async function run(browser, { name, width, height, mode, touch, dark }) {
    const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: !!touch,
        deviceScaleFactor: 2,
        locale: 'de-DE',
        colorScheme: dark ? 'dark' : 'light',
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const origin = `http://127.0.0.1:${server.address().port}`
    await page.route('**/*', route => (route.request().url().startsWith(origin) ? route.continue() : route.abort()))
    await page.goto(`${origin}/?assistant=${mode}`)
    const editor = page.locator('.anna-rich-composer .ql-editor')
    const clear = page.locator('.anna-rich-composer').getByTestId('clear-text-button')
    const press = locator => (touch ? locator.tap() : locator.click())
    const messages = page.locator('.anna-message-user')
    await editor.waitFor({ state: 'visible' })
    await page.waitForTimeout(500)
    assert.equal(await clear.count(), 0, `${name}: no × in an empty field`)
    const sentBefore = await messages.count()

    for (const [draft, text] of Object.entries(DRAFTS)) {
        await press(editor)
        await page.keyboard.insertText(text)
        await page.waitForTimeout(350)
        const at = `${name}, ${draft}`
        const state = await measure(page)
        await page.locator('.anna-composer').screenshot({ path: path.join(SHOTS, `${name}-${draft}.png`) })
        console.log(at.padEnd(28), JSON.stringify(state))
        if (!BEFORE) {
            // A draft that has scrolled to its caret (engines differ) leaves the × at the top of the field.
            const offset = state.scrolled ? state.belowFrameLine : state.belowLine
            assert.ok(Math.abs(offset) <= 1, `${at}: × is ${offset}px below the first line`)
            assert.ok(state.gapToText >= 2, `${at}: × covers text`)
            assert.ok(state.gapToSend >= 8, `${at}: × is too close to Send`)
            assert.ok(state.insideField && state.iconVisible, `${at}: × is cut off`)
            assert.ok(state.hitHeight >= 24, `${at}: the hit area is ${state.hitHeight}px high`)
            assert.ok(state.sendOnScreen, `${at}: Send is off screen`)
        }

        if (draft === 'wrapped') {
            await clear.focus()
            await page.keyboard.press('Space')
        } else await press(clear)
        await page.waitForTimeout(250)
        assert.equal((await editor.innerText()).trim(), '', `${at}: × empties the field`)
        assert.equal(await clear.count(), 0, `${at}: × is gone`)
        assert.ok(await editor.evaluate(node => document.activeElement === node), `${at}: the field has the focus`)
        assert.equal(await messages.count(), sentBefore, `${at}: × sends nothing`)
    }

    await page.keyboard.insertText('Senden geht weiter')
    await press(page.locator('.anna-composer-actions .anna-send'))
    await messages.getByText('Senden geht weiter', { exact: true }).waitFor()
    assert.deepEqual(errors, [], `${name}: page errors`)
    await context.close()
}

;(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const engine = process.argv.includes('--webkit') ? 'webkit' : 'chromium'
    const browser = await playwright[engine].launch()
    try {
        for (const scenario of SCENARIOS) await run(browser, scenario)
        console.log(BEFORE ? 'Reported only (--before)' : `AT-3370 passed (${engine})`)
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exitCode = 1
})
