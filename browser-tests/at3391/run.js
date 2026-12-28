/**
 * AT-3391 browser-level check: "Latest messages ↓" in assistant mode reaches the newest message on a
 * phone even while the log still coasts from the reader's last swipe.
 *
 * Drives the REAL AnnaShell, AnnaConversation, useAnnaChatScroll, anna.css and utils/virtualKeyboard.js
 * (the at3346 harness, synthetic data) on an iPhone-sized touch viewport, with the keyboard closed and
 * open, and on a desktop window. At the press the log is, in turn:
 * - at rest;
 * - coasting onwards from wherever the jump put it (`momentum`);
 * - coasting along its own path, overwriting the jump (`momentum-path`);
 * - reporting one single position 10px back (`one-report`).
 * Each has to end at the newest message, with the pill gone, and stay there. Afterwards a reader who
 * scrolls away during a jump (finger, or wheel on desktop) still keeps their place.
 *
 * Simulated, not a device: the iOS momentum is a script that writes scrollTop between the frames (iOS
 * keeps a UIScrollView decelerating when a page sets scrollTop; desktop engines have no such thing), and
 * the keyboard is a visualViewport that shrinks while a field has focus.
 * Every request that leaves the local server is aborted.
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage:
 *   node browser-tests/at3391/run.js [--webkit] [--skip-build] [--report] [--shots=<dir>]
 *   --build=<dir> runs against a bundle built earlier (another branch), without building.
 *   --report prints every case instead of stopping at the first failure.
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
const REPORT = process.argv.includes('--report')
const ENGINE = WEBKIT ? 'webkit' : 'chromium'
const BUILD = option('build') ? path.resolve(option('build')) : path.join(__dirname, '.build')
const SHOTS = option('shots') && path.resolve(option('shots'))
const SCREENS = [
    { name: 'iphone', width: 390, height: 844, touch: true },
    { name: 'iphone-keyboard', width: 390, height: 844, touch: true, keyboard: 336 },
    { name: 'desktop', width: 1280, height: 800 },
]
const MOTIONS = ['rest', 'momentum', 'momentum-path', 'one-report']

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
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })

// The keyboard rules are those of web-bundler/index.html.
const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3391 | Alldone</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
html, body, #root { margin: 0; height: 100%; width: 100%; overflow: hidden; }
#root { display: flex; }
html.app-keyboard-open { height: calc(100% - var(--app-keyboard-inset, 0px)); min-height: 0; }
html.app-keyboard-open body, html.app-keyboard-open #root { height: 100%; min-height: 0; }
#sim-keyboard { position: fixed; left: 0; right: 0; bottom: 0; display: none; align-items: center;
    justify-content: center; background: #c9ced8; color: #4b5563; font: 14px Arial; z-index: 100000; }
</style></head><body><div id="root"></div><div id="sim-keyboard">Simulated keyboard</div>
<script src="/harness.js"></script></body></html>`

const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (!url.pathname.includes('.')) {
        res.setHeader('Content-Type', 'text/html')
        res.end(HTML)
        return
    }
    const file = path.join(BUILD, url.pathname)
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) {
        res.writeHead(404).end()
        return
    }
    res.setHeader('Content-Type', file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript')
    res.end(fs.readFileSync(file))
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

// Timers, not animation frames: the positions have to land between the frames of the app's own scroll.
const startMotion = motion => {
    const log = document.querySelector('.anna-messages')
    if (motion === 'one-report') {
        const once = () => setTimeout(() => (log.scrollTop -= 10), 60)
        document.addEventListener('click', once, { once: true, capture: true })
    }
    if (!motion.startsWith('momentum')) return
    let path = log.scrollTop
    let speed = 24
    const move = () => {
        path -= speed
        log.scrollTop = motion === 'momentum-path' ? path : log.scrollTop - speed
        speed *= 0.95
        if (speed > 0.5) setTimeout(move, 16)
    }
    move()
}

const state = page =>
    page.evaluate(() => {
        const log = document.querySelector('.anna-messages')
        return {
            gap: Math.round(log.scrollHeight - log.clientHeight - log.scrollTop),
            pill: !!document.querySelector('.anna-latest'),
            keyboard: document.documentElement.classList.contains('app-keyboard-open'),
        }
    })

async function openWithPill(browser, screen) {
    const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: !!screen.touch,
        isMobile: (screen.touch && !WEBKIT) || undefined,
        deviceScaleFactor: 2,
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const origin = `http://127.0.0.1:${server.address().port}`
    await page.route('**/*', route => (route.request().url().startsWith(origin) ? route.continue() : route.abort()))
    if (screen.keyboard) await page.addInitScript(simulateKeyboard, screen.keyboard)
    await page.goto(`${origin}/?assistant=chat`)
    const input = page.getByLabel('Message Carl Code Mentor')
    await input.waitFor({ state: 'visible' })
    await page.waitForTimeout(500)
    for (let i = 1; i <= 4; i++) {
        await input.fill(`Message ${i}: ${'a longer paragraph to read again later. '.repeat(18)}`)
        await input.press('Enter')
        await page.locator('.anna-message-user').getByText(`Message ${i}:`).waitFor()
        await page.waitForTimeout(400)
    }
    // Its answer arrives below, once the reader is further up.
    await input.fill('Create a task for the launch')
    await input.press('Enter')
    await page.getByText('Creating the task…', { exact: true }).waitFor()
    // The runs of the messages above settle first, so nothing else changes during the jump.
    await page.waitForTimeout(3000)
    if (screen.keyboard) await input.focus()
    else await page.evaluate(() => document.activeElement.blur())
    await page.waitForTimeout(400)
    await page.locator('.anna-messages').evaluate(log => {
        log.scrollTop = Math.max(0, log.scrollHeight - log.clientHeight - 1200)
    })
    await page.waitForTimeout(200)
    await page.evaluate(() => window.__annaCompleteRequest())
    const pill = page.locator('.anna-latest')
    await pill.waitFor({ state: 'visible' })
    await page.waitForTimeout(300)
    const before = await state(page)
    assert.ok(before.gap > 500, `${screen.name}: the reader is further up (${before.gap}px)`)
    assert.equal(before.keyboard, !!screen.keyboard, `${screen.name}: keyboard`)
    return { context, page, errors, press: () => (screen.touch ? pill.tap() : pill.click()) }
}

async function main() {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await (WEBKIT ? webkit : chromium).launch()
    let failed = 0
    const check = (ok, message) => {
        console.log(`${ok ? 'ok  ' : 'FAIL'} ${ENGINE} ${message}`)
        if (!ok) failed++
        if (!REPORT) assert.ok(ok, message)
    }
    try {
        for (const screen of SCREENS) {
            for (const motion of MOTIONS) {
                const { context, page, press, errors } = await openWithPill(browser, screen)
                const shot = step =>
                    SHOTS &&
                    page.screenshot({ path: path.join(SHOTS, `${ENGINE}-${screen.name}-${motion}-${step}.png`) })
                await shot('1-before')
                await page.evaluate(startMotion, motion)
                await press()
                await page.waitForTimeout(2600)
                const after = await state(page)
                await shot('2-after')
                check(after.gap <= 2 && !after.pill, `${screen.name}, ${motion}: ${JSON.stringify(after)}`)
                assert.deepEqual(errors, [])
                await context.close()
            }
            // The reader takes over during the jump. A finger needs the DevTools protocol.
            if (screen.touch && WEBKIT) continue
            const { context, page } = await openWithPill(browser, screen)
            const log = await page.locator('.anna-messages').boundingBox()
            const x = log.x + log.width / 2
            const y = log.y + log.height / 3
            const cdp = screen.touch ? await context.newCDPSession(page) : null
            if (!cdp) await page.mouse.move(x, y)
            await page.evaluate(() => document.querySelector('.anna-latest').click())
            if (cdp) {
                const touch = (type, at) =>
                    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at === undefined ? [] : [{ x, y: at }] })
                await touch('touchStart', y)
                for (let move = 1; move <= 10; move++) await touch('touchMove', y + move * 20)
                await page.waitForTimeout(200)
                await touch('touchEnd')
            } else await page.mouse.wheel(0, -400)
            await page.waitForTimeout(1500)
            const { gap } = await state(page)
            check(gap > 40, `${screen.name}, reader scrolls away during the jump: gap ${gap}`)
            await context.close()
        }
    } finally {
        await browser.close()
        server.close()
    }
    if (failed) throw new Error(`${failed} case(s) failed`)
    console.log(`AT-3391 (${ENGINE}): all cases passed`)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
