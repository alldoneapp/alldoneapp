/**
 * AT-3322 browser-level test: on the closed iPhone Duo (outer display, 466x678) the global navigation
 * (menu, Anna | App, search, chats, updates, ⋯, Gold) must be reachable in every orientation the iOS
 * app supports (Info.plist: portrait, landscape left, landscape right), wherever it sits:
 *
 *   portrait (column on the right, 84)       → the capsules in the column (unchanged);
 *   landscape, column on the right (106)     → the capsules in the column, all of them visible,
 *                                              without scrolling, above the "+" (the bug: a clipped
 *                                              scroll box the device did not draw at all);
 *   landscape, inset on the left (180°)      → follow-up (Karsten, screenshot 9B1EBA2E): a rail in
 *                                              the left inset with the "+" at its bottom, in App and
 *                                              Anna mode (was: the top bar row, an empty gutter).
 *
 * Also: rotating both ways (portrait → right → left (180°) → right → portrait → left → portrait), with
 * the insets published at once, 900ms late (later than useWindowSize's 300ms second reading) and
 * 2500ms late (after every timed check: only the per-side ResizeObserver probes see it), plus a 180°
 * turn whose orientation event never arrives; taps
 * on the menu, search and ⋯ (whose panel holds Gold in landscape); a native column top far down the
 * column (a Live Activity) keeps the row rather than a clipped column. Unaffected: the inner display
 * in landscape (column) and portrait (AT-3318 strip row), a plain iPhone (row), desktop (neither).
 *
 * What this cannot show: how iOS WebKit on the device draws the old clipped scroll box (it drew
 * nothing there; desktop WebKit and Chromium draw it cut off). Device testing is separate.
 *
 * Requirements (not part of CI's Jest jobs):
 *   nvm use 22
 *   (cd web-bundler && npm install)
 *   npx playwright install chromium webkit
 *   cp -R replacement_node_modules/. node_modules/
 * Usage:
 *   node browser-tests/at3322/run.js              (Chromium)
 *   node browser-tests/at3322/run.js --webkit     (WebKit, the iPhone's engine)
 *   SCREENSHOTS=1 ... writes PNGs into browser-tests/at3322/.build/shots/
 *   AT3322_BUILD_DIR=... node browser-tests/at3322/run.js --before   (screenshots only, for master)
 */
const assert = require('assert/strict')
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = process.env.AT3322_BUILD_DIR || path.join(__dirname, '.build')
const SHOTS_DIR = path.join(BUILD_DIR, 'shots')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const BEFORE = process.argv.includes('--before')
const WEBKIT = process.argv.includes('--webkit')
const TOLERANCE = 0.5

// The closed Duo. The landscape inset (106) is read off Karsten's screenshot (the "+" centred 59px
// from the right edge); 84 is the portrait column, checked in landscape as well in case it is that.
const PORTRAIT = { name: 'portrait', width: 466, height: 678, right: 84, bottom: 34 }
const LANDSCAPE_RIGHT = { name: 'landscape-right', width: 678, height: 466, right: 106, bottom: 21, glyphs: false }
const LANDSCAPE_RIGHT_84 = { ...LANDSCAPE_RIGHT, name: 'landscape-right-84', right: 84 }
// The left inset in Karsten's screenshot 9B1EBA2E: the blank gutter is 84pt wide.
const LANDSCAPE_LEFT = { name: 'landscape-left', width: 678, height: 466, left: 84, bottom: 21, glyphs: false }
const LANDSCAPE_LEFT_106 = { ...LANDSCAPE_LEFT, name: 'landscape-left-106', left: 106 }
// Where the left column's capsules may start: below the front camera in its top-left corner.
const LEFT_COLUMN_MIN_TOP = 68

const NAVIGATION = [
    'top-bar-menu-button',
    'chat',
    'alldone',
    'top-bar-search-button',
    'top-bar-chats-button',
    'top-bar-updates-button',
    'top-bar-more-button',
]

// env(safe-area-inset-*) stand-in: the measuring probe, the per-side watch probes (each only its own
// side, like env() in its one padding) and <body>'s padding.
const insetCss = ({ top = 0, right = 0, bottom = 0, left = 0 }) =>
    `[data-safe-area-inset-probe] { padding: ${top}px ${right}px ${bottom}px ${left}px !important; }
  [data-safe-area-inset-watch="top"] { padding: ${top}px 0 0 0 !important; }
  [data-safe-area-inset-watch="right"] { padding: 0 ${right}px 0 0 !important; }
  [data-safe-area-inset-watch="bottom"] { padding: 0 0 ${bottom}px 0 !important; }
  [data-safe-area-inset-watch="left"] { padding: 0 0 0 ${left}px !important; }
  body { padding: ${top}px ${right}px 0 ${left}px !important; }`

const html = insets => `<!doctype html>
<html><head><meta charset="utf-8"><title>AT-3322</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { --sim-strip: #f5f5f5; --sim-ink: #111; }
  html[data-theme="dark"], .dark { --sim-strip: #0d1117; --sim-ink: #f2f2f2; }
  html, body, #root { margin:0; height:100%; box-sizing:border-box; }
  body { display:flex; overflow-y:auto; background: var(--ad-Surface, #fff); }
  #root { flex-shrink:0; flex-grow:1; display:flex; flex:1; }
  * { flex-basis: auto !important; }
  .sim-tasks { margin-top:16px; display:flex; flex-direction:column; gap:8px; padding: 0 16px; }
  .sim-task { display:flex; align-items:center; gap:12px; height:44px; padding:0 12px; border-radius:8px;
      font: 15px system-ui; color: var(--ad-Text01, #04142f); background: rgba(127,127,127,.08); }
  .sim-check { width:18px; height:18px; border-radius:4px; border:2px solid rgba(127,127,127,.6); }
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

async function open(browser, port, scenario, extra = {}) {
    const { width, height, top = 0, right = 0, bottom = 0, left = 0, glyphs = true, nativeTop = null } = scenario
    const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: !WEBKIT,
    })
    const page = await context.newPage()
    const base = `http://127.0.0.1:${port}`
    const errors = []
    page.on('pageerror', error => {
        if (!/auth\/invalid-api-key|^Event$/.test(error.message)) errors.push(error.message)
    })
    // Synthetic data only: nothing leaves the machine.
    await page.route('**/*', route => (route.request().url().startsWith(base) ? route.continue() : route.abort()))
    if (nativeTop) await page.addInitScript(value => (window.__alldoneStatusColumnTop = value), nativeTop)
    const query = new URLSearchParams({ top, right, bottom, left, glyphs: glyphs ? 1 : 0, switch: 1, ...extra })
    await page.goto(`${base}/?${query}`)
    await page.waitForFunction(() => window.__ready === true)
    await page.evaluate(() => document.fonts && document.fonts.ready)
    await page.waitForTimeout(300)
    return { page, context, errors }
}

async function shoot(page, name) {
    if (!process.env.SCREENSHOTS && !BEFORE) return
    fs.mkdirSync(SHOTS_DIR, { recursive: true })
    await page.screenshot({ path: path.join(SHOTS_DIR, `${BEFORE ? 'before-' : ''}${name}.png`) })
}

const results = []
const log = (label, details) => {
    results.push({ label, ...details })
    console.log(`${label.padEnd(40)} ${JSON.stringify(details)}`)
}

const columnMode = m => ((m.columnBar.left + m.columnBar.right) / 2 < m.viewport.width / 2 ? 'column-left' : 'column')
const summary = m => ({
    mode: m.columnBar ? columnMode(m) : m.rowBar ? 'strip-row' : m.topBarRow ? 'row' : 'NONE',
    plus: m.plusSide,
    column: m.columnBar && {
        top: Math.round(m.columnBar.top),
        bottom: Math.round(m.columnBar.bottom),
        scroll: m.columnScroll,
    },
    visible: m.buttons.filter(button => button.rect).map(button => button.id),
})

// The navigation is there and usable where it is: every button whole, inside the screen, not cut off
// by a scrolling column, not under the "+".
function assertNavigation(label, m, expectedMode, { gold = true } = {}) {
    const mode = summary(m).mode
    assert.equal(mode, expectedMode, `${label}: navigation in the ${expectedMode} (got ${mode})`)
    const screen = { left: 0, top: 0, right: m.viewport.width, bottom: m.viewport.height }
    if (mode === 'row') {
        assert.ok(inside(m.topBarRow, screen), `${label}: top bar row on screen`)
        return
    }
    const host = m.columnBar
    assert.ok(m.columnScroll.scroll <= m.columnScroll.client + 1, `${label}: column does not scroll`)
    if (mode === 'column-left') {
        // In the left inset, below its camera, with the "+" at its bottom; the content keeps its width.
        assert.ok(host.left >= 0 && host.right <= m.insets.left + TOLERANCE, `${label}: rail inside the left inset`)
        assert.ok(host.top >= LEFT_COLUMN_MIN_TOP - TOLERANCE, `${label}: rail below the top-left camera`)
        assert.equal(m.plusSide, 'left', `${label}: "+" in the left column`)
        assert.ok(
            inside(m.plus, { left: 0, top: 0, right: m.insets.left, bottom: m.viewport.height }),
            `${label}: "+" in the left inset`
        )
        assert.equal(m.topBarRow, null, `${label}: no top bar row`)
    }
    const ids = m.buttons.map(button => button.id)
    for (const id of [...NAVIGATION, ...(gold ? ['gold-area'] : [])]) {
        const button = m.buttons.find(entry => entry.id === id)
        assert.ok(button && button.rect, `${label}: ${id} shown (has ${ids.join(', ')})`)
        assert.ok(inside(button.rect, host), `${label}: ${id} not clipped by the column`)
        assert.ok(inside(button.rect, screen), `${label}: ${id} on screen`)
        assert.ok(!overlaps(button.rect, m.plus), `${label}: ${id} clear of the "+"`)
        if (id !== 'gold-area') assert.ok(button.rect.height >= 32 - TOLERANCE, `${label}: ${id} at least 32px`)
    }
    assert.ok(host.bottom <= m.plus.top - 12 + TOLERANCE, `${label}: column ends a stack gap above the "+"`)
    if (m.glyphs) assert.ok(!overlaps(host, m.glyphs), `${label}: clear of the clock and ring`)
}

async function checkOrientation(browser, port, scenario, expectedMode, options) {
    const { page, context, errors } = await open(browser, port, scenario)
    await shoot(page, `closed-${scenario.name}`)
    const m = await page.evaluate(() => window.__measure())
    log(`closed-${scenario.name}`, summary(m))
    if (!BEFORE) {
        assertNavigation(scenario.name, m, expectedMode, options)
        assert.ok(
            m.sectionTabs.some(text => text.startsWith('Aufgaben')),
            `${scenario.name}: project tabs untouched`
        )
        assert.deepEqual(errors, [], `${scenario.name}: page errors`)
    }
    return { page, context, m }
}

// The buttons work where they are: landscape right (column) and, after the 180° turn, landscape left
// (rail), in App and Anna mode.
async function checkLandscapeTaps(browser, port, scenario, expectedMode, mode = 'app') {
    const label = `${scenario.name}${mode === 'anna' ? '-anna' : ''}`
    const { page, context, errors } = await open(browser, port, scenario, mode === 'anna' ? { mode } : {})
    await shoot(page, `closed-${label}`)
    const m = await page.evaluate(() => window.__measure())
    log(`closed-${label}`, summary(m))
    if (BEFORE) return context.close()
    assertNavigation(label, m, expectedMode, { gold: false })
    // The menu toggles the drawer (the harness's store starts with it flagged open: no AppNavigator).
    const drawerBefore = (await page.evaluate(() => window.__measure())).drawerOpen
    await page.getByTestId('top-bar-menu-button').tap()
    const drawerAfter = (await page.evaluate(() => window.__measure())).drawerOpen
    assert.equal(drawerAfter, !drawerBefore, `${label}: menu toggles the drawer`)
    if (drawerAfter) await page.getByTestId('top-bar-menu-button').tap()
    await page.getByTestId('top-bar-search-button').tap()
    assert.ok((await page.evaluate(() => window.__measure())).globalSearchOpen, `${label}: search opens`)
    const other = mode === 'anna' ? 'alldone' : 'chat'
    await page.locator(`.status-column-bar [data-anna-layout="${other}"]`).tap()
    assert.deepEqual((await page.evaluate(() => window.__measure())).selected, [other], `${label}: switch`)
    await page.evaluate(() => window.__closeGlobalSearch())
    await page.waitForTimeout(600)
    await page.getByTestId('top-bar-more-button').tap()
    await page.getByTestId('status-column-more-panel').waitFor({ timeout: 3000 })
    await page.waitForTimeout(800) // its fade-in
    const opened = await page.evaluate(() => window.__measure())
    assert.ok(opened.morePanelHasGold, `${label}: Gold in the ⋯ panel`)
    const panel = opened.morePanel
    assert.ok(
        panel.left >= 0 && panel.right <= m.viewport.width && panel.top >= 0 && panel.bottom <= m.viewport.height,
        `${label}: ⋯ panel on screen`
    )
    // Beside the button, on the content's side of the column, never over the column itself.
    if (expectedMode === 'column-left')
        assert.ok(panel.left >= opened.columnBar.right - TOLERANCE, `${label}: panel right of the rail`)
    else assert.ok(panel.right <= opened.columnBar.left + TOLERANCE, `${label}: panel left of the column`)
    await shoot(page, `closed-${label}-more-open`)
    assert.deepEqual(errors, [], `${label}: page errors`)
    log(`${label} taps`, { search: true, switch: other, menu: true, morePanel: panel })
    await context.close()
}

// One page turned through every orientation, both ways, as a person holding the closed phone would.
async function checkRotation(browser, port, lateMs, mode = 'app') {
    const label = `${lateMs ? `rotation-late-${lateMs}ms` : 'rotation'}${mode === 'anna' ? '-anna' : ''}`
    // Without the clock stand-in: it is static, and the device draws none in the landscape column.
    const { page, context, errors } = await open(
        browser,
        port,
        { ...PORTRAIT, glyphs: false },
        mode === 'anna' ? { mode } : {}
    )
    const sequence = [
        [LANDSCAPE_RIGHT, 'column'],
        [LANDSCAPE_LEFT, 'column-left'],
        [LANDSCAPE_RIGHT, 'column'],
        [PORTRAIT, 'column'],
        [LANDSCAPE_LEFT, 'column-left'],
        [PORTRAIT, 'column'],
    ]
    const setInsets = insets =>
        page.evaluate(css => (document.getElementById('sim-insets').textContent = css), insetCss(insets))
    const steps = []
    for (const [index, [scenario, expectedMode]] of sequence.entries()) {
        const name = `${index + 1}-${scenario.name}`
        if (!lateMs) await setInsets(scenario)
        await page.setViewportSize({ width: scenario.width, height: scenario.height })
        await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')))
        if (lateMs) {
            // While iOS still reports the old insets, the navigation stays whole somewhere.
            await page.waitForTimeout(Math.min(600, lateMs - 100))
            const stale = await page.evaluate(() => window.__measure())
            const staleMode = summary(stale).mode
            if (!BEFORE) {
                assert.notEqual(staleMode, 'NONE', `${label} ${name}: navigation while the insets are stale`)
                if (staleMode !== 'row') assertNavigation(`${label} ${name} (stale)`, stale, staleMode, { gold: false })
            }
            await page.waitForTimeout(Math.max(0, lateMs - Math.min(600, lateMs - 100)))
            await setInsets(scenario)
        }
        await page.waitForTimeout(lateMs > 1500 ? 800 : 1800)
        const m = await page.evaluate(() => window.__measure())
        steps.push(`${name}: ${summary(m).mode}`)
        if (!lateMs) await shoot(page, `${label}-${name}`)
        if (!BEFORE) {
            assertNavigation(`${label} ${name}`, m, expectedMode, {
                gold: scenario === PORTRAIT,
            })
        }
    }
    if (!BEFORE) assert.deepEqual(errors, [], `${label}: page errors`)
    log(label, { steps })
    await context.close()
}

// A 180° turn whose orientation event never reaches the page (same size: no resize either). Only the
// inset itself changes; the per-side ResizeObserver probes must carry it to the layout.
async function checkSilentTurn(browser, port) {
    const { page, context, errors } = await open(browser, port, LANDSCAPE_RIGHT)
    const setInsets = insets =>
        page.evaluate(css => (document.getElementById('sim-insets').textContent = css), insetCss(insets))
    await page.waitForTimeout(5200) // past every timed start-up check
    const steps = []
    for (const [scenario, expectedMode] of [
        [LANDSCAPE_LEFT, 'column-left'],
        [LANDSCAPE_RIGHT, 'column'],
    ]) {
        await setInsets(scenario)
        await page.waitForTimeout(500)
        const m = await page.evaluate(() => window.__measure())
        steps.push(`${scenario.name}: ${summary(m).mode}`)
        await shoot(page, `silent-turn-${scenario.name}`)
        if (!BEFORE) assertNavigation(`silent turn ${scenario.name}`, m, expectedMode, { gold: false })
    }
    if (!BEFORE) assert.deepEqual(errors, [], 'silent turn: page errors')
    log('silent-180-turn', { steps })
    await context.close()
}

async function checkUnaffected(browser, port, label, scenario, expectedMode, extra) {
    const { page, context, errors } = await open(browser, port, scenario, extra)
    await shoot(page, label)
    const m = await page.evaluate(() => window.__measure())
    log(label, summary(m))
    if (!BEFORE) {
        const mode = summary(m).mode
        assert.equal(mode, expectedMode, `${label}: ${expectedMode} (got ${mode})`)
        if (mode === 'column' || mode === 'column-left') {
            assert.ok(m.columnScroll.scroll <= m.columnScroll.client + 1, `${label}: column does not scroll`)
        }
        assert.deepEqual(errors, [], `${label}: page errors`)
    }
    await context.close()
}

async function main() {
    if (!process.env.SKIP_BUILD) build()
    const server = await serve()
    const { port } = server.address()
    const { chromium, webkit } = requirePlaywright()
    const browser = await (WEBKIT ? webkit : chromium).launch()
    try {
        await (await checkOrientation(browser, port, PORTRAIT, 'column')).context.close()
        for (const mode of ['app', 'anna']) {
            await checkLandscapeTaps(browser, port, LANDSCAPE_RIGHT, 'column', mode)
            await checkLandscapeTaps(browser, port, LANDSCAPE_LEFT, 'column-left', mode)
        }
        await (await checkOrientation(browser, port, LANDSCAPE_RIGHT_84, 'column', { gold: false })).context.close()
        await (
            await checkOrientation(browser, port, LANDSCAPE_LEFT_106, 'column-left', { gold: false })
        ).context.close()
        for (const mode of ['app', 'anna']) {
            await checkRotation(browser, port, 0, mode)
            await checkRotation(browser, port, 900, mode)
            await checkRotation(browser, port, 2500, mode)
        }
        await checkSilentTurn(browser, port)
        // The shell's native top belongs to the right column; left over after a turn, the rail ignores it.
        await checkUnaffected(
            browser,
            port,
            'landscape-left-stale-native-top',
            { ...LANDSCAPE_LEFT, nativeTop: 210 },
            'column-left'
        )
        // A native column top far down (a Live Activity): no room even higher, so the row, not nothing.
        await checkUnaffected(
            browser,
            port,
            'landscape-right-live-activity',
            { ...LANDSCAPE_RIGHT, nativeTop: 210 },
            'row'
        )
        await checkUnaffected(browser, port, 'duo-inner-landscape', { width: 951, height: 669, right: 84 }, 'column', {
            rail: 1,
        })
        await checkUnaffected(browser, port, 'duo-inner-portrait', { width: 669, height: 951, top: 84 }, 'strip-row', {
            rail: 1,
        })
        await checkUnaffected(browser, port, 'iphone-portrait', { width: 393, height: 852, top: 59 }, 'row')
        await checkUnaffected(
            browser,
            port,
            'iphone-landscape',
            { width: 852, height: 393, left: 59, right: 59 },
            'row'
        )
        console.log(`AT-3322 ${BEFORE ? 'before screenshots taken' : 'passed'} (${WEBKIT ? 'WebKit' : 'Chromium'})`)
        fs.mkdirSync(BUILD_DIR, { recursive: true })
        fs.writeFileSync(
            path.join(BUILD_DIR, `results-${BEFORE ? 'before' : 'after'}-${WEBKIT ? 'webkit' : 'chromium'}.json`),
            JSON.stringify(results, null, 2)
        )
    } finally {
        await browser.close()
        server.close()
    }
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
