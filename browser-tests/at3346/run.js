/**
 * AT-3346 browser-level check: sending a message in assistant mode leaves the focus alone. A composer
 * that had it keeps it (a phone's open keyboard stays open), one the user has left stays left.
 *
 * Jest cannot run a real Quill editor (see ../README.md), jsdom does not move the focus on a press, and
 * Quill/react-quill restore selections on their own after a clear. So this drives the REAL AnnaShell,
 * AnnaConversation, composer, anna.css and utils/virtualKeyboard.js in a browser, on a desktop window
 * (Both and chat only), an iPhone and the iPhone Duo (outer display portrait and landscape on both
 * sides, inner display with the chat alone and Both), each with the 84/106px status-bar column.
 *
 * For the Send button (a real tap on the touch screens) and for Enter:
 * - focused: the field is cleared and gets no blur or focus event at all, during the send, the delivery
 *   and the start of the answer, so the keyboard never closes and reopens; the composer and the status
 *   column stay exactly where they were, and typing at once writes the next message;
 * - left before pressing Send (keyboard closed), or left right after sending: stays left, the keyboard
 *   stays closed, and the composer is still on screen.
 * A held microphone sends as well and leaves the focus as it was.
 * Not a send (empty draft, Shift+Enter, offline): focus and draft stay. A field beside the chat keeps
 * its focus while the answer arrives.
 *
 * Simulated, not a device: the keyboard is a stand-in (a visualViewport that shrinks while a field
 * has focus, as on iOS), and the Duo is its measured sizes with CSS stand-ins for its safe-area
 * insets, which move the app's own top bar into the column as on the device.
 * Every request that leaves the local server is aborted.
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage:
 *   node browser-tests/at3346/run.js [--webkit] [--skip-build] [--only=<scenario>] [--shots=<dir>]
 *   --build=<dir> runs against a bundle built earlier (another branch), without building.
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
const ENGINE = WEBKIT ? 'webkit' : 'chromium'
const BUILD = option('build') ? path.resolve(option('build')) : path.join(__dirname, '.build')
const SHOTS = path.resolve(option('shots') || path.join(__dirname, '.build/screenshots'))
const COMPOSER = 'Message Carl Code Mentor'
const EDITOR = '.anna-rich-composer .ql-editor'
// The first capsule: with the keyboard open the bar around it scrolls and is wider than what it draws.
const COLUMN = '[data-testid="status-column-bar"] .status-column-capsule'

const SCENARIOS = [
    { name: 'desktop-both', width: 1440, height: 900, mode: '1' },
    { name: 'desktop-chat', width: 1280, height: 800, mode: 'chat' },
    { name: 'iphone', width: 390, height: 844, mode: 'chat', keyboard: 336 },
    { name: 'duo-outer-portrait', width: 466, height: 678, right: 84, mode: 'chat', keyboard: 300 },
    { name: 'duo-outer-landscape-right', width: 678, height: 466, right: 106, mode: 'chat', keyboard: 210 },
    { name: 'duo-outer-landscape-left', width: 678, height: 466, left: 84, mode: 'chat', keyboard: 210 },
    { name: 'duo-inner-chat', width: 951, height: 669, right: 84, mode: 'chat', keyboard: 300 },
    { name: 'duo-inner-both', width: 951, height: 669, right: 84, mode: '1', keyboard: 300 },
]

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
            `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${BUILD}`,
            '--env',
            `harnessSetup=${path.join(ROOT, 'browser-tests/anna-workspace/webpack.setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
fs.mkdirSync(SHOTS, { recursive: true })

// The keyboard rules are those of web-bundler/index.html.
const html = ({ left = 0, right = 0 }) => `<!doctype html><html><head><meta charset="utf-8">
<title>AT-3346 | Alldone</title><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
html, body, #root { margin: 0; height: 100%; width: 100%; overflow: hidden; box-sizing: border-box; }
body { padding: 0 ${right}px 0 ${left}px; background: #e9edf2; }
/* env(safe-area-inset-*) as the app's probes read it: moves the top bar into the status column. */
[data-safe-area-inset-probe] { padding: 0 ${right}px 0 ${left}px !important; }
[data-safe-area-inset-watch="right"] { padding: 0 ${right}px 0 0 !important; }
[data-safe-area-inset-watch="left"] { padding: 0 0 0 ${left}px !important; }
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
        res.end(html({ left: Number(url.searchParams.get('left')), right: Number(url.searchParams.get('right')) }))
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

const read = page =>
    page.evaluate(
        ([editorSelector, columnSelector]) => {
            const rect = node => {
                if (!node) return null
                const { left, top, right, bottom, width, height } = node.getBoundingClientRect()
                return { left, top, right, bottom, width, height }
            }
            const editor = document.querySelector(editorSelector)
            const box = rect(editor)
            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
            return {
                focused: document.activeElement === editor,
                keyboard: document.documentElement.classList.contains('app-keyboard-open'),
                text: editor.innerText.trim(),
                usable: !!hit && editor.contains(hit) && editor.isContentEditable && window.__editor === editor,
                field: rect(document.querySelector('.anna-composer-field')),
                column: rect(document.querySelector(columnSelector)),
                focusEvents: window.__focusEvents.join(','),
            }
        },
        [EDITOR, COLUMN]
    )

const sameBox = (a, b) =>
    (!a && !b) || ['left', 'top', 'width', 'height'].every(side => Math.abs(a?.[side] - b?.[side]) <= 1)

async function checkScenario(browser, scenario) {
    const { name, width, height, left = 0, right = 0, mode, keyboard = 0 } = scenario
    const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: !!keyboard,
        isMobile: (!!keyboard && !WEBKIT) || undefined,
        deviceScaleFactor: 2,
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const origin = `http://127.0.0.1:${server.address().port}`
    await page.route('**/*', route => (route.request().url().startsWith(origin) ? route.continue() : route.abort()))
    // The Duo's WebKit has no Viewport Segments API; the app then knows the inner display by its size.
    await page.addInitScript(() => Object.defineProperty(window, 'viewport', { value: undefined }))
    if (keyboard) await page.addInitScript(simulateKeyboard, keyboard)
    await page.goto(`${origin}/?assistant=${mode}&left=${left}&right=${right}&slowSending=1`)
    const input = page.getByLabel(COMPOSER)
    await input.waitFor({ state: 'visible' })
    await page.waitForTimeout(500)
    const shot = step => page.screenshot({ path: path.join(SHOTS, `${ENGINE}-${name}-${step}.png`) })
    const press = locator => (keyboard ? locator.tap() : locator.click())
    const settle = () => page.waitForTimeout(400)
    const check = (value, message) => assert.ok(value, `${name}: ${message}`)
    const sendButton = page.getByLabel('Send message', { exact: true })
    const sent = text => page.locator('.anna-message-user').getByText(text, { exact: true }).waitFor()
    const clearFocusEvents = () => page.evaluate(() => void (window.__focusEvents = []))

    await page.evaluate(selector => {
        window.__editor = document.querySelector(selector)
        window.__focusEvents = []
        for (const type of ['focusin', 'focusout'])
            window.__editor.addEventListener(type, () => window.__focusEvents.push(type))
        document.activeElement?.blur()
    }, EDITOR)
    await settle()
    const closed = await read(page)
    check(closed.usable && !closed.focused && !closed.keyboard, 'the composer rests on screen, unfocused')

    // The empty field with the focus: what every send has to come back to.
    await press(input)
    await settle()
    const open = await read(page)
    check(open.focused && open.keyboard === !!keyboard, `a tap focuses the field (keyboard: ${open.keyboard})`)
    check(open.usable && open.field.bottom <= height - keyboard + 1, 'the field sits above the keyboard')
    if (left || right) {
        const { column } = open
        check(column?.width > 0 && column.top >= 0 && column.top < height - keyboard, 'the status column is on screen')
        check(column.right <= left || column.left >= width - right, 'the status column is beside the app')
    }

    // Sampled across the delivery (1.2s in this fixture) and the start of the answer.
    const stays = async (what, expected, resting) => {
        for (let sample = 0; sample < 8; sample++) {
            await page.waitForTimeout(sample ? 250 : 120)
            const state = await read(page)
            const at = `${what} (sample ${sample})`
            check(state.focused === expected, `${at}: focused is ${state.focused}`)
            check(state.focusEvents === '', `${at}: focus events ${state.focusEvents}`)
            check(state.keyboard === (expected && !!keyboard), `${at}: keyboard is ${state.keyboard}`)
            check(state.usable && state.text === '', `${at}: the empty field is on screen and usable`)
            // A wrapped draft's height is measured again a moment after the clear.
            if (sample === 0) continue
            check(sameBox(state.field, resting.field), `${at}: composer moved ${JSON.stringify([resting, state])}`)
            check(sameBox(state.column, resting.column), `${at}: status column moved`)
        }
    }
    const routes = { button: () => press(sendButton), enter: () => page.keyboard.press('Enter') }

    // 1. Focused when sending: stays focused. The second round is typed without touching the field.
    for (const [route, send] of Object.entries(routes)) {
        for (const round of ['first', 'second']) {
            const text = `The ${round} message sent with ${route}`
            await page.keyboard.type(text)
            if (route === 'button' && round === 'first') await shot('1-writing')
            await clearFocusEvents()
            await send()
            await sent(text)
            await stays(`${route}, ${round}`, true, open)
            if (round === 'first') await shot(`2-after-${route}`)
        }
    }

    // 2. Keyboard closed / field left before pressing Send: the send does not open it.
    await page.keyboard.type('Sent after leaving the field')
    await page.evaluate(() => document.activeElement.blur())
    await settle()
    await clearFocusEvents()
    await press(sendButton)
    await sent('Sent after leaving the field')
    await stays('left before the send', false, closed)
    await shot('3-left-before')

    // The same from the keyboard: focus moved to Send, then Space.
    await press(input)
    await page.keyboard.type('Sent with Space on Send')
    await sendButton.focus()
    await settle()
    await clearFocusEvents()
    await page.keyboard.press('Space')
    await sent('Sent with Space on Send')
    await stays('Space on the focused Send button', false, closed)

    // 3. Left while the message is on its way: not taken back. Once by a press on the messages, once by
    // a bare blur (closing the keyboard).
    for (const [route, send] of Object.entries(routes)) {
        const text = `Left after ${route}`
        await press(input)
        await page.keyboard.type(text)
        await settle()
        await send()
        check((await read(page)).focused, `${text}: still focused right after the send`)
        if (route === 'button') await page.evaluate(() => document.activeElement.blur())
        else {
            // On the log's empty side padding (away from the status column): its middle can hold the
            // queued message's Remove button.
            const log = page.locator('.anna-messages')
            const position = { x: left ? (await log.boundingBox()).width - 12 : 4, y: 60 }
            await (keyboard ? log.tap({ position }) : log.click({ position }))
        }
        check(!(await read(page)).focused, `${text}: the user left the field`)
        await clearFocusEvents()
        await sent(text)
        await page.waitForTimeout(150)
        await stays(text, false, closed)
    }

    // 4. A held microphone sends too and leaves the focus as it was. Chromium only for touch: a held
    // finger needs the DevTools protocol.
    const cdp = keyboard && !WEBKIT ? await context.newCDPSession(page) : null
    for (const focused of keyboard && WEBKIT ? [] : [true, false]) {
        const text = `Held dictation, field ${focused ? 'focused' : 'left'}`
        await press(input)
        await settle()
        if (!focused) await page.evaluate(() => document.activeElement.blur())
        await settle()
        await page.evaluate(() => void (window.__annaDictationRequest = null))
        const mic = await page.getByTestId('anna-send-slot-dictation').boundingBox()
        const point = { x: mic.x + mic.width / 2, y: mic.y + mic.height / 2 }
        if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
        else {
            await page.mouse.move(point.x, point.y)
            await page.mouse.down()
        }
        await page.waitForTimeout(900)
        if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        else await page.mouse.up()
        await page.waitForFunction(() => !!window.__annaDictationRequest)
        await page.evaluate(transcript => window.__annaFinishDictation(transcript), text)
        await sent(text)
        await clearFocusEvents()
        await stays(text, focused, focused ? open : closed)
    }

    // 5. Not a send: Shift+Enter writes a line, an offline or empty Enter is refused. The focus stays.
    await press(input)
    await page.keyboard.type('Next draft')
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type('second line')
    const count = await page.locator('.anna-message-user').count()
    await page.evaluate(() => window.__annaActivity({ connectionState: 'offline' }))
    await page.waitForTimeout(200)
    await page.keyboard.press('Enter')
    await settle()
    const refused = await read(page)
    check(refused.focused, 'a refused send keeps the focus')
    assert.match(refused.text, /^Next draft\s+second line$/)
    await page.evaluate(() => window.__annaActivity({ connectionState: 'online' }))
    await input.fill('')
    await page.keyboard.press('Enter')
    await settle()
    check((await read(page)).focused, 'Enter in an empty field keeps the focus')
    assert.equal(await page.locator('.anna-message-user').count(), count)

    if (mode === '1') {
        // Both: the field beside the chat keeps its focus and caret while the answer arrives.
        await page.keyboard.type('One more')
        await page.keyboard.press('Enter')
        const workspace = page.getByLabel('Workspace draft')
        await press(workspace)
        await page.waitForTimeout(1500)
        check(await workspace.evaluate(node => node === document.activeElement), 'the workspace field keeps its focus')
    }
    const real = errors.filter(message => !message.startsWith('ResizeObserver loop'))
    assert.deepEqual(real, [], `${name}: page errors`)
    console.info(`PASS ${ENGINE} ${name}: button and Enter keep the focus; a field the user left stays left`)
    await context.close()
}

;(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await (WEBKIT ? webkit : chromium).launch()
    try {
        const only = option('only')
        for (const scenario of SCENARIOS) if (!only || scenario.name === only) await checkScenario(browser, scenario)
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
