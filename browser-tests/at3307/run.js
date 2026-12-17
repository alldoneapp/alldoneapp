/**
 * AT-3307: the fullscreen chat no longer shows the "active assistant" bar (close, assistant avatar
 * and name, Gold) above the messages.
 *
 *   node browser-tests/at3307/run.js [--skip-build] [--no-assert] [--out <dir>]
 *
 * Needs `web-bundler/node_modules` and Playwright with Chromium (PLAYWRIGHT_MODULE selects an
 * external install). Every request that does not go to the local harness server is aborted, so
 * nothing reaches Firebase or any other service. For the topic chat and the task chat, desktop,
 * tablet and mobile, light and dark, it checks in fullscreen:
 *   - the header holds no assistant name, avatar bar or Gold amount, only the title row;
 *   - nothing renders under the title line inside the header, and the header keeps at most its
 *     normal padding below the title (no empty wrapper, no reserved height);
 *   - every synthetic message renders, attributed to its author, including the ordinary message
 *     that talks about "the active assistant";
 *   - the chrome that fullscreen takes away (tag row + tab bar) stays below the gap between the
 *     enter and exit scroll thresholds (`chatScrollFullscreen.js`), so expanding cannot
 *     immediately satisfy the exit condition and make the layout flip back.
 * `--no-assert` only records (used to capture the old layout from a master build for review).
 * Screenshots land in `<out>/screenshots/`, measurements in `<out>/results.json`.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const outArg = process.argv.indexOf('--out')
const BUILD_DIR = outArg > -1 ? path.resolve(process.argv[outArg + 1]) : path.join(__dirname, '.build')
const SHOTS = path.join(BUILD_DIR, 'screenshots')
const ASSERT = !process.argv.includes('--no-assert')

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3307</title>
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
            '--env',
            `harnessSetup=${path.join(ROOT, 'browser-tests', 'at3236', 'setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)

const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
// The scroll thresholds of chatScrollFullscreen.js (an ES module), read from the source so this
// check follows them.
const thresholdSource = fs.readFileSync(path.join(ROOT, 'components/ChatsView/Utils/chatScrollFullscreen.js'), 'utf8')
const threshold = name => {
    const match = thresholdSource.match(new RegExp(`export const ${name} = (\\d+)`))
    assert.ok(match, `${name} not found in chatScrollFullscreen.js`)
    return Number(match[1])
}
const SCREENS = {
    desktop: {
        viewport: { width: 1100, height: 720 },
        enter: threshold('CHAT_FULLSCREEN_TOLERANCE_DESKTOP'),
        exit: threshold('CHAT_NORMAL_TOLERANCE_DESKTOP'),
    },
    tablet: {
        viewport: { width: 820, height: 900 },
        enter: threshold('CHAT_FULLSCREEN_TOLERANCE_TABLET'),
        exit: threshold('CHAT_NORMAL_TOLERANCE_TABLET'),
    },
    mobile: {
        viewport: { width: 390, height: 760 },
        enter: threshold('CHAT_FULLSCREEN_TOLERANCE_MOBILE'),
        exit: threshold('CHAT_NORMAL_TOLERANCE_MOBILE'),
    },
}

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

const MESSAGE_IDS = ['u-1', 'a-1', 'similar', 'a-2']
const SIMILAR_TEXT = 'Wer ist hier der active assistant?'

const TITLE = 'Demo-App: Release planen'

const measure = title => {
    const box = el => el && el.getBoundingClientRect()
    const visible = el => {
        const r = el.getBoundingClientRect()
        const s = getComputedStyle(el)
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'
    }
    const header = document.querySelector('[data-case="header"]')
    const headerBox = box(header)
    // The innermost element showing the title: the title line the header must shrink to.
    const titleEl = Array.from(header.querySelectorAll('*'))
        .filter(el => visible(el) && el.innerText && el.innerText.replace(/\s+/g, ' ').trim() === title)
        .pop()
    const titleBottom = titleEl ? box(titleEl).bottom : headerBox.top
    // Anything drawn under the title line inside the header: the old assistant bar, an empty
    // wrapper with padding, a tag row …
    const belowTitle = Array.from(header.querySelectorAll('*')).filter(
        el => visible(el) && box(el).top >= titleBottom + 2 && el.children.length === 0
    )
    const messages = Array.from(document.querySelectorAll('[data-case^="message-"]')).map(el => ({
        id: el.dataset.case.replace('message-', ''),
        visible: visible(el),
        height: Math.round(el.getBoundingClientRect().height),
        text: el.innerText,
    }))
    const firstMessage = document.querySelector('[data-case^="message-"]')
    return {
        headerText: header.innerText,
        headerHeight: Math.round(headerBox.height),
        spaceBelowTitle: Math.round(headerBox.bottom - titleBottom),
        elementsBelowTitle: belowTitle.length,
        gapHeaderToFirstMessage: Math.round(box(firstMessage).top - headerBox.bottom),
        firstMessageTop: Math.round(box(firstMessage).top),
        messages,
    }
}

;(async () => {
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}/`
    const browser = await chromium.launch()
    const results = []
    const errors = []
    try {
        for (const viewName of ['chat', 'task']) {
            for (const screen of Object.keys(SCREENS)) {
                for (const dark of [false, true]) {
                    const { viewport, enter, exit } = SCREENS[screen]
                    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
                    await context.route('**/*', route =>
                        route.request().url().startsWith(base) ? route.continue() : route.abort()
                    )
                    const page = await context.newPage()
                    page.on('pageerror', error => errors.push(`${viewName}: ${error.message}`))
                    const open = async query => {
                        await page.goto(`${base}?view=${viewName}&screen=${screen}${dark ? '&dark=1' : ''}${query}`)
                        await page.waitForFunction(() => window.harnessReady)
                        await page.waitForSelector('[data-case="message-a-2"]')
                        await page.evaluate(() => document.fonts.ready)
                        await page.waitForTimeout(400)
                        return page.evaluate(measure, TITLE)
                    }
                    const name = `${viewName}-${screen}-${dark ? 'dark' : 'light'}`
                    const normal = await open('&nav=1')
                    await page.screenshot({ path: path.join(SHOTS, `${name}-normal.png`) })
                    const full = await open('&fs=1')
                    await page.screenshot({ path: path.join(SHOTS, `${name}-fullscreen.png`) })

                    // Chrome the scroll switch takes away when it expands: everything above the first
                    // message in the normal layout minus what is left of it in fullscreen.
                    const droppedChrome = normal.firstMessageTop - full.firstMessageTop
                    const result = { name, normal, full, droppedChrome, thresholdGap: enter - exit }
                    results.push(result)

                    if (ASSERT) {
                        assert.ok(!full.headerText.includes('Demo CTO'), `${name}: assistant name in the header`)
                        assert.ok(!/12[.,]?345/.test(full.headerText), `${name}: Gold amount in the header`)
                        assert.equal(full.elementsBelowTitle, 0, `${name}: something renders under the title`)
                        assert.ok(
                            full.spaceBelowTitle <= 24,
                            `${name}: header reserves ${full.spaceBelowTitle}px under the title`
                        )
                        for (const state of [normal, full]) {
                            assert.deepEqual(
                                state.messages.map(m => m.id),
                                MESSAGE_IDS,
                                `${name}: a message is missing`
                            )
                            assert.ok(
                                state.messages.every(m => m.visible && m.height > 20),
                                `${name}: blank message`
                            )
                            const similar = state.messages.find(m => m.id === 'similar')
                            assert.ok(similar.text.includes(SIMILAR_TEXT), `${name}: ordinary message hidden`)
                            const answers = state.messages.filter(m => m.id.startsWith('a-'))
                            assert.ok(
                                answers.every(m => m.text.includes('Demo CTO')),
                                `${name}: attribution lost`
                            )
                        }
                        assert.ok(
                            droppedChrome < result.thresholdGap,
                            `${name}: fullscreen drops ${droppedChrome}px, more than the ${result.thresholdGap}px threshold gap`
                        )
                    }
                    await context.close()
                }
            }
        }
        if (ASSERT) assert.deepEqual(errors, [], 'page errors')
    } finally {
        fs.writeFileSync(path.join(BUILD_DIR, 'results.json'), JSON.stringify({ results, errors }, null, 2))
        await browser.close()
        server.close()
    }
    for (const r of results) {
        console.log(
            `${r.name}: fullscreen header ${r.full.headerHeight}px, ${r.full.spaceBelowTitle}px under the title, ` +
                `normal→fullscreen drops ${r.droppedChrome}px (threshold gap ${r.thresholdGap}px)`
        )
    }
    console.log(ASSERT ? 'AT-3307 OK' : 'AT-3307 recorded (no assertions)')
})().catch(error => {
    console.error(error)
    process.exit(1)
})
