/**
 * AT-3233: Assistant Mode answers are chat bubbles; the Thinking card keeps their width and side.
 *
 *   node browser-tests/at3233/run.js [--skip-build]
 *
 * Needs `web-bundler/node_modules` and Playwright with Chromium (PLAYWRIGHT_MODULE selects an
 * external install). Every request that does not go to the local harness server is aborted, so
 * nothing reaches Firebase or any other service. For every layout (desktop chat alone, desktop
 * chat beside a screen, phone 390px and 320px), light and dark, it checks:
 *   - answers are bubbles on the left, the user's messages bubbles on the right, in different fills;
 *   - short messages fit their content, long ones stop at the shared maximum (85%, 92% when the
 *     chat column is 520px or narrower);
 *   - the Thinking card (live run and local pending state before any text) has exactly the answer
 *     bubbles' maximum width and left edge, never the whole conversation;
 *   - nothing scrolls the chat sideways.
 * Screenshots land in `.build/screenshots/`.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const SHOTS = path.join(BUILD_DIR, 'screenshots')

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3233</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex}</style>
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
    { name: 'desktop-chat', viewport: { width: 1440, height: 1000 }, query: 'layout=chat-only' },
    { name: 'desktop-both', viewport: { width: 1440, height: 1000 }, query: 'layout=both&width=420' },
    { name: 'mobile-390', viewport: { width: 390, height: 844 }, query: 'layout=chat-only', touch: true },
    { name: 'mobile-320', viewport: { width: 320, height: 640 }, query: 'layout=chat-only', touch: true },
]
const STATES = ['thinking', 'pending', 'done']

const measure = () => {
    const log = document.querySelector('.anna-messages')
    const style = getComputedStyle(log)
    const column = log.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    const left = log.getBoundingClientRect().left + log.clientLeft + parseFloat(style.paddingLeft)
    const box = selector => {
        const node = document.querySelector(selector)
        if (!node) return null
        const rect = node.getBoundingClientRect()
        const css = getComputedStyle(node)
        return {
            left: rect.left - left,
            right: left + column - rect.right,
            width: rect.width,
            background: css.backgroundColor,
            maxWidth: css.maxWidth,
        }
    }
    const card = document.querySelector('[data-case="a-thinking"], [data-case="a-pending"]')
    const progress = card?.querySelector('[data-testid="assistant-progress"]')
    return {
        column,
        scrollRange: log.scrollWidth - log.clientWidth,
        userShort: box('[data-case="u-short"]'),
        userLong: box('[data-case="u-long"]'),
        assistantShort: box('[data-case="a-short"]'),
        assistantLong: box('[data-case="a-long"]'),
        thinking: card && box(`[data-case="${card.dataset.case}"]`),
        progress: progress && {
            left: progress.getBoundingClientRect().left - left,
            width: progress.getBoundingClientRect().width,
        },
    }
}

async function main() {
    const server = await serve()
    const origin = `http://127.0.0.1:${server.address().port}`
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const results = []
    try {
        for (const testCase of CASES) {
            for (const dark of [false, true]) {
                for (const state of STATES) {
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
                    await page.locator('[data-case="a-long"]').waitFor()
                    await page.evaluate(() => document.fonts.ready)
                    await page.waitForTimeout(400)
                    const label = `${testCase.name}${dark ? '-dark' : ''}-${state}`
                    const m = await page.evaluate(measure)
                    const max = m.column <= 520 ? 0.92 : 0.85
                    const near = (a, b, why) => assert.ok(Math.abs(a - b) <= 1.5, `${label}: ${why} (${a} vs ${b})`)

                    assert.equal(errors.length, 0, `${label}: page errors ${errors.join(' | ')}`)
                    assert.ok(m.scrollRange <= 0, `${label}: the chat scrolls sideways by ${m.scrollRange}px`)
                    // Sides and fills.
                    for (const key of ['assistantShort', 'assistantLong']) near(m[key].left, 0, `${key} starts left`)
                    for (const key of ['userShort', 'userLong']) near(m[key].right, 0, `${key} ends right`)
                    assert.notEqual(m.assistantShort.background, 'rgba(0, 0, 0, 0)', `${label}: answer has a fill`)
                    assert.notEqual(m.userShort.background, 'rgba(0, 0, 0, 0)', `${label}: user bubble has a fill`)
                    assert.notEqual(m.assistantShort.background, m.userShort.background, `${label}: senders differ`)
                    // Widths: short fit content, long stop at the shared maximum.
                    assert.ok(m.userShort.width < m.column * 0.6, `${label}: short user bubble fits content`)
                    assert.ok(m.assistantShort.width <= m.column * max + 1, `${label}: short answer within maximum`)
                    // On the narrowest phone a one-line answer already reaches the maximum and wraps.
                    if (m.column >= 320)
                        assert.ok(m.assistantShort.width < m.column * 0.8, `${label}: short answer fits content`)
                    near(m.assistantLong.width, m.column * max, 'long answer stops at the bubble maximum')
                    near(m.userLong.width, m.column * max, 'long user message stops at the bubble maximum')
                    // Thinking keeps the answer bubbles' width and side.
                    if (state !== 'done') {
                        assert.ok(m.thinking && m.progress, `${label}: Thinking card is shown`)
                        near(m.thinking.left, 0, 'Thinking starts where the answers start')
                        near(m.thinking.width, m.column * max, 'Thinking has the answer bubble width')
                        near(m.progress.width, m.thinking.width, 'the card fills that width')
                        near(m.progress.left, m.thinking.left, 'the card sits at the answer side')
                        assert.ok(m.progress.width < m.column - 1, `${label}: Thinking is not the whole chat width`)
                        assert.equal(m.thinking.background, 'rgba(0, 0, 0, 0)', `${label}: no bubble around the card`)
                    }
                    await page.locator('.anna-messages').evaluate(log => (log.scrollTop = log.scrollHeight))
                    await page.waitForTimeout(100)
                    await page.screenshot({ path: path.join(SHOTS, `${label}.png`) })
                    if (state === 'thinking') {
                        await page.locator('.anna-messages').evaluate(log => (log.scrollTop = 0))
                        await page.waitForTimeout(100)
                        await page.screenshot({ path: path.join(SHOTS, `${label}-top.png`) })
                    }
                    results.push({ label, column: Math.round(m.column), blocked: [...blocked] })
                    console.log(
                        `PASS ${label}: column ${Math.round(m.column)}px, long answer ${Math.round(m.assistantLong.width)}px, ` +
                            `short answer ${Math.round(m.assistantShort.width)}px, short user ${Math.round(m.userShort.width)}px` +
                            (m.progress ? `, Thinking ${Math.round(m.progress.width)}px` : '')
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
