/**
 * AT-3318 browser-level test: on the iPhone Duo's inner display in portrait (669x951, status bar as
 * an 84px strip across the top) the top bar's buttons sit in that strip, left of the clock, and the
 * separate top bar row is gone. Other screens keep what they had.
 *
 * Asserted (Duo portrait, light and dark, with and without the Anna | App switch):
 *   1. one row bar, inside the strip (0..84), ending at least 12px before the clock (x 549);
 *   2. gold, the switch (or home), search, chats, updates and ⋯ are in it, each at least 44x44, none
 *      overlapping another or the clock;
 *   3. no top bar row; the section card (Aufgaben / Ziele / Notizen / Mehr, Offen / Workflow /
 *      Erledigt) is still there, and moved up into the row's former place;
 *   4. taps work: search opens global search, the switch selects, ⋯ opens the statistics below it
 *      inside the screen;
 *   5. nothing scrolls sideways.
 * Unaffected: a plain iPhone (top inset 59) keeps its row; the Duo's outer display (466x678) and the
 * inner one in landscape (951x669), right inset 84, keep the column; a desktop window has neither.
 *
 * Requirements (not part of CI's Jest jobs):
 *   nvm use 22
 *   (cd web-bundler && npm install)
 *   npx playwright install chromium webkit
 *   cp -R replacement_node_modules/. node_modules/
 * Usage:
 *   node browser-tests/at3318/run.js              (Chromium)
 *   node browser-tests/at3318/run.js --webkit     (WebKit, the iPhone's engine)
 *   SCREENSHOTS=1 ... writes PNGs into browser-tests/at3318/.build/shots/
 *   node browser-tests/at3318/run.js --before     (screenshots only, no assertions: for master)
 */
const assert = require('assert/strict')
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = process.env.AT3318_BUILD_DIR || path.join(__dirname, '.build')
const SHOTS_DIR = path.join(BUILD_DIR, 'shots')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const BEFORE = process.argv.includes('--before')
const WEBKIT = process.argv.includes('--webkit')

// Measured on the device's screenshot (669x951): the clock starts at x 549.
const DUO_PORTRAIT = { width: 669, height: 951, top: 84, right: 0 }
const CLOCK_LEFT = 549
const MIN_TOUCH = 44
const TOLERANCE = 0.5

const html = ({ top, right }) => `<!doctype html>
<html><head><meta charset="utf-8"><title>AT-3318</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { --sim-strip: #f5f5f5; --sim-ink: #111; }
  html[data-theme="dark"], .dark { --sim-strip: #0d1117; --sim-ink: #f2f2f2; }
  html, body, #root { margin:0; height:100%; box-sizing:border-box; }
  /* web-bundler/index.html pads <body> by env(safe-area-inset-*); a desktop browser has none. */
  body { display:flex; overflow-y:auto; padding: ${top}px ${right}px 0 0; background: var(--ad-Surface, #fff); }
  #root { flex-shrink:0; flex-grow:1; display:flex; flex:1; }
  * { flex-basis: auto !important; }
  [data-safe-area-inset-probe] { padding-top:${top}px !important; padding-right:${right}px !important; }
  .sim-rail { width:56px; flex-shrink:0; display:flex; flex-direction:column; align-items:center; gap:18px;
      padding-top:18px; background: var(--ad-Surface, #fff); border-right:1px solid rgba(127,127,127,.15); }
  .sim-rail-icon { width:24px; height:24px; border-radius:6px; background: rgba(127,127,127,.35); }
  .sim-tasks { margin-top:16px; display:flex; flex-direction:column; gap:8px; }
  .sim-task { display:flex; align-items:center; gap:12px; height:44px; padding:0 12px; border-radius:8px;
      font: 15px system-ui; color: var(--ad-Text01, #04142f); background: rgba(127,127,127,.08); }
  .sim-check { width:18px; height:18px; border-radius:4px; border:2px solid rgba(127,127,127,.6); }
</style></head>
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
            const top = Number(url.searchParams.get('top') || 0)
            const right = Number(url.searchParams.get('right') || 0)
            res.writeHead(200, { 'Content-Type': 'text/html' })
            res.end(html({ top, right }))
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

async function open(browser, port, scenario) {
    const { width, height, top = 0, right = 0, rail = false, withSwitch = true, dark = false } = scenario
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
    const query = new URLSearchParams({
        top,
        right,
        rail: rail ? 1 : 0,
        switch: withSwitch ? 1 : 0,
        dark: dark ? 1 : 0,
    })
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
    console.log(`${label.padEnd(44)} ${JSON.stringify(details)}`)
}

async function checkDuoPortrait(browser, port, { dark = false, withSwitch = true } = {}) {
    const label = `duo-portrait${withSwitch ? '' : '-plain'}${dark ? '-dark' : ''}`
    const { page, context, errors } = await open(browser, port, { ...DUO_PORTRAIT, rail: true, withSwitch, dark })
    await shoot(page, label)
    const m = await page.evaluate(() => window.__measure())
    if (BEFORE) {
        log(label, { rowBar: !!m.rowBar, topBarRow: m.topBarRow, sectionCardTop: m.sectionCard?.top })
        await context.close()
        return
    }
    assert.ok(m.rowBar, `${label}: the buttons are in a row in the strip`)
    assert.equal(m.columnBar, null, `${label}: no column`)
    assert.equal(m.topBarRow, null, `${label}: the separate top bar row is gone`)
    assert.ok(m.rowBar.top >= 0 && m.rowBar.bottom <= DUO_PORTRAIT.top, `${label}: row inside the strip`)
    assert.ok(m.rowBar.right <= CLOCK_LEFT - 12 + TOLERANCE, `${label}: row ends 12px before the clock`)
    assert.ok(!overlaps(m.rowBar, m.glyphs), `${label}: clear of the clock and ring`)

    const ids = m.buttons.map(button => button.id)
    const expected = [
        'gold-area',
        ...(withSwitch ? ['chat', 'alldone'] : ['HomeButton']),
        'top-bar-search-button',
        'top-bar-chats-button',
        'top-bar-updates-button',
        'top-bar-more-button',
    ]
    for (const id of expected.filter(id => id !== 'HomeButton')) {
        assert.ok(ids.includes(id), `${label}: ${id} in the row (has ${ids.join(', ')})`)
    }
    const targets = m.buttons.filter(button => button.id !== 'gold-area' && button.rect)
    for (const button of targets) {
        assert.ok(
            button.rect.width >= MIN_TOUCH - TOLERANCE && button.rect.height >= MIN_TOUCH - TOLERANCE,
            `${label}: ${button.id} is at least 44x44 (${button.rect.width}x${button.rect.height})`
        )
    }
    const gold = m.buttons.find(button => button.id === 'gold-area')
    assert.ok(gold.rect.height >= MIN_TOUCH - TOLERANCE, `${label}: Gold is 44px high`)
    for (let i = 0; i < m.buttons.length; i++) {
        for (let j = i + 1; j < m.buttons.length; j++) {
            assert.ok(
                !overlaps(m.buttons[i].rect, m.buttons[j].rect),
                `${label}: ${m.buttons[i].id} overlaps ${m.buttons[j].id}`
            )
        }
    }
    for (let i = 0; i < m.capsules.length; i++) {
        for (let j = i + 1; j < m.capsules.length; j++) {
            assert.ok(!overlaps(m.capsules[i], m.capsules[j]), `${label}: capsules ${i} and ${j} overlap`)
        }
    }
    // The section card (with its status filters) stays, right below the strip.
    for (const tab of ['Aufgaben', 'Ziele', 'Notizen', 'Mehr']) {
        assert.ok(
            m.sectionTabs.some(text => text.startsWith(tab)),
            `${label}: section tab ${tab} (has ${m.sectionTabs})`
        )
    }
    assert.ok(m.sectionCard.top < DUO_PORTRAIT.top + 30, `${label}: the content moved up into the row's place`)
    assert.ok(m.documentScrollWidth <= m.viewport.width, `${label}: no sideways scroll`)

    // Taps.
    await page.getByTestId('top-bar-search-button').tap()
    assert.ok((await page.evaluate(() => window.__measure())).globalSearchOpen, `${label}: search opens`)
    if (withSwitch) {
        await page.locator('.status-row-bar [data-anna-layout="chat"]').tap()
        assert.deepEqual((await page.evaluate(() => window.__measure())).selected, ['chat'], `${label}: switch`)
    }
    await page.getByTestId('top-bar-more-button').tap()
    await page.getByTestId('status-column-more-panel').waitFor({ timeout: 3000 })
    const afterMore = await page.evaluate(() => window.__measure())
    const more = afterMore.buttons.find(button => button.id === 'top-bar-more-button').rect
    assert.ok(afterMore.morePanel.top >= more.bottom - TOLERANCE, `${label}: ⋯ panel opens below the button`)
    assert.ok(
        afterMore.morePanel.left >= 0 && afterMore.morePanel.right <= m.viewport.width + TOLERANCE,
        `${label}: ⋯ panel inside the screen`
    )
    await page.waitForTimeout(800) // its fade-in
    await shoot(page, `${label}-more-open`)
    assert.deepEqual(errors, [], `${label}: page errors`)
    log(label, {
        rowBar: m.rowBar,
        buttons: m.buttons.map(
            button => `${button.id} ${Math.round(button.rect.width)}x${Math.round(button.rect.height)}`
        ),
        sectionCardTop: m.sectionCard.top,
        morePanel: afterMore.morePanel,
    })
    await context.close()
}

async function checkUnaffected(browser, port, label, scenario, expectation) {
    const { page, context, errors } = await open(browser, port, scenario)
    await shoot(page, label)
    const m = await page.evaluate(() => window.__measure())
    if (!BEFORE) {
        assert.equal(m.rowBar, null, `${label}: no row bar`)
        if (expectation === 'row') assert.ok(m.topBarRow, `${label}: keeps its top bar row`)
        if (expectation === 'column') {
            assert.ok(m.columnBar, `${label}: keeps the column`)
            assert.equal(m.topBarRow, null, `${label}: no row beside the column`)
        }
        if (expectation === 'desktop') assert.equal(m.columnBar, null, `${label}: no column`)
        assert.deepEqual(errors, [], `${label}: page errors`)
    }
    log(label, { rowBar: !!m.rowBar, columnBar: !!m.columnBar, topBarRow: !!m.topBarRow })
    await context.close()
}

async function main() {
    if (!process.env.SKIP_BUILD) build()
    const server = await serve()
    const { port } = server.address()
    const { chromium, webkit } = requirePlaywright()
    const browser = await (WEBKIT ? webkit : chromium).launch()
    try {
        await checkDuoPortrait(browser, port)
        await checkDuoPortrait(browser, port, { dark: true })
        await checkDuoPortrait(browser, port, { withSwitch: false })
        await checkUnaffected(browser, port, 'iphone-portrait', { width: 393, height: 852, top: 59 }, 'row')
        await checkUnaffected(browser, port, 'duo-outer-portrait', { width: 466, height: 678, right: 84 }, 'column')
        await checkUnaffected(
            browser,
            port,
            'duo-inner-landscape',
            { width: 951, height: 669, right: 84, rail: true },
            'column'
        )
        await checkUnaffected(
            browser,
            port,
            'desktop',
            { width: 1280, height: 800, rail: true, withSwitch: false },
            'desktop'
        )
        console.log(`AT-3318 ${BEFORE ? 'before screenshots taken' : 'passed'} (${WEBKIT ? 'WebKit' : 'Chromium'})`)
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
