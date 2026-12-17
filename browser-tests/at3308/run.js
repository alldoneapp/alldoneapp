/**
 * AT-3308 browser-level check — Both: a floating "Latest messages" pill and a floating chat X.
 *
 * Builds the REAL AnnaShell + AnnaConversation + anna.css through the anna-workspace harness
 * (synthetic account and transport, see ../anna-workspace) and checks in Chromium, at a desktop
 * window (1440px) and at a narrow window that still shows Both (1100px; Both needs about 1036px):
 * - "Latest messages ↓" floats over the end of the message log: the log keeps its height when the
 *   pill appears (no reserved row), the pill overlaps the log, and its background is translucent
 *   (glass, not a white surface);
 * - the pill works from the keyboard (Tab to it, a visible focus ring, Enter jumps to the end) and
 *   leaves the focus in the conversation;
 * - the chat card has no header row; its X floats at the card's top right, is keyboard operable
 *   with a visible focus ring, and leaves Both for Alldone alone in one press, keeping the screen
 *   beside it as it was (the same draft element, its text and its selection; the pane's scroll is
 *   compared too, but this fixture is too short to scroll);
 * - the right pane's X is still there and still leaves the assistant alone;
 * - a window too narrow for Both (780px in this harness) shows one card and no floating X.
 * Every request that leaves the local server is aborted. Screenshots go to the given directory
 * (default `.build/`).
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage:
 *   node browser-tests/at3308/run.js [screenshotDir] [--skip-build]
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
const SHOTS = args.find(arg => !arg.startsWith('--')) ? path.resolve(args.find(arg => !arg.startsWith('--'))) : BUILD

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
    '<!doctype html><html><head><meta charset="utf-8"><title>AT-3308 | Alldone</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex}</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>'
)
const server = http.createServer((req, res) => {
    const file = path.join(BUILD, req.url === '/' || !req.url.split('?')[0].includes('.') ? 'index.html' : req.url)
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) {
        res.writeHead(404).end()
        return
    }
    res.setHeader(
        'Content-Type',
        file.endsWith('.html') ? 'text/html' : file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript'
    )
    res.end(fs.readFileSync(file))
})

const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
const box = locator => locator.boundingBox()
// The outline a keyboard focus draws, as the browser computed it.
const focusRing = locator =>
    locator.evaluate(element => {
        const style = getComputedStyle(element)
        return {
            focused: element === document.activeElement,
            focusVisible: element.matches(':focus-visible'),
            outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
        }
    })

async function openBoth(page, width, height) {
    await page.setViewportSize({ width, height })
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1&assistantFocus=1`)
    await page.locator('.anna-conversation .anna-messages').waitFor({ state: 'visible' })
    await page.getByLabel('Message Carl Code Mentor').waitFor({ state: 'visible' })
    await page.waitForTimeout(400)
    if (width < 1200 && (await page.locator('.anna-divider[tabindex="0"]').count())) {
        // Narrow split: the chat at its minimum width (keyboard on the real divider). The harness
        // derives `smallScreenNavigation` from Alldone's pane (< 640px), which would hide both X;
        // the app keeps it false under the strip (`underStrip`), so both X show there at any split.
        await page.locator('.anna-divider').focus()
        await page.keyboard.press('Home')
        await page.waitForTimeout(300)
    }
}

async function checkLatestPill(page, width) {
    const log = page.locator('.anna-conversation .anna-messages')
    const input = page.getByLabel('Message Carl Code Mentor')
    // An assistant answer that keeps arriving while the reader looks further up.
    await input.fill('Create a task for the launch')
    await input.press('Enter')
    await page.getByText('Creating the task…', { exact: true }).waitFor()
    await page.waitForTimeout(300)
    const before = await box(log)
    await log.evaluate(element => {
        element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight - 900)
        element.dispatchEvent(new WheelEvent('wheel', { deltaY: -900, bubbles: true }))
        element.dispatchEvent(new Event('scroll', { bubbles: true }))
    })
    await page.waitForTimeout(200)
    await page.evaluate(() => window.__annaCompleteRequest?.())
    const pill = page.locator('.anna-chat-pills .anna-latest')
    await pill.waitFor({ state: 'visible' })
    await page.waitForTimeout(250)
    const after = await box(log)
    const pillBox = await box(pill)
    const composer = await box(page.locator('.anna-conversation .anna-composer'))
    const look = await pill.evaluate(element => {
        const style = getComputedStyle(element)
        const row = element.parentElement.getBoundingClientRect()
        return {
            background: style.backgroundColor,
            backdrop: style.backdropFilter || style.webkitBackdropFilter,
            rowHeight: row.height,
            text: element.textContent,
        }
    })
    // No reserved row: the log keeps its height and the pill sits on top of it, above the composer.
    assert.ok(Math.abs(after.height - before.height) <= 1, `log height changed: ${before.height} -> ${after.height}`)
    assert.equal(look.rowHeight, 0, 'the pill row reserves no height')
    assert.ok(pillBox.y + pillBox.height <= after.y + after.height + 1, 'pill floats over the log')
    assert.ok(pillBox.y + pillBox.height <= composer.y, 'pill stays clear of the composer')
    assert.ok(pillBox.y > after.y, 'pill is inside the log area')
    // Glass: a translucent background, blurred.
    // Computed as `rgba(r, g, b, a)` or, for color-mix(), `color(srgb r g b / a)`.
    const alphaMatch =
        look.background.match(/\/\s*([\d.]+)\s*\)$/) || look.background.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/)
    const alpha = alphaMatch ? Number(alphaMatch[1]) : 1
    assert.ok(alpha < 0.95, `pill background is not translucent: ${look.background}`)
    assert.ok(/blur/.test(look.backdrop || ''), `pill has no backdrop blur: ${look.backdrop}`)
    assert.equal(look.text, 'Latest messages ↓')
    await shot(page, `pill-${width}`)
    await page.screenshot({
        path: path.join(SHOTS, `pill-${width}-detail.png`),
        clip: {
            x: Math.max(0, after.x),
            y: Math.max(0, pillBox.y - 140),
            width: Math.min(after.width, 640),
            height: Math.min(260, composer.y + composer.height - (pillBox.y - 140)),
        },
    })

    // Keyboard: Tab from the log reaches the pill (it sits between the log and the composer), the
    // focus ring shows, Enter jumps to the end and the focus stays in the conversation.
    await log.focus()
    await page.keyboard.press('Tab')
    const ring = await focusRing(pill)
    assert.ok(ring.focused && ring.focusVisible, JSON.stringify(ring))
    assert.ok(/solid 2px/.test(ring.outline), `no visible focus ring: ${ring.outline}`)
    await page.screenshot({
        path: path.join(SHOTS, `pill-${width}-focus.png`),
        clip: {
            x: Math.max(0, pillBox.x - 40),
            y: Math.max(0, pillBox.y - 40),
            width: pillBox.width + 80,
            height: pillBox.height + 80,
        },
    })
    await page.keyboard.press('Enter')
    await pill.waitFor({ state: 'detached' })
    await page.waitForTimeout(400)
    const end = await log.evaluate(element => element.scrollHeight - element.scrollTop - element.clientHeight)
    assert.ok(end < 4, `not at the latest message after Enter (${end}px left)`)
    assert.equal(await log.evaluate(element => element === document.activeElement), true, 'focus left the log')
    return { before, after, pillBox, look, ring }
}

async function checkFloatingCloseKeepsAlldone(page, width) {
    const conversation = page.locator('.anna-conversation')
    const close = page.getByTestId('anna-chat-close')
    const screenClose = page.locator('.anna-stage-bar [data-testid="anna-screen-close"]')
    assert.equal(await page.locator('.anna-conversation > .anna-header').count(), 0, 'chat card has a header row')
    assert.equal(await screenClose.count(), 1, "the right pane's X is gone")
    const card = await box(conversation)
    const x = await box(close)
    // Floats inside the card's top right corner.
    assert.ok(
        x.x + x.width <= card.x + card.width && x.x + x.width >= card.x + card.width - 40,
        JSON.stringify({ card, x })
    )
    assert.ok(x.y >= card.y && x.y <= card.y + 20, JSON.stringify({ card, x }))
    const cardShadow = await conversation.evaluate(element => getComputedStyle(element).boxShadow)
    assert.notEqual(cardShadow, 'none', 'the chat card does not float')

    // State in Alldone beside the chat: a draft with a caret, and a scrolled list.
    const draft = page.getByLabel('Workspace draft')
    await draft.fill('Right pane draft: keep me, with my caret in the middle.')
    await draft.evaluate(element => {
        element.focus()
        element.setSelectionRange(11, 16)
    })
    const workspaceScroll = page.getByTestId('workspace-scroll')
    await workspaceScroll.evaluate(element => {
        element.scrollTop = 60
    })
    const handle = await draft.elementHandle()
    const scrollBefore = await workspaceScroll.evaluate(element => element.scrollTop)
    await shot(page, `both-${width}`)

    // Keyboard: focus the X, its ring shows, Enter leaves Both for Alldone alone.
    await close.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    const ring = await focusRing(close)
    assert.ok(ring.focused && ring.focusVisible && /solid 2px/.test(ring.outline), JSON.stringify(ring))
    await page.screenshot({
        path: path.join(SHOTS, `close-${width}-focus.png`),
        clip: { x: Math.max(0, x.x - 120), y: Math.max(0, x.y - 20), width: 200, height: 90 },
    })
    await page.keyboard.press('Enter')
    await page.locator('.anna-shell.anna-fullscreen').waitFor()
    await page.waitForTimeout(400)
    assert.equal(await page.getByTestId('anna-chat-close').count(), 0)
    // Alldone kept its state: the same element, its text, its selection (and its scroll, 0 in this short fixture).
    const kept = await handle.evaluate(element => ({
        connected: element.isConnected,
        value: element.value,
        selection: [element.selectionStart, element.selectionEnd],
    }))
    assert.deepEqual(kept, {
        connected: true,
        value: 'Right pane draft: keep me, with my caret in the middle.',
        selection: [11, 16],
    })
    assert.equal(await workspaceScroll.evaluate(element => element.scrollTop), scrollBefore)
    // The App button of the strip now shows Alldone alone.
    assert.equal(await page.locator('.anna-strip [data-anna-layout="alldone"]').getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator('.anna-strip [data-anna-layout="chat"]').getAttribute('aria-pressed'), 'false')
    await shot(page, `alldone-after-close-${width}`)
    return { scrollBefore, ring }
}

async function checkRightPaneCloseUnchanged(page) {
    await page.locator('.anna-stage-bar [data-testid="anna-screen-close"]').click()
    await page.locator('.anna-shell.anna-chat-only').waitFor()
    assert.equal(await page.getByTestId('anna-chat-close').count(), 0)
}

async function main() {
    const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await chromium.launch({
        headless: true,
        ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
    })
    const results = {}
    try {
        for (const [width, height] of [
            [1440, 900],
            [1100, 760],
        ]) {
            const page = await browser.newPage({ viewport: { width, height } })
            const errors = []
            page.setDefaultTimeout(15000)
            page.on('pageerror', error => errors.push(error.message))
            // Nothing leaves the local server.
            await page.route('**/*', route =>
                route.request().url().startsWith(`http://127.0.0.1:${server.address().port}/`)
                    ? route.continue()
                    : route.abort()
            )
            await openBoth(page, width, height)
            assert.ok(await page.locator('.anna-shell.anna-zoom-active:not(.anna-one-card)').count(), 'not in Both')
            const pill = await checkLatestPill(page, width)
            const close = await checkFloatingCloseKeepsAlldone(page, width)
            await openBoth(page, width, height)
            await checkRightPaneCloseUnchanged(page)
            assert.deepEqual(errors, [])
            results[width] = { pill, close }
            console.info(
                `PASS ${width}px: floating pill (no reserved row, glass, keyboard), floating X → Alldone only with state kept, right X unchanged`
            )
            await page.close()
        }
        // Dark mode: the same glass pill and floating X on the dark surface.
        {
            const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
            await page.addInitScript(() => window.localStorage.setItem('alldone.colorMode', 'dark'))
            await page.route('**/*', route =>
                route.request().url().startsWith(`http://127.0.0.1:${server.address().port}/`)
                    ? route.continue()
                    : route.abort()
            )
            await openBoth(page, 1440, 900)
            assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
            await checkLatestPill(page, '1440-dark')
            await shot(page, 'both-1440-dark')
            console.info('PASS 1440px dark: floating glass pill, keyboard jump')
            await page.close()
        }
        // Too narrow for Both: one card, no floating X (the strip switches instead). The harness has
        // no shell sidebar, so its Both holds on to about 800px; the app drops it near 1036px.
        const page = await browser.newPage({ viewport: { width: 780, height: 760 } })
        await page.route('**/*', route =>
            route.request().url().startsWith(`http://127.0.0.1:${server.address().port}/`)
                ? route.continue()
                : route.abort()
        )
        await openBoth(page, 780, 760)
        assert.ok(await page.locator('.anna-shell.anna-one-card').count(), 'expected one card at 780px')
        assert.equal(await page.getByTestId('anna-chat-close').count(), 0)
        await shot(page, 'one-card-780')
        console.info('PASS 780px: one card, no floating X')
        fs.writeFileSync(path.join(SHOTS, 'results.json'), JSON.stringify(results, null, 2))
    } finally {
        await browser.close()
        server.close()
    }
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
