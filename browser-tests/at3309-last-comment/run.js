/**
 * AT-3309 follow-up: the chat popup opened by clicking the real "Last comment" row opens at the
 * first unread message, below the "Ungelesene Nachrichten" divider.
 *
 *   node browser-tests/at3309-last-comment/run.js [--skip-build] [--shots <dir>] [--before] [--json <file>]
 *
 * Every case loads the page, waits for the Last comment card to show the chat and CLICKS IT, the
 * way the user opens the popup. Nothing mounts the popup directly. Needs `web-bundler/node_modules`
 * and Playwright with Chromium (PLAYWRIGHT_MODULE selects an external install). Every request that
 * does not go to the local harness server is aborted, so nothing reaches Firebase or any other
 * service. `--before` runs the same checks but only reports them (for a build of the old code), so
 * the failures of the old behaviour can be recorded without stopping the run.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BEFORE = process.argv.includes('--before')
const BUILD_DIR = path.join(__dirname, BEFORE ? '.build-before' : '.build')
const argValue = name => {
    const index = process.argv.indexOf(name)
    return index > 0 ? path.resolve(process.argv[index + 1]) : null
}
const SHOTS = argValue('--shots') || path.join(BUILD_DIR, 'screenshots')
const JSON_OUT = argValue('--json')
const PREFIX = BEFORE ? 'before-' : ''
// How far below the top of the thread the divider may sit (UNREAD_ANCHOR_TOP_GAP is 8).
const NEAR_TOP = 24

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3309 Last comment</title>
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

// Collects check results instead of throwing, so one run reports every failure (and `--before`
// can record them all for the old build).
const makeChecker = name => {
    const checks = []
    const check = (condition, message) => checks.push({ ok: !!condition, message: `${name}: ${message}` })
    return { checks, check }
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
        const firstVisible = scrollerBox
            ? holders.find(el => el.getBoundingClientRect().top >= scrollerBox.top - 1)
            : null
        const box = popup?.getBoundingClientRect()
        return {
            popup: box && { top: box.top, bottom: box.bottom, left: box.left, right: box.right },
            scrollTop: scroller ? scroller.scrollTop : 0,
            fromBottom: scroller ? scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop : 0,
            scrollable: !!scroller,
            dividerOffset:
                divider && scrollerBox ? Math.round(divider.getBoundingClientRect().top - scrollerBox.top) : null,
            dividerText: divider ? divider.textContent.trim() : null,
            dividerVisible:
                !!divider &&
                !!scrollerBox &&
                divider.getBoundingClientRect().top >= scrollerBox.top - 1 &&
                divider.getBoundingClientRect().bottom <= scrollerBox.bottom + 1,
            firstVisible: firstVisible ? firstVisible.textContent.trim().match(pattern)[0] : null,
            rendered: holders.length,
            readClears: window.__readClears || 0,
            listeners: window.__listeners || [],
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
    await page.waitForFunction(() => window.harnessReady)
    // The row has to show the chat before it can be clicked: header, then the loaded card.
    await page.waitForSelector('[data-testid="assistant-line-last-comment-label"]', { timeout: 15000 })
    const card = page.locator('[data-testid="last-comment-card"]')
    await card.waitFor({ timeout: 15000 })
    await page.waitForTimeout(300)
    const row = await page.evaluate(() => ({
        label: document.querySelector('[data-testid="assistant-line-last-comment-label"]')?.textContent,
        badge: document.querySelector('[data-testid="unread-comments-badge"]')?.textContent || null,
        card: document.querySelector('[data-testid="last-comment-card"]')?.textContent.slice(0, 80),
    }))
    const rowShot = path.join(SHOTS, `${PREFIX}${query.shotName || 'row'}-row.png`)
    if (query.shotName) await page.locator('[data-testid="assistant-line"]').screenshot({ path: rowShot })
    // THE click: the user's entry point.
    if (touch) await card.tap()
    else await card.click()
    const openedAt = Date.now()
    await page.waitForSelector('[data-testid="comment-popup"]', { timeout: 10000 })
    return { context, page, errors, openedAt, row }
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

// `shortTail`: the unread messages are shorter than the thread viewport, so the divider cannot reach
// the top; "as high as possible" is then the end of the thread with the divider in view.
async function unreadCase(
    browser,
    base,
    { name, viewport, touch, query, firstUnread, lateEvents = false, shortTail = false }
) {
    const { checks, check } = makeChecker(name)
    const { context, page, errors, openedAt, row } = await open(browser, base, {
        viewport,
        touch,
        query: { ...query, shotName: name },
    })
    try {
        const delay = Number(query.delay || 0)
        const samples = await sample(page, openedAt, lateEvents ? 4200 : delay + 1600)
        const settled = samples.filter(s => s.t >= delay + 400)
        const final = await measure(page)
        check(!!row.badge, `the Last comment card shows the unread badge (${row.badge})`)
        check(final.dividerText === 'Ungelesene Nachrichten', `divider shown (${final.dividerText})`)
        check(final.scrollable, `the thread is long enough to scroll`)
        const highAsPossible = s =>
            s.dividerOffset !== null &&
            s.dividerOffset >= 0 &&
            (s.dividerOffset <= NEAR_TOP || (shortTail && s.fromBottom <= 2))
        const badSamples = settled.filter(s => !highAsPossible(s))
        check(
            badSamples.length === 0,
            `divider in view and as high as possible in all ${settled.length} samples (off in ${
                badSamples.length
            }: ${badSamples
                .slice(0, 3)
                .map(s => `${s.t}ms→${s.dividerOffset}`)
                .join(', ')})`
        )
        if (!shortTail) {
            const atEnd = settled.filter(s => s.fromBottom <= 40)
            check(atEnd.length === 0, `never at the end of the thread (${atEnd.length} samples at the end)`)
        }
        if (shortTail) {
            check(final.dividerVisible, `the divider is inside the visible thread`)
        } else {
            check(
                final.firstVisible === firstUnread,
                `first message in view is ${final.firstVisible} (want ${firstUnread})`
            )
        }
        check(final.readClears >= 1, `opening marked the chat read`)
        if (lateEvents) {
            check(final.grown && final.arrived, `late content and a new message arrived`)
            check(
                settled.some(s => s.lastReadGrew),
                `the late content grew above the divider while the thread was held`
            )
        }
        check(errors.length === 0, `no page errors ${errors.join(' | ')}`)
        await shot(page, name)
        return {
            name,
            checks,
            row,
            dividerOffsets: [...new Set(settled.map(s => s.dividerOffset))],
            minFromBottom: Math.min(...settled.map(s => s.fromBottom)),
            firstVisible: final.firstVisible,
            readClears: final.readClears,
            listeners: final.listeners,
            samples: settled.length,
        }
    } finally {
        await context.close()
    }
}

async function readerScrollCase(browser, base) {
    const name = 'desktop-reader-scrolls'
    const { checks, check } = makeChecker(name)
    const { context, page, errors } = await open(browser, base, {
        viewport: { width: 1280, height: 900 },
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
        await page.waitForTimeout(2000)
        const final = await measure(page)
        check(afterWheel.scrollTop < before.scrollTop, `the reader scrolled up`)
        check(final.fromBottom > 40, `still where the reader is, not at the end (${final.fromBottom}px from bottom)`)
        check(
            final.dividerOffset !== null && final.dividerOffset >= afterWheel.dividerOffset - 2,
            `no re-alignment after the reader took over (${afterWheel.dividerOffset} → ${final.dividerOffset})`
        )
        check(errors.length === 0, `no page errors ${errors.join(' | ')}`)
        return {
            name,
            checks,
            before: before.dividerOffset,
            afterWheel: afterWheel.dividerOffset,
            final: final.dividerOffset,
        }
    } finally {
        await context.close()
    }
}

async function noUnreadCase(browser, base, { name, query }) {
    const { checks, check } = makeChecker(name)
    const { context, page, errors, openedAt, row } = await open(browser, base, {
        viewport: { width: 1280, height: 900 },
        query: { ...query, shotName: name },
    })
    try {
        const samples = await sample(page, openedAt, query.late ? 4200 : Number(query.delay || 0) + 1600)
        const final = await measure(page)
        check(!row.badge, `the Last comment card shows no unread badge`)
        check(
            samples.every(s => s.dividerOffset === null),
            `no divider without unread messages`
        )
        check(final.fromBottom <= 2, `opens on the newest message (${final.fromBottom}px from bottom)`)
        check(final.readClears === 0, `nothing to mark read`)
        check(
            final.listeners[final.listeners.length - 1] === 5,
            `the popup loads the usual five comments (${final.listeners.join(',')})`
        )
        check(errors.length === 0, `no page errors ${errors.join(' | ')}`)
        await shot(page, name)
        return { name, checks, row, fromBottom: final.fromBottom, listeners: final.listeners, samples: samples.length }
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
    const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null
    const unread = (name, options) => ({ name, run: () => unreadCase(browser, base, { name, ...options }) })
    const noUnread = (name, query) => ({ name, run: () => noUnreadCase(browser, base, { name, query }) })
    const cases = [
        unread('desktop-1-unread', {
            viewport: desktop,
            query: { unread: '1' },
            firstUnread: 'Nachricht 12',
            shortTail: true,
        }),
        unread('desktop-4-unread', { viewport: desktop, query: { unread: '4' }, firstUnread: 'Nachricht 9' }),
        unread('desktop-8-unread-all-projects-line', {
            viewport: desktop,
            query: { unread: '8', line: 'all' },
            firstUnread: 'Nachricht 5',
        }),
        unread('desktop-delayed-load-read-transition', {
            viewport: desktop,
            query: { unread: '4', delay: '1500', late: '1' },
            firstUnread: 'Nachricht 9',
            lateEvents: true,
        }),
        unread('desktop-fast-read-clear', {
            viewport: desktop,
            query: { unread: '5', readMs: '0', delay: '800' },
            firstUnread: 'Nachricht 8',
        }),
        unread('phone-delayed-load', {
            viewport: { width: 390, height: 844 },
            touch: true,
            query: { unread: '3', delay: '1500', late: '1' },
            firstUnread: 'Nachricht 10',
            lateEvents: true,
        }),
        { name: 'desktop-reader-scrolls', run: () => readerScrollCase(browser, base) },
        noUnread('desktop-no-unread', { unread: '0' }),
        noUnread('desktop-no-unread-delayed', { unread: '0', delay: '1500', late: '1', noarrive: '1' }),
    ]
    try {
        const results = []
        for (const { name, run } of cases) {
            if (only && !only.test(name)) continue
            const result = await run()
            results.push(result)
            for (const c of result.checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.message}`)
        }
        const failed = results.flatMap(r => r.checks).filter(c => !c.ok)
        if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(results, null, 2))
        console.log(
            `AT-3309 Last comment harness${BEFORE ? ' (before)' : ''}: ${
                results.flatMap(r => r.checks).length - failed.length
            } passed, ${failed.length} failed`
        )
        if (failed.length && !BEFORE) process.exitCode = 1
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
