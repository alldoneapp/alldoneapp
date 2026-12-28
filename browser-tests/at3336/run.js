/**
 * AT-3336 browser-level test: the "Alldone.app needs to reload" popup must sit inside the usable
 * screen, never in the iPhone Duo's status-bar column, on either side, in Assistant mode.
 *
 * The bug (IMG_0346, the Duo's outer display, 466x678, column on the right): in Assistant mode the
 * Alldone pane is hidden but still the workspace viewport (0..382). The reload prompt's overlay
 * covers the whole window, but its padding came from the pane-trimmed insets, which report 0 on the
 * right, so the 317px card was centred on all 466px and ran 10px into the column. The shell then
 * painted the column navy from the card's band (ShellInsetPainter), so the card seemed to reach the
 * screen edge, under the capsules.
 *
 * Checked per scenario: the card, its title, its copy and its button inside the safe rectangle (and
 * inside the pane where the overlay is pane-scoped), no overlap with a column capsule or the "+",
 * no text clipped, no horizontal scrolling, no inset strip painted in the card's colour, the
 * button is the element hit at its centre, and a tap on it reaches the (recorded) reload.
 *
 * Simulated, not a device: CSS stand-ins for env(safe-area-inset-*) at the Duo's measured sizes.
 *
 * Requirements (not part of CI's Jest jobs):
 *   nvm use 22
 *   (cd web-bundler && npm install)
 *   npx playwright install chromium webkit     (or PLAYWRIGHT_HOME=<dir with node_modules/playwright>)
 *   cp -R replacement_node_modules/. node_modules/
 * Usage:
 *   node browser-tests/at3336/run.js              (Chromium)
 *   node browser-tests/at3336/run.js --webkit     (WebKit, the iPhone's engine)
 *   SCREENSHOTS=<dir> ... writes PNGs there (default browser-tests/at3336/.build/shots/)
 *   AT3336_BUILD_DIR=<dir of a master build> ... --before   (measure and shoot only, no asserts)
 */
const assert = require('assert/strict')
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = process.env.AT3336_BUILD_DIR || path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const BEFORE = process.argv.includes('--before')
const WEBKIT = process.argv.includes('--webkit')
const SHOTS_DIR =
    process.env.SCREENSHOTS && process.env.SCREENSHOTS !== '1' ? process.env.SCREENSHOTS : path.join(BUILD_DIR, 'shots')
const TOLERANCE = 0.5

const SCENARIOS = [
    // The report: outer display, portrait, column on the right, Assistant mode.
    { name: 'duo-outer-portrait-chat', width: 466, height: 678, right: 84, bottom: 34, mode: 'chat' },
    {
        name: 'duo-outer-portrait-chat-timeout',
        width: 466,
        height: 678,
        right: 84,
        bottom: 34,
        mode: 'chat',
        popup: 'timeout',
    },
    { name: 'duo-outer-portrait-chat-dark', width: 466, height: 678, right: 84, bottom: 34, mode: 'chat', dark: 1 },
    // Landscape: the column on the right (106, AT-3322) and turned 180° on the left (84).
    { name: 'duo-outer-landscape-right-chat', width: 678, height: 466, right: 106, bottom: 21, mode: 'chat' },
    { name: 'duo-outer-landscape-left-chat', width: 678, height: 466, left: 84, bottom: 21, mode: 'chat' },
    // Inner display in landscape: Assistant alone, and Both (pane visible, pane-scoped overlay).
    { name: 'duo-inner-landscape-chat', width: 951, height: 669, right: 84, bottom: 20, mode: 'chat' },
    { name: 'duo-inner-landscape-split', width: 951, height: 669, right: 84, bottom: 20, mode: 'split' },
    // Outer display in plain Alldone (App mode): already right before, must stay right.
    { name: 'duo-outer-portrait-app', width: 466, height: 678, right: 84, bottom: 34, mode: 'app' },
    // Narrow and standard layouts.
    { name: 'narrow-320-chat', width: 320, height: 568, mode: 'chat' },
    { name: 'iphone-390-chat', width: 390, height: 844, top: 47, bottom: 34, mode: 'chat' },
    {
        name: 'iphone-landscape-left-cutout-chat',
        width: 844,
        height: 390,
        left: 47,
        right: 47,
        bottom: 21,
        mode: 'chat',
    },
    { name: 'iphone-390-app', width: 390, height: 844, top: 47, bottom: 34, mode: 'app' },
    { name: 'desktop-1280-app', width: 1280, height: 800, mode: 'app' },
    { name: 'desktop-1280-split', width: 1280, height: 800, mode: 'split' },
]

const insetCss = ({ top = 0, right = 0, bottom = 0, left = 0 }) =>
    `[data-safe-area-inset-probe] { padding: ${top}px ${right}px ${bottom}px ${left}px !important; }
  [data-safe-area-inset-watch="top"] { padding: ${top}px 0 0 0 !important; }
  [data-safe-area-inset-watch="right"] { padding: 0 ${right}px 0 0 !important; }
  [data-safe-area-inset-watch="bottom"] { padding: 0 0 ${bottom}px 0 !important; }
  [data-safe-area-inset-watch="left"] { padding: 0 0 0 ${left}px !important; }
  body { padding: ${top}px ${right}px 0 ${left}px !important; }`

const html = insets => `<!doctype html>
<html><head><meta charset="utf-8"><title>AT-3336</title>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>
  html, body, #root { margin:0; height:100%; box-sizing:border-box; }
  body { display:flex; overflow-y:auto; background: #ffffff; font-family: system-ui, sans-serif; }
  #root { flex-shrink:0; flex-grow:1; display:flex; flex:1; min-width:0; }
  * { flex-basis: auto !important; }
  .sim-shell { flex-grow:1; width:0; display:flex; position:relative; background:#eef0f4; }
  .sim-chat { flex-grow:1; width:0; display:flex; flex-direction:column; gap:10px; padding:14px; overflow:hidden; }
  .sim-split .sim-chat { flex-grow:0; width:420px; }
  .sim-chat-header { height:48px; border-radius:24px; background:#dde3ee; display:flex; align-items:center;
      padding:0 16px; font-size:16px; color:#04142f; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .sim-chat > *, .sim-pane > * { box-sizing: border-box; width: 100%; flex-shrink: 0; }
  .sim-card { border-radius:14px; background:#e2e6ee; padding:12px 14px; }
  .sim-project { color:#2a5bd7; font-size:13px; }
  .sim-title { color:#04142f; font-size:15px; margin-top:4px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .sim-body { color:#5a6473; font-size:13px; margin-top:4px; }
  .sim-composer { margin-top:auto; border-radius:18px; background:#e2e6ee; padding:18px 16px; color:#8a93a3; font-size:15px; }
  .sim-pane { flex-grow:1; width:0; background:#ffffff; padding:14px; display:flex; flex-direction:column; gap:10px; }
  .sim-pane-hidden { position:absolute; inset:0; width:auto; visibility:hidden; }
  .sim-pane-title { font-weight:600; color:#04142f; }
  .sim-capsule { border-radius:22px; background:rgba(255,255,255,.9); box-shadow:0 2px 8px rgba(0,0,0,.12); }
  .sim-plus { width:56px; height:56px; border-radius:28px; background:#3b82f6; }
  html.dark .sim-shell, html[data-theme="dark"] .sim-shell { background:#10141c; }
</style>
<style id="sim-insets">${insetCss(insets)}</style>
</head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

function build() {
    const webpackBin = path.join(ROOT, 'web-bundler', 'node_modules', '.bin', 'webpack')
    if (!fs.existsSync(webpackBin)) {
        throw new Error('web-bundler dependencies are missing. Run: (cd web-bundler && npm install)')
    }
    execFileSync(
        webpackBin,
        [
            '--config',
            path.join(ROOT, 'browser-tests', 'webpack.harness.js'),
            '--mode',
            'development',
            '--env',
            `harnessEntry=${ENTRY}`,
            '--env',
            `harnessOut=${BUILD_DIR}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost')
        if (url.pathname === '/') {
            const read = key => Number(url.searchParams.get(key) || 0)
            res.writeHead(200, { 'Content-Type': 'text/html' })
            res.end(html({ top: read('top'), right: read('right'), bottom: read('bottom'), left: read('left') }))
            return
        }
        const file = path.join(BUILD_DIR, url.pathname)
        if (!file.startsWith(BUILD_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
            res.writeHead(404)
            res.end('not found')
            return
        }
        const type = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : undefined
        res.writeHead(200, type ? { 'Content-Type': type } : {})
        res.end(fs.readFileSync(file))
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

function requirePlaywright() {
    try {
        return require('playwright')
    } catch (error) {
        const fallback = path.join(process.env.PLAYWRIGHT_HOME || '/home/user/repro', 'node_modules', 'playwright')
        return require(fallback)
    }
}

const overlaps = (a, b) =>
    a.right > b.left + TOLERANCE &&
    b.right > a.left + TOLERANCE &&
    a.bottom > b.top + TOLERANCE &&
    b.bottom > a.top + TOLERANCE
const inside = (inner, outer) =>
    inner.left >= outer.left - TOLERANCE &&
    inner.right <= outer.right + TOLERANCE &&
    inner.top >= outer.top - TOLERANCE &&
    inner.bottom <= outer.bottom + TOLERANCE

// Everything the assertions need, read in the page.
const measure = () => {
    const rectOf = el => {
        const r = el.getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const textNode = text =>
        [...document.querySelectorAll('div, span')].find(
            el => el.childElementCount === 0 && el.textContent.trim() === text
        )
    const button =
        document.querySelector('[data-testid="refreshMandatory"]') ||
        textNode('Reload')?.closest('[tabindex]') ||
        textNode('Reload')?.parentElement
    // The card: the first ancestor of the button with an opaque background.
    let card = button?.parentElement
    while (card && /rgba\(0, 0, 0, 0\)|transparent/.test(getComputedStyle(card).backgroundColor))
        card = card.parentElement
    const texts = card
        ? [...card.querySelectorAll('div, span')].filter(el => el.childElementCount === 0 && el.textContent.trim())
        : []
    const center = button ? rectOf(button) : null
    const hit = center
        ? document.elementFromPoint((center.left + center.right) / 2, (center.top + center.bottom) / 2)
        : null
    const cardColor = card ? getComputedStyle(card).backgroundColor : null
    const pane = document.querySelector('[data-testid="sim-pane"]')
    return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        card: card ? rectOf(card) : null,
        cardColor,
        button: center,
        buttonHit: !!(hit && button && button.contains(hit)),
        texts: texts.map(el => ({
            text: el.textContent.trim().slice(0, 40),
            rect: rectOf(el),
            clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
        })),
        rail: [...document.querySelectorAll('[data-rail]')].map(rectOf),
        paneRect: pane && getComputedStyle(pane).visibility !== 'hidden' ? rectOf(pane) : null,
        insetPaint: [...document.querySelectorAll('[data-testid^="system-inset-paint"]')].map(el => ({
            color: getComputedStyle(el).backgroundColor,
            rect: rectOf(el),
        })),
    }
}

async function run() {
    if (!process.env.AT3336_SKIP_BUILD && !BEFORE) build()
    const { chromium, webkit } = requirePlaywright()
    const engine = WEBKIT ? webkit : chromium
    const browser = await engine.launch()
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}`
    const results = []
    let failures = 0

    for (const scenario of SCENARIOS) {
        const {
            name,
            width,
            height,
            top = 0,
            right = 0,
            bottom = 0,
            left = 0,
            mode,
            popup = 'mandatory',
            dark = 0,
        } = scenario
        const context = await browser.newContext({
            viewport: { width, height },
            deviceScaleFactor: 2,
            hasTouch: true,
            isMobile: !WEBKIT,
        })
        const page = await context.newPage()
        const errors = []
        page.on('pageerror', error => errors.push(error.message))
        // Synthetic data only: nothing leaves the machine.
        await page.route('**/*', route => (route.request().url().startsWith(base) ? route.continue() : route.abort()))
        const query = new URLSearchParams({ top, right, bottom, left, mode, popup, dark })
        await page.goto(`${base}/?${query}`)
        await page.waitForFunction(() => window.__ready === true, null, { timeout: 20000 })
        await page.evaluate(() => document.fonts && document.fonts.ready)
        await page.waitForTimeout(400) // ShellInsetPainter re-samples 120ms after the DOM settles
        const m = await page.evaluate(measure)
        const safe = { left, right: width - right, top, bottom: height - bottom }

        fs.mkdirSync(SHOTS_DIR, { recursive: true })
        const prefix = `${BEFORE ? 'before' : 'after'}-${WEBKIT ? 'webkit' : 'chromium'}-`
        await page.screenshot({ path: path.join(SHOTS_DIR, `${prefix}${name}.png`) })

        const checks = {}
        const check = (label, ok) => (checks[label] = !!ok)
        check('card found', m.card && m.button)
        if (m.card) {
            check('card inside safe area', inside(m.card, safe))
            check('card inside pane (pane-scoped)', !m.paneRect || mode !== 'split' || inside(m.card, m.paneRect))
            check(
                'no overlap with column/+',
                m.rail.every(r => !overlaps(m.card, r))
            )
            check(
                'texts + button inside card',
                [...m.texts.map(t => t.rect), m.button].every(r => inside(r, m.card))
            )
            check(
                'no text clipped',
                m.texts.every(t => !t.clipped)
            )
            check('no horizontal scroll', m.scrollWidth <= m.viewport.width + TOLERANCE)
            check(
                'no inset strip in card colour',
                m.insetPaint.every(p => p.color !== m.cardColor)
            )
            check('button hit at its centre', m.buttonHit)
        }
        if (!BEFORE && m.button) {
            await page.tap(popup === 'timeout' ? 'text="Reload"' : '[data-testid="refreshMandatory"]')
            await page.waitForFunction(() => window.__reloads > 0, null, { timeout: 5000 }).catch(() => {})
            check('tap reaches the reload', (await page.evaluate(() => window.__reloads)) === 1)
        }
        check('no page errors', errors.length === 0)
        const failed = Object.entries(checks)
            .filter(([, ok]) => !ok)
            .map(([label]) => label)
        results.push({
            name,
            card: m.card && {
                left: +m.card.left.toFixed(1),
                right: +m.card.right.toFixed(1),
                width: +m.card.width.toFixed(1),
                height: +m.card.height.toFixed(1),
            },
            safe,
            failed,
            errors,
        })
        console.log(
            `${(failed.length ? 'FAIL ' : 'ok   ') + name.padEnd(38)} card ${m.card ? `${m.card.left.toFixed(1)}..${m.card.right.toFixed(1)} (${m.card.width.toFixed(0)}x${m.card.height.toFixed(0)})` : '-'} safe ${safe.left}..${safe.right}${failed.length ? ' ✗ ' + failed.join(', ') : ''}${errors.length ? ' errors: ' + errors.join(' | ') : ''}`
        )
        if (failed.length) failures += 1
        await context.close()
    }

    await browser.close()
    server.close()
    fs.writeFileSync(
        path.join(SHOTS_DIR, `${BEFORE ? 'before' : 'after'}-${WEBKIT ? 'webkit' : 'chromium'}.json`),
        JSON.stringify(results, null, 2)
    )
    if (BEFORE) {
        console.log(`before: ${failures} of ${SCENARIOS.length} scenarios fail (expected on master)`)
        return
    }
    assert.equal(failures, 0, `${failures} scenario(s) failed`)
    console.log(`all ${SCENARIOS.length} scenarios pass (${WEBKIT ? 'WebKit' : 'Chromium'})`)
}

run().catch(error => {
    console.error(error)
    process.exit(1)
})
