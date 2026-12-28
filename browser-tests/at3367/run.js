/**
 * AT-3367: activity cards show the project in its colour and the assistant with its avatar.
 *
 *   node browser-tests/at3367/run.js [--skip-build] [--shots <dir>]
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
// 300-560px desktop sidebars, 320/390px phones (the chat is the whole screen).
const SIZES = [{ width: 300 }, { width: 380 }, { width: 560 }, { width: 320, phone: true }, { width: 390, phone: true }]
const MODES = ['light', 'dark']
const MIN_TEXT_CONTRAST = 4.5

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3367</title>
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

const requirePlaywright = () => {
    if (process.env.PLAYWRIGHT_MODULE) return require(process.env.PLAYWRIGHT_MODULE)
    try {
        return require('playwright')
    } catch (_) {
        return require('/home/user/pw/node_modules/playwright')
    }
}

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.ttf': 'font/ttf' }
const serve = () =>
    new Promise(resolve => {
        const server = http.createServer((req, res) => {
            const url = req.url.split('?')[0]
            // The generic avatar of an assistant without a photo is one of the app's own icons.
            const root = url.startsWith('/icons/') ? path.join(ROOT, 'web') : BUILD_DIR
            const file = path.join(root, url === '/' ? 'index.html' : url)
            if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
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
    const pane = log.getBoundingClientRect()
    const luminance = color => {
        const [r, g, b] = color
            .match(/[\d.]+/g)
            .slice(0, 3)
            .map(value => value / 255)
            .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a, b) => {
        const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
        return (high + 0.05) / (low + 0.05)
    }
    const within = (inner, outer) =>
        inner.left >= outer.left - 0.5 &&
        inner.right <= outer.right + 0.5 &&
        inner.top >= outer.top - 0.5 &&
        inner.bottom <= outer.bottom + 0.5
    const cards = Array.from(log.querySelectorAll('[data-case]')).map(wrapper => {
        const card = wrapper.querySelector('a.anna-activity-card')
        const rect = card.getBoundingClientRect()
        const background = getComputedStyle(card).backgroundColor
        const chip = card.querySelector('.anna-activity-project')
        const title = card.querySelector('.anna-activity-title').getBoundingClientRect()
        const badge = card.querySelector('.anna-activity-type').getBoundingClientRect()
        const button = wrapper.querySelector('button[data-anna-mark-read]')?.getBoundingClientRect()
        const items = Array.from(card.querySelectorAll('.anna-activity-project, .anna-activity-actor'))
        const first = items.length ? items[0].getBoundingClientRect() : title
        const names = Array.from(card.querySelectorAll('.anna-activity-meta-name'))
        const chipStyle = chip && getComputedStyle(chip)
        return {
            case: wrapper.dataset.case,
            inPane: rect.left >= pane.left - 0.5 && rect.right <= pane.right + 0.5,
            meta: card.querySelector('.anna-activity-meta')?.textContent || null,
            itemsInside: items.every(item => within(item.getBoundingClientRect(), rect)),
            aboveTitle: items.every(item => item.getBoundingClientRect().bottom <= title.top + 0.5),
            clearOfButton:
                !button ||
                items.every(item => {
                    const r = item.getBoundingClientRect()
                    return r.right <= button.left + 0.5 || r.top >= button.bottom || r.bottom <= button.top
                }),
            // AT-3375: centred on the first line, the names' first row or else the title.
            badgeOnFirstLine: Math.abs((badge.top + badge.bottom) / 2 - (first.top + first.bottom) / 2) <= 1.5,
            badgeSize: [Math.round(badge.width), Math.round(badge.height)],
            wholeNames: names.every(name => name.scrollWidth <= name.clientWidth + 1),
            nameContrast: names.map(name =>
                contrast(getComputedStyle(name).color, chip.contains(name) ? chipStyle.backgroundColor : background)
            ),
            borderContrast: chip ? contrast(chipStyle.borderTopColor, background) : null,
            dot: chip && getComputedStyle(chip.querySelector('.anna-project-dot')).backgroundColor,
            chipBackground: chip && chipStyle.backgroundColor,
            avatars: Array.from(card.querySelectorAll('.anna-activity-avatar')).map(avatar => {
                const r = avatar.getBoundingClientRect()
                return {
                    size: [Math.round(r.width), Math.round(r.height)],
                    generic: !!avatar.querySelector('svg'),
                    picture: !!avatar.querySelector('img'),
                }
            }),
        }
    })
    return { cards, sideways: log.scrollWidth > log.clientWidth }
}

const METAS = {
    reference: 'Alldone Product · Alldone CTO',
    'reference-unread': 'Alldone Product · Alldone CTO',
    'other-project': 'Alldone Business · Finanz-Assistentin',
    'no-avatar': 'Alldone Business · Neuer Assistent',
    'no-photo': 'Alldone Product · Ohne Foto',
    'no-color': 'Ohne Farbe · Alldone CTO',
    'unknown-project': 'Verlassenes Projekt · Alldone CTO',
    person: 'Alldone Business · Daniela',
    'before-at3367': 'Alldone Product · Alldone CTO',
    // AT-3382: the author of the message; Daniela is named at the change she made.
    'two-actors': 'Alldone Product · Alldone CTO',
    'broken-avatar': 'Alldone Product · Bild fehlt',
    own: null,
}
// 'picture' or 'generic' per avatar.
const AVATARS = {
    reference: ['picture'],
    'reference-unread': ['picture'],
    'other-project': ['picture'],
    'no-avatar': ['generic'],
    'no-photo': ['picture'],
    'no-color': ['picture'],
    'unknown-project': ['picture'],
    person: [],
    'before-at3367': [],
    'two-actors': ['picture'],
    'long-names': ['picture'],
    'broken-avatar': ['picture'],
    own: [],
}

;(async () => {
    const server = await serve()
    const origin = `http://127.0.0.1:${server.address().port}`
    const { chromium } = requirePlaywright()
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined })
    const failures = []
    const check = (condition, message) => {
        if (!condition) failures.push(message)
    }
    const open = async ({ width, phone }, mode, view = '') => {
        const page = await browser.newPage({
            viewport: phone ? { width, height: 1700 } : { width: width + 700, height: 1700 },
            deviceScaleFactor: 2,
        })
        // Nothing may leave this machine: no Firebase, no pictures from anywhere.
        await page.route('**/*', route =>
            /^(data|blob):/.test(route.request().url()) || route.request().url().startsWith(origin)
                ? route.continue()
                : route.abort()
        )
        const errors = []
        page.on('pageerror', error => errors.push(error.message))
        page.on('console', message => {
            if (message.type() === 'error' && /validateDOMNesting|cannot (be|appear)/.test(message.text()))
                errors.push(message.text())
        })
        await page.goto(`${origin}/?width=${width}&mode=${mode}&view=${view}`)
        await page.waitForSelector('[data-case]')
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(400)
        return { page, errors }
    }
    try {
        for (const mode of MODES)
            for (const size of SIZES) {
                const tag = `${mode} ${size.width}px${size.phone ? ' phone' : ''}`
                const { page, errors } = await open(size, mode)
                const { cards, sideways } = await page.evaluate(measure)
                check(!errors.length, `${tag}: errors: ${errors.join('; ')}`)
                check(!sideways, `${tag}: horizontal scroll range`)
                check(cards.length === 13, `${tag}: ${cards.length} cards`)
                for (const card of cards) {
                    const at = `${tag} "${card.case}"`
                    check(card.inPane && card.itemsInside, `${at}: something leaves the card or the pane`)
                    check(card.aboveTitle, `${at}: names not above the title`)
                    check(card.clearOfButton, `${at}: names under the read button`)
                    check(card.badgeOnFirstLine, `${at}: type badge not on the first line`)
                    check(`${card.badgeSize}` === '22,22', `${at}: type badge ${card.badgeSize}`)
                    check(
                        card.nameContrast.every(value => value >= MIN_TEXT_CONTRAST),
                        `${at}: name contrast ${card.nameContrast}`
                    )
                    // Only the deliberately endless names may be shortened, at any width.
                    check(card.wholeNames === (card.case !== 'long-names'), `${at}: names whole: ${card.wholeNames}`)
                    if (card.case in METAS) check(card.meta === METAS[card.case], `${at}: "${card.meta}"`)
                    check(
                        JSON.stringify(card.avatars.map(({ generic }) => (generic ? 'generic' : 'picture'))) ===
                            JSON.stringify(AVATARS[card.case]) &&
                            card.avatars.every(avatar => `${avatar.size}` === '18,18'),
                        `${at}: avatars ${JSON.stringify(card.avatars)}`
                    )
                }
                const of = name => cards.find(card => card.case === name)
                const colors = ['reference', 'other-project', 'no-color', 'unknown-project'].map(name => of(name).dot)
                check(new Set(colors).size === 4, `${tag}: project colours not told apart: ${colors}`)
                await page.screenshot({
                    path: path.join(SHOTS_DIR, `cards-${mode}-${size.width}${size.phone ? '-phone' : ''}.png`),
                    clip: { x: 0, y: 0, width: size.width, height: 1700 },
                })
                // Actions: a click on the chip, the avatar or anywhere else opens the card's object once;
                // "Mark as read" only marks.
                const card = page.locator('[data-case="reference-unread"]')
                await card.locator('.anna-activity-project').click()
                await card.locator('.anna-activity-avatar').click()
                await card.locator('.anna-activity-action').click()
                await card.locator('a').focus()
                await page.keyboard.press('Enter')
                let done = await page.evaluate(() => ({ opened: window.__opened, marked: window.__markedRead }))
                check(
                    JSON.stringify(done) ===
                        JSON.stringify({ opened: Array(4).fill('/projects/product/tasks/t2/chat') }),
                    `${tag}: opened ${JSON.stringify(done)}`
                )
                await card.locator('button[data-anna-mark-read]').click()
                done = await page.evaluate(() => ({ opened: window.__opened.length, marked: window.__markedRead }))
                check(
                    done.opened === 4 && `${done.marked}` === 'reference-unread',
                    `${tag}: after marking read ${JSON.stringify(done)}`
                )
                await page.close()
                console.log(`${tag}: ${cards.length} cards`)
            }
        for (const mode of MODES) {
            const { page, errors } = await open({ width: 380 }, mode, 'colors')
            const { cards } = await page.evaluate(measure)
            check(!errors.length, `${mode} colours: errors: ${errors.join('; ')}`)
            check(cards.length === 11, `${mode} colours: ${cards.length} cards`)
            check(new Set(cards.map(card => card.dot)).size === 11, `${mode} colours: not 11 different dots`)
            for (const card of cards)
                check(
                    card.nameContrast.every(value => value >= MIN_TEXT_CONTRAST),
                    `${mode} ${card.case}: name contrast ${card.nameContrast}`
                )
            console.log(
                `${mode} colours: lowest name contrast ${Math.min(...cards.flatMap(card => card.nameContrast)).toFixed(1)}, ` +
                    `chip border ${Math.min(...cards.map(card => card.borderContrast)).toFixed(2)}`
            )
            await page.screenshot({
                path: path.join(SHOTS_DIR, `colors-${mode}.png`),
                clip: { x: 0, y: 0, width: 380, height: 900 },
            })
            await page.close()
        }
    } finally {
        await browser.close()
        server.close()
    }
    if (failures.length) {
        console.error(`FAILED:\n- ${failures.join('\n- ')}`)
        process.exit(1)
    }
    console.log('AT-3367 project colour and assistant avatar checks passed')
})()
