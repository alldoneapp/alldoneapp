/**
 * AT-3403 browser-level check: the task pill at the top of assistant mode leads to its focus task.
 *
 * Drives the REAL AnnaShell, top bars, AnnaFocusTask and scroll code (synthetic data; every other
 * request is aborted). The list behind the chat is a stand-in in a real ScrollView: its row mounts
 * after the navigation and a section above it arrives later, as in All projects.
 *
 * Simulated, not a device: `--webkit` is Playwright's WebKit at iPhone sizes with touch input, neither
 * the iOS simulator nor the app's web view.
 *
 *   node browser-tests/at3403/run.js [--webkit] [--skip-build] [--measure] [--build=<dir>] [--shots=<dir>]
 *
 * `--measure` only prints what happens, for a comparison with an older state of the code.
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
const MEASURE = process.argv.includes('--measure')
const ENGINE = WEBKIT ? 'webkit' : 'chromium'
const BUILD = path.resolve(option('build') || path.join(__dirname, '.build'))
const SHOTS = path.resolve(option('shots') || path.join(BUILD, 'screenshots'))

const SCENARIOS = [
    { name: 'iphone', width: 390, height: 844, touch: true, open: 'pill' },
    { name: 'iphone-small', width: 320, height: 568, touch: true, open: 'pill' },
    { name: 'duo-outer', width: 466, height: 678, right: 84, touch: true, open: 'pill' },
    { name: 'desktop-pill', width: 1280, height: 800, open: 'pill' },
    { name: 'desktop-preview-task', width: 1280, height: 800, open: 'task' },
    { name: 'desktop-show-all', width: 1280, height: 800, open: 'all' },
]

if (!process.argv.includes('--skip-build'))
    execFileSync(
        path.join(ROOT, 'web-bundler/node_modules/.bin/webpack'),
        [
            ...['--config', path.join(ROOT, 'browser-tests/webpack.harness.js'), '--mode', 'development', '--no-cache'],
            ...['--env', `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`],
            ...['--env', `harnessOut=${BUILD}`],
            ...['--env', `harnessSetup=${path.join(ROOT, 'browser-tests/at3403/webpack.setup.js')}`],
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
fs.mkdirSync(SHOTS, { recursive: true })

const html = right => `<!doctype html><html><head><meta charset="utf-8"><title>AT-3403 | Alldone</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
html, body, #root { margin: 0; height: 100%; width: 100%; overflow: hidden; box-sizing: border-box; }
body { padding: 0 ${right}px 0 0; background: var(--ad-Surface, #fff); }
[data-safe-area-inset-probe] { padding: 0 ${right}px 0 0 !important; }
#root { display: flex; }
</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>`
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (!url.pathname.includes('.'))
        return res.writeHead(200, { 'Content-Type': 'text/html' }).end(html(Number(url.searchParams.get('right')) || 0))
    const file = path.join(BUILD, url.pathname)
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) return res.writeHead(404).end()
    res.setHeader('Content-Type', file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript')
    res.end(fs.readFileSync(file))
})

async function run(browser, { name, width, height, right = 0, touch = false, open }) {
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
    await page.goto(`${origin}/?assistant=chat&homeMode=assistant&reveal=1&language=de&right=${right}`)
    await page.locator('.anna-composer .ql-editor').waitFor({ state: 'visible' })
    await page.waitForTimeout(700)
    const shot = step => page.screenshot({ path: path.join(SHOTS, `${ENGINE}-${name}-${step}.png`) })
    await shot('1-assistant')

    const pill = page.getByTestId('anna-tasks-pill')
    if (open === 'pill') {
        if (!touch) {
            // The mouse over the pill unfolds nothing.
            await pill.hover()
            await page.waitForTimeout(800)
            assert.equal(await page.getByTestId('anna-tasks-preview').count(), 0, `${name}: no preview on hover`)
            await shot('1b-hover')
        }
        await (touch ? pill.tap() : pill.click())
    } else {
        await pill.press('ArrowDown')
        await page.getByTestId('anna-tasks-preview').waitFor()
        if (open === 'all') await page.getByTestId('anna-tasks-show-all').click()
        else await page.locator('.anna-tasks-preview-focus a').click()
    }
    // The row (0.4s), the section above it (0.9s) and the smooth scroll have all landed by then.
    await page.waitForTimeout(3000)
    const state = await page.evaluate(() => {
        const row = document.querySelector('[data-anna-object-id="focus1"]')?.getBoundingClientRect()
        const scroller = document.querySelector('[data-testid="workspace-scroll"]')
        const pane = scroller.getBoundingClientRect()
        return {
            opened: window.__openedScreens.join(),
            chatInert: document.querySelector('.anna-conversation').hasAttribute('inert'),
            scrollTop: Math.round(scroller.scrollTop),
            // How far the middle of the row is from the middle of the list.
            offCentre: row && Math.round((row.top + row.bottom) / 2 - (pane.top + pane.bottom) / 2),
            visible: !!row && row.top >= pane.top && row.bottom <= pane.bottom,
        }
    })
    await shot('2-list')
    console.info(`${ENGINE} ${name} (${open}): ${JSON.stringify(state)}`)
    await context.close()
    if (MEASURE) return
    assert.equal(state.opened, 'Root', `${name}: opens the open task list once`)
    assert.ok(state.chatInert, `${name}: the chat gives way`)
    if (open === 'all') assert.equal(state.scrollTop, 0, `${name}: the whole list opens at its top`)
    else assert.ok(state.visible && Math.abs(state.offCentre) <= 4, `${name}: the task's row is centred`)
    assert.deepEqual(
        errors.filter(message => !message.startsWith('ResizeObserver loop')),
        [],
        `${name}: page errors`
    )
}

;(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await (WEBKIT ? webkit : chromium).launch()
    try {
        for (const scenario of SCENARIOS) await run(browser, scenario)
        console.info(`${MEASURE ? 'MEASURED' : 'PASS'} ${ENGINE}`)
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
