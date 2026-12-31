/**
 * AT-3438 browser-level check: every chat transcript offers a floating arrow back to the newest message
 * whenever the reader is not at its true end.
 *
 * Drives the REAL components on synthetic data: ChatBoard in the task chat tab (`chat`; the same
 * component serves topics, goals, notes, contacts, users, skills, assistants and artifacts), the comment
 * popup (`popup`) and the assistant chat (`anna`), each on a desktop window and an iPhone-sized touch
 * viewport. Every request that leaves the local server is aborted.
 *
 * Simulated, not a device: the keyboard is a visualViewport that shrinks while a field has focus, and iOS
 * momentum is a script that writes scrollTop between the frames (as in AT-3391).
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 *   node browser-tests/at3438/run.js [--skip-build] [--shots=<dir>] [--only=chat|popup|anna]
 */
const path = require('path')
const fs = require('fs')
const http = require('http')
const { execFileSync } = require('child_process')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const ROOT = path.resolve(__dirname, '../..')
const BUILD = path.join(__dirname, '.build')
const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const SHOTS = option('shots') && path.resolve(option('shots'))
const SURFACES = option('only') ? [option('only')] : ['chat', 'popup', 'anna']
const SCREENS = {
    desktop: { width: 1280, height: 800 },
    iphone: { width: 390, height: 844, touch: true },
}
const KEYBOARD = 336
const LABEL = 'Zur neuesten Nachricht springen'

if (!process.argv.includes('--skip-build'))
    for (const surface of SURFACES)
        execFileSync(
            path.join(ROOT, 'web-bundler/node_modules/.bin/webpack'),
            [
                ...['--config', path.join(ROOT, 'browser-tests/webpack.harness.js')],
                ...['--mode', 'development', '--no-cache'],
                ...['--env', `harnessEntry=${path.join(__dirname, `${surface}.entry.js`)}`],
                ...['--env', `harnessOut=${path.join(BUILD, surface)}`],
                ...['--env', `harnessSetup=${path.join(__dirname, 'setup.js')}`],
            ],
            {
                cwd: path.join(ROOT, 'web-bundler'),
                stdio: 'inherit',
                env: { ...process.env, AT3438_SURFACE: surface },
            }
        )
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })

// The reset and the keyboard rules are those of web-bundler/index.html.
const html = surface => `<!doctype html><html><head><meta charset="utf-8"><title>AT-3438 | Alldone</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
html, body, #root { margin: 0; height: 100%; width: 100%; overflow: hidden; }
#root { display: flex; ${surface === 'popup' ? 'flex-direction: column;' : ''} }
* { flex-basis: auto !important; }
html.app-keyboard-open { height: calc(100% - var(--app-keyboard-inset, 0px)); min-height: 0; }
html.app-keyboard-open body, html.app-keyboard-open #root { height: 100%; min-height: 0; }
#sim-keyboard { position: fixed; left: 0; right: 0; bottom: 0; display: none; align-items: center;
    justify-content: center; background: #c9ced8; color: #4b5563; font: 14px Arial; z-index: 100000; }
</style></head><body><div id="root"></div><div id="sim-keyboard">Simulierte Tastatur</div>
<script>window.__surface = '${surface}'</script><script src="harness.js"></script></body></html>`

const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost')
    const surface = SURFACES.find(name => pathname.startsWith(`/${name}/`)) || SURFACES.find(() => true)
    const file = path.join(BUILD, pathname)
    if (!path.extname(pathname)) {
        res.setHeader('Content-Type', 'text/html')
        res.end(html(surface).replace('src="harness.js"', `src="/${surface}/harness.js"`))
    } else if (file.startsWith(BUILD) && fs.existsSync(file)) {
        res.setHeader('Content-Type', file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript')
        res.end(fs.readFileSync(file))
    } else {
        // Assets are requested from the root, whichever bundle they belong to.
        const asset = SURFACES.map(name => path.join(BUILD, name, pathname)).find(name => fs.existsSync(name))
        if (!asset) return res.writeHead(404).end()
        res.end(fs.readFileSync(asset))
    }
})

// iOS: the keyboard covers the page while a field has focus, and only visualViewport says so.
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

const installHelpers = () => {
    const scrolls = el => el.scrollHeight - el.clientHeight > 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)
    window.__scroller = () => {
        if (window.__surface === 'anna') return document.querySelector('.anna-messages')
        const root = document.querySelector(window.__surface === 'popup' ? '#comment-popup-thread' : '#task-dv')
        return [...(root?.querySelectorAll('*') || [])].find(
            el => scrolls(el) && !el.closest('.ql-container') && /Nachricht \d+/.test(el.textContent)
        )
    }
    window.__button = () => document.querySelector('[data-testid="chat-jump-to-latest"], .anna-latest')
    window.__state = () => {
        const log = window.__scroller()
        const button = window.__button()
        const editor = [...document.querySelectorAll('.ql-editor')].find(el => el.offsetParent)
        const box = el => {
            const { top, bottom, left, right } = el.getBoundingClientRect()
            return { top, bottom, left, right, centre: (left + right) / 2 }
        }
        return {
            gap: log ? log.scrollHeight - log.clientHeight - log.scrollTop : null,
            top: log?.scrollTop,
            shown: !!button,
            text: button ? button.innerText.replace(/[^\p{L} ]/gu, '').trim() : null,
            label: button?.getAttribute('aria-label'),
            button: button && box(button),
            log: log && box(log),
            editor: editor && box(editor),
            editing: !!editor && editor.contains(document.activeElement),
            // What a finger on the button's centre really hits.
            hit:
                !!button &&
                button.contains(
                    document.elementFromPoint(box(button).centre, (box(button).top + box(button).bottom) / 2)
                ),
        }
    }
    // Counts how often the button is there, frame by frame, to catch a flash.
    window.__watch = () => {
        const seen = { frames: 0, shown: 0, maxGap: 0 }
        let running = true
        const tick = () => {
            if (!running) return
            seen.frames++
            if (window.__button()) seen.shown++
            seen.maxGap = Math.max(seen.maxGap, window.__state().gap)
            requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
        window.__stopWatch = () => {
            running = false
            return seen
        }
    }
}

let failed = 0
let passed = 0
const check = (ok, name, detail) => {
    console.log(`${ok ? '  ok  ' : '  FAIL'} ${name}${ok ? '' : ` ${JSON.stringify(detail)}`}`)
    if (ok) passed++
    else failed++
}

async function open(browser, surface, screenName, { query = {}, keyboard = false } = {}) {
    const screen = SCREENS[screenName]
    const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: !!screen.touch,
        isMobile: !!screen.touch,
        deviceScaleFactor: 2,
        locale: 'de-DE',
    })
    const page = await context.newPage()
    const errors = []
    // Firestore's aborted transport reports a bare `Event` (as in AT-3328).
    page.on(
        'pageerror',
        error =>
            !/^(Event|(FirebaseError: )?(not-found|unavailable).*)$/.test(error.message) && errors.push(error.message)
    )
    const origin = `http://127.0.0.1:${server.address().port}`
    await page.route('**/*', route => (route.request().url().startsWith(origin) ? route.continue() : route.abort()))
    if (keyboard) await page.addInitScript(simulateKeyboard, KEYBOARD)
    await page.addInitScript(installHelpers)
    const params = new URLSearchParams({
        mode: 'light',
        ...(surface === 'chat' && screen.touch && { mobile: '1' }),
        ...(surface === 'anna' && { assistant: 'chat' }),
        ...query,
    })
    await page.goto(`${origin}/${surface}/?${params}`)
    if (surface === 'popup') await page.locator('[data-testid="open-popup"]').click({ timeout: 60000 })
    await page.waitForFunction(() => window.__scroller() && document.querySelector('.ql-editor'), null, {
        timeout: 60000,
    })
    await page.waitForTimeout(1500)
    if (!keyboard) await page.evaluate(() => document.activeElement?.blur())
    await page.waitForTimeout(500)
    const press = async () => {
        const { button } = await page.evaluate(() => window.__state())
        const y = (button.top + button.bottom) / 2
        if (screen.touch) await page.touchscreen.tap(button.centre, y)
        else await page.mouse.click(button.centre, y)
    }
    return {
        page,
        errors,
        press,
        close: () => context.close(),
        state: () => page.evaluate(() => window.__state()),
        // A position the reader scrolled to; the scroll event is real.
        awayBy: async distance => {
            await page.evaluate(value => {
                const log = window.__scroller()
                if (value) log.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, bubbles: true }))
                log.scrollTop = log.scrollHeight - log.clientHeight - value
            }, distance)
            await page.waitForTimeout(500)
        },
        shot: name => SHOTS && page.screenshot({ path: path.join(SHOTS, `${surface}-${screenName}-${name}.png`) }),
    }
}

async function surfaceCases(browser, surface, screenName) {
    const name = text => `${surface}/${screenName}: ${text}`
    const { touch } = SCREENS[screenName]
    const far = surface === 'popup' ? 250 : 900
    const t = await open(browser, surface, screenName)
    let s = await t.state()
    check(s.gap <= 1 && !s.shown, name('opens at the end, no arrow'), s)
    await t.shot('1-end')

    await t.awayBy(20)
    s = await t.state()
    check(s.shown && !s.text && s.label === LABEL, name('20px from the end: the arrow, with its label'), s)

    await t.awayBy(far)
    s = await t.state()
    check(s.shown && !s.text && s.hit, name('further up: the arrow, and nothing covers it'), s)
    check(s.button.bottom <= s.editor.top, name('the arrow is above the message field'), s)
    check(Math.abs(s.button.centre - (s.log.left + s.log.right) / 2) <= 10, name('the arrow is centred'), s)
    await t.shot('2-arrow')
    await t.press()
    await t.page.waitForTimeout(1200)
    s = await t.state()
    check(s.gap <= 1 && !s.shown, name('pressing it goes to the true end and it is gone'), s)

    await t.awayBy(far)
    await t.awayBy(0)
    s = await t.state()
    check(s.gap <= 1 && !s.shown, name('scrolling down by hand takes it away'), s)

    // A long answer that streams in while the reader is at the end.
    await t.page.evaluate(() => {
        window.__thread.append('Neue Antwort:')
        window.__watch()
    })
    for (let i = 0; i < 25; i++) {
        await t.page.evaluate(() => window.__thread.growLast('Die Antwort wächst Stück für Stück weiter. '.repeat(2)))
        await t.page.waitForTimeout(80)
    }
    await t.page.waitForTimeout(800)
    const seen = await t.page.evaluate(() => window.__stopWatch())
    s = await t.state()
    check(seen.shown === 0 && s.gap <= 1, name('an answer streaming at the end never flashes it'), { seen, s })

    // A wheel or a swipe that starts on the arrow moves the chat, and is no press.
    await t.awayBy(far)
    const start = await t.state()
    const spot = { x: start.button.centre, y: (start.button.top + start.button.bottom) / 2 }
    if (touch) {
        const cdp = await t.page.context().newCDPSession(t.page)
        const send = (type, y) =>
            cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: spot.x, y }] })
        await send('touchStart', spot.y)
        for (let i = 1; i <= 10; i++) await send('touchMove', spot.y - i * 12)
        await send('touchEnd')
    } else {
        await t.page.evaluate(() => addEventListener('wheel', event => (window.__wheel = event.deltaY)))
        await t.page.mouse.move(spot.x, spot.y)
        await t.page.mouse.wheel(0, 120)
    }
    await t.page.waitForTimeout(700)
    s = await t.state()
    // Chromium's emulated wheel reports half its distance at density 2; the event's is the measure.
    const expected = touch ? 120 : await t.page.evaluate(() => window.__wheel)
    check(
        expected > 0 && Math.abs(s.top - start.top - expected) <= 16,
        name('scrolling on the arrow itself scrolls the chat'),
        {
            from: start.top,
            to: s.top,
            expected,
        }
    )

    // Something new below while the reader is further up. The popup only loads a window of comments and
    // drops the oldest one, so there the distance to the end is what must not jump to 0.
    await t.awayBy(far)
    const before = await t.state()
    await t.page.evaluate(() => window.__thread.append(`Neueste Nachricht: ${'Bitte einmal ansehen. '.repeat(12)}`))
    await t.page.waitForTimeout(500)
    s = await t.state()
    const kept = surface === 'popup' ? s.gap > 40 : Math.abs(s.top - before.top) <= 1
    const pillText = surface === 'anna' ? 'Neueste Nachrichten' : 'Neue Nachricht'
    check(s.shown && s.text === pillText && kept, name('a new message turns it into the pill, reader stays'), s)
    check(Math.abs(s.button.bottom - before.button.bottom) <= 1, name('the pill sits where the arrow was'), s)
    await t.shot('3-pill')
    await t.press()
    // The end moves while the jump is on its way.
    await t.page.waitForTimeout(100)
    await t.page.evaluate(() => window.__thread.growLast('Und noch ein nachgeladener Absatz. '.repeat(30)))
    await t.page.waitForTimeout(1500)
    s = await t.state()
    check(s.gap <= 1 && !s.shown, name('the jump reaches an end that moved meanwhile'), s)

    // iOS momentum: the log keeps coasting upwards after the tap.
    await t.awayBy(far)
    await t.page.evaluate(() => {
        const log = window.__scroller()
        let speed = 24
        const move = () => {
            log.scrollTop -= speed
            speed *= 0.95
            if (speed > 0.5) setTimeout(move, 16)
        }
        move()
    })
    await t.press()
    await t.page.waitForTimeout(2800)
    s = await t.state()
    check(s.gap <= 1 && !s.shown, name('the jump outlasts momentum'), s)

    // The reader takes over during the jump.
    if (!touch) {
        await t.awayBy(far)
        const { log } = await t.state()
        await t.press()
        await t.page.mouse.move(log.centre, log.top + 60)
        await t.page.mouse.wheel(0, -200)
        await t.page.waitForTimeout(1000)
        s = await t.state()
        check(s.gap > 100 && s.shown, name('the reader can take over during the jump'), s)

        await t.page.evaluate(() => window.__button().focus())
        await t.page.keyboard.press('Enter')
        await t.page.waitForTimeout(1200)
        s = await t.state()
        const inLog = await t.page.evaluate(() => document.activeElement === window.__scroller())
        check(s.gap <= 1 && !s.shown && inLog, name('Enter works too, the focus stays in the chat'), { s, inLog })
    }

    // Resizing: at the end it stays there without the arrow, further up the arrow stays.
    const { width, height } = SCREENS[screenName]
    await t.awayBy(0)
    await t.page.setViewportSize({ width: width - 20, height: height - 220 })
    await t.page.waitForTimeout(900)
    s = await t.state()
    check(s.gap <= 1 && !s.shown, name('resizing at the end keeps the end'), s)
    await t.awayBy(120)
    await t.page.setViewportSize({ width, height })
    await t.page.waitForTimeout(900)
    s = await t.state()
    check(s.shown === s.gap > 4 && (!s.shown || s.hit), name('resizing further up keeps it right'), s)
    check(t.errors.length === 0, name('no page errors'), t.errors)
    await t.close()

    const dark = await open(browser, surface, screenName, { query: { mode: 'dark' } })
    await dark.awayBy(far)
    check((await dark.state()).shown, name('dark mode'))
    await dark.shot('4-dark')
    await dark.close()
}

async function keyboardCases(browser, surface) {
    const name = text => `${surface}/iphone, keyboard: ${text}`
    const t = await open(browser, surface, 'iphone', { keyboard: true })
    const field = t.page.locator('.ql-editor:visible').first()
    await field.tap()
    await t.page.waitForTimeout(1200)
    let s = await t.state()
    const keyboardOpen = await t.page.evaluate(() => document.documentElement.className.includes('app-keyboard'))
    check(keyboardOpen && s.editing && s.gap <= 1 && !s.shown, name('opening it at the end shows no arrow'), s)
    await t.awayBy(surface === 'popup' ? 120 : 600)
    s = await t.state()
    check(
        s.shown && s.hit && s.button.bottom <= s.editor.top && s.button.bottom < 844 - KEYBOARD,
        name('further up, the arrow is above field and keyboard'),
        s
    )
    await t.shot('5-keyboard')
    await t.press()
    await t.page.waitForTimeout(1200)
    s = await t.state()
    check(s.gap <= 1 && !s.shown && s.editing, name('the tap reaches the end and keeps the keyboard open'), s)
    await t.close()
}

async function unreadCase(browser) {
    const t = await open(browser, 'popup', 'desktop', { query: { unread: '4' } })
    const s = await t.state()
    const divider = await t.page.evaluate(() => {
        const box = document.querySelector('[data-testid="unread-messages-divider"]')?.getBoundingClientRect()
        return box ? box.top - window.__scroller().getBoundingClientRect().top : null
    })
    check(
        divider !== null && divider >= 0 && divider <= 24 && s.shown,
        'popup: opened at the first unread, with arrow',
        {
            divider,
            s,
        }
    )
    await t.shot('6-unread')
    await t.press()
    await t.page.waitForTimeout(1200)
    const after = await t.state()
    check(after.gap <= 1 && !after.shown, 'popup: the arrow leads from the first unread to the end', after)
    await t.close()
}

async function main() {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await chromium.launch()
    try {
        for (const surface of SURFACES) {
            for (const screen of Object.keys(SCREENS)) await surfaceCases(browser, surface, screen)
            await keyboardCases(browser, surface)
            if (surface === 'popup') await unreadCase(browser)
        }
    } finally {
        await browser.close()
        server.close()
    }
    console.log(`AT-3438: ${passed} passed, ${failed} failed`)
    if (failed) process.exit(1)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
