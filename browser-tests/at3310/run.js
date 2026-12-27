/**
 * AT-3310: on the iPhone Duo's inner display (951×669, landscape) Both starts split at the fold and the
 * divider drags by touch from there, about ±70px, snapping back onto the fold; two taps return it.
 * Vertical scrolling in both cards, right next to the divider, keeps working; a desktop mouse drag
 * keeps working too.
 *
 * Reuses the anna-workspace harness (the real AnnaShell, synthetic data, no Firebase). The page pads
 * the window like the Duo's shell does (56px collapsed rail on the left, 84px status-bar column on
 * the right), so the layout box is the measured 811px from x=56.
 *
 *   node browser-tests/at3310/run.js            # Chromium (CDP touch drags) + desktop mouse
 *   node browser-tests/at3310/run.js --webkit   # WebKit (taps, keyboard, mouse drag, CSS)
 *   add --skip-build to reuse .build, --shots=<dir> to save screenshots elsewhere
 *
 * WebKit here is Playwright's WebKit on Linux, not iOS Safari: Playwright cannot send a touch *move*
 * to WebKit, so the finger drag itself is only exercised in Chromium. A physical iPhone Duo check is
 * still needed for the real gesture.
 */
const path = require('path')
const fs = require('fs')
const http = require('http')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const ROOT = path.resolve(__dirname, '../..')
const HARNESS = path.join(ROOT, 'browser-tests/anna-workspace')
const BUILD = path.join(__dirname, '.build')
const WEBKIT = process.argv.includes('--webkit')
const shotsArg = process.argv.find(arg => arg.startsWith('--shots='))
const SHOTS = shotsArg ? path.resolve(shotsArg.slice('--shots='.length)) : path.join(BUILD, 'screenshots')
const ENGINE = WEBKIT ? 'webkit' : 'chromium'

// useAnnaChatWidth: the fold at 475.5, the divider 14px, Alldone keeps 320px at the fold. The harness
// has no sidebar and its own content margins, so the layout box is measured and the expected widths
// follow from it (on the device: 811px from x=56, here about 790px from x=57).
const RAIL = 36
const COLUMN = 84
const MIN_CHAT = 340
let FOLD_CHAT
let FOLD_MAX

if (!process.argv.includes('--skip-build'))
    execFileSync(
        path.join(ROOT, 'web-bundler/node_modules/.bin/webpack'),
        [
            '--config',
            path.join(ROOT, 'browser-tests/webpack.harness.js'),
            '--mode',
            'development',
            '--no-cache',
            '--env',
            `harnessEntry=${path.join(HARNESS, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${BUILD}`,
            '--env',
            `harnessSetup=${path.join(HARNESS, 'webpack.setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
fs.writeFileSync(
    path.join(BUILD, 'index.html'),
    '<!doctype html><html><head><meta charset="utf-8"><title>AT-3310 | Alldone</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex}body.duo{box-sizing:border-box;padding:0 ' +
        COLUMN +
        'px 0 ' +
        RAIL +
        'px;background:#e9edf2}</style></head><body><div id="root"></div><script>if(location.search.includes("duo=1"))document.body.classList.add("duo")</script><script src="/harness.js"></script></body></html>'
)
fs.mkdirSync(SHOTS, { recursive: true })

const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0]
    const file = path.join(BUILD, url === '/' || !url.includes('.') ? 'index.html' : url)
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) {
        res.writeHead(404).end()
        return
    }
    res.setHeader(
        'Content-Type',
        file.endsWith('.html') ? 'text/html' : file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript'
    )
    res.end(fs.readFileSync(file))
})

const near = (actual, expected, message, tolerance = 1) =>
    assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`)

const geometry = page =>
    page.evaluate(() => {
        const rect = selector => {
            const node = document.querySelector(selector)
            return node ? node.getBoundingClientRect().toJSON() : null
        }
        const divider = document.querySelector('.anna-divider')
        const hit = getComputedStyle(divider, '::before')
        const grip = getComputedStyle(divider, '::after')
        return {
            shell: document.querySelector('.anna-shell').className,
            layout: rect('.anna-layout'),
            chat: rect('.anna-conversation'),
            divider: rect('.anna-divider'),
            stage: rect('.anna-stage'),
            content: rect('.anna-workspace-content'),
            now: Number(divider.getAttribute('aria-valuenow')),
            max: Number(divider.getAttribute('aria-valuemax')),
            atFold: divider.dataset.atFold,
            disabled: divider.getAttribute('aria-disabled'),
            tabIndex: divider.tabIndex,
            touchAction: getComputedStyle(divider).touchAction,
            pointerEvents: getComputedStyle(divider).pointerEvents,
            hit: { display: hit.display, left: hit.left, right: hit.right },
            grip: { opacity: grip.opacity, height: grip.height, color: grip.backgroundColor },
            coarse: matchMedia('(pointer: coarse)').matches,
            fine: matchMedia('(any-pointer: fine)').matches,
            saved: localStorage.getItem('anna-chat-fold-shift:demo') ?? localStorage.getItem('anna-chat-fold-shift:u1'),
            storage: Object.fromEntries(
                Object.keys(localStorage)
                    .filter(k => k.startsWith('anna-chat'))
                    .map(k => [k, localStorage.getItem(k)])
            ),
        }
    })

// What a finger at (x, y) would touch: the divider, or something in one of the two cards.
const touchTarget = (page, x, y) =>
    page.evaluate(
        ([x, y]) => {
            const node = document.elementFromPoint(x, y)
            if (!node) return 'none'
            if (node.closest('.anna-divider')) return 'divider'
            if (node.closest('.anna-conversation')) return 'chat'
            if (node.closest('.anna-stage')) return 'stage'
            return node.tagName
        },
        [x, y]
    )

// Fill both cards with enough to scroll, so a vertical swipe has something to move.
const makeScrollable = page =>
    page.evaluate(() => {
        const filler = label => {
            const block = document.createElement('div')
            block.dataset.at3310 = label
            block.style.cssText = 'height:2400px;background:repeating-linear-gradient(#fff 0 40px,#f3f6fa 40px 80px)'
            return block
        }
        const messages = document.querySelector('.anna-messages')
        messages.prepend(filler('chat'))
        const workspace = document.querySelector('[data-testid="workspace-scroll"]')
        const content = workspace.firstElementChild || workspace
        content.appendChild(filler('workspace'))
        messages.scrollTop = 0
        workspace.scrollTop = 0
    })

const scrollTops = page =>
    page.evaluate(() => ({
        chat: document.querySelector('.anna-messages').scrollTop,
        workspace: document.querySelector('[data-testid="workspace-scroll"]').scrollTop,
    }))

// A swipe that is still moving on release coasts on for up to ~200ms (Chromium's fling), so a position
// read right after it belongs to the swipe before. Wait until nothing has moved for 300ms.
async function settledScrollTops(page) {
    let last = await scrollTops(page)
    let still = 0
    for (let waited = 0; waited < 5000; waited += 50) {
        await page.waitForTimeout(50)
        const next = await scrollTops(page)
        still = next.chat === last.chat && next.workspace === last.workspace ? still + 50 : 0
        last = next
        if (still >= 300) return last
    }
    throw new Error(`Scrolling never came to rest: ${JSON.stringify(last)}`)
}

// A real touch gesture through the DevTools protocol (Chromium only): the same path as a finger, so
// touch-action, pointer capture and scrolling all apply.
async function touchDrag(page, cdp, from, to, steps = 12) {
    const point = ([x, y]) => [{ x, y, id: 1, radiusX: 8, radiusY: 8, force: 1 }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(from) })
    for (let i = 1; i <= steps; i++) {
        const x = from[0] + ((to[0] - from[0]) * i) / steps
        const y = from[1] + ((to[1] - from[1]) * i) / steps
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point([x, y]) })
        await page.waitForTimeout(16)
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(250)
}

async function openDuo(browser) {
    const context = await browser.newContext({
        viewport: { width: 951, height: 669 },
        hasTouch: true,
        isMobile: !WEBKIT || undefined,
        deviceScaleFactor: 2,
        locale: 'de-DE',
    })
    const page = await context.newPage()
    // Chromium has the Viewport Segments API and reports one segment (no fold); WebKit on the Duo has
    // none, and getViewportFold recognises the inner display by its size. Take that path here too.
    await page.addInitScript(() => Object.defineProperty(window, 'viewport', { value: undefined }))
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    // Synthetic data only: nothing leaves localhost.
    await page.route('**/*', route =>
        route.request().url().startsWith(`http://127.0.0.1:${server.address().port}`) ? route.continue() : route.abort()
    )
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1&duo=1`)
    await page.locator('.anna-divider').waitFor({ state: 'attached' })
    await page.waitForTimeout(500)
    return { context, page, errors }
}

async function checkDuo(browser) {
    const { context, page, errors } = await openDuo(browser)
    const shot = name => page.screenshot({ path: path.join(SHOTS, `${ENGINE}-${name}.png`) })
    let g = await geometry(page)
    console.info(`${ENGINE} duo: coarse=${g.coarse} fine=${g.fine} layout=${JSON.stringify(g.layout)}`)
    assert.ok(g.coarse, 'The Duo context has a coarse pointer')
    FOLD_CHAT = 475.5 - g.layout.left - 7
    FOLD_MAX = g.layout.width - 14 - 320
    assert.ok(g.shell.includes('anna-on-fold'), `Both splits at the fold: ${g.shell}`)
    near(g.now, FOLD_CHAT, 'The chat starts on the fold')
    near(g.divider.left + g.divider.width / 2, 475.5, 'The divider middle is on the hinge')
    assert.equal(g.atFold, 'true')
    assert.equal(g.disabled, null, 'Not aria-disabled on the fold')
    assert.equal(g.tabIndex, 0, 'Focusable on the fold')
    assert.equal(g.pointerEvents, 'auto', 'Takes touches on the fold')
    assert.equal(g.touchAction, 'none', 'The divider alone keeps the browser from scrolling')
    near(g.max, FOLD_MAX, 'Alldone keeps 320px at most')
    // The grip shows without hover and the touch area reaches past the 14px column.
    assert.equal(g.grip.opacity, '1', 'Grip visible on touch')
    assert.equal(g.hit.display, 'block', 'Touch area on')
    const middle = g.divider.top + g.divider.height / 2
    assert.equal(await touchTarget(page, g.divider.left - 5, middle), 'divider', '5px into the chat edge is the grip')
    assert.equal(await touchTarget(page, g.divider.right + 7, middle), 'divider', '7px into the gutter is the grip')
    assert.equal(await touchTarget(page, g.divider.left - 12, middle), 'chat', 'The chat card is its own 12px left')
    assert.equal(await touchTarget(page, g.content.left + 2, middle), 'stage', "Alldone's content is its own")
    assert.ok(g.content.left >= g.divider.right + 8, "The touch area stays out of Alldone's content")
    await shot('1-at-fold')

    await makeScrollable(page)
    const centre = g.divider.left + g.divider.width / 2
    if (!WEBKIT) {
        const cdp = await context.newCDPSession(page)
        // Right: the chat gets more room (Anna wide).
        await touchDrag(page, cdp, [centre + 6, middle], [centre + 6 + 120, middle + 4])
        g = await geometry(page)
        near(g.now, FOLD_MAX, 'Dragged right, the chat stops where Alldone keeps 320px')
        assert.ok(g.now - FOLD_CHAT > 60, 'Left side gets ~64px more')
        assert.equal(g.atFold, 'false')
        near(g.stage.width + 10, 320, 'Alldone keeps 320px with its frame', 2)
        await shot('2-chat-wider')
        // Left: Alldone gets more room.
        await touchDrag(page, cdp, [g.divider.left + 7, middle], [g.divider.left + 7 - 200, middle])
        g = await geometry(page)
        near(g.now, MIN_CHAT, 'Dragged left, the chat keeps 340px')
        assert.ok(FOLD_CHAT - g.now > 70, 'Right side gets ~72px more')
        await shot('3-alldone-wider')
        // Mid-drag: the grip lights up while the finger is down.
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x: g.divider.left + 7, y: middle, id: 1 }],
        })
        for (let i = 1; i <= 6; i++) {
            await cdp.send('Input.dispatchTouchEvent', {
                type: 'touchMove',
                touchPoints: [{ x: g.divider.left + 7 + i * 6, y: middle, id: 1 }],
            })
        }
        await page.waitForTimeout(100)
        const during = await geometry(page)
        assert.ok(await page.locator('.anna-divider-dragging').count(), 'Dragging state while the finger is down')
        assert.notEqual(during.grip.color, g.grip.color, 'Grip turns to the focus colour while dragging')
        await shot('4-dragging')
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await page.waitForTimeout(200)
        // Back near the fold: it snaps on.
        g = await geometry(page)
        await touchDrag(page, cdp, [g.divider.left + 7, middle], [475.5 + 10, middle])
        g = await geometry(page)
        near(g.now, FOLD_CHAT, 'Released 10px from the fold, it snaps onto it')
        assert.equal(g.atFold, 'true')
        // Saved: a reload keeps the chosen distance from the fold.
        await touchDrag(page, cdp, [475.5, middle], [475.5 - 50, middle])
        g = await geometry(page)
        near(g.now, FOLD_CHAT - 50, 'Moved 50px left')
        await page.reload()
        await page.locator('.anna-divider').waitFor({ state: 'attached' })
        await page.waitForTimeout(500)
        g = await geometry(page)
        near(g.now, FOLD_CHAT - 50, 'A reload keeps the width')
        assert.equal(
            g.storage['anna-chat-width:demo'] ??
                g.storage[Object.keys(g.storage).find(k => k.startsWith('anna-chat-width'))],
            '420',
            'Desktop width untouched'
        )
        // Vertical swipes: in the chat right beside the grip, in Alldone right beside it, and on the grip.
        await makeScrollable(page)
        g = await geometry(page)
        const before = await scrollTops(page)
        await touchDrag(page, cdp, [g.divider.left - 14, middle + 120], [g.divider.left - 14, middle - 120])
        await touchDrag(page, cdp, [g.content.left + 24, middle + 120], [g.content.left + 24, middle - 120])
        const after = await settledScrollTops(page)
        assert.ok(after.chat - before.chat > 100, `Chat scrolls next to the grip: ${JSON.stringify([before, after])}`)
        assert.ok(
            after.workspace - before.workspace > 100,
            `Alldone scrolls next to the grip: ${JSON.stringify([before, after])}`
        )
        await touchDrag(page, cdp, [g.divider.left + 7, middle + 120], [g.divider.left + 7, middle - 120])
        const onGrip = await settledScrollTops(page)
        const gAfter = await geometry(page)
        assert.deepEqual(onGrip, after, 'A vertical swipe on the grip scrolls nothing')
        near(gAfter.now, g.now, 'and leaves the width', 1)
        // Two taps on the grip: back on the fold.
        await page.touchscreen.tap(g.divider.left + 7, middle)
        await page.waitForTimeout(120)
        await page.touchscreen.tap(g.divider.left + 7, middle)
        await page.waitForTimeout(300)
        g = await geometry(page)
        near(g.now, FOLD_CHAT, 'Two taps put the divider back on the fold')
        assert.equal(g.saved, null, 'and forget the saved distance')
        console.info('PASS chromium duo: touch drag both ways, clamp, snap, saved width, vertical scroll, double tap')
    } else {
        // Playwright cannot move a touch in WebKit: drag with the mouse (the same pointer handlers),
        // tap with real touches, and check the keyboard.
        await page.mouse.move(centre + 6, middle)
        await page.mouse.down()
        await page.mouse.move(centre + 6 + 120, middle, { steps: 10 })
        await page.mouse.up()
        g = await geometry(page)
        near(g.now, FOLD_MAX, 'WebKit pointer drag right clamps at Alldone 320px')
        await shot('2-chat-wider')
        await page.mouse.move(g.divider.left + 7, middle)
        await page.mouse.down()
        await page.mouse.move(g.divider.left + 7 - 200, middle, { steps: 10 })
        await page.mouse.up()
        g = await geometry(page)
        near(g.now, MIN_CHAT, 'WebKit pointer drag left clamps at chat 340px')
        await shot('3-alldone-wider')
        // Two real taps on the grip return it to the fold.
        await page.touchscreen.tap(g.divider.left + 7, middle)
        await page.waitForTimeout(120)
        await page.touchscreen.tap(g.divider.left + 7, middle)
        await page.waitForTimeout(300)
        g = await geometry(page)
        near(g.now, FOLD_CHAT, 'WebKit: two taps put the divider back on the fold')
        await page.locator('.anna-divider').focus()
        await page.keyboard.press('ArrowRight')
        await page.keyboard.press('ArrowRight')
        g = await geometry(page)
        near(g.now, FOLD_CHAT + 40, 'WebKit keyboard moves it')
        console.info(
            'PASS webkit duo: fold start, enabled grip, touch area, pointer drag + clamp, tap×2 reset, keyboard'
        )
    }
    // WebKit reports "ResizeObserver loop completed with undelivered notifications" while the cards
    // resize under a drag (React Native Web's onLayout observers); a notice, not an exception.
    const benign = errors.filter(message => message.startsWith('ResizeObserver loop'))
    if (benign.length) console.info(`${ENGINE}: ${benign.length} ResizeObserver loop notice(s)`)
    assert.deepEqual(
        errors.filter(message => !benign.includes(message)),
        [],
        'No page errors'
    )
    await context.close()
}

async function checkDesktop(browser) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route =>
        route.request().url().startsWith(`http://127.0.0.1:${server.address().port}`) ? route.continue() : route.abort()
    )
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1`)
    await page.locator('.anna-divider').waitFor({ state: 'attached' })
    await page.waitForTimeout(400)
    let g = await geometry(page)
    assert.ok(!g.coarse, 'Desktop has a fine pointer')
    assert.ok(!g.shell.includes('anna-on-fold'), 'No fold on the desktop')
    assert.equal(g.grip.opacity, '0', 'Desktop grip still waits for hover')
    assert.equal(g.hit.display, 'none', 'Desktop keeps the plain 14px divider')
    const start = g.now
    const middle = g.divider.top + g.divider.height / 2
    await page.mouse.move(g.divider.left + 7, middle)
    await page.mouse.down()
    await page.mouse.move(g.divider.left + 7 + 100, middle, { steps: 8 })
    await page.mouse.up()
    g = await geometry(page)
    near(g.now, start + 100, 'Desktop mouse drag resizes as before')
    assert.equal(g.storage[Object.keys(g.storage).find(k => k.startsWith('anna-chat-width'))], String(start + 100))
    await page.screenshot({ path: path.join(SHOTS, `${ENGINE}-5-desktop.png`) })
    // WebKit reports "ResizeObserver loop completed with undelivered notifications" while the cards
    // resize under a drag (React Native Web's onLayout observers); a notice, not an exception.
    const benign = errors.filter(message => message.startsWith('ResizeObserver loop'))
    if (benign.length) console.info(`${ENGINE}: ${benign.length} ResizeObserver loop notice(s)`)
    assert.deepEqual(
        errors.filter(message => !benign.includes(message)),
        [],
        'No page errors'
    )
    console.info(`PASS ${ENGINE} desktop: mouse drag ${start} -> ${g.now}, grip on hover only, no touch area`)
    await context.close()
}

;(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await (WEBKIT ? webkit : chromium).launch()
    try {
        await checkDuo(browser)
        await checkDesktop(browser)
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
