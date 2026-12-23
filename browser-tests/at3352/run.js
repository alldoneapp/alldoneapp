/**
 * AT-3352: the comment popup's header on narrow and wide screens.
 *
 *   node browser-tests/at3352/run.js [--before] [--skip-build] [--webkit] [--shots <dir>]
 *
 * Needs `web-bundler/node_modules`, the `replacement_node_modules` overlay and Playwright
 * (PLAYWRIGHT_MODULE selects an external install). Every request that does not go to the local
 * harness server is aborted. `--before` measures and photographs a build of the old layout without
 * assertions. The keyboard is simulated by shrinking the layout viewport, as iOS 27.3 does.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BEFORE = process.argv.includes('--before')
const WEBKIT = process.argv.includes('--webkit')
const BUILD_DIR = path.join(__dirname, BEFORE ? '.build-before' : '.build')
const shotsArg = process.argv.indexOf('--shots')
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(BUILD_DIR, 'screenshots')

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
fs.writeFileSync(
    path.join(BUILD_DIR, 'index.html'),
    `<!doctype html><html><head><meta charset="utf-8"><title>AT-3352</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex;flex-direction:column}
*{flex-basis:auto!important}</style>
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

// Header geometry, and for each workflow label how much of its text shows.
const measure = page =>
    page.evaluate(() => {
        const rect = element => {
            if (!element) return null
            const { left, right, top, bottom, width, height } = element.getBoundingClientRect()
            return { left, right, top, bottom, width, height }
        }
        const id = name => document.querySelector(`[data-testid="${name}"]`)
        const label = name => {
            const node = id(name)
            // The icon is a font glyph, so take the longest text.
            const text =
                node &&
                [...node.querySelectorAll('*')]
                    .filter(el => !el.children.length && el.textContent.trim().length > 1)
                    .sort((a, b) => b.textContent.length - a.textContent.length)[0]
            if (!text) return node ? { text: null, cut: false, ...rect(node) } : null
            return {
                text: text.textContent,
                cut: text.scrollWidth > text.clientWidth + 1 || text.scrollHeight > text.clientHeight + 2,
                ...rect(node),
            }
        }
        const popup = id('comment-popup')
        const title = document.querySelector('[data-testid="comment-popup-header"] [id^="social_text_"]')
        return {
            window: { width: window.innerWidth, height: window.innerHeight },
            popup: rect(popup),
            header: rect(id('comment-popup-header')),
            project: rect(id('comment-popup-project-line')),
            object: rect(id('comment-popup-object-surface-tasks') || id('comment-popup-object-surface-topics')),
            title: rect(title),
            thread: rect(document.getElementById('comment-popup-thread')),
            composer: rect(id('comment-popup-composer')),
            selector: label('comment-popup-workflow-selector'),
            backward: label('workflow-bar-backward') || label('comment-popup-workflow-backward'),
            forward: label('workflow-bar-forward') || label('comment-popup-workflow-forward'),
            expand: rect(document.querySelector('div[aria-label="open-chat"]') || id('comment-popup-open-chat')),
            close: rect(document.querySelector('div[aria-label="social-text-block"]') || id('comment-popup-close')),
            overflowX: popup.scrollWidth - popup.clientWidth,
        }
    })

const SCENARIOS = [
    { name: 'duo-portrait', width: 669, height: 951, top: 82, keyboard: 366, stacked: true, tap: 'check' },
    {
        name: 'duo-portrait-light',
        width: 669,
        height: 951,
        top: 82,
        keyboard: 366,
        stacked: true,
        query: { mode: 'light' },
    },
    {
        name: 'duo-portrait-long',
        width: 669,
        height: 951,
        top: 82,
        keyboard: 366,
        stacked: true,
        query: { step: 'check', longTitle: '1' },
    },
    {
        name: 'duo-portrait-topic',
        width: 669,
        height: 951,
        top: 82,
        keyboard: 366,
        stacked: true,
        query: { topic: 'discussion' },
    },
    { name: 'iphone-390', width: 390, height: 844, top: 47, keyboard: 336, stacked: true, tap: 'check' },
    {
        name: 'iphone-390-long',
        width: 390,
        height: 844,
        top: 47,
        keyboard: 336,
        stacked: true,
        query: { step: 'check', longTitle: '1' },
    },
    { name: 'iphone-375', width: 375, height: 667, keyboard: 260, stacked: true },
    {
        name: 'iphone-390-open',
        width: 390,
        height: 844,
        top: 47,
        keyboard: 336,
        stacked: true,
        query: { step: 'open' },
    },
    { name: 'iphone-landscape-667', width: 667, height: 375, keyboard: 190, stacked: true },
    { name: 'duo-landscape', inline: true, width: 951, height: 669, inset: 84, keyboard: 372 },
    { name: 'landscape-951', inline: true, width: 951, height: 669, keyboard: 372 },
    { name: 'phone-landscape', inline: true, width: 844, height: 390, keyboard: 190 },
    { name: 'desktop', width: 1280, height: 900, mouse: true },
    { name: 'desktop-700', width: 700, height: 900, mouse: true },
    { name: 'tablet-768', width: 768, height: 1024 },
]

async function open(browser, base, scenario) {
    const { width, height, mouse, top = 0, inset = 0, query = {} } = scenario
    const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: !mouse,
        isMobile: !mouse,
        locale: 'de-DE',
        deviceScaleFactor: 2,
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route =>
        route.request().url().startsWith(base) ? route.continue() : route.abort('blockedbyclient')
    )
    await page.addInitScript(
        ({ inset, top }) => {
            if (inset) window.__alldoneStatusColumnTop = 120
            const style = document.createElement('style')
            style.textContent = `[data-safe-area-inset-probe]{padding-right:${inset}px!important;padding-top:${top}px!important}`
            document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style), { once: true })
        },
        { inset, top }
    )
    await page.goto(`${base}/?${new URLSearchParams({ mode: 'dark', ...query })}`)
    await page.waitForFunction(() => window.harnessReady && document.querySelector('[data-testid="open-popup"]'))
    await page.click('[data-testid="open-popup"]')
    await page.waitForSelector('.ql-editor', { timeout: 10000 })
    await page.waitForTimeout(900)
    return { context, page, errors }
}

;(async () => {
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}`
    const browser = await (WEBKIT ? playwright.webkit : playwright.chromium).launch()
    const results = {}
    const failures = []
    const only = process.argv.includes('--only') && process.argv[process.argv.indexOf('--only') + 1]
    try {
        for (const scenario of SCENARIOS) {
            if (only && !scenario.name.startsWith(only)) continue
            const { context, page, errors } = await open(browser, base, scenario)
            try {
                const check = (condition, message) => {
                    if (!BEFORE && !condition) failures.push(`${scenario.name}: ${message}`)
                }
                const verify = box => assertHeader(box, scenario, check)
                const closed = await measure(page)
                results[scenario.name] = { closed }
                await page.screenshot({ path: path.join(SHOTS, `${scenario.name}-closed.png`) })
                verify(closed)
                // Every step name of this workflow but the longest fits without the keyboard.
                if (scenario.stacked && closed.selector)
                    for (const part of ['selector', 'backward', 'forward'])
                        check(!closed[part]?.cut, `${part} readable: ${closed[part]?.text}`)
                if (scenario.keyboard) {
                    await page.tap('[data-testid="comment-composer-field"] .ql-editor')
                    await page.setViewportSize({ width: scenario.width, height: scenario.height - scenario.keyboard })
                    await page.waitForTimeout(400)
                    const typing = await measure(page)
                    results[scenario.name].keyboard = typing
                    await page.screenshot({ path: path.join(SHOTS, `${scenario.name}-keyboard.png`) })
                    verify(typing)
                    check(typing.composer.bottom <= typing.window.height, 'composer above the keyboard')
                    check(typing.thread.height >= 39, 'thread visible above the keyboard')
                    if (scenario.stacked && typing.selector)
                        check(
                            Math.abs(typing.selector.top - typing.forward.top) <= 1,
                            'workflow on one row while typing'
                        )
                    check((await page.locator('.ql-editor:focus').count()) === 1, 'keyboard keeps the focus')
                }
                if (!BEFORE && scenario.tap) {
                    // The press blurs the editor and closes the keyboard, which unfolds the bar.
                    await page.getByTestId('workflow-bar-forward').tap({ timeout: 3000 })
                    await page.waitForFunction(() => window.__moved?.length, null, { timeout: 3000 })
                    assert.deepEqual(await page.evaluate(() => window.__moved), [scenario.tap])
                    await page.getByTestId('comment-popup').waitFor({ state: 'hidden', timeout: 3000 })
                }
                assert.deepEqual(errors, [], `${scenario.name} page errors`)
            } finally {
                await context.close()
            }
        }
    } finally {
        await browser.close()
        server.close()
    }
    fs.writeFileSync(path.join(SHOTS, 'measurements.json'), JSON.stringify(results, null, 2))
    for (const [name, states] of Object.entries(results))
        for (const [state, box] of Object.entries(states)) {
            const show = part => (part ? `${Math.round(part.width)}px${part.cut ? ' CUT' : ''}` : '-')
            console.log(
                `${name}/${state}`.padEnd(32),
                `header ${Math.round(box.header.height)}`,
                `object ${show(box.object)}`,
                `selector ${show(box.selector)}`,
                `back ${show(box.backward)}`,
                `forward ${show(box.forward)}`,
                `thread ${Math.round(box.thread.height)}`
            )
        }
    assert.deepEqual(failures, [])
    console.log(BEFORE ? 'AT-3352 before measured' : 'AT-3352 passed')
})().catch(error => {
    console.error(error)
    process.exit(1)
})

function assertHeader(box, scenario, check) {
    const { width, stacked, inset = 0 } = scenario
    const inside = part => part && part.left >= -1 && part.right <= width + 1 && part.bottom <= box.window.height
    check(box.overflowX <= 1, 'no horizontal overflow')
    check(inside(box.close) && inside(box.expand), 'close and maximize on screen')
    if (stacked) {
        check(box.project.bottom <= box.object.top + 1, 'project on its own row above the object')
        check(box.project.height <= 28, 'compact project row')
        check(box.object.width >= width - 32, `object uses the full width (${box.object.width})`)
        for (const button of [box.close, box.expand])
            check(
                button.top >= box.project.top - 1 && button.bottom <= box.object.top + 1,
                'close and maximize stand on the project row'
            )
    } else if (scenario.inline && !inset)
        check(Math.abs(box.project.top - box.object.top) <= 1, 'project stays beside the object on a wide sheet')
}
