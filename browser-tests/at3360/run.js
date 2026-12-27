/**
 * AT-3360: the tap that opens the comment popup's one-row composer keeps the keyboard open.
 *
 *   node browser-tests/at3360/run.js [--webkit] [--before] [--skip-build] [--only <name>] [--shots <dir>]
 *
 * Needs `web-bundler/node_modules`, the `replacement_node_modules` overlay and Playwright
 * (PLAYWRIGHT_MODULE selects an external install). Every request that does not go to the local
 * harness server is aborted. `--before` only reports what happens, for a build of the old code.
 * What is simulated and what is not: README.md.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const argument = name => process.argv.includes(name) && process.argv[process.argv.indexOf(name) + 1]
const BEFORE = process.argv.includes('--before')
const WEBKIT = process.argv.includes('--webkit')
const ONLY = argument('--only')
const BUILD_DIR = path.join(__dirname, BEFORE ? '.build-before' : '.build')
const SHOTS = argument('--shots') ? path.resolve(argument('--shots')) : path.join(BUILD_DIR, 'screenshots')
const EDITOR = '[data-testid="comment-composer-field"] .ql-editor'
// The rest of the tap arrives this long after the finger left, when the keyboard is up.
const LATE_MS = 350

if (!process.argv.includes('--skip-build')) {
    // The popup, thread and data leaves of AT-3352.
    const harness = path.join(__dirname, '..', 'at3352')
    execFileSync(
        path.join(ROOT, 'web-bundler', 'node_modules', '.bin', 'webpack'),
        [
            '--config',
            path.join(ROOT, 'browser-tests', 'webpack.harness.js'),
            '--mode',
            'development',
            '--env',
            `harnessEntry=${path.join(harness, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${BUILD_DIR}`,
            '--env',
            `harnessSetup=${path.join(harness, 'setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(
    path.join(BUILD_DIR, 'index.html'),
    `<!doctype html><html><head><meta charset="utf-8"><title>AT-3360</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex;flex-direction:column}
*{flex-basis:auto!important}</style>
</head><body><div id="root"></div><script src="/harness.js"></script></body></html>`
)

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

const SCENARIOS = [
    // Karsten's IMG_0778: the outer display with a Live Activity above the clock.
    { name: 'duo-outer-live-activity', width: 466, height: 678, keyboard: 372, inset: 84, columnTop: 247 },
    { name: 'duo-outer', width: 466, height: 678, keyboard: 372, inset: 84 },
    // The mouse events come although the touchend was cancelled.
    { name: 'duo-outer-forced-mouse', width: 466, height: 678, keyboard: 372, inset: 84, forceMouse: true },
    // iOS before 27.3: the keyboard lies over the page instead of shrinking it.
    { name: 'duo-outer-overlay', width: 466, height: 678, keyboard: 372, inset: 84, overlay: true },
    { name: 'duo-inner-landscape', width: 951, height: 669, keyboard: 372, inset: 84 },
    { name: 'iphone-se', width: 375, height: 667, keyboard: 260 },
    // Taller than 720px: no one-row composer, the browser's own tap focuses the field.
    { name: 'iphone-390', width: 390, height: 844, keyboard: 336, wholeTap: true },
    { name: 'duo-inner-portrait', width: 669, height: 951, keyboard: 366, wholeTap: true },
]

async function open(browser, base, { width, height, keyboard, inset = 0, columnTop, overlay }) {
    const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: true,
        isMobile: true,
        locale: 'de-DE',
        deviceScaleFactor: 2,
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route =>
        route.request().url().startsWith(base) ? route.continue() : route.abort('blockedbyclient')
    )
    // The keyboard follows the focus, as on a phone: a blurred editor closes it again.
    let keyboardMoves = Promise.resolve()
    await page.exposeBinding('__moveKeyboard', (_, isOpen) => {
        keyboardMoves = keyboardMoves.then(async () => {
            for (const part of isOpen ? [0.4, 1] : [0.4, 0]) {
                const covered = Math.round(keyboard * part)
                if (overlay) await page.evaluate(value => window.__coverPage(value), covered)
                else await page.setViewportSize({ width, height: height - covered })
                await page.waitForTimeout(60)
            }
        })
    })
    await page.addInitScript(
        ({ inset, columnTop, overlay }) => {
            if (columnTop) window.__alldoneStatusColumnTop = columnTop
            const style = document.createElement('style')
            style.textContent = `[data-safe-area-inset-probe]{padding-right:${inset}px!important;padding-bottom:34px!important}`
            document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style), { once: true })

            if (overlay) {
                let covered = 0
                const viewport = new EventTarget()
                Object.defineProperties(viewport, {
                    height: { get: () => window.innerHeight - covered },
                    width: { get: () => window.innerWidth },
                    offsetTop: { value: 0 },
                    offsetLeft: { value: 0 },
                    scale: { value: 1 },
                })
                Object.defineProperty(window, 'visualViewport', { value: viewport })
                window.__coverPage = value => {
                    covered = value
                    viewport.dispatchEvent(new Event('resize'))
                }
            }

            const editable = element => !!element?.closest?.('.ql-editor')
            const probe = (window.__probe = { holdMouse: false, cancelled: false, blurs: 0, keyboardOpens: 0 })
            const hold = event => {
                if (!probe.holdMouse) return
                event.preventDefault()
                event.stopImmediatePropagation()
            }
            ;['mousemove', 'mousedown', 'mouseup', 'click'].forEach(type => window.addEventListener(type, hold, true))
            // iOS sends no pointer events for the mouse part of a tap.
            ;['pointerdown', 'pointermove', 'pointerup'].forEach(type =>
                window.addEventListener(
                    type,
                    event => event.pointerType === 'mouse' && event.stopImmediatePropagation(),
                    true
                )
            )
            window.addEventListener('touchend', event => (probe.cancelled = event.defaultPrevented))
            window.addEventListener('focusin', event => {
                if (!editable(event.target)) return
                probe.keyboardOpens++
                window.__moveKeyboard(true)
            })
            window.addEventListener('focusout', event => {
                if (!editable(event.target)) return
                probe.blurs++
                setTimeout(() => !editable(document.activeElement) && window.__moveKeyboard(false))
            })
        },
        { inset, columnTop, overlay }
    )
    await page.goto(`${base}/?mode=dark`)
    await page.waitForFunction(() => window.harnessReady && document.querySelector('[data-testid="open-popup"]'))
    return { context, page, errors, keyboardSettled: () => keyboardMoves }
}

const openPopup = async page => {
    await page.tap('[data-testid="open-popup"]')
    await page.waitForSelector('.ql-editor', { timeout: 10000 })
    await page.waitForTimeout(900)
}

/** One tap on the field. Its mouse events come after the keyboard, to the same spot of the screen. */
async function tapField(page, keyboardSettled, { wholeTap, forceMouse }) {
    const box = await page.locator(EDITOR).boundingBox()
    const x = box.x + 40
    const y = box.y + box.height / 2
    await page.evaluate(
        hold => Object.assign(window.__probe, { holdMouse: hold, blurs: 0, keyboardOpens: 0 }),
        !wholeTap
    )
    await page.touchscreen.tap(x, y)
    if (!wholeTap) {
        await page.waitForTimeout(LATE_MS)
        await keyboardSettled()
        const cancelled = await page.evaluate(() => {
            window.__probe.holdMouse = false
            return window.__probe.cancelled
        })
        if (!cancelled || forceMouse) {
            await page.mouse.move(x, y)
            await page.mouse.down()
            await page.mouse.up()
        }
    }
    await page.waitForTimeout(700)
    await keyboardSettled()
    return page.evaluate(() => ({
        focused: !!document.activeElement?.closest('.ql-editor'),
        blurs: window.__probe.blurs,
        keyboardOpens: window.__probe.keyboardOpens,
        keyboardVisible: document.documentElement.classList.contains('app-keyboard-visible'),
        popup: !!document.querySelector('[data-testid="comment-popup"]'),
    }))
}

const OPEN_AND_STABLE = { focused: true, blurs: 0, keyboardOpens: 1, keyboardVisible: true, popup: true }

;(async () => {
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}`
    const browser = await (WEBKIT ? playwright.webkit : playwright.chromium).launch()
    let failed = false
    try {
        for (const scenario of SCENARIOS) {
            if (ONLY && scenario.name !== ONLY) continue
            const { context, page, errors, keyboardSettled } = await open(browser, base, scenario)
            const shot = name => page.screenshot({ path: path.join(SHOTS, `${scenario.name}-${name}.png`) })
            try {
                await openPopup(page)
                await shot('1-open')
                const first = await tapField(page, keyboardSettled, scenario)
                await shot('2-after-tap')
                if (BEFORE) {
                    const second = first.popup && (await tapField(page, keyboardSettled, scenario))
                    console.log(scenario.name, 'first tap', first, 'second tap', second)
                    continue
                }
                assert.deepEqual(first, OPEN_AND_STABLE, 'first tap')

                await page.keyboard.type('Erster Kommentar vom Duo')
                await shot('3-typed')
                await page.locator('[check-box-id="buttonContainerId"]').tap({ timeout: 3000 })
                await page.waitForFunction(() => window.__sent?.length === 1, null, { timeout: 3000 })
                assert.deepEqual(await page.evaluate(() => window.__sent), ['Erster Kommentar vom Duo'])
                await page.waitForTimeout(400)
                await shot('4-sent')

                const inColumn = page.getByTestId('comment-popup-close')
                const close = (await inColumn.count()) ? inColumn : page.locator('[aria-label="social-text-block"]')
                await close.first().tap({ timeout: 3000 })
                await page.getByTestId('comment-popup').waitFor({ state: 'hidden', timeout: 3000 })
                await page.waitForTimeout(500)
                await keyboardSettled()

                await openPopup(page)
                assert.deepEqual(await tapField(page, keyboardSettled, scenario), OPEN_AND_STABLE, 'after reopening')
                await page.keyboard.type('Zweiter Kommentar')
                assert.match(await page.locator(EDITOR).innerText(), /Zweiter Kommentar/)
                await shot('5-reopened')
                assert.deepEqual(errors, [], 'page errors')
                console.log('ok  ', scenario.name)
            } catch (error) {
                failed = true
                console.error('FAIL', scenario.name, error.message)
            } finally {
                await context.close()
            }
        }
    } finally {
        await browser.close()
        server.close()
    }
    if (failed) process.exitCode = 1
    else if (!BEFORE) console.log(`AT-3360 passed (${WEBKIT ? 'WebKit' : 'Chromium'})`)
})()
