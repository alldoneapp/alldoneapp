/**
 * AT-3356 browser-level check: the saved home mode, the Home button and the sidebar's assistant button.
 *
 * Builds the REAL AnnaShell, AnnaTopStrip, TopBarMobile, HomeButton and SidebarAnnaButton through the
 * anna-workspace harness (synthetic account and transport) and checks in Chromium, on a desktop
 * (1440px), a phone (390px) and the iPhone Duo's two displays (outer 466px, inner 669px and 951px),
 * light and dark:
 * - the top bar has one Home button in the middle and no view switch;
 * - an account set to `assistant` (or without a mode) starts in the chat, one set to `app` in Alldone,
 *   whatever the device showed last; an opened link keeps its own view;
 * - the sidebar's assistant button opens the chat, Alldone in the screen picker (and "Tasks today" on
 *   desktop) leaves it, and neither saves a mode;
 * - the chat has no menu button for the app's sidebar, and shows the open tasks beside the focus task;
 * - so Home always leads back to the mode that was set, from both sides;
 * - Both opens by its button only: not by a start, the sidebar's button or unfolding a phone.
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
    'duo-outer': { viewport: { width: 466, height: 678 }, hasTouch: true, isMobile: true },
    'duo-inner': { viewport: { width: 669, height: 951 }, hasTouch: true, isMobile: true },
    'duo-inner-landscape': { viewport: { width: 951, height: 669 }, hasTouch: true, isMobile: true },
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

// The assistant alone never offers the app's sidebar; the open tasks sit left of the focus task, which
// keeps the larger part of the line.
const menuButton = page => page.locator('[data-testid="top-bar-menu-button"]:visible')
async function checkChatHeader(page, label) {
    const inBar = page.locator('.anna-phone-bar').getByTestId('top-bar-menu-button')
    assert.equal(await inBar.count(), 0, `${label}: no sidebar menu above the chat`)
    const tasks = page.getByTestId('anna-tasks-today')
    assert.equal(await tasks.locator('.anna-tasks-today-count').innerText(), '20', `${label}: open tasks`)
    const [tasksBox, focusBox, left] = await Promise.all([
        tasks.boundingBox(),
        page.locator('.anna-header-left > :nth-child(2)').boundingBox(),
        page.locator('.anna-header-left').boundingBox(),
    ])
    assert.ok(tasksBox.x + tasksBox.width <= focusBox.x, `${label}: open tasks before the focus task`)
    assert.ok(focusBox.x + focusBox.width <= left.x + left.width + 1, `${label}: the line fits`)
    const narrow = page.viewportSize().width <= 480
    assert.equal(await tasks.locator('.anna-tasks-today-label').isVisible(), !narrow, `${label}: label`)
    assert.equal(await tasks.locator('.anna-tasks-today-icon').isVisible(), narrow, `${label}: icon`)
    if (narrow) assert.ok(tasksBox.width <= 72, `${label}: open tasks take ${tasksBox.width}px`)
}

async function checkDevice(browser, device, dark) {
    const label = `${device}${dark ? '-dark' : ''}`
    const wide = DEVICES[device].viewport.width > 760
    const pickAlldone = async page => {
        if (!wide) return page.locator('.anna-header-picker select').selectOption('alldone')
        await page.locator('.anna-screen-picker').click()
        await page.locator('.anna-screen-menu [data-surface="alldone"]').click()
    }
    const sidebarAssistant = page => page.getByTestId('sidebar-anna-button').click()
    const goHome = page => homeButton(page).click()
    const expectView = async (page, expected, step) => {
        await settle(page)
        assert.equal(await view(page), expected, `${label}: ${step}`)
    }

    // Set to the assistant, or never set: starts in the chat although the device last showed Alldone,
    // and Home leads back to it after every way out.
    for (const homeMode of ['assistant', '']) {
        const mode = homeMode || 'no mode'
        const { page, context, errors } = await open(browser, device, { homeMode, deviceLayout: 'alldone', dark })
        await expectView(page, 'chat', `${mode} starts in the chat`)
        const inChat = await checkHomeInTheMiddle(page, `${label} ${mode} chat`)
        await checkChatHeader(page, `${label} ${mode}`)
        if (homeMode) await shot(page, `${label}-assistant-mode`)
        await pickAlldone(page)
        await expectView(page, 'alldone', `${mode}: Alldone in the picker leaves the chat`)
        const inApp = await checkHomeInTheMiddle(page, `${label} ${mode} app`)
        // Without the app's sidebar beside it here, Home stays where it was across the views.
        if (wide) assert.ok(Math.abs(inApp.x - inChat.x) <= 1, `${label}: Home keeps its place`)
        await goHome(page)
        await expectView(page, 'chat', `${mode}: Home leads back to the assistant`)
        await goHome(page)
        await expectView(page, 'chat', `${mode}: Home in the chat stays there`)
        await page.getByTestId('anna-tasks-today').click()
        await expectView(page, 'alldone', `${mode}: Tasks today opens the app`)
        if (!wide) assert.equal(await menuButton(page).count(), 1, `${label}: the app keeps its menu button`)
        await goHome(page)
        await expectView(page, 'chat', `${mode}: Home leads back after Tasks today`)
        assert.deepEqual(await saved(page), [], `${label} ${mode}: switching saves nothing`)
        assert.deepEqual(errors, [], `${label}: page errors`)
        await context.close()
    }

    // Set to the app: starts in Alldone although the device last showed the chat, and Home leads back
    // to it from the assistant.
    let run = await open(browser, device, { homeMode: 'app', deviceLayout: 'chat', dark })
    await expectView(run.page, 'alldone', 'the app mode starts in Alldone')
    await shot(run.page, `${label}-app-mode`)
    await sidebarAssistant(run.page)
    await expectView(run.page, 'chat', 'the sidebar button opens the chat in the app mode')
    await goHome(run.page)
    await expectView(run.page, 'alldone', 'Home leads back to Alldone in the app mode')
    assert.deepEqual(await saved(run.page), [], `${label}: and the app mode stays`)
    assert.deepEqual(run.errors, [], `${label}: page errors`)
    await run.context.close()

    // Both only opens by a click: not by a start on a device that last showed it, not by the sidebar's
    // button after it was left, and not by unfolding a phone.
    run = await open(browser, device, { homeMode: 'assistant', deviceLayout: 'split', dark })
    await expectView(run.page, 'chat', 'a start after Both opens the assistant alone')
    if (wide) {
        await run.page.getByTestId('anna-open-both').click()
        await expectView(run.page, 'split', 'the Both button opens Both')
        // The harness has no X on the Duo: its store takes the phone navigation beside the chat there.
        if (await run.page.getByTestId('anna-chat-close').count()) {
            await run.page.getByTestId('anna-chat-close').click()
            await expectView(run.page, 'alldone', 'the chat’s X leaves Both')
            await sidebarAssistant(run.page)
            await expectView(run.page, 'chat', 'the sidebar button opens the assistant alone after Both')
        }
    }
    if (!wide) {
        await pickAlldone(run.page)
        await sidebarAssistant(run.page)
        await expectView(run.page, 'chat', 'the assistant on the phone')
        await run.page.setViewportSize(DEVICES['duo-inner-landscape'].viewport)
        await expectView(run.page, 'chat', 'unfolding shows the assistant alone')
        await shot(run.page, `${label}-unfolded`)
    }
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
            Object.keys(DEVICES).flatMap(device => [false, true].map(dark => checkDevice(browser, device, dark)))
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
