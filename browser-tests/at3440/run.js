/**
 * AT-3440 browser-level check: a task tapped in the iOS widget or in the task pill's preview opens the All
 * projects list at its row and leaves the focus task alone, with one or without one.
 *
 * The task is in the last of eight projects, which the list has not loaded yet, and is its 12th task (or its
 * 5th meeting), behind "show more". Real list, pill, widget handler and scroll code on synthetic data; every
 * other request is aborted (harness.entry.js). Not a device: the widget itself (Swift) is not involved.
 *
 *   node browser-tests/at3440/run.js [screenshotDir] [--skip-build]
 */
const path = require('path')
const fs = require('fs')
const http = require('http')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const ROOT = path.resolve(__dirname, '../..')
const BUILD = path.join(__dirname, '.build')
const FONTS = path.join(ROOT, 'assets/fonts')
const shotArg = process.argv.slice(2).find(arg => !arg.startsWith('--'))
const SHOTS = shotArg ? path.resolve(shotArg) : path.join(__dirname, '.build-shots')
const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 800 }
const SCENARIOS = [
    { name: 'widget-phone', viewport: PHONE, taskId: 'p8-12', main: 12, meetings: 3 },
    { name: 'widget-phone-no-focus', viewport: PHONE, taskId: 'p8-12', main: 12, meetings: 3, noFocus: true },
    { name: 'widget-phone-meeting', viewport: PHONE, taskId: 'meeting-5', main: 10, meetings: 5 },
    { name: 'pill-desktop', viewport: DESKTOP, taskId: 'p8-12', main: 12, meetings: 3, pill: true },
    {
        name: 'pill-desktop-no-focus',
        viewport: DESKTOP,
        taskId: 'p8-12',
        main: 12,
        meetings: 3,
        pill: true,
        noFocus: true,
    },
]

if (!process.argv.includes('--skip-build'))
    execFileSync(
        path.join(ROOT, 'web-bundler/node_modules/.bin/webpack'),
        [
            ...['--config', path.join(ROOT, 'browser-tests/webpack.harness.js'), '--mode', 'development'],
            ...['--env', `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`],
            ...['--env', `harnessOut=${BUILD}`],
            ...['--env', `harnessSetup=${path.join(__dirname, 'setup.js')}`],
        ],
        { cwd: ROOT, stdio: 'inherit' }
    )
fs.mkdirSync(SHOTS, { recursive: true })

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3440 | Alldone</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
* { flex-basis: auto !important; }
@font-face{font-family:'Roboto-Regular';src:url(/fonts/Roboto-Regular.ttf)}
@font-face{font-family:'Roboto-Medium';src:url(/fonts/Roboto-Medium.ttf)}
@font-face{font-family:'alldone';src:url(/fonts/alldone.ttf)}
html, body, #root { margin: 0; height: 100%; }
.firebase-emulator-warning { display: none; }
</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>`
const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0]
    if (url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(HTML)
    const file = path.join(url.startsWith('/fonts/') ? FONTS : BUILD, path.basename(url))
    if (!fs.existsSync(file)) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': file.endsWith('.js') ? 'application/javascript' : 'font/ttf' })
    res.end(fs.readFileSync(file))
})

async function run(browser, { name, viewport, taskId, main, meetings, pill, noFocus }) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 2, locale: 'de' })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const origin = `http://127.0.0.1:${server.address().port}`
    await page.route('**/*', route =>
        route.request().url().startsWith(origin) || /^(data|blob):/.test(route.request().url())
            ? route.continue()
            : route.abort()
    )
    await page.goto(`${origin}/${noFocus ? '?noFocus=1' : ''}`)
    const tasksPill = page.getByTestId('anna-tasks-pill')
    await tasksPill.waitFor()
    const pillText = await tasksPill.innerText()
    if (pill) {
        await tasksPill.press('ArrowDown')
        await page.getByTestId('anna-tasks-preview').waitFor()
        await page.waitForTimeout(400)
        await page.screenshot({ path: path.join(SHOTS, `${name}-1-preview.png`) })
        await page.locator('.anna-tasks-preview-task', { hasText: 'Aufgabe 12' }).click()
        await page.mouse.move(viewport.width - 5, viewport.height - 5)
    } else await page.evaluate(id => window.__tapWidgetTask('p8', id), taskId)
    // Loading, the projects above it that load while the list scrolls, and the smooth scroll.
    await page.waitForTimeout(7000)
    const state = await page.evaluate(id => window.__state(id), taskId)
    await page.screenshot({ path: path.join(SHOTS, `${name}-2-list.png`) })
    console.info(`${name}: ${JSON.stringify(state)}`)

    assert.equal(state.focus, noFocus ? '' : 'p1-1', `${name}: the focus task stays`)
    assert.equal(state.optimisticFocusActive, false, `${name}: no focus change is under way`)
    assert.equal(await tasksPill.innerText(), pillText, `${name}: the pill shows the same`)
    assert.equal(state.first, 'p1-1', `${name}: the list keeps its order`)
    assert.ok(state.visible, `${name}: the task's row is on screen`)
    const expected = [
        ...Array.from({ length: main }, (_, index) => `p8-${index + 1}`),
        ...Array.from({ length: meetings }, (_, index) => `meeting-${index + 1}`),
    ]
    assert.deepEqual(state.lastProject, expected, `${name}: its project shows as far as the task`)

    await page.evaluate(() => window.__leaveList())
    assert.deepEqual(
        errors.filter(message => !message.startsWith('ResizeObserver loop')),
        [],
        `${name}: page errors`
    )
    await page.close()
}

;(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await chromium.launch()
    try {
        for (const scenario of SCENARIOS) await run(browser, scenario)
        console.info('PASS')
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exitCode = 1
})
