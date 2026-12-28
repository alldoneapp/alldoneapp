/**
 * AT-3389 browser-level check: with the software keyboard up, the last card of Anna's chat ends 16px
 * above the composer (it was 40px), clear of the fade; with it closed nothing changes.
 *
 * Drives the REAL AnnaShell, AnnaConversation, activity cards, Quill composer, anna.css and
 * utils/virtualKeyboard.js (the at3346 harness, synthetic data; every other request is aborted) on an
 * iPhone, the iPhone Duo and a desktop window. Also: the chat stays at its end when the keyboard opens
 * and closes, a reader further up is not moved, the composer keeps its size, and the "Mark all as read"
 * pill keeps its room.
 *
 * Simulated, not a device: the keyboard shrinks visualViewport only (iOS up to 27.2, `inset`) or the
 * whole layout viewport (iOS 27.3, `resize`); the Duo is its measured sizes with CSS stand-ins.
 *
 *   node browser-tests/at3389/run.js [--webkit] [--skip-build] [--measure] [--build=<dir>] [--shots=<dir>]
 *   --measure prints the gaps without checking them (for a bundle from before the change).
 */
const path = require('path')
const fs = require('fs')
const http = require('http')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const ROOT = path.resolve(__dirname, '../..')
const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const WEBKIT = process.argv.includes('--webkit')
const MEASURE = process.argv.includes('--measure')
const BUILD = path.resolve(option('build') || path.join(__dirname, '.build'))
const SHOTS = path.resolve(option('shots') || path.join(BUILD, 'screenshots'))
const EDITOR = '.anna-rich-composer .ql-editor'

// `closed`/`open`: the gap from the chat's last line to the composer. In Both that line is "Looking at: …",
// whose own margin is 12px, not a card's 8px.
const DUO = { width: 466, height: 678, right: 84, keyboard: 304 }
const SCENARIOS = [
    { name: 'duo-outer', ...DUO, closed: 40 },
    { name: 'duo-outer-ios27.3', ...DUO, resize: true, closed: 40 },
    { name: 'duo-outer-light', ...DUO, light: true, closed: 40 },
    { name: 'duo-outer-landscape', width: 678, height: 466, right: 106, keyboard: 210, closed: 40 },
    { name: 'duo-inner-chat', width: 951, height: 669, right: 84, keyboard: 300, closed: 44 },
    { name: 'duo-inner-both', width: 951, height: 669, right: 84, keyboard: 300, mode: '1', closed: 44, open: 20 },
    { name: 'iphone', width: 390, height: 844, keyboard: 336, closed: 40 },
    { name: 'desktop-chat', width: 1280, height: 800, closed: 44 },
    { name: 'desktop-both', width: 1440, height: 900, mode: '1', closed: 44, open: 20 },
]

if (!process.argv.includes('--skip-build'))
    execFileSync(
        path.join(ROOT, 'web-bundler/node_modules/.bin/webpack'),
        [
            ...['--config', path.join(ROOT, 'browser-tests/webpack.harness.js'), '--mode', 'development', '--no-cache'],
            ...['--env', `harnessEntry=${path.join(ROOT, 'browser-tests/at3346/harness.entry.js')}`],
            ...['--env', `harnessOut=${BUILD}`],
            ...['--env', `harnessSetup=${path.join(ROOT, 'browser-tests/anna-workspace/webpack.setup.js')}`],
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
fs.mkdirSync(SHOTS, { recursive: true })

// The keyboard rules are those of web-bundler/index.html.
const html = right => `<!doctype html><html><head><meta charset="utf-8"><title>AT-3389 | Alldone</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
html, body, #root { margin: 0; height: 100%; width: 100%; overflow: hidden; box-sizing: border-box; }
body { padding-right: ${right}px; background: var(--ad-Surface, #fff); }
[data-safe-area-inset-probe], [data-safe-area-inset-watch="right"] { padding: 0 ${right}px 0 0 !important; }
#root { display: flex; }
html.app-keyboard-open { height: calc(100% - var(--app-keyboard-inset, 0px)); min-height: 0; }
html.app-keyboard-open body, html.app-keyboard-open #root { height: 100%; min-height: 0; }
#sim-keyboard { position: fixed; inset: auto 0 0; display: none; align-items: center; justify-content: center;
    background: #1e1e1e; color: #aaa; font: 14px Arial; z-index: 100000; }
</style></head><body><div id="root"></div><div id="sim-keyboard">Simulierte Tastatur</div>
<script src="/harness.js"></script></body></html>`
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (!url.pathname.includes('.'))
        return res.writeHead(200, { 'Content-Type': 'text/html' }).end(html(Number(url.searchParams.get('right')) || 0))
    const file = path.join(BUILD, url.pathname)
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) return res.writeHead(404).end()
    res.setHeader('Content-Type', file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript')
    res.end(fs.readFileSync(file))
})

// iOS up to 27.2: the keyboard covers the page while a field has focus; only visualViewport says so.
const simulateKeyboard = height => {
    const viewport = new EventTarget()
    let open = false
    Object.defineProperties(viewport, {
        height: { get: () => window.innerHeight - (open ? height : 0) },
        width: { get: () => window.innerWidth },
        offsetTop: { value: 0 },
        offsetLeft: { value: 0 },
        scale: { value: 1 },
    })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
    const sync = () =>
        setTimeout(() => {
            const next = !!document.activeElement?.matches('input, textarea, [contenteditable="true"]')
            if (next === open) return
            open = next
            const keyboard = document.getElementById('sim-keyboard')
            keyboard.style.height = `${height}px`
            keyboard.style.display = open ? 'flex' : 'none'
            viewport.dispatchEvent(new Event('resize'))
        }, 30)
    document.addEventListener('focusin', sync)
    document.addEventListener('focusout', sync)
}

// Red (followed) task changes arrive while the chat is open, as cards at its end.
const arrive = ({ cards, unread }) => {
    const feeds = Array.from({ length: cards }, (_, index) => ({
        id: `f${index}`,
        creatorId: 'a1',
        objectId: `task${index}`,
        objectTypes: 'tasks',
        lastChangeDate: Date.now() + index,
        entryText: 'created task',
    }))
    window.__annaActivity({
        loggedUserProjectsMap: { p1: { id: 'p1', name: 'Demo Product', index: 0 } },
        followedFeedsAmount: unread,
        followedFeedsData: { p1: feeds.slice(cards - unread) },
    })
}

const read = page =>
    page.evaluate(editor => {
        const log = document.querySelector('.anna-messages')
        const composer = document.querySelector('.anna-composer-field').getBoundingClientRect()
        const last = [...log.querySelectorAll('.anna-activity-notice, .anna-view-notice')].at(-1)
        const card = last?.getBoundingClientRect()
        const pill = document.querySelector('.anna-mark-all-read')?.getBoundingClientRect()
        const fade = document.querySelector('.anna-messages-fade')
        const round = value => Math.round(value * 10) / 10
        return {
            keyboard: document.documentElement.classList.contains('app-keyboard-visible'),
            focused: document.activeElement === document.querySelector(editor),
            gap: card && round(composer.top - card.bottom),
            fade: parseFloat(getComputedStyle(fade, '::before').height),
            pillOverCard: pill && card ? round(card.bottom - pill.top) : null,
            composerHeight: round(composer.height),
            composerBottom: round(composer.bottom),
            fromEnd: round(log.scrollHeight - log.clientHeight - log.scrollTop),
            firstMessageTop: round(log.querySelector('.anna-message').getBoundingClientRect().top),
        }
    }, EDITOR)

async function run(browser, scenario) {
    const {
        name,
        width,
        height,
        right = 0,
        keyboard = 0,
        resize,
        light,
        mode = 'chat',
        closed: closedGap,
        open: openGap = 16,
    } = scenario
    const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: !!keyboard,
        isMobile: (!!keyboard && !WEBKIT) || undefined,
        deviceScaleFactor: 2,
        locale: 'de',
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const origin = `http://127.0.0.1:${server.address().port}`
    await page.route('**/*', route =>
        route.request().url().startsWith(origin) || /^(data|blob):/.test(route.request().url())
            ? route.continue()
            : route.abort()
    )
    await page.addInitScript(
        value => {
            // The Duo's WebKit has no Viewport Segments API; the app then knows the inner display by its size.
            Object.defineProperty(window, 'viewport', { value: undefined })
            localStorage.setItem('alldone.colorMode', value)
        },
        light ? 'light' : 'dark'
    )
    if (keyboard && !resize) await page.addInitScript(simulateKeyboard, keyboard)
    await page.goto(`${origin}/?assistant=${mode}&right=${right}&language=de&taskTabs=1&assistantFocus=1`)
    await page.locator(EDITOR).waitFor({ state: 'visible' })
    await page.waitForTimeout(500)

    const settle = () => page.waitForTimeout(900)
    const openKeyboard = async () => {
        if (keyboard) await page.locator(EDITOR).tap()
        else await page.locator(EDITOR).click()
        if (resize) await page.setViewportSize({ width, height: height - keyboard })
        await settle()
        return read(page)
    }
    const closeKeyboard = async () => {
        await page.evaluate(() => document.activeElement.blur())
        if (resize) await page.setViewportSize({ width, height })
        await settle()
        return read(page)
    }
    const shot = step =>
        page.screenshot({ path: path.join(SHOTS, `${WEBKIT ? 'webkit' : 'chromium'}-${name}-${step}.png`) })

    await page.evaluate(arrive, { cards: 3, unread: 3 })
    await page.locator('.anna-activity-notice').nth(2).waitFor()
    await page.locator('.anna-mark-all-read').waitFor()
    // Start at the end like a reader who scrolled there: in Playwright's WebKit the smooth follow sometimes stops
    // short when cards arrive (before AT-3389 too), which is not what this check is about.
    await page.waitForTimeout(500)
    await page.locator('.anna-messages').evaluate(log => (log.scrollTop = log.scrollHeight))
    await closeKeyboard()
    const pill = await openKeyboard()
    await shot('pill')
    await page.evaluate(arrive, { cards: 3, unread: 0 })
    const closed = await closeKeyboard()
    await shot('closed')
    const open = await openKeyboard()
    await shot('open')
    const closedAgain = await closeKeyboard()

    // A reader further up.
    await page.locator('.anna-messages').evaluate(log => {
        log.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true }))
        log.scrollTop -= 400
    })
    await settle()
    const reading = await read(page)
    const readingOpen = await openKeyboard()

    console.info(
        `${name}: gap closed ${closed.gap}, keyboard ${open.gap}, closed again ${closedAgain.gap}, ` +
            `from end ${closed.fromEnd}/${open.fromEnd}/${closedAgain.fromEnd}, with pill ${pill.gap} (pill reaches ${pill.pillOverCard}px over the card)`
    )
    if (!MEASURE) {
        const check = (value, message) =>
            assert.ok(value, `${name}: ${message} ${JSON.stringify({ closed, open, closedAgain, pill })}`)
        const near = (a, b) => Math.abs(a - b) <= 1
        check(open.focused && open.keyboard === !!keyboard, 'the field has the focus and the keyboard is detected')
        check(near(closed.gap, closedGap) && closed.fade === 32, 'closed: the gap and the fade are as before')
        check(near(open.gap, keyboard ? openGap : closedGap), 'keyboard: the gap')
        check(open.gap >= open.fade - 0.5, 'keyboard: the last card is clear of the fade')
        check(near(closedAgain.gap, closed.gap) && closedAgain.fade === 32, 'closed again: as before')
        check(
            [closed, open, closedAgain].every(state => state.fromEnd <= 1),
            'the chat stays at its end'
        )
        check(near(open.composerHeight, closed.composerHeight), 'the composer keeps its height')
        check(near(closed.composerBottom - open.composerBottom, keyboard), 'the composer rides on the keyboard')
        check(near(pill.gap, closedGap), 'the "Mark all as read" pill keeps its room')
        check(near(reading.firstMessageTop, readingOpen.firstMessageTop), 'a reader further up is not moved')
        const real = errors.filter(message => !message.startsWith('ResizeObserver loop'))
        assert.deepEqual(real, [], `${name}: page errors`)
    }
    await context.close()
}

;(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await (WEBKIT ? webkit : chromium).launch()
    try {
        for (const scenario of SCENARIOS) await run(browser, scenario)
        if (!MEASURE) console.info(`PASS ${WEBKIT ? 'webkit' : 'chromium'}`)
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
