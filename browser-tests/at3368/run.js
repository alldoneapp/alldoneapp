/**
 * AT-3368 browser-level check: global search over the assistant.
 *
 * The REAL AnnaShell, top strip, phone bar, search button, modal host (GlobalModalsContainerApp), search
 * dialog, bottom sheet and Alt+F shortcut, on the anna-workspace harness (synthetic account, search hits
 * and routes). On a wide and a narrow desktop window, a phone and the iPhone Duo's outer size:
 * - search opens over the assistant: the shell never shows the app, not for one frame, and the address
 *   stays as it was;
 * - the dialog is centred on the window (a sheet on phones), in the chat alone and in Both;
 * - Enter searches; Escape, the X, the backdrop and (phones) Back close it; the draft, the caret and the
 *   composer's focus (not on touch screens) are back afterwards;
 * - a result opens over the chat alone (AT-3426), beside it in Both, or in front on a phone, by click and by
 *   keyboard; an archived one asks for a page load that comes back in Both only from Both;
 * - in the app, search and its results stay in the app.
 * Every request that leaves the local server is aborted.
 *
 * Usage: node browser-tests/at3368/run.js [screenshotDir] [--skip-build] [--webkit]
 */
const path = require('path')
const fs = require('fs')
const http = require('http')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '../..')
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
            `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${BUILD}`,
            '--env',
            `harnessSetup=${path.join(__dirname, 'webpack.setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(
    path.join(BUILD, 'index.html'),
    '<!doctype html><html><head><meta charset="utf-8"><title>AT-3368 | Alldone</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex}</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>'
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
    'desktop-narrow': { viewport: { width: 900, height: 700 } },
    phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    'duo-outer': { viewport: { width: 466, height: 678 }, hasTouch: true, isMobile: true },
}
const DRAFT = 'Please draft the launch mail'

async function open(browser, device, { homeMode = 'assistant', dark = false } = {}) {
    const context = await browser.newContext({ ...DEVICES[device], colorScheme: dark ? 'dark' : 'light' })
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
    await page.goto(`${origin}/?homeMode=${homeMode}`)
    await page
        .locator('.anna-shell')
        .waitFor({ timeout: 10000 })
        .catch(error => {
            throw new Error([error.message, ...errors].join('\n'))
        })
    await page.waitForTimeout(500)
    // From here on only what search does counts.
    await page.evaluate(() => (window.__views = []))
    return { page, context, errors }
}

const view = page =>
    page.evaluate(() => {
        const { classList } = document.querySelector('.anna-shell')
        if (classList.contains('anna-fullscreen')) return 'app'
        if (classList.contains('anna-mobile-workspace') && matchMedia('(max-width: 760px)').matches) return 'screen'
        if (classList.contains('anna-screen-popup')) return 'popup'
        return classList.contains('anna-one-card') || classList.contains('anna-mobile-chat') ? 'chat' : 'both'
    })
const views = page => page.evaluate(() => window.__views)
const settle = page => page.waitForTimeout(450)
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
const searchButton = page => page.locator('[data-testid="top-bar-search-button"]:visible')
const dialog = page => page.getByTestId('global-search-popup')
const field = page => page.locator('input[placeholder="Search term..."]')
// The row's words are separate elements: the innermost one that holds them all.
const result = (page, name) =>
    page
        .getByTestId('global-search-results')
        .locator('div')
        .filter({ hasText: new RegExp(name.split(' ').join('\\s*')) })
        .last()
const composer = page => page.locator('.anna-rich-composer .ql-editor')

async function openSearch(page, label) {
    await searchButton(page).click()
    await dialog(page).waitFor()
    await settle(page)
    assert.ok(await field(page).isVisible(), `${label}: the search field is visible`)
    assert.ok(await field(page).evaluate(node => node === document.activeElement), `${label}: and has the focus`)
    // Really in front: the middle of the dialog belongs to it.
    const box = await dialog(page).boundingBox()
    const inFront = await page.evaluate(
        ([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-testid="global-search-popup"]'),
        [box.x + box.width / 2, box.y + box.height / 2]
    )
    assert.ok(inFront, `${label}: the dialog is in front`)
    return box
}

async function checkDevice(browser, device, dark) {
    const label = `${device}${dark ? '-dark' : ''}`
    const { width, height } = DEVICES[device].viewport
    const phone = !!DEVICES[device].isMobile
    // Both fits from about 760px on, where the phone layout ends.
    const roomForBoth = !phone
    const expectView = async (page, expected, step) => {
        await settle(page)
        assert.equal(await view(page), expected, `${label}: ${step}`)
    }
    const checkPlace = (box, step) => {
        if (phone) {
            assert.ok(Math.abs(box.x + box.width / 2 - width / 2) <= 1, `${label} ${step}: the sheet is centred`)
            assert.ok(
                box.y + box.height <= height && box.y + box.height > height - 40,
                `${label} ${step}: at the bottom`
            )
            return
        }
        assert.ok(Math.abs(box.x + box.width / 2 - width / 2) <= 1, `${label} ${step}: centred across the window`)
        assert.ok(Math.abs(box.y + box.height / 2 - height / 2) <= 1, `${label} ${step}: centred down the window`)
    }

    let { page, context, errors } = await open(browser, device, { dark })
    await expectView(page, 'chat', 'starts in the chat')
    const address = page.url()
    await composer(page).click()
    await page.keyboard.type(DRAFT)
    await page.keyboard.press('ArrowLeft')
    if (!dark) await shot(page, `${label}-1-assistant`)

    checkPlace(await openSearch(page, `${label} chat`), 'chat')
    await shot(page, `${label}-2-search`)
    await page.keyboard.type('launch')
    await page.keyboard.press('Enter')
    await result(page, 'Launch checklist for the app stores').waitFor()
    await settle(page)
    await shot(page, `${label}-3-results`)
    assert.equal(await view(page), 'chat', `${label}: still the chat behind the results`)

    const closers = {
        Escape: () => page.keyboard.press('Escape'),
        'the X': async () => {
            const box = await dialog(page).boundingBox()
            await page.mouse.click(box.x + box.width - 20, box.y + 20)
        },
        outside: async () => {
            if (!phone) return page.mouse.click(20, height - 20)
            // A touch sheet ignores repeat taps in its first 750ms (popupDismissGuard.js).
            await page.waitForTimeout(800)
            await page.getByTestId('bottom-sheet-backdrop').click({ position: { x: 10, y: 10 } })
        },
        ...(phone && { Back: () => page.evaluate(() => window.history.back()) }),
    }
    for (const [name, close] of Object.entries(closers)) {
        if (!(await dialog(page).count())) await openSearch(page, `${label} ${name}`)
        await close()
        await dialog(page).waitFor({ state: 'detached' })
        await expectView(page, 'chat', `${name} closes back to the chat`)
        assert.equal(page.url(), address, `${label} ${name}: the address is untouched`)
        assert.equal((await composer(page).innerText()).trim(), DRAFT, `${label} ${name}: the draft is kept`)
        const focused = await composer(page).evaluate(node => node === document.activeElement)
        assert.equal(focused, !phone, `${label} ${name}: the composer’s focus`)
    }
    if (!phone) {
        await page.keyboard.type('X')
        const typed = (await composer(page).innerText()).trim()
        assert.equal(typed, `${DRAFT.slice(0, -1)}X${DRAFT.slice(-1)}`, `${label}: typing goes on at the caret`)
        await page.keyboard.press('Backspace')
        await page.keyboard.press('Alt+f')
        await dialog(page).waitFor()
        await page.keyboard.press('Escape')
        await dialog(page).waitFor({ state: 'detached' })
    }
    assert.ok(!(await views(page)).includes('app'), `${label}: never through the app`)
    if (!dark) await shot(page, `${label}-4-closed`)

    // A result opens like a link in the chat.
    await openSearch(page, `${label} result`)
    await page.keyboard.type('launch')
    await page.keyboard.press('Enter')
    await result(page, 'Launch checklist for the app stores').click()
    await dialog(page).waitFor({ state: 'detached' })
    await page.getByText('p1 / tasks / t2').waitFor()
    await settle(page)
    await expectView(page, roomForBoth ? 'popup' : 'screen', 'a result opens')
    assert.ok(await page.getByTestId('page-object').isVisible(), `${label}: the result is on screen`)
    assert.equal(new URL(page.url()).pathname, '/projects/p1/tasks/t2/properties', `${label}: its address`)
    await shot(page, `${label}-5-result`)
    if (roomForBoth) {
        assert.ok(!(await views(page)).includes('app'), `${label}: the popup without passing through the app`)
        assert.equal((await composer(page).innerText()).trim(), DRAFT, `${label}: the draft behind the result`)
        await page.getByTestId('anna-screen-close').click()
        await expectView(page, 'chat', 'the X leads back to the chat')
        await page.getByTestId('anna-open-beside').click()
        await expectView(page, 'both', 'only the button opens Both')

        // Both: over the whole window, and it stays Both.
        const inBoth = page.url()
        checkPlace(await openSearch(page, `${label} Both`), 'Both')
        await page.keyboard.type('launch')
        await page.keyboard.press('Enter')
        await result(page, 'Launch retrospective 2025').waitFor()
        await settle(page)
        await shot(page, `${label}-6-search-in-both`)
        await page.keyboard.press('Escape')
        await dialog(page).waitFor({ state: 'detached' })
        await expectView(page, 'both', 'closing search keeps Both')
        assert.equal(page.url(), inBoth, `${label}: the address in Both is untouched`)

        await openSearch(page, `${label} keyboard`)
        await page.keyboard.type('launch')
        await page.keyboard.press('Enter')
        await result(page, 'Ask Anna for a launch summary').waitFor()
        await settle(page)
        // Off the field first: a react-native-web field keeps the arrows to itself, in the app too.
        await field(page).evaluate(node => node.blur())
        await page.keyboard.press('ArrowDown')
        await settle(page)
        await page.keyboard.press('Enter')
        await page.getByText('p1 / tasks / t1').waitFor()
        await expectView(page, 'both', 'a result picked with the keyboard opens in Both')
        assert.ok(!(await views(page)).includes('app'), `${label}: still never through the app`)
    }
    assert.deepEqual(errors, [], `${label}: page errors`)
    await context.close()

    // A result that needs a page load carries its layout along.
    ;({ page, context, errors } = await open(browser, device, { dark }))
    await openSearch(page, `${label} archived`)
    await page.keyboard.type('launch')
    await page.keyboard.press('Enter')
    await result(page, 'Launch retrospective 2025').click()
    const load = new URL(await page.evaluate(() => window.__pageLoad), page.url())
    assert.equal(load.searchParams.get('assistant'), null, `${label}: archived result`)
    assert.deepEqual(errors, [], `${label}: page errors`)
    await context.close()

    // The app is as it was.
    ;({ page, context, errors } = await open(browser, device, { homeMode: 'app', dark }))
    await expectView(page, 'app', 'the app')
    await openSearch(page, `${label} app`)
    if (!dark) await shot(page, `${label}-7-app`)
    await page.keyboard.type('launch')
    await page.keyboard.press('Enter')
    await result(page, 'Launch checklist for the app stores').click()
    await page.getByText('p1 / tasks / t2').waitFor()
    await expectView(page, 'app', 'a result stays in the app')
    assert.ok(!(await views(page)).includes('assistant'), `${label}: the app never opens the assistant`)
    assert.deepEqual(errors, [], `${label}: page errors`)
    await context.close()
    console.log(`PASS ${label}`)
}

async function main() {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await loadPlaywright()[args.includes('--webkit') ? 'webkit' : 'chromium'].launch()
    try {
        for (const device of Object.keys(DEVICES))
            for (const dark of [false, true]) await checkDevice(browser, device, dark)
    } finally {
        await browser.close()
        server.close()
    }
}
main().catch(error => {
    console.error(error)
    process.exit(1)
})
