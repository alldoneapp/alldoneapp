/**
 * AT-3376: activity cards in Anna's chat are as wide as her answer bubbles, on the same side.
 *
 *   node browser-tests/at3376/run.js [--skip-build] [--webkit] [--shots <dir>]
 *
 * Needs `web-bundler/node_modules`, the `replacement_node_modules` overlay and Playwright with
 * Chromium (PLAYWRIGHT_MODULE / CHROMIUM_EXECUTABLE_PATH as for the other harnesses). Every request
 * that leaves localhost is blocked. The cards are measured against a long answer rendered beside
 * them, never against a percentage, so the check follows `--anna-bubble-max` if that changes.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const shotsArg = process.argv.indexOf('--shots')
const SHOTS_DIR = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : BUILD_DIR
const MODES = ['dark', 'light']
const CASES = [
    { name: 'phone-320', width: 320, height: 1500, touch: true, query: 'layout=chat-only' },
    { name: 'phone-390', width: 390, height: 1400, touch: true, query: 'layout=chat-only' },
    // The reference screenshot: an unfolded phone, 669px wide.
    { name: 'phone-669', width: 669, height: 1200, touch: true, query: 'layout=chat-only' },
    { name: 'desktop-both-420', width: 1440, height: 1400, query: 'layout=both&width=420' },
    { name: 'desktop-both-720', width: 1440, height: 1200, query: 'layout=both&width=720' },
    { name: 'desktop-chat', width: 1440, height: 1300, query: 'layout=chat-only' },
]
const CARDS = ['workflow', 'reply', 'short', 'long-unread', 'short-unread', 'all-lines']

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3376</title>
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
fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)
fs.mkdirSync(SHOTS_DIR, { recursive: true })

const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
// `--webkit`: Safari's engine, as on the iPhone the report came from.
const WEBKIT = process.argv.includes('--webkit')

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.ttf': 'font/ttf' }
const serve = () =>
    new Promise(resolve => {
        const server = http.createServer((req, res) => {
            const url = req.url.split('?')[0]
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

const measure = () => {
    const log = document.querySelector('.anna-messages')
    const style = getComputedStyle(log)
    const box = node => {
        const { left, right, width, top, bottom } = node.getBoundingClientRect()
        return { left, right, width, top, bottom }
    }
    return {
        column: log.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        sideways: log.scrollWidth > log.clientWidth,
        answer: box(document.querySelector('[data-case="a-long"]')),
        shortAnswer: box(document.querySelector('[data-case="a-short"]')),
        cards: [...log.querySelectorAll('.anna-activity-notice')].map(node => {
            const link = node.querySelector('a.anna-activity-card')
            const title = node.querySelector('.anna-activity-title')
            const preview = node.querySelector('.anna-activity-preview')
            const button = node.querySelector('button[data-anna-mark-read]')
            const card = box(node)
            const badge = node.querySelector('.anna-activity-type')
            const time = node.querySelector('time')
            const [first, ...below] = [...node.querySelector('.anna-activity-content').children].map(box)
            const badgeBox = box(badge)
            return {
                ...card,
                // AT-3379: the first line sits beside the type badge, every other line under it.
                badge: badgeBox,
                badgeHit: badge.contains(
                    document.elementFromPoint(
                        (badgeBox.left + badgeBox.right) / 2,
                        (badgeBox.top + badgeBox.bottom) / 2
                    )
                ),
                first,
                below,
                timeWhole:
                    time.scrollWidth <= time.clientWidth + 1 &&
                    box(time).right <= card.right &&
                    time.getBoundingClientRect().height < 20,
                link: box(link),
                titleCut: title.scrollWidth > title.clientWidth,
                previewLines: preview
                    ? Math.round(
                          preview.getBoundingClientRect().height / parseFloat(getComputedStyle(preview).lineHeight)
                      )
                    : 0,
                inside: [...link.querySelectorAll('*'), ...(button ? [button] : [])].every(child => {
                    // The heard-only separators are clipped to 1px and take no room.
                    if (child.matches('.anna-activity-meta-separator')) return true
                    const rect = box(child)
                    return rect.left >= card.left - 0.5 && rect.right <= card.right + 0.5
                }),
                buttonOverTime:
                    !!button &&
                    box(button).left < box(node.querySelector('time')).right &&
                    box(button).bottom > box(node.querySelector('time')).top,
            }
        }),
    }
}

;(async () => {
    const server = await serve()
    const origin = `http://127.0.0.1:${server.address().port}`
    const browser = WEBKIT
        ? await playwright.webkit.launch()
        : await playwright.chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined })
    const failures = []
    const check = (condition, message) => {
        if (!condition) failures.push(message)
    }
    try {
        for (const mode of MODES)
            for (const size of CASES) {
                const tag = `${mode} ${size.name}`
                const context = await browser.newContext({
                    viewport: { width: size.width, height: size.height },
                    hasTouch: !!size.touch,
                    isMobile: !!size.touch,
                    deviceScaleFactor: 2,
                    reducedMotion: 'reduce',
                })
                const page = await context.newPage()
                await page.route('**/*', route =>
                    /^(data|blob):/.test(route.request().url()) || route.request().url().startsWith(origin)
                        ? route.continue()
                        : route.abort()
                )
                const errors = []
                page.on('pageerror', error => errors.push(error.message))
                await page.goto(`${origin}/?${size.query}&mode=${mode}`)
                await page.locator('.anna-activity-notice').last().waitFor()
                await page.evaluate(() => document.fonts.ready)
                await page.waitForTimeout(400)
                await page.locator('.anna-messages').evaluate(log => (log.scrollTop = 0))
                await page.screenshot({ path: path.join(SHOTS_DIR, `${size.name}-${mode}.png`) })

                const result = await page.evaluate(measure)
                const { answer, shortAnswer, column } = result
                check(!errors.length, `${tag}: errors: ${errors.join('; ')}`)
                check(!result.sideways, `${tag}: the chat scrolls sideways`)
                check(answer.width < column - 1, `${tag}: the long answer spans the column`)
                check(result.cards.length === CARDS.length, `${tag}: ${result.cards.length} cards`)
                const card = Object.fromEntries(result.cards.map((entry, index) => [CARDS[index], entry]))
                for (const name of CARDS) {
                    const at = `${tag} "${name}"`
                    const { left, width, link, inside, buttonOverTime } = card[name]
                    check(Math.abs(left - answer.left) <= 0.5, `${at}: starts at ${left}, answers at ${answer.left}`)
                    check(width <= answer.width + 0.5, `${at}: ${width}px, answers at most ${answer.width}px`)
                    check(
                        Math.abs(link.left - left) <= 0.5 && Math.abs(link.width - width) <= 0.5,
                        `${at}: the link does not fill the card`
                    )
                    check(inside, `${at}: something leaves the card`)
                    check(!buttonOverTime, `${at}: the read button covers the time`)
                    const { badge, badgeHit, first, below, timeWhole } = card[name]
                    check(timeWhole, `${at}: the time wraps or is cut`)
                    check(
                        Math.abs(badge.left - left - 15) <= 0.5 && Math.abs(first.left - badge.right - 10) <= 0.5,
                        `${at}: badge at ${badge.left - left}, first line at ${first.left - left}`
                    )
                    check(badgeHit, `${at}: the type badge is covered`)
                    check(
                        below.length > 0 &&
                            below.every(
                                line => Math.abs(line.left - badge.left) <= 0.5 && line.top >= badge.bottom - 0.5
                            ),
                        `${at}: lines below the badge start at ${below.map(line => line.left - left)}`
                    )
                }
                // Enough text: exactly the width of a long answer. Little text: it fits, like a short answer.
                for (const name of ['reply', 'long-unread', 'all-lines'])
                    check(
                        Math.abs(card[name].width - answer.width) <= 0.5,
                        `${tag} "${name}": ${card[name].width}px instead of ${answer.width}px`
                    )
                for (const name of ['short', 'short-unread'])
                    check(
                        card[name].width < answer.width - 1 && !card[name].titleCut,
                        `${tag} "${name}": does not fit its content (${card[name].width}px)`
                    )
                check(shortAnswer.width < answer.width - 1, `${tag}: short answer does not fit its content`)
                check(card['long-unread'].titleCut, `${tag}: the endless title is not shortened`)
                check(card['long-unread'].previewLines === 2, `${tag}: preview not clamped to 2 lines`)

                // The whole card is still the target and opens its object; the freed room beside it is not.
                const press = (x, y) => (size.touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
                const activity = page.locator('.anna-activity-notice')
                await activity.nth(1).scrollIntoViewIfNeeded()
                const reply = await activity.nth(1).boundingBox()
                const middle = reply.y + reply.height / 2
                await press(reply.x + 6, middle)
                await press(reply.x + reply.width - 6, middle)
                // Hit-tested, not tapped: Chromium moves a tap this close to a link onto the link.
                const beside = await page.evaluate(
                    ([x, y]) => !!document.elementFromPoint(x, y).closest('a'),
                    [reply.x + reply.width + 2, middle]
                )
                check(!beside, `${tag}: the reply card's link reaches past the card`)
                let done = await page.evaluate(() => ({ opened: window.__opened || [], marked: window.__markedRead }))
                check(
                    `${done.opened}` === Array(2).fill('/projects/product/tasks/reply/chat').join() && !done.marked,
                    `${tag}: presses on the reply card: ${JSON.stringify(done)}`
                )
                // "Mark as read" marks its card and opens nothing.
                await activity.nth(3).locator('button[data-anna-mark-read]').click()
                await activity.nth(4).locator('button[data-anna-mark-read]').click()
                done = await page.evaluate(() => ({ opened: window.__opened.length, marked: window.__markedRead }))
                check(
                    done.opened === 2 && `${done.marked}` === 'long-unread,short-unread',
                    `${tag}: after marking read ${JSON.stringify(done)}`
                )
                console.log(
                    `${tag}: column ${Math.round(column)}px, long answer ${Math.round(answer.width)}px, cards ` +
                        CARDS.map(name => `${name} ${Math.round(card[name].width)}`).join(', ')
                )
                await context.close()
            }
    } finally {
        await browser.close()
        server.close()
    }
    if (failures.length) {
        console.error(`FAILED:\n- ${failures.join('\n- ')}`)
        process.exit(1)
    }
    console.log('AT-3376 activity card width checks passed')
})()
