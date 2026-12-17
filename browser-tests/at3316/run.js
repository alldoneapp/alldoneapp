/**
 * AT-3316: in Anna on the iPhone Duo, one tap on the task chip after "Antworte im Task-Chat:" opens
 * the task's chat popup (AT-3244), also inside the iOS shell.
 *
 *   node browser-tests/at3316/run.js [--skip-build] [--shots <dir>] [--expect-broken]
 *
 * Needs `web-bundler/node_modules`, the `replacement_node_modules` overlay and Playwright with
 * WebKit and Chromium (PLAYWRIGHT_MODULE selects an external install). Every request that does not
 * go to the local harness server is aborted, so nothing reaches Firebase or any other service.
 *
 * For WebKit and Chromium, with touch taps (Duo inner display 951×669, outer display 466×678) and a
 * desktop click (1280×900), each in the emulated iOS shell (`?shell=1`) and in a plain browser:
 *   - the chip in the notice with a reply target opens the task chat popup, and nothing navigates
 *     the app hidden behind Anna;
 *   - an ordinary task chip in a message opens the task through Anna (not the popup);
 *   - the activity card about the task chat opens the popup.
 * `--expect-broken` asserts the reported defect instead (run against the code before the fix): in the
 * shell the chip has no href and the tap only navigates the hidden app.
 * The shell emulation is a browser stand-in, not a real iPhone: see README.md.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const shotsArg = process.argv.indexOf('--shots')
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(BUILD_DIR, 'screenshots')
const EXPECT_BROKEN = process.argv.includes('--expect-broken')

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3316</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex;flex-direction:column}</style>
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

const POPUP_TEXT = 'Sollen „Verschieben“ und „Erledigt“ bei genug Platz nebeneinander stehen?'
const TASK_CHAT = '/projects/proj-1/tasks/task-1/chat'
const CHIP = { notice: '[data-case="vm-notice"] a', follow: '[data-case="follow"] a' }

const state = page =>
    page.evaluate(() => ({
        popups: (window.__popupOpened || []).length,
        anna: window.__annaOpened || [],
        hidden: window.__hiddenNavigation || [],
    }))
const popupShown = page => page.evaluate(q => document.body.innerText.includes(q), POPUP_TEXT)

async function press(page, selector, touch) {
    const handle = (await page.$$(selector)).pop()
    assert.ok(handle, `${selector} exists`)
    await handle.scrollIntoViewIfNeeded()
    const box = await handle.boundingBox()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    if (touch) await page.touchscreen.tap(x, y)
    else await page.mouse.click(x, y)
    return handle
}

async function closePopup(page) {
    await page.evaluate(() => window.__closePopup())
    await page.waitForFunction(q => !document.body.innerText.includes(q), POPUP_TEXT, { timeout: 5000 })
    await page.waitForTimeout(300)
}

async function runCase(browser, base, engine, { name, viewport, touch, shell }) {
    const label = `${engine} ${name}${shell ? ' (iOS shell)' : ' (browser)'}`
    const context = await browser.newContext({ viewport, hasTouch: !!touch, deviceScaleFactor: 2 })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => {
        // With `window.Capacitor` the app never selects the local emulators (firebaseEmulators.js),
        // so Firebase starts with the placeholder env's empty API key and project id. No request
        // leaves the harness anyway; these come from that boot, not from the code under test.
        if (shell && /auth\/invalid-api-key|Invalid segment \(projects\/\/databases/.test(error.message)) return
        errors.push(error.message)
    })
    await page.route('**/*', route =>
        route.request().url().startsWith(base) ? route.continue() : route.abort('blockedbyclient')
    )
    await page.goto(`${base}/?mode=dark${shell ? '&shell=1' : ''}`)
    await page.waitForFunction(() => window.harnessReady)
    // The chip shows the task's title once its listener answered.
    await page.waitForFunction(
        () =>
            [...document.querySelectorAll('[data-case="vm-notice"] a')].some(a =>
                /Alle Texteingabe/.test(a.textContent)
            ),
        null,
        { timeout: 15000 }
    )
    await page.evaluate(() => {
        const log = document.getElementById('log')
        log.scrollTop = log.scrollHeight
    })
    await page.waitForTimeout(400)
    const href = await page.$$eval(CHIP.notice, anchors => anchors.pop().getAttribute('href'))
    const shot = suffix => path.join(SHOTS, `${engine}-${name}${shell ? '-shell' : ''}-${suffix}.png`)
    await page.screenshot({ path: shot('1-chat') })

    // 1. The chip after "Antworte im Task-Chat:".
    await press(page, CHIP.notice, touch)
    await page.waitForTimeout(1500)
    const afterNotice = await state(page)
    const opened = await popupShown(page)
    await page.screenshot({ path: shot('2-after-tap') })

    if (EXPECT_BROKEN) {
        if (shell) {
            assert.equal(href, null, `${label}: the chip has no href (defect)`)
            assert.equal(opened, false, `${label}: no popup (defect)`)
            assert.deepEqual(afterNotice.hidden, [TASK_CHAT], `${label}: only the hidden app navigated (defect)`)
        } else {
            assert.equal(opened, true, `${label}: a browser was never affected`)
        }
        await context.close()
        return { label, href, popup: opened, hiddenNavigation: afterNotice.hidden }
    }

    assert.ok(href, `${label}: the chip has an href`)
    assert.equal(opened, true, `${label}: one tap opens the task chat popup`)
    assert.equal(afterNotice.popups, 1, `${label}: exactly one popup`)
    assert.deepEqual(afterNotice.hidden, [], `${label}: the hidden app does not navigate`)
    assert.ok(!!(await page.$('.anna-chat-only')), `${label}: Anna only stays`)
    await closePopup(page)

    // 2. An ordinary task chip opens the task through Anna, not the popup.
    await press(page, CHIP.follow, touch)
    await page.waitForTimeout(800)
    const afterFollow = await state(page)
    assert.deepEqual(afterFollow.anna, [TASK_CHAT], `${label}: the ordinary chip opens the task through Anna`)
    assert.equal(afterFollow.popups, 1, `${label}: no popup for the ordinary chip`)
    assert.deepEqual(afterFollow.hidden, [], `${label}: ordinary chip does not navigate the hidden app`)

    // 3. The activity card about the task chat opens the popup.
    await press(page, '[data-case="card"] a[data-anna-activity-link]', touch)
    await page.waitForFunction(q => document.body.innerText.includes(q), POPUP_TEXT, { timeout: 5000 })
    assert.equal((await state(page)).popups, 2, `${label}: the activity card opens the popup`)
    await page.screenshot({ path: shot('3-card-popup') })
    await closePopup(page)

    assert.deepEqual(errors, [], `${label}: no page errors`)
    await context.close()
    return { label, href, popup: true }
}

const CASES = [
    { name: 'duo-inner', viewport: { width: 951, height: 669 }, touch: true },
    { name: 'duo-outer', viewport: { width: 466, height: 678 }, touch: true },
    { name: 'desktop', viewport: { width: 1280, height: 900 }, touch: false },
]

;(async () => {
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}`
    const results = []
    try {
        for (const engine of ['webkit', 'chromium']) {
            const browser = await playwright[engine].launch()
            try {
                for (const shell of [true, false])
                    for (const testCase of CASES)
                        results.push(await runCase(browser, base, engine, { ...testCase, shell }))
            } finally {
                await browser.close()
            }
        }
        console.log(JSON.stringify(results, null, 2))
        console.log(`AT-3316 harness: all checks passed${EXPECT_BROKEN ? ' (defect reproduced)' : ''}`)
    } finally {
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
