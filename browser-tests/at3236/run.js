/**
 * AT-3236: the task chat tab and the task comment popup draw chat bubbles like Assistant Mode.
 *
 *   node browser-tests/at3236/run.js [--skip-build]
 *
 * Needs `web-bundler/node_modules` and Playwright with Chromium (PLAYWRIGHT_MODULE selects an
 * external install). Every request that does not go to the local harness server is aborted, so
 * nothing reaches Firebase or any other service. For the task chat column (820px desktop, 390px and
 * 320px phone) and the 305px comment popup, light and dark, it checks:
 *   - your own messages are bubbles on the right, assistants' and other people's on the left, in
 *     different fills;
 *   - short messages fit their content, long ones stop at the shared maximum (85% of the column,
 *     92% when it is 520px or narrower), the same as Assistant Mode;
 *   - header (name, time, edit pencil) and content sit inside the bubble;
 *   - the live Thinking card and the pending placeholder take the bubble maximum on the left
 *     without a bubble around them;
 *   - nothing scrolls sideways.
 * It also opens one message in the edit composer (full row width). Screenshots land in
 * `.build/screenshots/`.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const SHOTS = path.join(BUILD_DIR, 'screenshots')

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3236</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,#root{margin:0;min-height:100%;width:100%}#root{display:flex;flex-direction:column}</style>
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

const CASES = [
    { name: 'chat-desktop', viewport: { width: 1100, height: 1400 }, query: 'view=chat&width=820' },
    { name: 'chat-390', viewport: { width: 390, height: 1700 }, query: 'view=chat&width=390', touch: true },
    { name: 'chat-320', viewport: { width: 320, height: 1900 }, query: 'view=chat&width=320', touch: true },
    { name: 'popup', viewport: { width: 360, height: 1500 }, query: 'view=popup' },
]
const STATES = ['done', 'thinking', 'pending']

// Bubble boxes relative to the column each one sits in (the element its max-width resolves against).
const measure = view => {
    const describe = (bubble, key) => {
        // The parent's content box (the swipe row has an 8px inset).
        const parent = bubble.parentElement
        const parentRect = parent.getBoundingClientRect()
        const parentCss = getComputedStyle(parent)
        const padLeft = parseFloat(parentCss.paddingLeft) + parseFloat(parentCss.borderLeftWidth)
        const padRight = parseFloat(parentCss.paddingRight) + parseFloat(parentCss.borderRightWidth)
        const column = {
            left: parentRect.left + padLeft,
            right: parentRect.right - padRight,
            width: parentRect.width - padLeft - padRight,
        }
        const rect = bubble.getBoundingClientRect()
        const css = getComputedStyle(bubble)
        const header = bubble.querySelector('[data-testid="message-item-header"], [data-testid="feed-comment-header"]')
        return {
            key,
            column: column.width,
            left: rect.left - column.left,
            right: column.right - rect.right,
            width: rect.width,
            background: css.backgroundColor,
            border: css.borderTopWidth,
            headerInside: !!header && bubble.contains(header),
            text: bubble.textContent.slice(0, 40),
        }
    }
    const result = { bubbles: {}, scrollRange: document.documentElement.scrollWidth - window.innerWidth }
    if (view === 'popup') {
        const keys = [...document.querySelectorAll('[data-testid="feed-comment-bubble"]')]
        keys.forEach((bubble, index) => (result.bubbles[`#${index}`] = describe(bubble, `#${index}`)))
        const popup = document.getElementById('popup')
        result.popupOverflow = popup.scrollWidth - popup.clientWidth
    } else {
        for (const wrapper of document.querySelectorAll('[data-case]')) {
            const bubble = wrapper.querySelector('[data-testid="message-item-bubble"]')
            if (bubble) result.bubbles[wrapper.dataset.case] = describe(bubble, wrapper.dataset.case)
        }
        const pending = document.querySelector('[data-case="a-pending"]')
        const card = pending?.querySelector('[data-testid="assistant-progress"]')
        if (card) {
            const column = pending.getBoundingClientRect()
            const rect = card.parentElement.getBoundingClientRect()
            // The placeholder sits in the same 14px-inset frame as a MessageItem's bubble column.
            result.pending = { left: rect.left - column.left, width: rect.width, column: column.width - 14 }
        }
    }
    return result
}

async function main() {
    const server = await serve()
    const origin = `http://127.0.0.1:${server.address().port}`
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const results = []
    try {
        for (const testCase of CASES) {
            const popup = testCase.query.includes('view=popup')
            for (const dark of [false, true]) {
                for (const state of STATES) {
                    if (popup && state === 'pending') continue
                    const context = await browser.newContext({
                        viewport: testCase.viewport,
                        hasTouch: !!testCase.touch,
                        isMobile: !!testCase.touch,
                        deviceScaleFactor: 2,
                        colorScheme: dark ? 'dark' : 'light',
                        reducedMotion: 'reduce',
                    })
                    const page = await context.newPage()
                    const blocked = new Set()
                    await page.route('**/*', route => {
                        const url = route.request().url()
                        if (url.startsWith(origin) || url.startsWith('data:')) return route.continue()
                        blocked.add(new URL(url).host)
                        return route.abort()
                    })
                    const errors = []
                    page.on('pageerror', error => errors.push(error.message))
                    await page.goto(`${origin}/?${testCase.query}&state=${state}${dark ? '&dark=1' : ''}`)
                    await page
                        .locator(popup ? '[data-testid="feed-comment-bubble"]' : '[data-testid="message-item-bubble"]')
                        .first()
                        .waitFor()
                    await page.evaluate(() => document.fonts.ready)
                    await page.waitForTimeout(500)
                    const label = `${testCase.name}${dark ? '-dark' : ''}-${state}`
                    const m = await page.evaluate(measure, popup ? 'popup' : 'chat')
                    const near = (a, b, why) => assert.ok(Math.abs(a - b) <= 1.5, `${label}: ${why} (${a} vs ${b})`)
                    const max = column => (column <= 520 ? 0.92 : 0.85)

                    assert.equal(errors.length, 0, `${label}: page errors ${errors.join(' | ')}`)
                    assert.ok(m.scrollRange <= 0, `${label}: the page scrolls sideways by ${m.scrollRange}px`)

                    // Popup comments are newest first; map them back to the chat's case names.
                    const order = ['a-short', 'u-long', 'u-short', 'a-medium', 'a-long', 'o-short']
                    if (state === 'done') order.push('u-queued')
                    if (state === 'thinking') order.push('a-thinking')
                    const b = popup
                        ? Object.fromEntries(
                              order.map((key, index) => [key, m.bubbles[`#${order.length - 1 - index}`]])
                          )
                        : m.bubbles
                    if (popup) assert.ok(m.popupOverflow <= 0, `${label}: popup overflows by ${m.popupOverflow}px`)

                    for (const key of ['a-short', 'a-medium', 'a-long', 'o-short'])
                        near(b[key].left, 0, `${key} on the left`)
                    for (const key of ['u-short', 'u-long']) near(b[key].right, 0, `${key} on the right`)
                    for (const key of ['a-short', 'u-short', 'o-short', 'u-long', 'a-long']) {
                        assert.notEqual(b[key].background, 'rgba(0, 0, 0, 0)', `${label}: ${key} has a fill`)
                        assert.ok(b[key].headerInside, `${label}: ${key} header inside the bubble`)
                        assert.ok(b[key].width <= b[key].column * max(b[key].column) + 1, `${label}: ${key} within max`)
                    }
                    assert.notEqual(b['a-short'].background, b['u-short'].background, `${label}: senders differ`)
                    assert.equal(b['a-short'].background, b['o-short'].background, `${label}: others share a fill`)
                    // Fits its content; on the narrowest phone the header row (avatar, name, time,
                    // pencil) is what sets that width.
                    // (In the 305px popup the header row alone already reaches the maximum.)
                    if (!popup)
                        assert.ok(
                            b['u-short'].width < b['u-long'].width - 20,
                            `${label}: short own bubble fits content`
                        )
                    if (b['u-short'].column > 400)
                        assert.ok(b['u-short'].width < b['u-short'].column * 0.5, `${label}: short own bubble is short`)
                    near(b['u-long'].width, b['u-long'].column * max(b['u-long'].column), 'long own message at max')
                    near(b['a-long'].width, b['a-long'].column * max(b['a-long'].column), 'long answer at max')
                    if (state === 'done') near(b['u-queued'].right, 0, 'queued own message on the right')
                    if (state === 'thinking') {
                        const t = b['a-thinking']
                        near(t.left, 0, 'Thinking on the assistant side')
                        near(t.width, t.column * max(t.column), 'Thinking at the bubble maximum')
                        assert.equal(t.background, 'rgba(0, 0, 0, 0)', `${label}: no bubble around Thinking`)
                    }
                    if (state === 'pending') {
                        assert.ok(m.pending, `${label}: pending placeholder shown`)
                        near(m.pending.left, 14, 'placeholder on the assistant side')
                        near(m.pending.width, m.pending.column * max(m.pending.column), 'placeholder at maximum')
                    }

                    await page.screenshot({ path: path.join(SHOTS, `${label}.png`), fullPage: true })

                    // Edit mode: the pencil opens the composer in place, at the full row width.
                    if (!popup && state === 'done' && testCase.name === 'chat-desktop') {
                        const editErrors = errors.length
                        await page.locator('[data-case="u-short"] [aria-label="Edit message"]').first().click()
                        await page.waitForTimeout(800)
                        const edit = await page.evaluate(() => {
                            const bubble = document.querySelector(
                                '[data-case="u-short"] [data-testid="message-item-bubble"]'
                            )
                            const parent = bubble.parentElement
                            const css = getComputedStyle(parent)
                            const column = {
                                width:
                                    parent.getBoundingClientRect().width -
                                    parseFloat(css.paddingLeft) -
                                    parseFloat(css.paddingRight),
                            }
                            return {
                                width: bubble.getBoundingClientRect().width,
                                column: column.width,
                                background: getComputedStyle(bubble).backgroundColor,
                            }
                        })
                        near(edit.width, edit.column, 'edit composer takes the full row')
                        assert.equal(errors.length, editErrors, `${label}: edit errors ${errors.join(' | ')}`)
                        await page.screenshot({ path: path.join(SHOTS, `${label}-edit.png`), fullPage: true })
                        console.log(
                            `PASS ${label}-edit: composer ${Math.round(edit.width)}px of ${Math.round(edit.column)}px`
                        )
                    }

                    results.push({ label, blocked: [...blocked] })
                    console.log(
                        `PASS ${label}: column ${Math.round(b['a-long'].column)}px, long answer ${Math.round(b['a-long'].width)}px, ` +
                            `short answer ${Math.round(b['a-short'].width)}px, short own ${Math.round(b['u-short'].width)}px`
                    )
                    await context.close()
                }
            }
        }
    } finally {
        await browser.close()
        server.close()
    }
    fs.writeFileSync(path.join(BUILD_DIR, 'results.json'), JSON.stringify(results, null, 2))
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
