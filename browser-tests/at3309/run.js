/**
 * AT-3309: a chat popup opened with unread messages opens at the first of them.
 *
 *   node browser-tests/at3309/run.js [--skip-build] [--shots <dir>] [--before]
 *
 * Needs `web-bundler/node_modules` and Playwright with Chromium (PLAYWRIGHT_MODULE selects an
 * external install). Every request that does not go to the local harness server is aborted, so
 * nothing reaches Firebase or any other service. `--before` only takes the screenshots (for a build
 * of the old behaviour), without assertions.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BEFORE = process.argv.includes('--before')
const BUILD_DIR = path.join(__dirname, BEFORE ? '.build-before' : '.build')
const shotsArg = process.argv.indexOf('--shots')
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(BUILD_DIR, 'screenshots')
const PREFIX = BEFORE ? 'before-' : ''
// How far below the top of the thread the divider may sit (UNREAD_ANCHOR_TOP_GAP is 8).
const NEAR_TOP = 24

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3309</title>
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

const check = (condition, message) => {
    if (!BEFORE) assert.ok(condition, message)
}

// Where the thread is scrolled, where the divider sits in it and which message is the first one
// fully below the top edge.
const measure = page =>
    page.evaluate(() => {
        const popup = document.querySelector('[data-testid="comment-popup"]')
        const thread = document.getElementById('comment-popup-thread')
        const scroller = thread && [...thread.querySelectorAll('*')].find(el => el.scrollHeight > el.clientHeight + 1)
        const scrollerBox = (scroller || thread)?.getBoundingClientRect()
        const divider = document.querySelector('[data-testid="unread-messages-divider"]')
        const elements = popup ? [...popup.querySelectorAll('*')] : []
        const pattern = /^Nachricht (\d+)/
        const holders = elements.filter(
            el => pattern.test(el.textContent.trim()) && ![...el.children].some(c => pattern.test(c.textContent.trim()))
        )
        const firstVisible = holders.find(el => el.getBoundingClientRect().top >= scrollerBox.top - 1)
        const box = popup?.getBoundingClientRect()
        return {
            popup: box && { top: box.top, bottom: box.bottom, left: box.left, right: box.right },
            scrollTop: scroller ? scroller.scrollTop : 0,
            fromBottom: scroller ? scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop : 0,
            scrollable: !!scroller,
            dividerOffset: divider ? Math.round(divider.getBoundingClientRect().top - scrollerBox.top) : null,
            dividerText: divider ? divider.textContent.trim() : null,
            firstVisible: firstVisible ? firstVisible.textContent.trim().match(pattern)[0] : null,
            readClears: window.__readClears || 0,
            commentsLimit: window.__commentsLimit,
            grown: !!window.__grown,
            lastReadGrew: holders.some(el => /Inhalt wächst nachträglich/.test(el.textContent)),
            arrived: !!window.__arrived,
        }
    })

const open = async (browser, base, { viewport, touch = false, query }) => {
    const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, locale: 'de-DE' })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route =>
        route.request().url().startsWith(base) ? route.continue() : route.abort('blockedbyclient')
    )
    await page.goto(`${base}/?${new URLSearchParams({ mode: 'dark', ...query })}`)
    await page.waitForFunction(() => window.harnessReady && document.querySelector('[data-testid="open-popup"]'))
    await page.click('[data-testid="open-popup"]')
    const openedAt = Date.now()
    await page.waitForSelector('[data-testid="comment-popup"]', { timeout: 10000 })
    return { context, page, errors, openedAt }
}

const shot = async (page, name) => {
    const box = await measure(page)
    const file = path.join(SHOTS, `${PREFIX}${name}.png`)
    if (!box.popup) return page.screenshot({ path: file })
    const vp = page.viewportSize()
    const margin = 16
    const x = Math.max(0, box.popup.left - margin)
    const y = Math.max(0, box.popup.top - margin)
    await page.screenshot({
        path: file,
        clip: {
            x,
            y,
            width: Math.min(vp.width - x, box.popup.right - box.popup.left + 2 * margin),
            height: Math.min(vp.height - y, box.popup.bottom - box.popup.top + 2 * margin),
        },
    })
}

// Samples the position until `until` ms after opening.
const sample = async (page, openedAt, until, every = 150) => {
    const samples = []
    while (Date.now() - openedAt < until) {
        samples.push({ t: Date.now() - openedAt, ...(await measure(page)) })
        await page.waitForTimeout(every)
    }
    return samples
}

async function unreadCase(browser, base, { name, viewport, touch, query, firstUnread, lateEvents = false }) {
    const { context, page, errors, openedAt } = await open(browser, base, { viewport, touch, query })
    try {
        const delay = Number(query.delay || 0)
        const samples = await sample(page, openedAt, lateEvents ? 4200 : delay + 1600)
        const settled = samples.filter(s => s.t >= delay + 400)
        const final = await measure(page)
        check(final.dividerText === 'Ungelesene Nachrichten', `${name}: divider shown (${final.dividerText})`)
        check(final.scrollable, `${name}: the thread is long enough to scroll`)
        for (const s of settled) {
            check(
                s.dividerOffset !== null && s.dividerOffset >= 0 && s.dividerOffset <= NEAR_TOP,
                `${name}: divider near the top at ${s.t}ms (${s.dividerOffset}px)`
            )
            check(s.fromBottom > 40, `${name}: not at the end at ${s.t}ms (${s.fromBottom}px from bottom)`)
        }
        check(final.firstVisible === firstUnread, `${name}: first message in view is ${final.firstVisible}`)
        check(final.readClears >= 1, `${name}: opening marked the chat read`)
        if (lateEvents) {
            check(final.grown && final.arrived, `${name}: late content and a new message arrived`)
            // Checked over the samples: the arriving message later pushes it out of the popup's window.
            check(
                settled.some(s => s.lastReadGrew),
                `${name}: the late content grew above the divider while the thread was held`
            )
            check(final.readClears >= 2, `${name}: the new message was read too (${final.readClears})`)
        }
        check(errors.length === 0, `${name}: no page errors ${errors.join(' | ')}`)
        await shot(page, name)
        return {
            name,
            dividerOffsets: [...new Set(settled.map(s => s.dividerOffset))],
            minFromBottom: Math.min(...settled.map(s => s.fromBottom)),
            firstVisible: final.firstVisible,
            readClears: final.readClears,
            commentsLimit: final.commentsLimit,
            samples: settled.length,
        }
    } finally {
        await context.close()
    }
}

async function readerScrollCase(browser, base) {
    const name = 'desktop-reader-scrolls'
    const { context, page, errors } = await open(browser, base, {
        viewport: { width: 1280, height: 900 },
        // No new message here: in the popup it would push the oldest loaded comment out of its
        // window (the popup's own limit), which moves the content for reasons unrelated to AT-3309.
        query: { unread: '4', late: '1', noarrive: '1' },
    })
    try {
        await page.waitForTimeout(1200)
        const before = await measure(page)
        const thread = await page.locator('#comment-popup-thread').boundingBox()
        await page.mouse.move(thread.x + thread.width / 2, thread.y + thread.height / 2)
        await page.mouse.wheel(0, -120)
        await page.waitForTimeout(400)
        const afterWheel = await measure(page)
        // The late event: the read message above the divider grows.
        await page.waitForTimeout(2000)
        const final = await measure(page)
        check(afterWheel.scrollTop < before.scrollTop, `${name}: the reader scrolled up`)
        check(
            final.fromBottom > 40,
            `${name}: still where the reader is, not at the end (${final.fromBottom}px from bottom)`
        )
        // The content above grew, so the divider may move down with it - but it is no longer pulled
        // back to the top: the position is the reader's now.
        check(
            final.dividerOffset >= afterWheel.dividerOffset - 2,
            `${name}: no re-alignment after the reader took over (${afterWheel.dividerOffset} → ${final.dividerOffset})`
        )
        check(errors.length === 0, `${name}: no page errors ${errors.join(' | ')}`)
        await shot(page, name)
        return { name, before: before.dividerOffset, afterWheel: afterWheel.dividerOffset, final: final.dividerOffset }
    } finally {
        await context.close()
    }
}

async function noUnreadCase(browser, base, { name, query }) {
    const { context, page, errors, openedAt } = await open(browser, base, {
        viewport: { width: 1280, height: 900 },
        query,
    })
    try {
        const samples = await sample(page, openedAt, query.late ? 4200 : 1600)
        const final = await measure(page)
        check(final.dividerOffset === null, `${name}: no divider without unread messages`)
        check(final.fromBottom <= 2, `${name}: opens on the newest message (${final.fromBottom}px from bottom)`)
        check(final.commentsLimit === 5, `${name}: loads the usual five comments (${final.commentsLimit})`)
        check(errors.length === 0, `${name}: no page errors ${errors.join(' | ')}`)
        await shot(page, name)
        return { name, fromBottom: final.fromBottom, samples: samples.length }
    } finally {
        await context.close()
    }
}

;(async () => {
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}`
    const browser = await chromium.launch(
        process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}
    )
    const desktop = { width: 1280, height: 900 }
    try {
        const results = []
        results.push(
            await unreadCase(browser, base, {
                name: 'desktop-4-unread',
                viewport: desktop,
                query: { unread: '4' },
                firstUnread: 'Nachricht 9',
            })
        )
        results.push(
            await unreadCase(browser, base, {
                name: 'desktop-8-unread',
                viewport: desktop,
                query: { unread: '8' },
                firstUnread: 'Nachricht 5',
            })
        )
        results.push(
            await unreadCase(browser, base, {
                name: 'desktop-delayed-load-read-transition',
                viewport: desktop,
                query: { unread: '4', delay: '1500', late: '1' },
                firstUnread: 'Nachricht 9',
                lateEvents: true,
            })
        )
        results.push(
            await unreadCase(browser, base, {
                name: 'phone-delayed-load',
                viewport: { width: 390, height: 844 },
                touch: true,
                query: { unread: '3', delay: '1500', late: '1' },
                firstUnread: 'Nachricht 10',
                lateEvents: true,
            })
        )
        if (!BEFORE) results.push(await readerScrollCase(browser, base))
        results.push(await noUnreadCase(browser, base, { name: 'desktop-no-unread', query: { unread: '0' } }))
        results.push(
            await noUnreadCase(browser, base, {
                name: 'desktop-no-unread-delayed',
                query: { unread: '0', delay: '1500', late: '1' },
            })
        )
        console.log(JSON.stringify(results, null, 2))
        console.log(BEFORE ? 'AT-3309 harness: before screenshots taken' : 'AT-3309 harness: all checks passed')
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
