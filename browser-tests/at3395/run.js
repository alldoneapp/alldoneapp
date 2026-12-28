/**
 * AT-3395: messages and update cards from another project carry that project's colour and name.
 *
 *   node browser-tests/at3395/run.js [--skip-build] [--shots <dir>] [--no-checks]
 *
 * Needs `web-bundler/node_modules` and Playwright with Chromium (PLAYWRIGHT_MODULE selects an external
 * install). Requests that leave the local harness server are aborted. `--no-checks` only takes the
 * screenshots (for a "before" run on an older checkout). See README.md for what it checks.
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
const CHECKS = !process.argv.includes('--no-checks')

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3395</title>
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
            `harnessSetup=${path.join(__dirname, 'setup.js')}`,
            '--env',
            `harnessOut=${BUILD_DIR}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)

const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.ttf': 'font/ttf' }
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

const SIZES = {
    desktop: { width: 900, height: 900 },
    phone: { width: 390, height: 844 },
    narrow: { width: 320, height: 700 },
}
const CASES = [
    ['anna', 'reference', ['desktop', 'phone', 'narrow']],
    ['anna', 'edge', ['desktop', 'phone', 'narrow']],
    ['anna', 'palette', ['desktop']],
    ['chat', 'reference', ['desktop', 'phone', 'narrow']],
    ['chat', 'edge', ['desktop', 'phone', 'narrow']],
    ['popup', 'reference', ['phone']],
    ['popup', 'edge', ['phone']],
    ['popup', 'palette', ['phone']],
]
// Messages whose stored reference names another known project, and those that stay as they were.
const TINTED = ['review', 'done', 'juno', 'blue', 'nocolor', 'long', 'own-other', 'colleague', 'mirror']
const PLAIN = ['own', 'plain', 'same', 'old', 'unknown']

// Every text in a bubble or card with the contrast to what is really painted behind it.
const measure = view => {
    const parse = color => {
        const values = (color.match(/[\d.]+/g) || [0, 0, 0, 0]).map(Number)
        const rgb = color.startsWith('color(') ? values.slice(0, 3).map(value => value * 255) : values.slice(0, 3)
        return { rgb, alpha: values.length > 3 ? values[3] : 1 }
    }
    const over = (top, bottom) => top.rgb.map((value, i) => value * top.alpha + bottom[i] * (1 - top.alpha))
    const luminance = rgb => {
        const [r, g, b] = rgb.map(value => {
            const v = value / 255
            return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a, b) => {
        const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
        return (high + 0.05) / (low + 0.05)
    }
    const painted = node => {
        const layers = []
        for (let element = node; element; element = element.parentElement)
            layers.push(parse(getComputedStyle(element).backgroundColor))
        return layers.reverse().reduce((below, layer) => over(layer, below), [255, 255, 255])
    }
    const describe = (name, box) => {
        const css = getComputedStyle(box)
        const rect = box.getBoundingClientRect()
        const chip = box.querySelector('[data-testid="message-project-chip"], .anna-activity-project')
        const chipRect = chip?.getBoundingClientRect()
        const texts = []
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
        while (walker.nextNode()) {
            const text = walker.currentNode.textContent.trim()
            const element = walker.currentNode.parentElement
            const size = element.getBoundingClientRect()
            if (!text || size.width < 2 || size.height < 2) continue
            const background = painted(element)
            const color = parse(getComputedStyle(element).color)
            texts.push({ text: text.slice(0, 30), ratio: contrast(over(color, background), background) })
        }
        return {
            name,
            background: css.backgroundColor,
            border: css.borderTopColor,
            surface: painted(box).map(Math.round).join(','),
            chip: chip?.textContent || null,
            chipInside: !chip || (chipRect.left >= rect.left && chipRect.right <= rect.right + 0.5),
            inside: rect.left >= -0.5 && rect.right <= document.documentElement.clientWidth + 0.5,
            texts,
        }
    }
    const boxes =
        view === 'anna'
            ? [...document.querySelectorAll('.anna-message')].map(node => [node.dataset.annaMessageId, node])
            : view === 'chat'
              ? [...document.querySelectorAll('[data-case]')].map(node => [
                    node.dataset.case,
                    node.querySelector('[data-testid="message-item-bubble"]'),
                ])
              : [...document.querySelectorAll('[data-testid="feed-comment-bubble"]')].map((node, i) => [
                    String(i),
                    node,
                ])
    const scroller = document.querySelector('.anna-messages') || document.documentElement
    return {
        messages: boxes.map(([name, node]) => describe(name, node)),
        cards: [...document.querySelectorAll('a.anna-activity-card')].map(node =>
            describe(node.querySelector('.anna-activity-title').textContent, node)
        ),
        sideways: scroller.scrollWidth - scroller.clientWidth,
    }
}

const checkMessages = (label, view, content, result, names) => {
    const plain = {}
    result.messages.forEach((message, index) => {
        message.name = names[index]
        if (PLAIN.includes(message.name)) plain[message.name === 'own' ? 'own' : 'other'] ||= message
    })
    for (const message of result.messages) {
        const at = `${label} ${message.name}`
        assert.ok(message.inside, `${at}: inside the window`)
        assert.ok(message.chipInside, `${at}: chip inside the bubble`)
        const tinted = TINTED.includes(message.name) || content === 'palette'
        assert.equal(!!message.chip, tinted, `${at}: project chip`)
        if (!tinted) continue
        const reference = plain[message.name.startsWith('own') ? 'own' : 'other']
        if (reference) assert.notEqual(message.border, reference.border, `${at}: edge of the project`)
        const own = message.name.startsWith('own')
        if (reference && !(own && view === 'popup'))
            assert.notEqual(message.surface, reference.surface, `${at}: tint of the project`)
    }
    const others = result.messages.filter(message => ['plain', 'same', 'old', 'unknown'].includes(message.name))
    assert.ok(new Set(others.map(message => message.background + message.border)).size <= 1, `${label}: usual colours`)
}

async function main() {
    const server = await serve()
    const origin = `http://127.0.0.1:${server.address().port}`
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const weak = {}
    try {
        for (const [view, content, sizes] of CASES)
            for (const size of sizes)
                for (const mode of ['light', 'dark']) {
                    const label = `${view}-${content}-${size}-${mode}`
                    const page = await browser.newPage({ viewport: SIZES[size], deviceScaleFactor: 2 })
                    const errors = []
                    page.on('pageerror', error => errors.push(error.message))
                    await page.route('**/*', route =>
                        /^(data:|blob:)/.test(route.request().url()) || route.request().url().startsWith(origin)
                            ? route.continue()
                            : route.abort()
                    )
                    await page.goto(`${origin}/?view=${view}&content=${content}&mode=${mode}`)
                    await page.waitForFunction(
                        () => window.harnessReady && document.body.innerText.includes('ist erledigt')
                    )
                    await page.evaluate(() => document.fonts.ready)
                    // The whole conversation in one picture.
                    const height = await page.evaluate(() => {
                        const log = document.querySelector('.anna-messages')
                        return log ? log.scrollHeight + 8 : document.documentElement.scrollHeight
                    })
                    await page.setViewportSize({ width: SIZES[size].width, height: Math.max(300, height) })
                    await page.waitForTimeout(400)
                    await page.screenshot({ path: path.join(SHOTS, `${label}.png`) })
                    if (CHECKS) {
                        const result = await page.evaluate(measure, view)
                        const names = await page.evaluate(() => window.__messageIds)
                        checkMessages(label, view, content, result, names)
                        assert.ok(result.sideways <= 0, `${label}: no sideways scroll`)
                        if (view === 'anna' && content === 'reference') {
                            assert.equal(result.cards.length, 2, `${label}: cards`)
                            assert.notEqual(result.cards[0].surface, result.cards[1].surface, `${label}: card tints`)
                        }
                        if (view === 'anna' && content === 'edge')
                            assert.equal(new Set(result.cards.map(card => card.surface)).size, 1, `${label}: neutral`)
                        for (const box of [...result.messages, ...result.cards])
                            for (const { text, ratio } of box.texts)
                                if (ratio < 4.5)
                                    (weak[`${view} ${mode} ${box.chip ? 'tinted' : 'plain'}`] ||= []).push(
                                        `${box.name}: "${text}" ${ratio.toFixed(2)}`
                                    )
                        assert.deepEqual(errors, [], `${label}: page errors`)
                        console.log(`PASS ${label}: ${result.messages.length} messages, ${result.cards.length} cards`)
                    }
                    await page.close()
                }
        if (CHECKS) console.log('Text below 4.5:1:', JSON.stringify(weak, null, 2))
    } finally {
        await browser.close()
        server.close()
    }
}

main().catch(error => {
    console.error(error)
    process.exitCode = 1
})
