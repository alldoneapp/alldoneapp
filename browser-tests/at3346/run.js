/**
 * AT-3346 browser-level check: after a message is sent in assistant mode the composer lets go of the
 * focus (a phone's keyboard closes) and stays on screen, usable with the next tap.
 *
 * Jest cannot run a real Quill editor (see ../README.md), and Quill/react-quill restore selections on
 * their own after a clear, which would bring the focus back. So this drives the REAL AnnaShell,
 * AnnaConversation, composer, anna.css and utils/virtualKeyboard.js in a browser, on a desktop window
 * (Both and chat only), an iPhone and the iPhone Duo (outer display portrait and landscape on both
 * sides, inner display with the chat alone and Both), each with the 84/106px status-bar column.
 *
 * For the Send button and for Enter:
 * - a tap in the field focuses it and opens the keyboard;
 * - sending clears the field, drops the focus and closes the keyboard, and nothing takes the focus
 *   back while the message is delivered and the answer arrives;
 * - the composer is the same element at its resting size and place, inside the screen, not covered;
 * - the next tap focuses it again, and typing sends a second message.
 * Nothing sent (empty draft, Shift+Enter, offline): focus and draft stay. A field beside the chat
 * keeps its focus while the answer arrives.
 *
 * Simulated, not a device: the keyboard is a stand-in (a visualViewport that shrinks while a field
 * has focus, as on iOS), and the Duo is its measured sizes with CSS stand-ins for its safe-area
 * insets, which move the app's own top bar into the column as on the device.
 * Every request that leaves the local server is aborted.
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage:
 *   node browser-tests/at3346/run.js [--webkit] [--skip-build] [--shots=<dir>]
 *   node browser-tests/at3346/run.js --before   (screenshots only, no assertions: for master)
 */
const path = require('path')
const fs = require('fs')
const http = require('http')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const ROOT = path.resolve(__dirname, '../..')
const BEFORE = process.argv.includes('--before')
const WEBKIT = process.argv.includes('--webkit')
const ENGINE = WEBKIT ? 'webkit' : 'chromium'
const BUILD = path.join(__dirname, BEFORE ? '.build-before' : '.build')
const shotsArg = process.argv.find(arg => arg.startsWith('--shots='))
const SHOTS = shotsArg ? path.resolve(shotsArg.slice('--shots='.length)) : path.join(BUILD, 'screenshots')
const COMPOSER = 'Message Carl Code Mentor'
const EDITOR = '.anna-rich-composer .ql-editor'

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
    page.evaluate(selector => {
        const rect = node => {
            const { left, top, right, bottom, width, height } = node.getBoundingClientRect()
            return { left, top, right, bottom, width, height }
        }
        const editor = document.querySelector(selector)
        const field = document.querySelector('.anna-composer-field')
        const box = rect(editor)
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        return {
            focused: document.activeElement === editor,
            focusInComposer: !!document.activeElement?.closest('.anna-composer'),
            keyboard: document.documentElement.classList.contains('app-keyboard-open'),
            text: editor.innerText.trim(),
            editable: editor.isContentEditable,
            reachable: !!hit && editor.contains(hit),
            sameNode: !window.__editor || window.__editor === editor,
            field: rect(field),
            pane: rect(document.querySelector('.anna-conversation')),
            height: window.innerHeight,
            refocused: window.__refocused || 0,
        }
    }, EDITOR)

const near = (a, b) => Math.abs(a - b) <= 1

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
    const check = (value, message) => BEFORE || assert.ok(value, `${name}: ${message}`)

    // Where the composer rests before anything is typed.
    await page.evaluate(selector => {
        window.__editor = document.querySelector(selector)
        document.activeElement?.blur()
    }, EDITOR)
    await settle()
    const rest = await read(page)
    check(rest.reachable && !rest.focused, 'the composer rests on screen, unfocused')

    const startWriting = async text => {
        await press(input)
        await settle()
        const state = await read(page)
        check(state.focused, 'one tap or click focuses the field')
        check(state.keyboard === !!keyboard, `keyboard open: ${state.keyboard}`)
        check(state.reachable && state.field.bottom <= height - keyboard + 1, 'the field sits above the keyboard')
        await page.keyboard.type(text)
    }
    const routes = {
        button: () => press(page.getByLabel('Send message', { exact: true })),
        enter: () => page.keyboard.press('Enter'),
    }
    for (const [route, send] of Object.entries(routes)) {
        const text = `Message sent with ${route}`
        await startWriting(text)
        if (route === 'button') await shot('1-writing')
        await page.evaluate(selector => {
            window.__refocused = 0
            window.__onFocus ||= document.addEventListener('focusin', event => {
                if (event.target.matches(selector)) window.__refocused++
            })
        }, EDITOR)
        await send()
        await page.locator('.anna-message-user').getByText(text, { exact: true }).waitFor()
        // Sampled across the delivery (1.2s in this fixture) and the start of the answer.
        for (let sample = 0; sample < 8; sample++) {
            await page.waitForTimeout(sample ? 250 : 120)
            const state = await read(page)
            check(!state.focused && !state.focusInComposer, `${route}: no focus in the composer (sample ${sample})`)
            check(state.refocused === 0, `${route}: nothing focused the field again (sample ${sample})`)
            check(state.reachable && state.editable && state.sameNode, `${route}: the field stays usable`)
        }
        const after = await read(page)
        check(after.text === '', `${route}: the field is empty`)
        check(!after.keyboard, `${route}: the keyboard is closed`)
        check(
            near(after.field.top, rest.field.top) &&
                near(after.field.height, rest.field.height) &&
                near(after.field.width, rest.field.width),
            `${route}: the composer is back at rest: ${JSON.stringify([rest.field, after.field])}`
        )
        check(
            after.field.left >= left && after.field.right <= width - right && after.field.bottom <= height,
            `${route}: the composer is inside the screen, clear of the column`
        )
        if (route === 'button') await shot('2-after-send')
    }

    if (!BEFORE) {
        // Deliberate writing while the answer is on its way is left alone.
        await startWriting('Next draft')
        await page.waitForTimeout(1500)
        let state = await read(page)
        assert.ok(state.focused && state.text === 'Next draft', `${name}: a new draft keeps its focus`)
        await shot('3-tapped-again')
        // Shift+Enter writes a line, an offline Enter is refused: neither ends the writing.
        await page.keyboard.press('Shift+Enter')
        await page.keyboard.type('second line')
        await page.evaluate(() => window.__annaActivity({ connectionState: 'offline' }))
        await page.waitForTimeout(200)
        const sent = await page.locator('.anna-message-user').count()
        await page.keyboard.press('Enter')
        await settle()
        state = await read(page)
        assert.ok(state.focused, `${name}: a refused send keeps the focus`)
        assert.match(state.text, /^Next draft\s+second line$/)
        assert.equal(await page.locator('.anna-message-user').count(), sent)
        await page.evaluate(() => window.__annaActivity({ connectionState: 'online' }))
        // Enter in an empty field sends nothing and keeps the focus.
        await input.fill('')
        await page.keyboard.press('Enter')
        await settle()
        assert.ok((await read(page)).focused, `${name}: Enter in an empty field keeps the focus`)
        assert.equal(await page.locator('.anna-message-user').count(), sent)
        if (mode === '1') {
            // Both: the field beside the chat keeps its focus while the answer arrives.
            await input.fill('One more')
            await page.keyboard.press('Enter')
            const workspace = page.getByLabel('Workspace draft')
            await press(workspace)
            await page.waitForTimeout(1500)
            assert.ok(
                await workspace.evaluate(node => node === document.activeElement),
                `${name}: the workspace field keeps its focus`
            )
        }
    } else {
        const state = await read(page)
        console.info(`BEFORE ${ENGINE} ${name}: focused=${state.focused} keyboard=${state.keyboard}`)
    }
    const real = errors.filter(message => !message.startsWith('ResizeObserver loop'))
    if (!BEFORE) {
        assert.deepEqual(real, [], `${name}: page errors`)
        console.info(`PASS ${ENGINE} ${name}: button and Enter leave the field, it stays put, the next tap writes`)
    }
    await context.close()
}

;(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await (WEBKIT ? webkit : chromium).launch()
    try {
        for (const scenario of SCENARIOS) await checkScenario(browser, scenario)
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
