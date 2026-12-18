/**
 * AT-3324 browser-level test — the inline task editor's action bar stays inside the editor.
 *
 * Report (iPhone Duo outer display, keyboard open, IMG_0289): "Layout leicht broken… zb save button
 * passt nicht" — the blue Save button of the inline task editor stuck out past the editor's right
 * border. The screenshot is 1398 px wide (466 pt at 3x); the Duo's status-bar column takes 84 pt on
 * the right, and the editor's action bar measured about 324 px.
 *
 * Renders the REAL add-task line and a REAL existing task opened into `EditTask` and, per viewport,
 * checks for both editors:
 * - every control in the action bar lies inside the bar and the bar inside the editor card;
 * - Save/Add is the right-most control and its right edge stays inside the bar;
 * - no control is narrower or lower than 40 px (the bar's existing touch size);
 * - the bar is a single row (55 px high) and its controls are vertically aligned;
 * - on wide layouts the bar is unchanged (same control sizes and spacing as before the fix).
 * Keyboard open/closed is emulated by the layout viewport height (iOS 27.3 shrinks it for the
 * keyboard) plus the app's `app-keyboard-visible` class. Real iOS is not covered by this test.
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage:
 *   node browser-tests/at3324/run.js [screenshotDir] [--skip-build] [--webkit] [--report-only]
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const FONTS_DIR = path.join(ROOT, 'assets', 'fonts')
const args = process.argv.slice(2)
const positional = args.find(arg => !arg.startsWith('--'))
const SHOT_DIR = positional ? path.resolve(positional) : BUILD_DIR
const REPORT_ONLY = args.includes('--report-only')
const ENGINES = args.includes('--webkit') ? ['chromium', 'webkit'] : ['chromium']

// The app's index.html resets every element to `flex-basis: auto !important`; the harness must too.
// `body` padding stands in for `env(safe-area-inset-right)` (the Duo's status-bar column), painted
// black like the device column.
const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3324 inline editor action bar</title>
<style>
* { flex-basis: auto !important; }
@font-face{font-family:'Roboto-Regular';src:url(/fonts/Roboto-Regular.ttf)}
@font-face{font-family:'Roboto-Medium';src:url(/fonts/Roboto-Medium.ttf)}
@font-face{font-family:'alldone';src:url(/fonts/alldone.ttf)}
html,body,#root{margin:0;padding:0;height:100%}
.firebase-emulator-warning{display:none !important}
body{box-sizing:border-box;display:flex;background:var(--ad-Surface, #fff)}
#root{display:flex;flex:1;min-width:0}
html[data-inset] body{padding-right:var(--inset-right);background:linear-gradient(to left,#000 var(--inset-right),var(--ad-Surface,#fff) var(--inset-right))}
</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

// Column padding that reproduces the report's geometry. The screenshot shows an existing task being
// edited (the Save icon is the floppy disk) with a bar of about 324px: 466 - 84 (column) - 2 * 36 =
// 310px column, plus the editing card's -8px side margins = 326px card, 324px bar inside its border.
const DUO_COLUMN_PADDING = 36

const CASES = [
    { name: 'duo-outer-keyboard-open', width: 466, height: 306, inset: 84, colPad: DUO_COLUMN_PADDING, keyboard: true },
    { name: 'duo-outer-keyboard-closed', width: 466, height: 678, inset: 84, colPad: DUO_COLUMN_PADDING },
    // Narrower than 7 x 40px buttons need: the only case where the buttons themselves narrow.
    { name: 'phone-320-keyboard-open', width: 320, height: 300, colPad: 16, keyboard: true, tight: true },
    { name: 'phone-360-keyboard-open', width: 360, height: 340, colPad: 16, keyboard: true },
    { name: 'phone-375-keyboard-closed', width: 375, height: 667, colPad: 16 },
    // From here on the regular layout fits and must stay exactly as it was.
    { name: 'phone-390-keyboard-open', width: 390, height: 400, colPad: 16, keyboard: true, regular: true },
    { name: 'phone-430-keyboard-closed', width: 430, height: 932, colPad: 16, regular: true },
    { name: 'duo-inner-669', width: 669, height: 800, colPad: 16, regular: true },
    { name: 'tablet-820', width: 820, height: 1000, colPad: 24, regular: true },
    { name: 'desktop-1280', width: 1280, height: 800, colPad: 48, regular: true, desktop: true },
]

const MIN_TOUCH = 40
const MIN_TIGHT_WIDTH = 32
// Gaps between the secondary controls before the fix, which wide layouts must keep.
const REGULAR_PHONE_GAPS = [12, 8, 8, 8, 8]
const REGULAR_DESKTOP_GAPS = [36, 4, 4, 4, 4]
const EPS = 0.5

function build() {
    const webpackBin = path.join(ROOT, 'web-bundler', 'node_modules', '.bin', 'webpack')
    if (!fs.existsSync(webpackBin)) throw new Error('web-bundler deps missing: (cd web-bundler && npm install)')
    execFileSync(
        webpackBin,
        [
            '--config',
            path.join(ROOT, 'browser-tests', 'webpack.harness.js'),
            '--mode',
            'development',
            '--env',
            `harnessEntry=${ENTRY}`,
            '--env',
            `harnessOut=${BUILD_DIR}`,
        ],
        { cwd: ROOT, stdio: 'inherit', env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=3000' } }
    )
}

function serve() {
    const server = http.createServer((req, res) => {
        const pathname = req.url.split('?')[0]
        const url = pathname === '/' ? '/index.html' : pathname
        if (url === '/index.html') {
            res.writeHead(200, { 'Content-Type': 'text/html' })
            return res.end(HTML)
        }
        const file = url.startsWith('/fonts/')
            ? path.join(FONTS_DIR, path.basename(url))
            : path.join(BUILD_DIR, path.normalize(url))
        if (!file.startsWith(BUILD_DIR) && !file.startsWith(FONTS_DIR)) {
            res.writeHead(403)
            return res.end('forbidden')
        }
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
            res.writeHead(404)
            return res.end('not found')
        }
        res.writeHead(200, { 'Content-Type': file.endsWith('.js') ? 'application/javascript' : 'font/ttf' })
        res.end(fs.readFileSync(file))
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

const results = []
const report = []
const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok })
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}
const r1 = value => Math.round(value * 10) / 10

async function openCase(browser, port, testCase, colorScheme) {
    const context = await browser.newContext({
        viewport: { width: testCase.width, height: testCase.height },
        deviceScaleFactor: 2,
        colorScheme,
        hasTouch: testCase.width < 700,
    })
    const page = await context.newPage()
    // Only the local harness server is reachable: no Firebase, no third parties.
    await page.route('**/*', route =>
        route.request().url().startsWith(`http://127.0.0.1:${port}/`) ? route.continue() : route.abort()
    )
    page.on('pageerror', error => process.env.HARNESS_DEBUG && console.log('pageerror', error.message))
    await page.addInitScript(({ inset, keyboard }) => {
        document.addEventListener('DOMContentLoaded', () => {
            if (inset) {
                document.documentElement.setAttribute('data-inset', '1')
                document.documentElement.style.setProperty('--inset-right', `${inset}px`)
            }
            if (keyboard) document.documentElement.classList.add('app-keyboard-visible')
        })
    }, testCase)
    await page.goto(`http://127.0.0.1:${port}/?colPad=${testCase.colPad}`)
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 })
    await page.waitForTimeout(600)
    return { context, page }
}

// The click target is a word of the line's own label, like a user's tap.
async function clickWord(page, anchorId, pattern) {
    const point = await page.evaluate(
        ({ anchorId, source }) => {
            const anchor = document.getElementById(anchorId)
            const regex = new RegExp(source, 'i')
            const nodes = [...anchor.querySelectorAll('span, div')].filter(
                node => regex.test(node.textContent.trim()) && node.children.length === 0
            )
            const node = nodes.find(candidate => candidate.getBoundingClientRect().width > 0)
            if (!node) return null
            const r = node.getBoundingClientRect()
            return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 }
        },
        { anchorId, source: pattern }
    )
    if (!point) throw new Error(`nothing to click in #${anchorId} matching ${pattern}`)
    await page.mouse.click(point.x, point.y)
    await page.waitForTimeout(700)
}

function evaluateBar(label, bar, testCase) {
    if (!bar) {
        check(`${label}: action bar found`, false)
        return null
    }
    const { card, buttons } = bar
    const inner = bar.bar
    const save = buttons[buttons.length - 1]
    const outside = buttons.filter(b => b.left < inner.left - EPS || b.right > inner.right + EPS)
    const tops = buttons.map(b => b.top)
    const minWidth = testCase.tight ? MIN_TIGHT_WIDTH : MIN_TOUCH
    const small = buttons.filter(b => b.width < minWidth - EPS || b.height < MIN_TOUCH - EPS)
    const overflowPx = Math.max(0, ...buttons.map(b => b.right - inner.right))

    check(
        `${label}: every control inside the action bar`,
        outside.length === 0,
        outside.length ? `${outside.length} outside, worst ${r1(overflowPx)}px past the right edge` : ''
    )
    check(
        `${label}: action bar inside the editor card`,
        inner.left >= card.left - EPS && inner.right <= card.right + EPS,
        `bar ${r1(inner.left)}–${r1(inner.right)}, card ${r1(card.left)}–${r1(card.right)}`
    )
    check(
        `${label}: Save is the right-most control and fully visible`,
        save && save.right <= inner.right + EPS && buttons.every(b => b.right <= save.right + EPS),
        save ? `Save ${r1(save.left)}–${r1(save.right)} in bar ending ${r1(inner.right)}` : 'no Save'
    )
    check(
        `${label}: controls at least ${minWidth}x${MIN_TOUCH}px, Save ${MIN_TOUCH}x${MIN_TOUCH}px`,
        small.length === 0 && (testCase.desktop || (save && save.width >= MIN_TOUCH - EPS)),
        small.length ? small.map(b => `${r1(b.width)}x${r1(b.height)}`).join(', ') : ''
    )
    check(
        `${label}: one aligned row`,
        Math.max(...tops) - Math.min(...tops) <= 1 && Math.abs(inner.height - 55) <= 1,
        `bar height ${r1(inner.height)}`
    )
    const gaps = buttons.slice(1).map((b, i) => r1(b.left - buttons[i].right))
    const leftInset = buttons[0].left - inner.left
    const rightInset = inner.right - save.right
    check(
        `${label}: same inset left and right`,
        Math.abs(leftInset - rightInset) <= 1,
        `left ${r1(leftInset)}, right ${r1(rightInset)}`
    )
    if (testCase.regular) {
        const expected = testCase.desktop ? REGULAR_DESKTOP_GAPS : REGULAR_PHONE_GAPS
        check(
            `${label}: regular spacing unchanged`,
            expected.every((gap, i) => Math.abs(gaps[i] - gap) <= 0.5),
            `gaps ${gaps.join(', ')}`
        )
    } else {
        // Either the regular spacing still fits (it does for a slightly wider editor, e.g. editing at
        // 375px), or the controls before Save are evenly spaced (the gap before Save may be a few px
        // larger: the remainder of the rounding).
        const between = gaps.slice(0, -1)
        const regularFits = REGULAR_PHONE_GAPS.every((gap, i) => Math.abs(gaps[i] - gap) <= 0.5)
        check(
            `${label}: regular spacing or evenly spaced`,
            regularFits ||
                (Math.max(...between) - Math.min(...between) <= 1 &&
                    gaps[gaps.length - 1] >= Math.min(...between) - EPS),
            `gaps ${gaps.join(', ')}`
        )
    }
    return {
        bar: r1(inner.width),
        buttons: buttons.length,
        save: save ? `${r1(save.width)}x${r1(save.height)}` : '-',
        overflow: r1(overflowPx),
        gaps,
        sizes: buttons.map(b => `${r1(b.width)}x${r1(b.height)}`),
    }
}

async function run() {
    if (!args.includes('--skip-build')) build()
    fs.mkdirSync(SHOT_DIR, { recursive: true })
    const server = await serve()
    const port = server.address().port
    const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
    try {
        for (const engine of ENGINES) {
            const browser = await playwright[engine].launch(engine === 'chromium' ? { args: ['--no-sandbox'] } : {})
            for (const testCase of CASES) {
                for (const editor of ['add', 'edit']) {
                    const scheme = testCase.name.startsWith('duo-outer') ? 'dark' : 'light'
                    const { context, page } = await openCase(browser, port, testCase, scheme)
                    const label = `${engine} ${testCase.name} ${editor}`
                    try {
                        if (editor === 'add') {
                            await clickWord(page, 'new-task-anchor', '^(add|new|neue)')
                            await page.keyboard.type('Spätzle bei Johanna abklären')
                        } else {
                            await clickWord(page, 'existing-task-line', '^Spätzle')
                        }
                        await page.waitForTimeout(400)
                        const bars = (await page.evaluate(() => window.__actionBars())).filter(Boolean)
                        const summary = evaluateBar(label, bars[0], testCase)
                        const flags = await page.evaluate(() => window.__flags)
                        report.push({ engine, case: testCase.name, editor, flags, ...summary })
                        const shot = path.join(SHOT_DIR, `${engine}-${testCase.name}-${editor}.png`)
                        const barBox = bars[0] && bars[0].card
                        await page.screenshot({
                            path: shot,
                            clip:
                                testCase.width <= 700 || !barBox
                                    ? undefined
                                    : {
                                          x: Math.max(0, barBox.left - 24),
                                          y: Math.max(0, barBox.top - 24),
                                          width: Math.min(testCase.width, barBox.width + 48),
                                          height: barBox.height + 48,
                                      },
                        })
                    } catch (error) {
                        check(`${label}: ran`, false, error.message)
                    }
                    await context.close()
                }
            }
            await browser.close()
        }
    } finally {
        server.close()
    }
    fs.writeFileSync(path.join(SHOT_DIR, 'report.json'), JSON.stringify(report, null, 2))
    const failed = results.filter(r => !r.ok)
    console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
    process.exit(failed.length && !REPORT_ONLY ? 1 : 0)
}

run().catch(error => {
    console.error(error)
    process.exit(1)
})
