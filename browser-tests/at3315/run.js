/**
 * AT-3315 browser-level test — the ONE "time + Plan my day" button in the REAL All projects line,
 * in real Chromium (Playwright), with synthetic data and every request outside 127.0.0.1 aborted.
 *
 * Checks: words per state (no plan, active plan, plan status loading, after work, 0h, calendar
 * loading/syncing/failed/unavailable, no calendar) in de/en/es; a click opens the planning dialog
 * without writing anything, or the plan menu with all its actions; no "Plan my day" flash while the
 * plan status loads; keyboard (Tab + Enter / Space, Escape) and touch (tap); accessible names and
 * tooltip; narrow lines (Both mode 540 px, phones 430/390/360/320 px): the button fits next to the
 * title, keeps the time and a visible action signal, is at least 32 px high; the dialog's
 * heading, the time statistics link and the link to connect a calendar.
 *
 * Requirements (not part of CI's Jest jobs):
 *   nvm use 22
 *   (cd web-bundler && npm install)
 *   npx playwright install chromium
 * Usage:
 *   node browser-tests/at3315/run.js [--skip-build] [--screenshots <dir>]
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
const shotIndex = args.indexOf('--screenshots')
const SHOT_DIR = shotIndex >= 0 ? path.resolve(args[shotIndex + 1] || path.join(BUILD_DIR, 'screenshots')) : null

// The app's index.html resets every element to `flex-basis: auto !important`; the harness must too.
const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3315 plan button</title>
<style>
* { flex-basis: auto !important; }
@font-face{font-family:'Roboto-Regular';src:url(/fonts/Roboto-Regular.ttf)}
@font-face{font-family:'Roboto-Medium';src:url(/fonts/Roboto-Medium.ttf)}
@font-face{font-family:'alldone';src:url(/fonts/alldone.ttf)}
html,body,#root{margin:0;padding:0;height:100%}
.firebase-emulator-warning{display:none !important}
</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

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
            '--env',
            `harnessSetup=${path.join(__dirname, 'setup.js')}`,
        ],
        { cwd: ROOT, stdio: 'inherit', env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=3000' } }
    )
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = req.url === '/' ? '/index.html' : req.url.split('?')[0]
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
        if (!fs.existsSync(file)) {
            res.writeHead(404)
            return res.end('not found')
        }
        res.writeHead(200, { 'Content-Type': file.endsWith('.js') ? 'application/javascript' : 'font/ttf' })
        res.end(fs.readFileSync(file))
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

const results = []
const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok, detail: detail || '' })
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}
const shots = []
const tid = id => `[data-testid="${id}"]`
const BUTTON =
    '[data-testid="daily-plan-open"], [data-testid="daily-plan-pill"], [data-testid="daily-plan-status-loading"]'

async function render(page, options) {
    await page.evaluate(opts => window.__render(opts), options)
    await page.waitForTimeout(options.wait || 300)
}

// Geometry and words of the line and the button.
const lineState = page =>
    page.evaluate(BUTTON => {
        const line = document.getElementById('line')
        const button = document.querySelector(BUTTON)
        const box = node => {
            if (!node) return null
            const r = node.getBoundingClientRect()
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
        }
        const title = [...line.querySelectorAll('div[dir="auto"]')].find(node =>
            /^(Alle Projekte|All projects|Todos los proyectos)$/.test(node.textContent)
        )
        const content = button && button.querySelector('[data-testid="daily-plan-button-content"]')
        const overflowing = button
            ? [...button.querySelectorAll('*')]
                  .filter(node => node.scrollWidth > node.clientWidth + 1 && node.getAttribute('dir') === 'auto')
                  .map(node => node.textContent)
            : []
        return {
            testId: button && button.getAttribute('data-testid'),
            text: button
                ? button.innerText
                      .replace(/[\uE000-\uF8FF]/g, '')
                      .replace(/\s+/g, ' ')
                      .trim()
                : null,
            label: button && button.getAttribute('aria-label'),
            role: button && button.getAttribute('role'),
            title: content && content.getAttribute('title'),
            tabIndex: button && button.getAttribute('tabindex'),
            haspopup: button && button.getAttribute('aria-haspopup'),
            expanded: button && button.getAttribute('aria-expanded'),
            arrowRight: !!(button && button.querySelector('[data-testid="daily-plan-arrow-right"]')),
            line: box(line.firstElementChild),
            button: box(button),
            titleBox: box(title),
            titleTruncated: title ? title.scrollWidth > title.clientWidth + 1 : null,
            border: button && getComputedStyle(button).borderTopColor,
            // AT-3332: the quiet style (colours, weights, contrast of "Tag planen" on the button).
            ...(() => {
                const action = button && button.querySelector('[data-testid="daily-plan-action"]')
                const time = button && button.querySelector('[data-testid="meeting-time-primary-value"]')
                const more = [...line.querySelectorAll('[tabindex="0"]')].filter(node => node !== button).pop()
                const rgb = value => (value.match(/[\d.]+/g) || []).map(Number)
                const luminance = ([r, g, b]) => {
                    const c = [r, g, b].map(v => {
                        const x = v / 255
                        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
                    })
                    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
                }
                // Button surface over what is behind it.
                const over = (top, bottom) => {
                    const [r, g, b, a = 1] = rgb(top)
                    const [R, G, B] = rgb(bottom)
                    return [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a)]
                }
                const weight = node => (/Medium/.test(getComputedStyle(node).fontFamily) ? 500 : 400)
                // The line has no surface of its own (AT-3448): take the first opaque one behind it.
                let behind = line.firstElementChild
                while (behind && (rgb(getComputedStyle(behind).backgroundColor)[3] ?? 1) < 1) {
                    behind = behind.parentElement
                }
                const lineBackground = behind ? getComputedStyle(behind).backgroundColor : 'rgb(255, 255, 255)'
                const actionColor = action ? getComputedStyle(action).color : null
                let contrast = null
                if (action) {
                    const l1 = luminance(rgb(actionColor))
                    const l2 = luminance(over(getComputedStyle(button).backgroundColor, lineBackground))
                    contrast = Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 10) / 10
                }
                return {
                    actionColor,
                    // The app picks the weight by font family (Roboto-Medium / Roboto-Regular).
                    actionWeight: action ? weight(action) : null,
                    timeColor: time ? getComputedStyle(time).color : null,
                    timeWeight: time ? weight(time) : null,
                    moreBackground: more ? getComputedStyle(more).backgroundColor : null,
                    contrast,
                }
            })(),
            background: button && getComputedStyle(button).backgroundColor,
            overflowing,
            pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
        }
    }, BUTTON)

async function shoot(page, name, caption, { clip = 'line', group = 'Header' } = {}) {
    if (!SHOT_DIR) return
    const file = `${name}.png`
    if (clip === 'line') {
        const handle = await page.$('#line')
        await handle.screenshot({ path: path.join(SHOT_DIR, file) })
    } else {
        // Popovers and sheets fade in; let them settle.
        await page.waitForTimeout(700)
        await page.screenshot({ path: path.join(SHOT_DIR, file) })
    }
    shots.push({ file, caption, group })
}

async function newPage(browser, base, viewport, problems, extra = {}) {
    const context = await browser.newContext({ viewport, ...extra })
    const page = await context.newPage()
    await page.route('**/*', route => {
        const url = route.request().url()
        if (url.startsWith(base)) return route.continue()
        problems.network.push(url)
        return route.abort()
    })
    page.on('console', message => {
        if (message.type() === 'error') problems.console.push(message.text())
    })
    page.on('pageerror', error => problems.console.push(String(error)))
    await page.goto(base)
    await page.waitForFunction(() => window.__ready === true)
    return page
}

module.exports = { build, serve, check, results, shots, tid, BUTTON, render, lineState, shoot, newPage, SHOT_DIR }

if (require.main === module) {
    require('./checks')
        .main()
        .catch(error => {
            console.error(error)
            process.exit(1)
        })
}
