/**
 * AT-3317: a generated task card (show_ui ObjectCard / ObjectList, a task tool card) opens its task in
 * every chat: task, note, topic and contact chats, the task comment popup and Assistant Mode.
 *
 *   node browser-tests/at3317/run.js [--skip-build] [--shots <dir>] [--expect-broken]
 *
 * Needs `web-bundler/node_modules`, the `replacement_node_modules` overlay and Playwright with WebKit
 * and Chromium (PLAYWRIGHT_MODULE selects an external install). Every request that does not go to the
 * local harness server is aborted, so nothing reaches Firebase or any other service.
 *
 * WebKit and Chromium; touch taps at the iPhone Duo's outer (466×678) and inner (951×669) display
 * sizes and a 390×844 phone, mouse clicks at 1280×900. For every card row:
 *   - it is a real link (`<a href>` to the task at the app's link origin);
 *   - chat views: the app's router opens `/projects/<p>/tasks/<t>/properties`, the page does not load;
 *   - comment popup: the cards are drawn (with Done / Postpone), a tap closes the popup, then opens
 *     the task;
 *   - Assistant Mode (Anna only, also with the emulated iOS shell origin): Anna opens the task beside
 *     the chat or in the App view, and nothing navigates the app hidden behind Anna; the same from a
 *     card inside the task chat popup over Anna.
 * `--expect-broken` asserts the reported defect instead (run it on the code before the fix): in Anna a
 * tap only moves the hidden app, and the popup draws no card.
 * This is browser emulation, not a device test: see README.md.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
// AT3317_BUILD_DIR: a second build, e.g. of the code before the fix for --expect-broken (README.md).
const BUILD_DIR = process.env.AT3317_BUILD_DIR
    ? path.resolve(process.env.AT3317_BUILD_DIR)
    : path.join(__dirname, '.build')
const shotsArg = process.argv.indexOf('--shots')
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(BUILD_DIR, 'screenshots')
const EXPECT_BROKEN = process.argv.includes('--expect-broken')

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3317</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,#root{margin:0;min-height:100%;width:100%}#root{display:flex;flex-direction:column}</style>
</head><body><div id="root"></div><script src="/harness.js"></script></body></html>`

if (!process.argv.includes('--skip-build')) {
    execFileSync(
        path.join(ROOT, 'web-bundler', 'node_modules', '.bin', 'webpack'),
        [
            '--config',
            path.join(ROOT, 'browser-tests', 'webpack.harness.js'),
            '--mode',
            'development',
            '--env',
            `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${BUILD_DIR}`,
            '--env',
            `harnessSetup=${path.join(__dirname, 'setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)

const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.ttf': 'font/ttf', '.png': 'image/png' }
const serve = () =>
    new Promise(resolve => {
        const server = http.createServer((req, res) => {
            const url = decodeURIComponent(req.url.split('?')[0])
            const file = path.join(BUILD_DIR, url === '/' ? 'index.html' : url)
            if (!file.startsWith(BUILD_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
                res.writeHead(404).end()
                return
            }
            res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream')
            res.end(fs.readFileSync(file))
        })
        server.listen(0, '127.0.0.1', () => resolve(server))
    })

const SIZES = [
    { name: 'duo-outer', viewport: { width: 466, height: 678 }, touch: true, mobile: true },
    { name: 'duo-inner', viewport: { width: 951, height: 669 }, touch: true, mobile: false },
    { name: 'phone', viewport: { width: 390, height: 844 }, touch: true, mobile: true },
    { name: 'desktop', viewport: { width: 1280, height: 900 }, touch: false, mobile: false },
]
const TASK_PATH = /^\/projects\/proj-1\/tasks\/task-[abc]\/properties$/
const CARD = '[data-testid="chat-ui-object-card"]'

const SHOT_CASES = new Set([
    'chromium desktop chat tasks',
    'webkit duo-outer chat notes',
    'webkit duo-inner chat topics',
    'webkit duo-outer popup',
    'webkit duo-outer popup dark',
    'webkit duo-outer anna shell',
    'webkit duo-outer anna popup',
    'chromium desktop anna',
])

async function main() {
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}/`
    const results = []
    try {
        for (const engineName of ['webkit', 'chromium']) {
            const browser = await playwright[engineName].launch()
            try {
                for (const size of SIZES) {
                    const context = await browser.newContext({
                        viewport: size.viewport,
                        hasTouch: size.touch,
                        isMobile: size.touch && engineName === 'chromium',
                        deviceScaleFactor: 2,
                    })
                    await context.route('**/*', route =>
                        route.request().url().startsWith(base) ? route.continue() : route.abort()
                    )
                    const page = await context.newPage()
                    const errors = []
                    // The placeholder env (browser-tests/env.harness) has no Firebase key; nothing connects.
                    page.on(
                        'pageerror',
                        error => !/auth\/invalid-api-key/.test(error.message) && errors.push(error.message)
                    )

                    const open = async query => {
                        await page.goto(`${base}?${query}${size.mobile ? '&screen=mobile' : ''}`)
                        await page.waitForFunction(() => window.harnessReady === true)
                        await page.waitForTimeout(400)
                    }
                    const press = async handle => {
                        await handle.scrollIntoViewIfNeeded()
                        if (size.touch) await handle.tap()
                        else await handle.click()
                        await page.waitForTimeout(250)
                    }
                    const state = () =>
                        page.evaluate(() => ({
                            opened: window.__opened || [],
                            anna: window.__annaOpened || [],
                            hidden: window.__hiddenNavigation || [],
                            popup: typeof window.__popupOpen === 'function' ? window.__popupOpen() : null,
                            href: window.location.href,
                        }))
                    const describeCards = scope =>
                        page.$$eval(`${scope} ${CARD}`, nodes =>
                            nodes.map(node => ({ tag: node.tagName, href: node.getAttribute('href') }))
                        )
                    const shot = async (label, locator) => {
                        if (!SHOT_CASES.has(label)) return
                        const file = path.join(SHOTS, `${label.replace(/ /g, '-')}.png`)
                        await (locator || page).screenshot({ path: file })
                    }
                    const pathOf = href => (href ? new URL(href, 'https://x').pathname : null)

                    // 1. The chat of a detail view, in all four object types.
                    for (const type of ['tasks', 'notes', 'topics', 'contacts']) {
                        await open(`view=chat&type=${type}`)
                        await page.waitForSelector(CARD)
                        await page.waitForFunction(sel => document.querySelectorAll(sel).length >= 4, CARD)
                        const cards = await describeCards('')
                        assert.equal(cards.length, 4, `${type}: 3 rows on the model card + 1 tool card`)
                        await shot(`${engineName} ${size.name} chat ${type}`)
                        // The task tool card keeps its Done / Postpone actions.
                        assert.equal(await page.locator('[data-testid="chat-ui-button"]').count(), 2)
                        const before = page.url()
                        for (let index = 0; index < cards.length; index++) {
                            if (!EXPECT_BROKEN) {
                                assert.equal(cards[index].tag, 'A', `${type}: card ${index} is a link`)
                                assert.match(pathOf(cards[index].href), TASK_PATH)
                            }
                            await press((await page.$$(CARD))[index])
                            const after = await state()
                            assert.equal(after.href, before, `${type}: no page load`)
                            assert.match(after.opened.at(-1) || '', TASK_PATH, `${type}: card ${index} opened`)
                            if (!EXPECT_BROKEN) assert.equal(after.opened.at(-1), pathOf(cards[index].href))
                        }
                        results.push(`${engineName} ${size.name} chat ${type}: ${cards.length} cards open their task`)
                    }

                    // 2. The task comment popup outside Anna.
                    for (const dark of [false, true]) {
                        await open(`view=popup${dark ? '&dark=1' : ''}`)
                        await page.waitForSelector('[data-testid="feed-comment-bubble"]')
                        await page.waitForTimeout(400)
                        const cards = await describeCards('')
                        if (EXPECT_BROKEN) {
                            assert.equal(cards.length, 0, 'before the fix the popup draws no card')
                            results.push(`${engineName} ${size.name} popup: no cards (broken, as reported)`)
                            break
                        }
                        assert.equal(cards.length, 4, 'the popup draws the same cards as the chat')
                        assert.equal(await page.locator('[data-testid="chat-ui-button"]').count(), 2)
                        await shot(`${engineName} ${size.name} popup${dark ? ' dark' : ''}`)
                        if (dark) continue
                        for (let index = 0; index < cards.length; index++) {
                            if (index > 0) {
                                await open('view=popup')
                                await page.waitForSelector(CARD)
                                await page.waitForTimeout(300)
                            }
                            await press((await page.$$(CARD))[index])
                            await page.waitForTimeout(200)
                            const after = await state()
                            assert.equal(after.popup, false, `popup card ${index}: the popup closed`)
                            assert.equal(after.opened.at(-1), pathOf(cards[index].href), `popup card ${index} opened`)
                        }
                        results.push(`${engineName} ${size.name} popup: ${cards.length} cards, tap closes and opens`)
                    }

                    // 3. Assistant Mode, Anna only, in a browser and with the iOS shell's origin.
                    for (const shell of [false, true]) {
                        await open(`view=anna${shell ? '&shell=1' : ''}`)
                        await page.waitForSelector(CARD)
                        await page.waitForFunction(sel => document.querySelectorAll(sel).length >= 4, CARD)
                        const cards = await describeCards('.anna-messages')
                        assert.equal(cards.length, 4)
                        await shot(`${engineName} ${size.name} anna${shell ? ' shell' : ''}`)
                        for (let index = 0; index < cards.length; index++) {
                            await press((await page.$$(`.anna-messages ${CARD}`))[index])
                        }
                        const after = await state()
                        if (EXPECT_BROKEN) {
                            assert.equal(after.anna.length, 0, 'before the fix Anna never sees the card')
                            assert.equal(after.hidden.length, cards.length, 'only the hidden app moved')
                            results.push(
                                `${engineName} ${size.name} anna${shell ? ' shell' : ''}: hidden app only (broken, as reported)`
                            )
                            continue
                        }
                        assert.deepEqual(after.hidden, [], 'nothing moves the app hidden behind Anna')
                        assert.deepEqual(
                            after.anna,
                            cards.map(card => pathOf(card.href)),
                            'Anna opened every card'
                        )
                        results.push(
                            `${engineName} ${size.name} anna${shell ? ' shell' : ''}: ${cards.length} cards open through Anna`
                        )
                    }

                    // 4. A card in the task chat popup over Anna.
                    if (!EXPECT_BROKEN) {
                        await open('view=anna&popup=1')
                        await page.waitForSelector('[data-testid="feed-comment-bubble"]')
                        await page.waitForFunction(sel => document.querySelectorAll(sel).length >= 8, CARD)
                        await shot(`${engineName} ${size.name} anna popup`)
                        const inPopup = (await page.$$(CARD)).length - 4
                        assert.equal(inPopup, 4, 'the popup over Anna draws the cards')
                        const handles = await page.$$(CARD)
                        const target = handles[handles.length - 1]
                        const href = await target.getAttribute('href')
                        await press(target)
                        await page.waitForTimeout(200)
                        const after = await state()
                        assert.equal(after.popup, false, 'the popup closed')
                        assert.deepEqual(after.hidden, [], 'nothing moved the hidden app')
                        assert.deepEqual(after.anna, [pathOf(href)], 'Anna opened the task')
                        results.push(`${engineName} ${size.name} anna popup: tap closes the popup, Anna opens the task`)
                    }

                    assert.deepEqual(errors, [], `${engineName} ${size.name}: page errors`)
                    await context.close()
                }
            } finally {
                await browser.close()
            }
        }
    } finally {
        server.close()
    }
    results.forEach(line => console.log(`PASS ${line}`))
    console.log(`\n${results.length} checks passed${EXPECT_BROKEN ? ' (--expect-broken)' : ''}. Screenshots: ${SHOTS}`)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
