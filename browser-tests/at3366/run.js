/**
 * AT-3366 browser-level check: Chat and Both are picked in the assistant's one dropdown.
 *
 * Builds the REAL AnnaShell and AnnaScreenPicker through the anna-workspace harness (synthetic account
 * and transport) and checks in Chromium, in English, German and Spanish, light and dark:
 * - Anna alone on a wide window: the dropdown is the only button at the right end of the row, and its
 *   menu starts with Chat (marked) and Both;
 * - Both opens from there; its dropdown marks Both and the screen, and Chat leads back, focused;
 * - the menu fits its pane, and a low window scrolls the screens only;
 * - a window too narrow for Both and a phone offer no Both.
 * Every request that leaves the local server is aborted. Screenshots go to the given directory
 * (default `.build/`).
 *
 * Usage: node browser-tests/at3366/run.js [screenshotDir] [--skip-build]   (see browser-tests/README.md)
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
    '<!doctype html><html><head><meta charset="utf-8"><title>AT-3366 | Alldone</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex}*{flex-basis:auto!important}</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>'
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

const DESKTOP = { viewport: { width: 1440, height: 900 } }
const BOTH = { en: 'Both', de: 'Beides', es: 'Ambos' }
const CHAT = { en: 'Chat', de: 'Chat', es: 'Charla' }

async function open(browser, options, { locale = 'en', dark = false } = {}) {
    const context = await browser.newContext({ ...options, locale, colorScheme: dark ? 'dark' : 'light' })
    const origin = `http://127.0.0.1:${server.address().port}`
    await context.route('**/*', route =>
        route.request().url().startsWith(origin) || /^(data|blob):/.test(route.request().url())
            ? route.continue()
            : route.abort()
    )
    if (dark) await context.addInitScript(() => document.documentElement?.setAttribute('data-theme', 'dark'))
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${origin}/?assistant=chat&homeMode=assistant&language=${locale}`)
    await page.locator('.anna-conversation .anna-messages').waitFor({ state: 'visible' })
    await page.waitForTimeout(500)
    return { page, context, errors }
}

const picker = page => page.locator('.anna-screen-picker:visible')
const menu = page => page.locator('.anna-screen-menu')
const openMenu = async page => {
    await picker(page).click()
    await menu(page).waitFor()
    // Past the popover's fade in.
    await page.waitForTimeout(500)
}
const pick = async (page, value) => {
    await menu(page).locator(`[data-surface="${value}"]`).click()
    await menu(page).waitFor({ state: 'detached' })
    await page.waitForTimeout(350)
}
const lists = page =>
    menu(page)
        .locator('[role="listbox"]')
        .evaluateAll(all =>
            all.map(list => ({
                values: [...list.querySelectorAll('[data-surface]')].map(option => option.dataset.surface),
                checked: [...list.querySelectorAll('[aria-selected="true"] [data-surface]')].map(
                    option => option.dataset.surface
                ),
            }))
        )
const inBoth = page => page.locator('.anna-stage-bar').isVisible()
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
async function checkMenuOnScreen(page, label) {
    const box = await menu(page).boundingBox()
    const { width, height } = page.viewportSize()
    assert.ok(box.x >= 0 && box.x + box.width <= width, `${label}: menu within the width`)
    assert.ok(box.y >= 0 && box.y + box.height <= height, `${label}: menu within the height`)
}

async function checkDesktop(browser, locale, dark) {
    const label = `${locale}${dark ? '-dark' : ''}`
    const { page, context, errors } = await open(browser, DESKTOP, { locale, dark })
    assert.equal(await inBoth(page), false, `${label}: starts with Anna alone`)
    assert.equal(await page.locator('.anna-header-right button').count(), 1, `${label}: no button beside the dropdown`)
    assert.equal(await picker(page).locator('.anna-screen-picker-label').innerText(), CHAT[locale])
    await shot(page, `${label}-1-chat`)

    await openMenu(page)
    assert.deepEqual(await lists(page), [
        { values: ['chat', 'split'], checked: ['chat'] },
        { values: ['alldone', 'browser', 'vms'], checked: [] },
    ])
    const both = menu(page).locator('[data-surface="split"]')
    assert.equal(await both.locator('strong').innerText(), BOTH[locale], `${label}: localized Both`)
    await checkMenuOnScreen(page, label)
    await shot(page, `${label}-2-chat-menu`)

    await pick(page, 'split')
    assert.equal(await inBoth(page), true, `${label}: Both opens`)
    assert.equal(
        await picker(page).locator('.anna-screen-picker-label').innerText(),
        'Alldone',
        `${label}: the button names the screen`
    )
    await shot(page, `${label}-3-both`)
    await openMenu(page)
    assert.deepEqual(await lists(page), [
        { values: ['chat', 'split'], checked: ['split'] },
        { values: ['alldone', 'browser', 'vms'], checked: ['alldone'] },
    ])
    await checkMenuOnScreen(page, `${label} both`)
    await shot(page, `${label}-4-both-menu`)

    // Another screen keeps Both; Chat leaves it and takes the focus; Both brings that screen back.
    await pick(page, 'browser')
    assert.equal(await inBoth(page), true, `${label}: Browser beside the chat`)
    await openMenu(page)
    await pick(page, 'chat')
    assert.equal(await inBoth(page), false, `${label}: Chat leaves Both`)
    assert.ok(
        await page.evaluate(() => document.querySelector('.anna-conversation').contains(document.activeElement)),
        `${label}: the chat has the focus`
    )
    await openMenu(page)
    await pick(page, 'split')
    assert.equal(await picker(page).getAttribute('data-surface'), 'browser', `${label}: the screen is kept`)

    // Escape closes the menu and changes nothing.
    await openMenu(page)
    await page.keyboard.press('Escape')
    await menu(page).waitFor({ state: 'detached' })
    assert.equal(await inBoth(page), true, `${label}: Escape keeps the view`)

    // A low window: Chat and Both stay whole, the screens scroll.
    await page.setViewportSize({ width: 1440, height: 380 })
    await page.waitForTimeout(300)
    await openMenu(page)
    const menuBox = await menu(page).boundingBox()
    for (const value of ['chat', 'split']) {
        const box = await menu(page).locator(`[data-surface="${value}"]`).boundingBox()
        assert.ok(box.y >= menuBox.y && box.y + box.height <= menuBox.y + menuBox.height, `${label}: ${value} whole`)
    }
    const last = menu(page).locator('[data-surface="vms"]')
    await last.scrollIntoViewIfNeeded()
    const lastBox = await last.boundingBox()
    assert.ok(lastBox.y + lastBox.height <= menuBox.y + menuBox.height, `${label}: the screens can be reached`)
    assert.deepEqual(errors, [], `${label}: page errors`)
    await context.close()
    console.log(`PASS desktop ${label}`)
}

async function checkWithoutRoom(browser) {
    // The harness has no shell sidebar, so its Both holds on to about 800px; the app drops it near 1036px.
    let run = await open(browser, { viewport: { width: 780, height: 800 } }, { locale: 'de' })
    await openMenu(run.page)
    assert.deepEqual(await lists(run.page), [{ values: ['chat', 'alldone', 'browser', 'vms'], checked: ['chat'] }])
    await shot(run.page, 'de-5-narrow-menu')
    assert.deepEqual(run.errors, [])
    await run.context.close()

    run = await open(
        browser,
        { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
        { locale: 'de' }
    )
    const select = run.page.locator('.anna-header-picker select')
    assert.deepEqual(await select.locator('option').evaluateAll(all => all.map(option => option.value)), [
        'chat',
        'alldone',
        'browser',
        'vms',
    ])
    await shot(run.page, 'de-6-phone')
    assert.deepEqual(run.errors, [])
    await run.context.close()
    console.log('PASS narrow window and phone: no Both')
}

async function main() {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await loadPlaywright().chromium.launch()
    try {
        for (const locale of ['en', 'de', 'es']) await checkDesktop(browser, locale, false)
        await checkDesktop(browser, 'de', true)
        await checkWithoutRoom(browser)
    } finally {
        await browser.close()
        server.close()
    }
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
