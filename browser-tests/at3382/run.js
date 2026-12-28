/**
 * AT-3382: a card whose VM waits for the user says so prominently, and every name has a role.
 *
 *   node browser-tests/at3382/run.js [--skip-build] [--shots <dir>]
 *
 * Needs `web-bundler/node_modules` and Playwright with Chromium (PLAYWRIGHT_MODULE /
 * CHROMIUM_EXECUTABLE_PATH as for the other harnesses). See README.md for what it checks.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const shotsArg = process.argv.indexOf('--shots')
const SHOTS_DIR = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : BUILD_DIR
const SIZES = [
    { name: 'phone-320', width: 320, height: 1700, touch: true },
    { name: 'phone-390', width: 390, height: 1600, touch: true },
    // The reference screenshot: an unfolded phone.
    { name: 'phone-669', width: 669, height: 1400, touch: true },
    { name: 'desktop-both-420', width: 1440, height: 1500, query: '&layout=both&width=420' },
    { name: 'desktop-chat', width: 1440, height: 1300 },
]
const LANGUAGES = {
    de: ['Claude wartet auf deine Antwort', 'Jetzt antworten'],
    en: ['Claude is waiting for your answer', 'Answer now'],
    es: ['Claude espera tu respuesta', 'Responder ahora'],
}
const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3382</title>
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
            `harnessSetup=${path.join(__dirname, 'setup.js')}`,
            '--env',
            `harnessOut=${BUILD_DIR}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}
fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)
fs.mkdirSync(SHOTS_DIR, { recursive: true })
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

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

// Everything a reader of the cards sees, by card id.
const measure = () => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    const rgb = color => {
        canvas.clearRect(0, 0, 1, 1)
        canvas.fillStyle = color
        canvas.fillRect(0, 0, 1, 1)
        return [...canvas.getImageData(0, 0, 1, 1).data]
    }
    const luminance = ([r, g, b]) => {
        const [x, y, z] = [r, g, b].map(value => {
            const channel = value / 255
            return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * x + 0.7152 * y + 0.0722 * z
    }
    const contrast = (a, b) => {
        const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
        return (high + 0.05) / (low + 0.05)
    }
    const ground = node => {
        for (let at = node; at; at = at.parentElement) {
            const color = rgb(getComputedStyle(at).backgroundColor)
            if (color[3] === 255) return color
        }
        return [255, 255, 255, 255]
    }
    const log = document.querySelector('.anna-messages')
    const cards = {}
    document.querySelectorAll('[data-case]').forEach(root => {
        const text = selector => root.querySelector(selector)?.textContent ?? null
        const link = root.querySelector('a.anna-activity-card')
        const card = link.getBoundingClientRect()
        const box = root.querySelector('.anna-activity-wait')
        cards[root.dataset.case] = {
            header: text('.anna-activity-meta'),
            kind: box?.dataset.annaActivityWait || null,
            status: text('.anna-activity-wait-status'),
            detail: text('.anna-activity-wait-detail'),
            button: text('.anna-activity-wait-action'),
            preview: text('.anna-activity-preview'),
            actions: [...root.querySelectorAll('.anna-activity-action')].map(node => node.textContent),
            order: [...root.querySelector('.anna-activity-content').children].map(node => node.className),
            edge: getComputedStyle(link, '::before').backgroundColor,
            inside: [...link.querySelectorAll('*')].every(node => {
                if (node.matches('.anna-activity-meta-separator')) return true
                const rect = node.getBoundingClientRect()
                return rect.left >= card.left - 0.5 && rect.right <= card.right + 0.5
            }),
            creditWhole: [...root.querySelectorAll('.anna-activity-action-credit')].every(
                node => node.scrollWidth <= node.clientWidth + 1
            ),
            wait: box && {
                statusWhole: (node => node.scrollWidth <= node.clientWidth + 1)(
                    box.querySelector('.anna-activity-wait-status')
                ),
                statusSize: parseFloat(getComputedStyle(box.querySelector('.anna-activity-wait-status')).fontSize),
                buttonHeight: box.querySelector('.anna-activity-wait-action').getBoundingClientRect().height,
                textContrast: Math.min(
                    ...[...box.children].map(node => contrast(rgb(getComputedStyle(node).color), ground(node)))
                ),
                // A graphic's edge: 3:1 against the card or the tint inside it.
                boxOnCard: contrast(rgb(getComputedStyle(box).borderTopColor), ground(link)),
            },
        }
    })
    return { cards, sideways: log.scrollWidth > log.clientWidth, listening: window.__listening().length }
}

;(async () => {
    const server = await serve()
    const origin = `http://127.0.0.1:${server.address().port}`
    const browser = await playwright.chromium.launch({
        executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
    })
    const failures = []
    const check = (condition, message) => {
        if (!condition) failures.push(message)
    }
    const open = async (size, query) => {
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
        page.errors = []
        page.on('pageerror', error => page.errors.push(error.message))
        await page.goto(`${origin}/?${query}${size.query || ''}`)
        await page.locator('.anna-activity-notice').last().waitFor()
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(400)
        return page
    }
    try {
        for (const mode of ['light', 'dark'])
            for (const size of SIZES)
                for (const [lang, [status, button]] of Object.entries(LANGUAGES)) {
                    const tag = `${mode} ${size.name} ${lang}`
                    const page = await open(size, `mode=${mode}&lang=${lang}`)
                    if (lang === 'de') await page.screenshot({ path: path.join(SHOTS_DIR, `${size.name}-${mode}.png`) })
                    const { cards, sideways, listening } = await page.evaluate(measure)
                    check(!page.errors.length, `${tag}: errors ${page.errors.join('; ')}`)
                    check(!sideways, `${tag}: the chat scrolls sideways`)
                    for (const [id, card] of Object.entries(cards)) {
                        check(card.inside, `${tag} ${id}: something leaves the card`)
                        check(card.creditWhole, `${tag} ${id}: the name at the change is cut`)
                        check(card.header === 'Demo Product · Demo CTO', `${tag} ${id}: header "${card.header}"`)
                        check(
                            !/needs your input/.test(JSON.stringify(card)),
                            `${tag} ${id}: the stale question is shown`
                        )
                        if (!card.wait) continue
                        check(card.wait.statusWhole, `${tag} ${id}: the status is cut`)
                        check(card.wait.statusSize >= 14, `${tag} ${id}: the status is ${card.wait.statusSize}px`)
                        check(card.wait.buttonHeight >= 32, `${tag} ${id}: button ${card.wait.buttonHeight}px`)
                        check(card.wait.textContrast >= 4.5, `${tag} ${id}: text contrast ${card.wait.textContrast}`)
                        check(
                            card.order.join() ===
                                'anna-activity-meta,anna-activity-head,anna-activity-wait,anna-activity-actions',
                            `${tag} ${id}: order ${card.order}`
                        )
                    }
                    check(
                        `${Object.entries(cards)
                            .filter(([, card]) => card.kind)
                            .map(([id, card]) => `${id}:${card.kind}`)}` ===
                            'question:clarification,plan:plan_review,approval:tool_approval',
                        `${tag}: waiting cards ${JSON.stringify(Object.values(cards).map(card => card.kind))}`
                    )
                    check(cards.question.status === status, `${tag}: "${cards.question.status}"`)
                    check(cards.question.button === button, `${tag}: "${cards.question.button}"`)
                    check(cards.question.edge !== cards.plan.edge, `${tag}: a read waiting card looks unread`)
                    check(cards.question.edge === cards.done.edge, `${tag}: waiting changed the unread edge`)
                    check(
                        cards.normal.actions.every(label => !label.includes('·')),
                        `${tag}: credit on a normal card`
                    )
                    check(cards.question.actions[0].endsWith(' · Anna Demo'), `${tag}: ${cards.question.actions}`)
                    // The three that wait and the one that works; the settled run is no longer followed.
                    check(listening === 4, `${tag}: ${listening} listeners`)
                    if (lang === 'de') {
                        const { textContrast, boxOnCard } = cards.question.wait
                        console.log(
                            `${tag}: text ${textContrast.toFixed(1)}:1, border on card ${boxOnCard.toFixed(1)}:1`
                        )
                    }
                    await page.context().close()
                }

        // One card through its life: asked, opened, marked read, answered, asked again, finished.
        for (const size of [SIZES[1], SIZES[4]]) {
            const page = await open(size, 'mode=light&lang=de&cards=question')
            const now = async () => (await page.evaluate(measure)).cards.question
            const server = async (status, kind, payload, text) => {
                await page.evaluate(
                    ([status, kind, payload, text]) =>
                        window.__setComment(
                            window.__vm.commentPath('question'),
                            window.__vm.vmComment(status, kind && window.__vm.ask(kind, payload), text)
                        ),
                    [status, kind, payload, text]
                )
                await page.waitForTimeout(100)
            }
            const button = page.locator('.anna-activity-wait-action')
            await (size.touch ? button.tap() : button.click())
            await page.locator('a.anna-activity-card').focus()
            await page.keyboard.press('Enter')
            const opened = await page.evaluate(() => JSON.stringify(window.__opened))
            const target = { projectId: 'product', objectType: 'tasks', objectId: 'question' }
            check(opened === JSON.stringify([target, target]), `${size.name}: opened ${opened}`)
            const name = await page.locator('a.anna-activity-card').ariaSnapshot()
            check(
                name.includes('Claude wartet auf deine Antwort') && name.includes('Jetzt antworten'),
                `${size.name}: accessible name ${name}`
            )

            const unread = (await now()).edge
            await page.locator('button[data-anna-mark-read]').click()
            await page.waitForTimeout(100)
            let card = await now()
            check(card.edge !== unread && card.kind === 'clarification', `${size.name}: read but no longer waiting`)
            await server('running')
            card = await now()
            check(!card.kind && card.preview === 'Arbeitet weiter an der Aufgabe.', `${size.name}: ${card.preview}`)
            await server('awaiting_user', 'tool_approval', { toolName: 'Bash', reason: 'Push' })
            check((await now()).kind === 'tool_approval', `${size.name}: the next request is not shown`)
            await server('completed', null, null, 'Fertig.')
            card = await now()
            check(!card.kind && card.preview === 'Fertig.', `${size.name}: result ${card.preview}`)
            check((await page.evaluate(measure)).listening === 0, `${size.name}: still listening after the result`)
            check(!page.errors.length, `${size.name}: errors ${page.errors.join('; ')}`)
            await page.context().close()
        }
    } finally {
        await browser.close()
        server.close()
    }
    if (failures.length) {
        console.error(`FAILED:\n- ${failures.join('\n- ')}`)
        process.exit(1)
    }
    console.log('AT-3382 waiting card checks passed')
})()
