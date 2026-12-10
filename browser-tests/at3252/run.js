/**
 * AT-3252: an Anna activity card about a chat topic (the Daily Briefing) opens the topic's comment
 * popup in place instead of the topic's detail view.
 *
 *   node browser-tests/at3252/run.js [--skip-build] [--shots <dir>]
 *
 * Needs `web-bundler/node_modules`, the `replacement_node_modules` overlay and Playwright with
 * Chromium (PLAYWRIGHT_MODULE selects an external install). Every request that does not go to the
 * local harness server is aborted, so nothing reaches Firebase or any other service.
 *
 * Anna only (desktop 1280px dark and light, phone 390px):
 *   - a click on the Daily Briefing card's title opens the topic popup with the briefing: no
 *     navigation, the layout stays Anna only, the chat keeps its scroll position, the popup is
 *     inside the window and has its composer; Escape (desktop) or the backdrop (phone) closes it;
 *   - a click on its "Antwort" label (part of the card link) opens the same popup;
 *   - the same topic saved as an untyped "chat" card opens the popup too (the target check reads it);
 *   - "Chat öffnen" in the popup hands the topic's chat path to Anna's navigation;
 *   - the task card and the note card still navigate (recorded).
 * Offline (the target check cannot tell): the briefing card still opens the popup from its own type.
 * Screenshots land in `.build/screenshots/` (or `--shots`).
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const shotsArg = process.argv.indexOf('--shots')
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(BUILD_DIR, 'screenshots')

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3252</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex;flex-direction:column}</style>
</head><body><div id="root"></div><script src="/harness.js"></script></body></html>`

if (!process.argv.includes('--skip-build')) {
    execFileSync(
        path.join(ROOT, 'web-bundler', 'node_modules', '.bin', 'webpack'),
        [
            '--config',
            path.join(ROOT, 'browser-tests', 'webpack.harness.js'),
            '--mode',
            'development',
            '--env',
            `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${BUILD_DIR}`,
            '--env',
            `harnessSetup=${path.join(__dirname, 'setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)

const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.ttf': 'font/ttf', '.png': 'image/png' }
const serve = () =>
    new Promise(resolve => {
        const server = http.createServer((req, res) => {
            const url = decodeURIComponent(req.url.split('?')[0])
            const file = path.join(BUILD_DIR, url === '/' ? 'index.html' : url)
            if (!file.startsWith(BUILD_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
                res.writeHead(404).end()
                return
            }
            res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream')
            res.end(fs.readFileSync(file))
        })
        server.listen(0, '127.0.0.1', () => resolve(server))
    })

const TOPIC = { projectId: 'proj-1', objectType: 'topics', objectId: 'DailyBriefing_user-1_2026-12-10' }
const TOPIC_PATH = '/projects/proj-1/chats/DailyBriefing_user-1_2026-12-10/chat'
// A line of the briefing message, shown only inside the popup's thread.
const POPUP_TEXT = 'Neue Studie zu Assistenzsystemen'

const state = page =>
    page.evaluate(() => ({
        navigated: window.__navigated || [],
        opened: window.__popupOpened || [],
        openChat: window.__openChat || [],
        chatOnly: !!document.querySelector('.anna-chat-only'),
        scrollTop: document.getElementById('log')?.scrollTop ?? null,
    }))

const popupBox = page =>
    page.evaluate(needle => {
        // The innermost element holding the line (the thread renders the message as rich text).
        const node = [...document.body.querySelectorAll('*')]
            .filter(element => element.textContent.includes(needle))
            .sort((a, b) => a.textContent.length - b.textContent.length)[0]
        if (!node) return null
        let card = node
        while (card.parentElement && card.parentElement !== document.body) card = card.parentElement
        const inner = [...card.querySelectorAll('*')]
            .map(element => element.getBoundingClientRect())
            .filter(box => box.width > 40 && box.height > 40)
            .sort((a, b) => b.width * b.height - a.width * a.height)[0]
        return {
            card: inner && { left: inner.left, top: inner.top, right: inner.right, bottom: inner.bottom },
            editor: !!card.querySelector('.ql-editor, [contenteditable="true"], textarea'),
            // The object header renders the title word by word, so compare without whitespace.
            header: card.textContent.replace(/\s+/g, '').includes('DailyBriefing(10.Dezember2026)'),
            window: { width: window.innerWidth, height: window.innerHeight },
        }
    }, POPUP_TEXT)

const waitForPopup = async page => {
    await page.waitForFunction(q => document.body.innerText.includes(q), POPUP_TEXT, { timeout: 15000 })
    await page.waitForTimeout(700)
    return popupBox(page)
}
const waitForClosed = page =>
    page.waitForFunction(q => !document.body.innerText.includes(q), POPUP_TEXT, { timeout: 5000 })

const assertInWindow = (box, label) => {
    assert.ok(box?.card, `${label}: the popup card is on screen`)
    assert.ok(box.card.left >= -1 && box.card.right <= box.window.width + 1, `${label}: inside the window (x)`)
    assert.ok(box.card.top >= -1 && box.card.top < box.window.height, `${label}: inside the window (y)`)
}

const close = async (page, viewport, touch) => {
    if (touch) await page.mouse.click(viewport.width / 2, 20)
    else {
        await page.waitForFunction(() => !!document.activeElement?.closest?.('.ql-editor'), null, { timeout: 5000 })
        await page.keyboard.press('Escape')
    }
    await waitForClosed(page)
}

async function openPage(browser, base, { viewport, mode, touch, offline }) {
    const context = await browser.newContext({ viewport, hasTouch: !!touch, isMobile: !!touch })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route =>
        route.request().url().startsWith(base) ? route.continue() : route.abort('blockedbyclient')
    )
    await page.goto(`${base}/?mode=${mode}${offline ? '&offline=1' : ''}`)
    await page.waitForFunction(() => window.harnessReady && document.querySelector('[data-anna-activity-link]'))
    await page.waitForTimeout(500)
    return { context, page, errors }
}

async function annaCase(browser, base, { name, viewport, mode, touch }) {
    const { context, page, errors } = await openPage(browser, base, { viewport, mode, touch })
    const before = await state(page)
    await page.screenshot({ path: path.join(SHOTS, `${name}-1-cards.png`) })

    // 1. The Daily Briefing card's title.
    await page.click('[data-case="briefing-card"] .anna-activity-title')
    const fromTitle = await waitForPopup(page)
    let now = await state(page)
    assert.deepEqual(now.opened, [TOPIC], `${name}: the briefing card opens the topic popup`)
    assert.deepEqual(now.navigated, [], `${name}: the card does not navigate`)
    assert.equal(now.chatOnly, true, `${name}: Anna only stays`)
    assert.equal(now.scrollTop, before.scrollTop, `${name}: the chat keeps its scroll position`)
    assertInWindow(fromTitle, `${name} title`)
    assert.ok(fromTitle.editor, `${name}: the popup has its composer`)
    assert.ok(fromTitle.header, `${name}: the popup names the briefing topic`)
    await page.screenshot({ path: path.join(SHOTS, `${name}-2-briefing-popup.png`) })
    await close(page, viewport, touch)
    assert.deepEqual((await state(page)).navigated, [], `${name}: closing does not navigate`)

    // 2. Its "Antwort" label, which is part of the card link.
    await page.click('[data-case="briefing-card"] .anna-activity-action')
    assertInWindow(await waitForPopup(page), `${name} Antwort`)
    assert.equal((await state(page)).opened.length, 2, `${name}: "Antwort" opens the same popup`)
    await close(page, viewport, touch)

    // 3. The same topic saved as an untyped chat card: the target check says it is a topic.
    await page.click('[data-case="briefing-card-untyped"] a[data-anna-activity-link]')
    await waitForPopup(page)
    now = await state(page)
    assert.deepEqual(now.opened[2], TOPIC, `${name}: the untyped card opens the topic popup`)
    // "Chat öffnen" hands the topic chat to Anna's navigation (last: in the app it leaves the view).
    await page.getByText('Chat öffnen', { exact: false }).last().click()
    await waitForClosed(page)
    assert.deepEqual((await state(page)).openChat, [TOPIC_PATH], `${name}: "Chat öffnen" opens the topic chat`)

    // 4. Unchanged: the task card and the note card navigate.
    await page.click('[data-case="task-card"] a[data-anna-activity-link]')
    await page.click('[data-case="note-card"] a[data-anna-activity-link]')
    await page.waitForTimeout(200)
    now = await state(page)
    assert.deepEqual(now.navigated, [
        '/projects/proj-1/tasks/task-1/properties',
        '/projects/proj-1/notes/note-1/editor',
    ])
    assert.equal(now.opened.length, 3, `${name}: no popup for the task or note card`)
    assert.deepEqual(errors, [], `${name}: no page errors`)
    await context.close()
    return { name, fromTitle }
}

async function offlineCase(browser, base) {
    const viewport = { width: 1280, height: 900 }
    const { context, page, errors } = await openPage(browser, base, { viewport, mode: 'light', offline: true })
    await page.click('[data-case="briefing-card"] .anna-activity-title')
    await waitForPopup(page)
    assert.deepEqual((await state(page)).opened, [TOPIC], 'offline: the card type opens the popup')
    await close(page, viewport, false)
    // An untyped card cannot be told from another thread without the read: it navigates as before.
    await page.click('[data-case="briefing-card-untyped"] a[data-anna-activity-link]')
    await page.waitForTimeout(200)
    assert.deepEqual((await state(page)).navigated, [TOPIC_PATH], 'offline: the untyped card navigates')
    assert.deepEqual(errors, [], 'offline: no page errors')
    await context.close()
}

;(async () => {
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}`
    const browser = await chromium.launch(
        process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}
    )
    try {
        const results = []
        results.push(
            await annaCase(browser, base, {
                name: 'anna-desktop-dark',
                viewport: { width: 1280, height: 900 },
                mode: 'dark',
            })
        )
        results.push(
            await annaCase(browser, base, {
                name: 'anna-desktop-light',
                viewport: { width: 1280, height: 900 },
                mode: 'light',
            })
        )
        results.push(
            await annaCase(browser, base, {
                name: 'anna-phone',
                viewport: { width: 390, height: 844 },
                mode: 'light',
                touch: true,
            })
        )
        await offlineCase(browser, base)
        console.log(JSON.stringify(results, null, 2))
        console.log('AT-3252 harness: all checks passed')
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
