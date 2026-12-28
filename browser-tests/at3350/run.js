/**
 * AT-3350: chat cards (A2UI) follow the app's colour mode wherever they are drawn.
 *
 *   node browser-tests/at3350/run.js [--skip-build] [--shots <dir>] [--expect-broken]
 *
 * Needs `web-bundler/node_modules`, the `replacement_node_modules` overlay and Playwright with
 * Chromium (PLAYWRIGHT_MODULE selects an external install). Every request that does not go to the
 * local harness server is aborted; synthetic data only.
 *
 * For the full chat, the task comment popup, Assistant Mode and the popup over it, and for every
 * card case (cards.js), in light and dark mode:
 *   - contrast: every text on a card against the background really behind it. Dark mode must reach
 *     4.5:1 (disabled controls excepted). Light mode is printed, not asserted: its colours are the
 *     app's own and stay as they were.
 *   - keyboard: Tab reaches every control, and each shows a ring of at least 3:1 in both modes.
 *   - switching: the mode changes on the open page, without a reload, to exactly the colours a page
 *     opened in that mode has, and nothing moves.
 *   - `card-geometry.json` in the screenshot folder: every box and light-mode colour, to compare two
 *     builds (AT3350_BUILD_DIR selects another one, e.g. of the code before the fix).
 * `--expect-broken` asserts the reported defect instead (white cards in the dark popup, no ring).
 * This is browser emulation with fixtures, not the signed-in app.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.resolve(process.env.AT3350_BUILD_DIR || path.join(__dirname, '.build'))
const shotsArg = process.argv.indexOf('--shots')
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(BUILD_DIR, 'screenshots')
const EXPECT_BROKEN = process.argv.includes('--expect-broken')

if (!process.argv.includes('--skip-build')) {
    execFileSync(
        path.join(ROOT, 'web-bundler', 'node_modules', '.bin', 'webpack'),
        [
            ...['--config', path.join(ROOT, 'browser-tests', 'webpack.harness.js'), '--mode', 'development'],
            ...['--env', `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`],
            ...['--env', `harnessOut=${BUILD_DIR}`],
            ...['--env', `harnessSetup=${path.join(__dirname, 'setup.js')}`],
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(
    path.join(BUILD_DIR, 'index.html'),
    `<!doctype html><html><head><meta charset="utf-8"><title>AT-3350</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,#root{margin:0;min-height:100%;width:100%}#root{display:flex;flex-direction:column}</style>
</head><body><div id="root"></div><script src="/harness.js"></script></body></html>`
)

const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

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

const SURFACES = {
    chat: { query: 'view=chat&type=tasks', scope: '' },
    popup: { query: 'view=popup', scope: '[data-testid="feed-comment-cards"]' },
    anna: { query: 'view=anna', scope: '.anna-messages' },
    'anna-popup': { query: 'view=anna&popup=1', scope: '[data-testid="feed-comment-cards"]' },
}
const CASES = ['calendar', 'controls', 'data', 'artifact', 'states']
const CARD = '[data-testid="chat-ui-surface"]'

// In the page: helpers for the colour really behind an element, contrast and a card's snapshot.
const pageHelpers = () => {
    const parse = value => {
        const parts = (value.match(/[\d.]+/g) || []).map(Number)
        return parts.length < 3 ? [0, 0, 0, 0] : [parts[0], parts[1], parts[2], parts[3] ?? 1]
    }
    const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1)
    const luminance = rgb => {
        const [r, g, b] = rgb.slice(0, 3).map(v => {
            const c = v / 255
            return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a, b) => {
        const [x, y] = [luminance(a), luminance(b)]
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
    }
    const chain = node => {
        const nodes = []
        for (let at = node; at; at = at.parentElement) nodes.push(at)
        return nodes.reverse()
    }
    const behind = node =>
        chain(node).reduce((color, at) => over(parse(getComputedStyle(at).backgroundColor), color), [255, 255, 255, 1])
    const opacityOf = node => chain(node).reduce((value, at) => value * Number(getComputedStyle(at).opacity), 1)
    const inDisabled = node => !!node.closest('[aria-disabled="true"],:disabled')
    const textNodes = root => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        const nodes = []
        while (walker.nextNode()) if (walker.currentNode.textContent.trim()) nodes.push(walker.currentNode)
        return nodes
    }
    window.__cards = {
        behind,
        contrast,
        parse,
        texts: selector =>
            [...document.querySelectorAll(selector)].flatMap(card => [
                ...textNodes(card).map(text => {
                    const node = text.parentElement
                    const icon = /alldone|icon|feather/i.test(getComputedStyle(node).fontFamily)
                    const background = behind(node)
                    // A dimmed element is blended with what is behind it.
                    const [r, g, b, a] = parse(getComputedStyle(node).color)
                    const shown = over([r, g, b, a * opacityOf(node)], background)
                    return {
                        text: icon ? '(icon)' : text.textContent.trim().slice(0, 40),
                        icon,
                        disabled: inDisabled(node),
                        ratio: Math.round(contrast(shown, background) * 100) / 100,
                    }
                }),
                ...[...card.querySelectorAll('input,textarea')].map(node => ({
                    text: `field: ${node.value}`,
                    icon: false,
                    disabled: node.disabled,
                    ratio: Math.round(contrast(parse(getComputedStyle(node).color), behind(node)) * 100) / 100,
                })),
            ]),
        snapshot: selector =>
            [...document.querySelectorAll(selector)].flatMap(card => {
                const origin = card.getBoundingClientRect()
                return [card, ...card.querySelectorAll('*')].map(node => {
                    const box = node.getBoundingClientRect()
                    const style = getComputedStyle(node)
                    return {
                        box: [box.x - origin.x, box.y - origin.y, box.width, box.height].map(
                            v => Math.round(v * 10) / 10
                        ),
                        colors: [style.color, style.backgroundColor, style.borderTopColor, style.borderLeftColor],
                    }
                })
            }),
    }
}

async function main() {
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}/`
    const results = []
    const geometry = {}
    const lowest = {}
    const problems = []
    const browser = await playwright.chromium.launch()
    try {
        for (const [surface, { query, scope }] of Object.entries(SURFACES)) {
            for (const name of CASES) {
                const seen = {}
                for (const mode of ['light', 'dark']) {
                    const context = await browser.newContext({
                        viewport: { width: 1100, height: 1000 },
                        deviceScaleFactor: 2,
                    })
                    await context.route('**/*', route =>
                        route.request().url().startsWith(base) ? route.continue() : route.abort()
                    )
                    await context.addInitScript(pageHelpers)
                    const page = await context.newPage()
                    const errors = []
                    page.on(
                        'pageerror',
                        error => !/auth\/invalid-api-key/.test(error.message) && errors.push(error.message)
                    )
                    const label = `${surface} ${name} ${mode}`
                    const cards = `${scope} ${CARD}`.trim()
                    await page.goto(`${base}?${query}&case=${name}${mode === 'dark' ? '&dark=1' : ''}`)
                    await page.waitForFunction(() => window.harnessReady === true)
                    await page.waitForSelector(cards)
                    if (name === 'artifact')
                        await page.waitForSelector(`${cards} [data-testid="chat-ui-artifact-card"]`)
                    if (name === 'data') await page.waitForSelector(`${cards} canvas`)
                    await page.waitForTimeout(700)
                    const shot = file => page.screenshot({ path: path.join(SHOTS, `${file}.png`) })
                    await shot(label.replace(/ /g, '-'))

                    // 1. Contrast.
                    const texts = await page.evaluate(selector => window.__cards.texts(selector), cards)
                    assert.ok(texts.length >= 3, `${label}: texts found`)
                    const active = texts.filter(entry => !entry.disabled && !entry.icon)
                    lowest[label] = active.reduce((low, entry) => (entry.ratio < low.ratio ? entry : low))
                    const tooLow = texts.filter(entry => !entry.disabled && entry.ratio < (entry.icon ? 3 : 4.5))
                    const cardBackground = await page.evaluate(
                        selector => window.__cards.behind(document.querySelector(selector)),
                        `${cards} [data-testid="chat-ui-card"], ${cards} [data-testid="chat-ui-artifact-card"]`
                    )
                    if (mode === 'dark') {
                        const white = cardBackground.slice(0, 3).every(channel => channel > 240)
                        if (EXPECT_BROKEN) assert.equal(white, scope.includes('feed-comment'), `${label}: white card`)
                        else {
                            assert.equal(white, false, `${label}: the card is dark`)
                            tooLow.forEach(entry => problems.push(`${label}: ${entry.ratio}:1 "${entry.text}"`))
                        }
                    }

                    // 2. The mode switches on the open page, to the same colours and in the same boxes.
                    const before = await page.evaluate(selector => window.__cards.snapshot(selector), cards)
                    seen[mode] = before
                    if (mode === 'light') geometry[`${surface} ${name}`] = before
                    if (mode === 'dark' && !EXPECT_BROKEN) {
                        const switchTo = async next => {
                            await page.evaluate(value => {
                                window.__sameDocument = true
                                window.__setColorMode(value)
                            }, next)
                            await page.waitForTimeout(400)
                            assert.equal(await page.evaluate(() => window.__sameDocument), true)
                            return page.evaluate(selector => window.__cards.snapshot(selector), cards)
                        }
                        assert.deepEqual(await switchTo('light'), seen.light, `${label}: live switch to light`)
                        assert.deepEqual(await switchTo('dark'), seen.dark, `${label}: live switch back to dark`)
                        assert.deepEqual(
                            seen.dark.map(entry => entry.box),
                            seen.light.map(entry => entry.box),
                            `${label}: same layout in both modes`
                        )
                    }

                    // 3. Keyboard: focus every control on the cards with Tab.
                    const controls = await page.evaluate(selector => {
                        const nodes = [...document.querySelectorAll(selector)].flatMap(card => [
                            ...card.querySelectorAll('a[href],button,input,textarea,[tabindex="0"]'),
                        ])
                        const usable = nodes.filter(node => !node.disabled && node.tabIndex >= 0)
                        usable.forEach((node, index) => node.setAttribute('data-at3350', String(index)))
                        // Start right before the first card, wherever the surface put the focus.
                        const start = document.createElement('span')
                        start.tabIndex = -1
                        usable[0]?.closest(selector).before(start)
                        start.focus()
                        return usable.length
                    }, cards)
                    const reached = new Map()
                    for (let press = 0; press < controls * 4 + 5 && reached.size < controls; press++) {
                        await page.keyboard.press('Tab')
                        const at = await page.evaluate(() => {
                            const node = document.activeElement
                            const id = node?.getAttribute('data-at3350')
                            if (id === null || id === undefined) return null
                            const style = getComputedStyle(node)
                            const outside = window.__cards.behind(node.parentElement)
                            return {
                                id,
                                name: (node.getAttribute('aria-label') || node.textContent || node.type).slice(0, 40),
                                visible: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2,
                                ratio: window.__cards.contrast(window.__cards.parse(style.outlineColor), outside),
                            }
                        })
                        if (!at || reached.has(at.id)) continue
                        reached.set(at.id, at)
                        if (reached.size === (name === 'calendar' ? 1 : 2)) {
                            await shot(`${label.replace(/ /g, '-')}-focus`)
                        }
                    }
                    assert.equal(reached.size, controls, `${label}: Tab reaches every control`)
                    for (const control of reached.values()) {
                        if (EXPECT_BROKEN) {
                            if (!surface.startsWith('anna') || surface === 'anna-popup')
                                assert.equal(control.visible, false, `${label}: no ring (as before)`)
                        } else if (!control.visible || control.ratio < 3)
                            problems.push(`${label}: focus on "${control.name}" ${JSON.stringify(control)}`)
                    }
                    assert.deepEqual(errors, [], `${label}: page errors`)
                    results.push(
                        `${label}: lowest text ${lowest[label].ratio}:1 ("${lowest[label].text}"), ${controls} controls focused`
                    )
                    await context.close()
                }
            }
        }
    } finally {
        await browser.close()
        server.close()
    }
    fs.writeFileSync(path.join(SHOTS, 'card-geometry.json'), JSON.stringify(geometry))
    results.forEach(line => console.log(line))
    if (problems.length) {
        console.error(`\n${problems.length} problems:\n${problems.join('\n')}`)
        process.exitCode = 1
        return
    }
    console.log(`\n${results.length} checks passed${EXPECT_BROKEN ? ' (--expect-broken)' : ''}. Screenshots: ${SHOTS}`)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
