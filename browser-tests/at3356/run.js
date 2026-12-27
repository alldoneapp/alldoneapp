/**
 * AT-3356 browser-level check: the saved home mode, the Home button and the sidebar's assistant button.
 *
 * Builds the REAL AnnaShell, AnnaTopStrip, TopBarMobile, HomeButton and SidebarAnnaButton through the
 * anna-workspace harness (synthetic account and transport) and checks in Chromium, on a desktop
 * (1440px) and a phone (390px), light and dark:
 * - the top bar has one Home button in the middle and no view switch;
 * - an account saved as `assistant` starts in the chat, one saved as `app` in Alldone, whatever the
 *   device showed last; an opened link keeps its own view;
 * - the sidebar's assistant button opens the chat and saves `assistant`; Alldone in the screen picker
 *   (and "Tasks today" on desktop) leaves it and saves `app`;
 * - Home leads back to the assistant or to Alldone by the saved mode, and saves nothing itself.
 * Every request that leaves the local server is aborted. Screenshots go to the given directory
 * (default `.build/`).
 *
 * Usage: node browser-tests/at3356/run.js [screenshotDir] [--skip-build]   (see browser-tests/README.md)
 */
const path = require('path')
const fs = require('fs')
const http = require('http')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '../..')
const HARNESS = path.join(ROOT, 'browser-tests/anna-workspace')
const BUILD = path.join(__dirname, '.build')
const args = process.argv.slice(2)
const shotsArg = args.find(arg => !arg.startsWith('--'))
const SHOTS = shotsArg ? path.resolve(shotsArg) : BUILD
const LAYOUT_KEY = 'anna-mobile-layout:v1'

const loadPlaywright = () => {
    try {
        return require('playwright')
    } catch {
        return require(path.join(process.env.PLAYWRIGHT_HOME || '/home/user/repro', 'node_modules', 'playwright'))
    }
}

if (!args.includes('--skip-build'))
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
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(
    path.join(BUILD, 'index.html'),
    '<!doctype html><html><head><meta charset="utf-8"><title>AT-3356 | Alldone</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex}</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>'
)
const server = http.createServer((req, res) => {
    const name = req.url.split('?')[0]
    const file = path.join(BUILD, name.includes('.') ? name : 'index.html')
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) return res.writeHead(404).end()
    res.setHeader(
        'Content-Type',
        file.endsWith('.html') ? 'text/html' : file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript'
    )
    res.end(fs.readFileSync(file))
})

const DEVICES = {
    desktop: { viewport: { width: 1440, height: 900 } },
    phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
}

async function open(browser, device, { homeMode, deviceLayout, url = '/', dark = false }) {
    const context = await browser.newContext({ ...DEVICES[device], colorScheme: dark ? 'dark' : 'light' })
    const origin = `http://127.0.0.1:${server.address().port}`
    await context.route('**/*', route =>
        route.request().url().startsWith(origin) || /^(data|blob):/.test(route.request().url())
            ? route.continue()
            : route.abort()
    )
    if (deviceLayout)
        await context.addInitScript(([key, value]) => localStorage.setItem(key, value), [LAYOUT_KEY, deviceLayout])
    if (dark) await context.addInitScript(() => document.documentElement?.setAttribute('data-theme', 'dark'))
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${origin}${url}${url.includes('?') ? '&' : '?'}homeMode=${homeMode}`)
    await page.locator('.anna-shell').waitFor()
    await page.waitForTimeout(500)
    return { page, context, errors }
}

const view = page =>
    page.evaluate(() => {
        const { classList } = document.querySelector('.anna-shell')
        if (classList.contains('anna-fullscreen')) return 'alldone'
        return classList.contains('anna-one-card') || classList.contains('anna-mobile-chat') ? 'chat' : 'split'
    })
const saved = page => page.evaluate(() => window.__savedHomeModes || [])
const settle = page => page.waitForTimeout(350)
const homeButton = page => page.locator('[data-home-button]:visible')
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })

async function checkHomeInTheMiddle(page, label) {
    assert.equal(await homeButton(page).count(), 1, `${label}: one Home button`)
    assert.equal(await page.locator('[data-anna-layout]').count(), 0, `${label}: no view switch`)
    const box = await homeButton(page).boundingBox()
    const { width } = page.viewportSize()
    assert.ok(box.x >= 0 && box.x + box.width <= width, `${label}: Home on screen`)
    return box
}

async function checkDevice(browser, device, dark) {
    const label = `${device}${dark ? '-dark' : ''}`
    const pick = async page => {
        if (device === 'phone') return page.locator('.anna-header-picker select').selectOption('alldone')
        await page.locator('.anna-screen-picker').click()
        await page.locator('.anna-screen-menu [data-surface="alldone"]').click()
    }

    // Saved as assistant: starts in the chat although the device last showed Alldone.
    let run = await open(browser, device, { homeMode: 'assistant', deviceLayout: 'alldone', dark })
    assert.equal(await view(run.page), 'chat', `${label}: assistant mode starts in the chat`)
    const inChat = await checkHomeInTheMiddle(run.page, `${label} chat`)
    await shot(run.page, `${label}-assistant-mode`)

    await pick(run.page)
    await settle(run.page)
    assert.equal(await view(run.page), 'alldone', `${label}: Alldone in the picker leaves the chat`)
    assert.deepEqual(await saved(run.page), ['app'], `${label}: and saves the app mode`)
    await shot(run.page, `${label}-app-mode`)
    const inApp = device === 'phone' ? null : await checkHomeInTheMiddle(run.page, `${label} app`)
    // Without the app's sidebar beside it here, Home stays where it was across the views.
    if (inApp) assert.ok(Math.abs(inApp.x - inChat.x) <= 1, `${label}: Home keeps its place`)

    // The sidebar's button leads back, and saves the assistant mode.
    await run.page.getByTestId('sidebar-anna-button').click()
    await settle(run.page)
    assert.equal(await view(run.page), 'chat', `${label}: the sidebar button opens the chat`)
    assert.deepEqual(await saved(run.page), ['app', 'assistant'], `${label}: and saves the assistant mode`)

    // Home in the chat keeps it there and saves nothing.
    await homeButton(run.page).click()
    await settle(run.page)
    assert.equal(await view(run.page), 'chat', `${label}: Home stays in the assistant`)
    assert.deepEqual(await saved(run.page), ['app', 'assistant'], `${label}: Home saves nothing`)

    if (device === 'desktop') {
        // Passing through the app (browser Back, a link) keeps the mode: Home leads back to the chat.
        await run.page.evaluate(() => window.zoomAnna(false))
        await settle(run.page)
        assert.equal(await view(run.page), 'alldone')
        await homeButton(run.page).click()
        await settle(run.page)
        assert.equal(await view(run.page), 'chat', `${label}: Home leads back to the assistant`)
        await run.page.getByTestId('anna-tasks-today').click()
        await settle(run.page)
        assert.equal(await view(run.page), 'alldone', `${label}: Tasks today opens the app`)
        assert.deepEqual(await saved(run.page), ['app', 'assistant', 'app'], `${label}: and saves the app mode`)
    }
    assert.deepEqual(run.errors, [], `${label}: page errors`)
    await run.context.close()

    // Saved as app: starts in Alldone although the device last showed the chat.
    run = await open(browser, device, { homeMode: 'app', deviceLayout: 'chat', dark })
    assert.equal(await view(run.page), 'alldone', `${label}: app mode starts in Alldone`)
    if (device === 'desktop') {
        await run.page.evaluate(() => window.zoomAnna(true))
        await settle(run.page)
        await homeButton(run.page).click()
        await settle(run.page)
        assert.equal(await view(run.page), 'alldone', `${label}: Home leads to Alldone in the app mode`)
    }
    assert.deepEqual(await saved(run.page), [], `${label}: starting saves nothing`)
    assert.deepEqual(run.errors, [], `${label}: page errors`)
    await run.context.close()

    // An opened link keeps its own view.
    run = await open(browser, device, { homeMode: 'assistant', url: '/projects/p1/notes/n1/editor' })
    assert.equal(await view(run.page), 'alldone', `${label}: an opened link stays in Alldone`)
    await run.context.close()
    console.log(`PASS ${label}`)
}

async function main() {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await loadPlaywright().chromium.launch()
    try {
        await Promise.all(
            ['desktop', 'phone'].flatMap(device => [false, true].map(dark => checkDevice(browser, device, dark)))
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
