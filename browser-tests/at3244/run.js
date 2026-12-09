/**
 * AT-3244: a notification that asks for an answer opens the task's comment popup in place.
 *
 *   node browser-tests/at3244/run.js [--skip-build] [--shots <dir>]
 *
 * Needs `web-bundler/node_modules`, the `replacement_node_modules` overlay and Playwright with
 * Chromium (PLAYWRIGHT_MODULE selects an external install). Every request that does not go to the
 * local harness server is aborted, so nothing reaches Firebase or any other service.
 *
 * Anna only (desktop 1280px dark and light, phone 390px):
 *   - the activity card about the waiting task chat opens the comment popup: no navigation, the
 *     layout stays Anna only, the chat keeps its scroll position, the popup shows the VM's question
 *     card and the composer, inside the window;
 *   - Escape closes it, nothing navigates, the scroll position is unchanged;
 *   - "Antworte im Task-Chat" (the notice with a reply target) opens the same popup; a click outside
 *     closes it;
 *   - the ordinary "follow it here" task link and the task-change card still navigate (recorded).
 * Task row: the "Waiting for you" chip opens the same popup.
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

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3244</title>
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

const POPUP_TEXT = 'Sollen „Verschieben“ und „Erledigt“ bei genug Platz nebeneinander stehen?'

const state = page =>
    page.evaluate(() => ({
        navigated: window.__navigated || [],
        opened: window.__popupOpened || [],
        closed: window.__popupClosed || 0,
        chatOnly: !!document.querySelector('.anna-chat-only'),
        scrollTop: document.getElementById('log')?.scrollTop ?? null,
    }))

// The open popup: the VM question card's text, and its box within the window.
const popupBox = page =>
    page.evaluate(question => {
        const nodes = [...document.querySelectorAll('div, span')].filter(node => node.textContent === question)
        const node = nodes[nodes.length - 1]
        if (!node) return null
        let card = node
        // The popup card is the outermost fixed/absolute ancestor portalled to <body>.
        while (card.parentElement && card.parentElement !== document.body) card = card.parentElement
        const rect = card.getBoundingClientRect()
        const inner = [...card.querySelectorAll('*')]
            .map(element => element.getBoundingClientRect())
            .filter(box => box.width > 40 && box.height > 40)
            .sort((a, b) => b.width * b.height - a.width * a.height)[0]
        const editor = !!card.querySelector('.ql-editor, [contenteditable="true"], textarea')
        return {
            portal: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
            card: inner && { left: inner.left, top: inner.top, right: inner.right, bottom: inner.bottom },
            editor,
            window: { width: window.innerWidth, height: window.innerHeight },
        }
    }, POPUP_TEXT)

const waitForPopup = async page => {
    await page.waitForFunction(q => document.body.innerText.includes(q), POPUP_TEXT, { timeout: 15000 })
    await page.waitForTimeout(600)
    return popupBox(page)
}
const waitForClosed = page =>
    page.waitForFunction(q => !document.body.innerText.includes(q), POPUP_TEXT, { timeout: 5000 })

const assertInWindow = (box, label) => {
    assert.ok(box?.card, `${label}: the popup card is on screen`)
    assert.ok(box.card.left >= -1 && box.card.right <= box.window.width + 1, `${label}: inside the window (x)`)
    assert.ok(box.card.top >= -1 && box.card.top < box.window.height, `${label}: inside the window (y)`)
}

async function annaCase(browser, base, { name, viewport, mode, touch }) {
    const context = await browser.newContext({ viewport, hasTouch: !!touch, isMobile: !!touch })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route =>
        route.request().url().startsWith(base) ? route.continue() : route.abort('blockedbyclient')
    )
    await page.goto(`${base}/?view=anna&mode=${mode}`)
    await page.waitForFunction(() => window.harnessReady && document.querySelector('[data-anna-activity-link]'))
    await page.waitForTimeout(500)
    await page.evaluate(() => {
        const log = document.getElementById('log')
        log.scrollTop = log.scrollHeight
    })
    await page.waitForTimeout(200)
    const before = await state(page)
    await page.screenshot({ path: path.join(SHOTS, `${name}-1-chat.png`) })

    // 1. The activity card about the waiting task chat.
    await page.click('[data-case="waiting-card"] a[data-anna-activity-link]')
    const fromCard = await waitForPopup(page)
    const opened = await state(page)
    assert.deepEqual(opened.opened, [{ projectId: 'proj-1', taskId: 'task-1' }], `${name}: card opens the task popup`)
    assert.deepEqual(opened.navigated, [], `${name}: card does not navigate`)
    assert.equal(opened.chatOnly, true, `${name}: Anna only stays`)
    assert.equal(opened.scrollTop, before.scrollTop, `${name}: chat keeps its scroll position`)
    assertInWindow(fromCard, `${name} card`)
    assert.ok(fromCard.editor, `${name}: the popup has its composer`)
    await page.screenshot({ path: path.join(SHOTS, `${name}-2-card-popup.png`) })

    // Escape (desktop) or the sheet's backdrop (phone) closes it, and nothing navigates.
    if (touch) await page.mouse.click(viewport.width / 2, 20)
    else {
        // The popup focuses its composer shortly after opening (desktop); Escape from there.
        await page.waitForFunction(() => !!document.activeElement?.closest?.('.ql-editor'), null, { timeout: 5000 })
        await page.keyboard.press('Escape')
    }
    await waitForClosed(page)
    const closed = await state(page)
    assert.deepEqual(closed.navigated, [], `${name}: closing does not navigate`)
    assert.equal(closed.scrollTop, before.scrollTop, `${name}: scroll position after closing`)
    assert.equal(closed.chatOnly, true, `${name}: still Anna only after closing`)

    // 2. "Antworte im Task-Chat" in the VM notice.
    await page.click('[data-case-link="vm-notice"]')
    const fromNotice = await waitForPopup(page)
    assertInWindow(fromNotice, `${name} notice`)
    assert.equal((await state(page)).opened.length, 2, `${name}: notice link opens the popup`)
    await page.screenshot({ path: path.join(SHOTS, `${name}-3-notice-popup.png`) })
    // A click outside closes it (left edge, away from the popup card), once the popup has settled.
    if (!touch)
        await page.waitForFunction(() => !!document.activeElement?.closest?.('.ql-editor'), null, { timeout: 5000 })
    await page.waitForTimeout(300)
    await page.mouse.click(5, touch ? 20 : viewport.height - 60)
    await waitForClosed(page)
    assert.deepEqual((await state(page)).navigated, [], `${name}: outside click does not navigate`)

    // 3. Unchanged: the ordinary task link and the task-change card navigate as before.
    await page.click('[data-case-link="follow"]')
    await page.click('[data-case="change-card"] a[data-anna-activity-link]')
    const after = await state(page)
    assert.deepEqual(after.navigated, [
        '/projects/proj-1/tasks/task-1/chat',
        '/projects/proj-1/tasks/task-1/properties',
    ])
    assert.equal(after.opened.length, 2, `${name}: no popup for the ordinary link or the change card`)
    assert.deepEqual(errors, [], `${name}: no page errors`)
    await context.close()
    return { name, fromCard, fromNotice }
}

async function rowCase(browser, base, mode) {
    const context = await browser.newContext({ viewport: { width: 1100, height: 800 } })
    const page = await context.newPage()
    await page.route('**/*', route =>
        route.request().url().startsWith(base) ? route.continue() : route.abort('blockedbyclient')
    )
    await page.goto(`${base}/?view=row&mode=${mode}`)
    await page.waitForFunction(
        () => window.harnessReady && document.querySelector('[data-testid="task-execution-status-tag"]')
    )
    await page.waitForTimeout(400)
    await page.screenshot({
        path: path.join(SHOTS, `row-${mode}-1-chip.png`),
        clip: { x: 0, y: 0, width: 1100, height: 140 },
    })
    await page.click('[data-testid="task-execution-status-tag"]')
    const box = await waitForPopup(page)
    assertInWindow(box, `row ${mode}`)
    await page.screenshot({ path: path.join(SHOTS, `row-${mode}-2-popup.png`) })
    await page.keyboard.press('Escape')
    await waitForClosed(page)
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
        await rowCase(browser, base, 'light')
        console.log(JSON.stringify(results, null, 2))
        console.log('AT-3244 harness: all checks passed')
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
