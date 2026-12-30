/**
 * AT-3426 browser-level check: with the assistant alone, a click never opens Both, however wide the window is.
 *
 * Builds the REAL AnnaShell, activity cards and task routes through the anna-workspace harness (synthetic
 * account and transport) and clicks in Chromium, at several window widths, light and dark:
 * - a task card and the assistant's own link open in a popup over the chat: centred, in front of the
 *   dimmed chat, whose place and draft stay; Alldone's own menus open above it;
 * - its X, Escape and a click beside it lead back to the chat;
 * - an artifact card opens the artifact popup, as on a phone;
 * - the round button opens Both, and the same clicks then open beside the chat.
 * Every request that leaves the local server is aborted. Screenshots go to the given directory
 * (default `.build/`).
 *
 * Usage: node browser-tests/at3426/run.js [screenshotDir] [--skip-build]   (see browser-tests/README.md)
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
            `harnessSetup=${path.join(__dirname, 'setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(
    path.join(BUILD, 'index.html'),
    '<!doctype html><html><head><meta charset="utf-8"><title>AT-3426 | Alldone</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex}*{flex-basis:auto!important}</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>'
)
const server = http.createServer((req, res) => {
    const name = req.url.split('?')[0]
    // The synthetic artifacts' pages (at3373/artifacts.js).
    if (name.startsWith('/artifact/')) {
        res.setHeader('Content-Type', 'text/html')
        return res.end(
            '<body style="font:18px sans-serif;padding:32px"><h1>Demo-Artefakt</h1><p>Synthetischer Inhalt.</p>'
        )
    }
    const file = path.join(BUILD, name.includes('.') ? name : 'index.html')
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) return res.writeHead(404).end()
    res.setHeader(
        'Content-Type',
        file.endsWith('.html') ? 'text/html' : file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript'
    )
    res.end(fs.readFileSync(file))
})

const WINDOWS = {
    'desktop-1440': { viewport: { width: 1440, height: 900 } },
    'desktop-2560': { viewport: { width: 2560, height: 1300 } },
    'desktop-1100-dark': { viewport: { width: 1100, height: 760 }, dark: true },
}
const DRAFT = 'Mein Entwurf bleibt'

async function open(browser, { viewport, dark }) {
    const context = await browser.newContext({ viewport, locale: 'de', colorScheme: dark ? 'dark' : 'light' })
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
    await page.goto(`${origin}/?assistant=chat&language=de&taskTabs=1`)
    await page.locator('.anna-conversation .anna-messages').waitFor({ state: 'visible' })
    await page.waitForTimeout(500)
    await page.evaluate(() => {
        const feed = (id, objectTypes, objectId, entryText) => ({
            id,
            creatorId: 'a1',
            objectId,
            objectTypes,
            lastChangeDate: Date.now(),
            entryText,
        })
        window.__annaActivity({
            loggedUserProjectsMap: { p1: { id: 'p1', name: 'Alldone Product', index: 0 } },
            followedFeedsAmount: 2,
            followedFeedsData: {
                p1: [feed('f1', 'tasks', 'chat1', 'created task'), feed('f2', 'artifacts', 'art1', 'created artifact')],
            },
        })
    })
    await card(page, 'Aufgabe erstellt').waitFor()
    return { page, context, errors }
}

const card = (page, text) => page.locator('a.anna-activity-card').filter({ hasText: text })
const composer = page => page.locator('.anna-rich-composer .ql-editor')
const stage = page => page.locator('.anna-stage')
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
const view = page =>
    page.evaluate(() => {
        const { classList } = document.querySelector('.anna-shell')
        if (classList.contains('anna-fullscreen')) return 'app'
        if (!classList.contains('anna-one-card')) return 'both'
        return classList.contains('anna-screen-popup') ? 'popup' : 'chat'
    })
const expectView = async (page, expected, step) => {
    await page.waitForTimeout(350)
    assert.equal(await view(page), expected, step)
    const param = new URL(page.url()).searchParams.get('assistant')
    assert.equal(param, expected === 'both' ? '1' : 'chat', `${step}: the address`)
}
const inFront = (page, x, y, selector) =>
    page.evaluate(([x, y, selector]) => !!document.elementFromPoint(x, y)?.closest(selector), [x, y, selector])

async function checkWindow(browser, name, options) {
    const { width, height } = options.viewport
    const { page, context, errors } = await open(browser, options)
    const chatBox = () => page.locator('.anna-conversation').boundingBox()
    await composer(page).click()
    await page.keyboard.type(DRAFT)
    const before = await chatBox()
    await shot(page, `${name}-1-chat`)

    await card(page, 'Aufgabe erstellt').click()
    await page.waitForURL(url => url.pathname === '/projects/p1/tasks/chat1/properties')
    await expectView(page, 'popup', `${name}: a card opens over the chat`)
    const box = await stage(page).boundingBox()
    assert.ok(Math.abs(box.x + box.width / 2 - width / 2) <= 1, `${name}: centred across`)
    assert.ok(Math.abs(box.y + box.height / 2 - height / 2) <= 1, `${name}: centred down`)
    assert.ok(box.width <= 1120 && box.width >= Math.min(1120, width - 64) - 1, `${name}: its width`)
    assert.ok(box.x >= 32 && box.y >= 32, `${name}: room around it`)
    for (const [x, y] of [
        [box.x + 20, box.y + 60],
        [box.x + box.width / 2, box.y + box.height / 2],
        [box.x + box.width - 20, box.y + box.height - 20],
    ])
        assert.ok(await inFront(page, x, y, '.anna-stage'), `${name}: in front at ${x}, ${y}`)
    assert.ok(await inFront(page, width / 2, 8, '.anna-screen-popup-backdrop'), `${name}: the top bar is behind it`)
    assert.deepEqual(await chatBox(), before, `${name}: the chat behind it does not move`)
    await shot(page, `${name}-2-task-popup`)

    // Alldone's menus are portals in the body: above the popup, not behind it.
    await page.locator('.anna-stage-bar .anna-screen-picker').click()
    await page.locator('.anna-screen-menu').waitFor()
    // Placed and faded in.
    await page.waitForTimeout(500)
    const menu = await page.locator('.anna-screen-menu').boundingBox()
    assert.ok(
        await inFront(page, menu.x + menu.width / 2, menu.y + menu.height / 2, '.anna-screen-menu'),
        `${name}: a menu opens above the popup`
    )
    await page.locator('.anna-stage-bar .anna-screen-picker').click()

    const closers = {
        'the X': () => page.getByTestId('anna-screen-close').click(),
        Escape: () => page.keyboard.press('Escape'),
        'a click beside it': () => page.mouse.click(8, height / 2),
    }
    for (const [how, close] of Object.entries(closers)) {
        if ((await view(page)) !== 'popup') {
            await card(page, 'Aufgabe erstellt').click()
            await expectView(page, 'popup', `${name}: opens again`)
        }
        await close()
        await expectView(page, 'chat', `${name}: ${how} leads back to the chat`)
        assert.equal((await composer(page).innerText()).trim(), DRAFT, `${name}: ${how} keeps the draft`)
        assert.ok(await composer(page).evaluate(node => node === document.activeElement), `${name}: the caret is back`)
    }

    await card(page, 'created artifact').click()
    await page.getByTestId('artifact-popup').waitFor()
    await expectView(page, 'chat', `${name}: an artifact opens its own popup`)
    await page.waitForTimeout(500)
    const artifact = await page.getByTestId('artifact-popup').boundingBox()
    assert.ok(Math.abs(artifact.x + artifact.width / 2 - width / 2) <= 1, `${name}: the artifact is centred`)
    // The chat's round button, its pills and its fades stay behind the popup.
    const covered = await page.evaluate(() => {
        const popup = document.querySelector('[data-testid="artifact-popup"]')
        const { left, top, right, bottom } = popup.getBoundingClientRect()
        for (let x = left + 4; x < right; x += 12)
            for (let y = top + 4; y < bottom; y += 12)
                if (!popup.contains(document.elementFromPoint(x, y))) return `${x}, ${y}`
        return ''
    })
    assert.equal(covered, '', `${name}: nothing lies over the artifact popup`)
    await shot(page, `${name}-3-artifact-popup`)
    await page.keyboard.press('Escape')
    await page.getByTestId('artifact-popup').waitFor({ state: 'detached' })

    // Only the button opens Both; the same click then opens beside the chat.
    await page.getByTestId('anna-open-beside').click()
    await expectView(page, 'both', `${name}: the button opens Both`)
    await card(page, 'Aufgabe erstellt').click()
    await expectView(page, 'both', `${name}: a card keeps Both`)
    assert.equal(await page.locator('.anna-screen-popup-backdrop').count(), 0, `${name}: no popup in Both`)
    await shot(page, `${name}-4-both`)
    assert.deepEqual(errors, [], `${name}: page errors`)
    await context.close()
    console.info(`PASS ${name}`)
}

;(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    let browser
    try {
        browser = await loadPlaywright().chromium.launch()
        for (const [name, options] of Object.entries(WINDOWS)) await checkWindow(browser, name, options)
    } finally {
        await browser?.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exitCode = 1
})
