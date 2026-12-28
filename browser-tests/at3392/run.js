/**
 * AT-3392 browser-level check: on the iPhone Duo the task pill floats over the assistant's chat.
 *
 * Drives the REAL AnnaShell, top bars, AnnaFocusTask, AnnaConversation and anna.css (on the at3346 harness,
 * synthetic data; every other request is aborted) on the Duo's displays, an iPhone and a desktop window:
 * - the chat starts at the top, without a strip above it, and messages pass behind the pill;
 * - at the top of the scroll range the first item is clear of the pill and of the fade;
 * - a touch beside the pill belongs to the chat: it hits the messages and scrolls them;
 * - a tap on the pill opens the open task list; its count and accessible name are there;
 * - a notice at the top of the chat starts below the pill; a VM in front keeps the pill on its own line;
 * - without a status-bar column the pill stays in its bar.
 *
 * Simulated, not a device: the Duo is its measured sizes with CSS stand-ins for the safe areas. Touch
 * swipes are real input events in Chromium (CDP); Playwright's WebKit can only tap, so there the log is
 * scrolled by script and the swipe is skipped.
 *
 *   node browser-tests/at3392/run.js [--webkit] [--skip-build] [--build=<dir>] [--shots=<dir>]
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
const BUILD = path.resolve(option('build') || path.join(__dirname, '.build'))
const SHOTS = path.resolve(option('shots') || path.join(BUILD, 'screenshots'))

// `pill`: where its top left corner stands. `layoutTop`: where the chat (or its card) starts.
const SCENARIOS = [
    { name: 'duo-outer', width: 466, height: 678, right: 84, pill: [16, 10], layoutTop: 0 },
    { name: 'duo-outer-light', width: 466, height: 678, right: 84, light: true, pill: [16, 10], layoutTop: 0 },
    { name: 'duo-outer-landscape', width: 678, height: 466, right: 106, pill: [16, 10], layoutTop: 0 },
    { name: 'duo-outer-landscape-left', width: 678, height: 466, left: 84, pill: [100, 10], layoutTop: 0 },
    { name: 'duo-inner-portrait', width: 669, height: 951, top: 84, pill: [16, 94], layoutTop: 84 },
    { name: 'duo-inner-chat', width: 951, height: 669, right: 84, pill: [47, 31], layoutTop: 20 },
    { name: 'duo-inner-both', width: 951, height: 669, right: 84, mode: '1', pill: [27, 21], layoutTop: 10 },
    { name: 'iphone', width: 390, height: 844, floats: false },
    { name: 'desktop-chat', width: 1280, height: 800, touch: false, floats: false },
    { name: 'desktop-both', width: 1440, height: 900, touch: false, mode: '1', floats: false },
]

if (!process.argv.includes('--skip-build'))
    execFileSync(
        path.join(ROOT, 'web-bundler/node_modules/.bin/webpack'),
        [
            ...['--config', path.join(ROOT, 'browser-tests/webpack.harness.js'), '--mode', 'development', '--no-cache'],
            ...['--env', `harnessEntry=${path.join(ROOT, 'browser-tests/at3392/harness.entry.js')}`],
            ...['--env', `harnessOut=${BUILD}`],
            ...['--env', `harnessSetup=${path.join(ROOT, 'browser-tests/anna-workspace/webpack.setup.js')}`],
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
fs.mkdirSync(SHOTS, { recursive: true })

const html = padding => `<!doctype html><html><head><meta charset="utf-8"><title>AT-3392 | Alldone</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
html, body, #root { margin: 0; height: 100%; width: 100%; overflow: hidden; box-sizing: border-box; }
body { padding: ${padding}; background: var(--ad-Surface, #fff); }
[data-safe-area-inset-probe] { padding: ${padding} !important; }
#root { display: flex; }
</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>`
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (!url.pathname.includes('.')) {
        const inset = side => `${Number(url.searchParams.get(side)) || 0}px`
        const padding = `${inset('top')} ${inset('right')} 0 ${inset('left')}`
        return res.writeHead(200, { 'Content-Type': 'text/html' }).end(html(padding))
    }
    const file = path.join(BUILD, url.pathname)
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) return res.writeHead(404).end()
    res.setHeader('Content-Type', file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript')
    res.end(fs.readFileSync(file))
})

const read = page =>
    page.evaluate(() => {
        const box = selector => {
            const node = document.querySelector(selector)
            if (!node) return null
            const { left, top, right, bottom, width } = node.getBoundingClientRect()
            return { left, top, right, bottom, width }
        }
        const log = document.querySelector('.anna-messages')
        const pill = document.querySelector('[data-testid="anna-tasks-pill"]')
        const at = (x, y) => document.elementFromPoint(x, y)
        const rect = pill.getBoundingClientRect()
        const middle = rect.top + rect.height / 2
        const first = [...log.querySelectorAll('button, .anna-date-divider, .anna-message')].find(
            node => node.getBoundingClientRect().height > 0
        )
        const round = document.querySelector('.anna-chat-float-close')?.getBoundingClientRect()
        return {
            pill: box('[data-testid="anna-tasks-pill"]'),
            label: pill.getAttribute('aria-label'),
            count: pill.querySelector('.anna-tasks-today-count').textContent,
            line: !!document.querySelector('.anna-phone-tasks-line, .anna-strip-tasks-line'),
            floats: !!pill.closest('.anna-tasks-float'),
            log: box('.anna-messages'),
            layout: box('.anna-layout'),
            firstTop: first.getBoundingClientRect().top,
            round: round && { left: round.left, top: round.top },
            scrollTop: log.scrollTop,
            pillHit: pill.contains(at(rect.left + rect.width / 2, middle)),
            besideHit: log.contains(at(rect.right + 6, middle)),
            aboveHit: log.contains(at(rect.left + rect.width / 2, rect.top - 4)),
        }
    })

const openPage = async (browser, scenario, query = '') => {
    const { width, height, top = 0, right = 0, left = 0, light, mode = 'chat', touch = true } = scenario
    const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: touch,
        isMobile: (touch && !WEBKIT) || undefined,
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
    await page.goto(
        `${origin}/?assistant=${mode}&top=${top}&right=${right}&left=${left}&language=de&taskTabs=1&assistantFocus=1${query}`
    )
    await page.locator('.anna-composer .ql-editor').waitFor({ state: 'visible' })
    await page.waitForTimeout(700)
    await page.evaluate(() => document.activeElement?.blur())
    return { page, context, errors }
}

// A finger moving down by `distance`, starting at x/y.
const swipeDown = async (page, x, y, distance) => {
    const session = await page.context().newCDPSession(page)
    const send = (type, points) => session.send('Input.dispatchTouchEvent', { type, touchPoints: points })
    await send('touchStart', [{ x, y }])
    for (let step = 1; step <= 10; step++) {
        await send('touchMove', [{ x, y: y + (distance * step) / 10 }])
        await page.waitForTimeout(16)
    }
    await send('touchEnd', [])
    await page.waitForTimeout(500)
}

async function run(browser, scenario) {
    const { name, floats = true, touch = true, pill, layoutTop } = scenario
    const { page, context, errors } = await openPage(browser, scenario)
    const shot = step =>
        page.screenshot({ path: path.join(SHOTS, `${WEBKIT ? 'webkit' : 'chromium'}-${name}-${step}.png`) })
    const scrollLog = top =>
        page.locator('.anna-messages').evaluate((log, value) => {
            log.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }))
            log.scrollTop = value
        }, top)
    const near = (a, b) => Math.abs(a - b) <= 1

    const latest = await read(page)
    const check = (value, message, state = latest) => assert.ok(value, `${name}: ${message} ${JSON.stringify(state)}`)
    check(latest.count === '20', 'the count')
    check(latest.label === '20 offene Aufgaben heute. Aufgabenliste öffnen', 'the accessible name')
    check(latest.floats === floats && !latest.line, floats ? 'the pill floats over the chat' : 'the pill is in its bar')
    check(latest.pillHit, 'the pill can be pressed')

    let swiped = null
    if (floats) {
        check(near(latest.pill.left, pill[0]) && near(latest.pill.top, pill[1]), "the pill's place")
        check(near(latest.layout.top, layoutTop), 'no strip above the chat')
        check(latest.log.top < latest.pill.top, 'messages pass behind the pill')
        check(latest.besideHit && latest.aboveHit, 'around the pill touches reach the messages')
        if (latest.round) {
            check(near(latest.round.top, latest.pill.top), 'in line with the round button')
            check(latest.pill.right < latest.round.left, 'clear of the round button')
        }
        if (!WEBKIT) {
            await swipeDown(page, latest.pill.right + 6, latest.pill.top + 16, 200)
            swiped = await read(page)
            check(swiped.scrollTop < latest.scrollTop - 100, 'a swipe that starts beside the pill scrolls', swiped)
        }
    }
    await scrollLog((await read(page)).scrollTop - 130)
    await page.waitForTimeout(300)
    await shot('scrolled')
    await scrollLog(0)
    await page.waitForTimeout(300)
    const start = await read(page)
    await shot('top')
    check(start.scrollTop === 0, 'the top of the scroll range', start)
    if (floats) check(start.firstTop >= start.pill.bottom + 8, 'the first item is clear of the pill', start)
    check(start.firstTop >= start.log.top + 14, 'the first item is where the padding puts it', start)

    const target = page.getByTestId('anna-tasks-pill')
    if (touch) await target.tap()
    else await target.click()
    await page.waitForTimeout(600)
    const after = await page.evaluate(() => ({
        opened: window.__openedScreens,
        chat: !document.querySelector('.anna-conversation').hasAttribute('inert'),
    }))
    check(after.opened.join() === 'Root', 'a tap opens the open task list', after)
    check(after.chat === (scenario.mode === '1'), 'the chat gives way, except in Both', after)
    const real = errors.filter(message => !message.startsWith('ResizeObserver loop'))
    assert.deepEqual(real, [], `${name}: page errors`)
    await context.close()
    console.info(
        `${name}: pill ${latest.pill.left}/${latest.pill.top}, chat from ${latest.layout.top}, log ${Math.round(latest.log.bottom - latest.log.top)}px high, ` +
            `first item at ${Math.round(start.firstTop)}${swiped ? `, swipe beside the pill moved ${Math.round(latest.scrollTop - swiped.scrollTop)}px` : ''}`
    )
}

// A notice above the messages starts below the pill, and the messages follow it without a second gap.
async function runNotice(browser, scenario) {
    const { page, context } = await openPage(browser, scenario)
    // The shell's own notices need a failing server; the same markup in the same place shows the layout.
    const state = await page.evaluate(() => {
        const notice = document.createElement('div')
        notice.className = 'anna-error'
        notice.textContent = 'Das Gespräch konnte nicht geladen werden.'
        document.querySelector('.anna-tasks-float').after(notice)
        const box = selector => document.querySelector(selector).getBoundingClientRect()
        return {
            pillBottom: box('[data-testid="anna-tasks-pill"]').bottom,
            noticeTop: notice.getBoundingClientRect().top,
            noticeBottom: notice.getBoundingClientRect().bottom,
            logTop: box('.anna-messages').top,
            room: getComputedStyle(document.querySelector('.anna-messages'), '::before').content,
        }
    })
    assert.ok(state.noticeTop >= state.pillBottom, `the notice is clear of the pill ${JSON.stringify(state)}`)
    assert.ok(Math.abs(state.logTop - state.noticeBottom) <= 1 && state.room === 'none', JSON.stringify(state))
    await page.screenshot({ path: path.join(SHOTS, `${WEBKIT ? 'webkit' : 'chromium'}-${scenario.name}-notice.png`) })
    await context.close()
}

// With a VM in front of the chat the pill keeps its own line, so it covers nothing of that screen.
async function runScreen(browser, scenario) {
    const { page, context } = await openPage(browser, scenario, '&vm=1')
    const round = page.locator('.anna-chat-float-close')
    await round.tap()
    await page.locator('[data-surface="vms"], [data-surface="vm"]').first().tap()
    await page.waitForTimeout(500)
    const state = await read(page)
    assert.ok(state.line && !state.floats && state.pillHit, `VM in front: a line of its own ${JSON.stringify(state)}`)
    assert.ok(state.layout.top >= state.pill.bottom, `VM in front: below the pill ${JSON.stringify(state)}`)
    await page.screenshot({ path: path.join(SHOTS, `${WEBKIT ? 'webkit' : 'chromium'}-${scenario.name}-vm.png`) })
    await context.close()
}

;(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await (WEBKIT ? webkit : chromium).launch()
    try {
        for (const scenario of SCENARIOS) await run(browser, scenario)
        await runNotice(browser, SCENARIOS[0])
        await runScreen(browser, SCENARIOS[0])
        console.info(`PASS ${WEBKIT ? 'webkit' : 'chromium'}`)
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
