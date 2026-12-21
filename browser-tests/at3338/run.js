/**
 * AT-3338 browser-level check — the sidebar navigation has no horizontal scrollbar.
 *
 * Builds the REAL `CustomSideMenu` with the app's own webpack pipeline and checks in Chromium, in All
 * projects with long synthetic project names, for an expanded, collapsed, hover-opened, phone drawer
 * and docked sidebar at several window widths:
 * - no element in the sidebar (or its collapse row) can scroll horizontally: nothing there has
 *   overflow-x auto/scroll with content wider than its box;
 * - the body still scrolls vertically (the list is taller than the window);
 * - "Collapse sidebar" stays visible when expanded, and the rail stays 56px wide when collapsed;
 * - the scroll area ends exactly where the collapse row starts. The reported "horizontal scrollbar"
 *   was not a scroller: the containers reserved 56px for a 48px row, and the floating row's upward
 *   shadow (0 -16px 16px) showed through the 8px strip as a dark bar right above the row.
 * Every request that is not to the harness's own server is aborted, so nothing can reach Firebase.
 * Screenshots go to the given directory (default `.build/`).
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage:
 *   node browser-tests/at3338/run.js [screenshotDir] [--no-build]
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const FONTS_DIR = path.join(ROOT, 'assets', 'fonts')
const args = process.argv.slice(2).filter(arg => !arg.startsWith('--'))
const SHOT_DIR = args[0] ? path.resolve(args[0]) : BUILD_DIR

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>AT-3338 sidebar horizontal overflow</title>
<style>
* { flex-basis: auto !important; }
@font-face{font-family:'Roboto-Regular';src:url(/fonts/Roboto-Regular.ttf)}
@font-face{font-family:'Roboto-Medium';src:url(/fonts/Roboto-Medium.ttf)}
@font-face{font-family:'Roboto-Bold';src:url(/fonts/Roboto-Bold.ttf)}
@font-face{font-family:'alldone';src:url(/fonts/alldone.ttf)}
html,body,#root{margin:0;padding:0;box-sizing:border-box;height:100%;width:100%}
#root{display:flex}
.firebase-emulator-warning{display:none}
</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

const COLLAPSED = 56
const EXPANDED = 263

const CASES = [
    { name: 'expanded-desktop-1280', width: 1280, height: 760, expanded: true, shot: true },
    { name: 'expanded-desktop-1000', width: 1000, height: 640, expanded: true },
    { name: 'expanded-desktop-short-list', width: 1280, height: 760, expanded: true, projects: 3 },
    { name: 'collapsed-rail-1280', width: 1280, height: 760, expanded: false, shot: true },
    { name: 'collapsed-hover-open-1280', width: 1280, height: 760, expanded: false, hovered: true, shot: true },
    { name: 'docked-760', width: 760, height: 700, expanded: true, mobile: true, docked: true, shot: true },
    { name: 'phone-drawer-390', width: 390, height: 760, expanded: true, mobile: true, shot: true },
    { name: 'phone-drawer-320', width: 320, height: 640, expanded: true, mobile: true },
    { name: 'expanded-desktop-dark', width: 1280, height: 760, expanded: true, mode: 'dark', shot: true },
    { name: 'expanded-desktop-en', width: 1280, height: 760, expanded: true, language: 'en' },
]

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
    fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = req.url === '/' ? '/index.html' : req.url.split('?')[0]
        const file = url.startsWith('/fonts/')
            ? path.join(FONTS_DIR, path.basename(url))
            : path.join(BUILD_DIR, path.normalize(url))
        if ((!file.startsWith(BUILD_DIR) && !file.startsWith(FONTS_DIR)) || !fs.existsSync(file)) {
            res.writeHead(404)
            return res.end('not found')
        }
        const type = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.ttf') ? 'font/ttf' : 'text/html'
        res.writeHead(200, { 'Content-Type': type })
        res.end(fs.readFileSync(file))
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

const results = []
const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok })
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

async function main() {
    if (!process.argv.includes('--no-build')) build()
    const server = await serve()
    const origin = `http://127.0.0.1:${server.address().port}`
    const { chromium } = require('playwright')
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    fs.mkdirSync(SHOT_DIR, { recursive: true })
    let blocked = 0

    for (const testCase of CASES) {
        const page = await browser.newPage({
            viewport: { width: testCase.width, height: testCase.height },
            deviceScaleFactor: 2,
        })
        await page.route('**/*', route => {
            if (route.request().url().startsWith(origin)) return route.continue()
            blocked++
            return route.abort()
        })
        page.on('pageerror', error => console.log('PAGE ERROR:', error.message))
        await page.goto(`${origin}/`)
        await page.waitForFunction('window.__ready === true')
        const m = await page.evaluate(options => window.__render(options), testCase)
        const label = testCase.name
        if (m.crashed) {
            check(`${label}: sidebar renders`, false)
            await page.close()
            continue
        }
        const shownExpanded = testCase.expanded || testCase.hovered || testCase.mobile
        check(
            `${label}: no horizontal scroll container in the sidebar`,
            m.scrollers.length === 0,
            m.scrollers.map(s => `${s.node} ${s.scrollWidth}>${s.clientWidth} [${s.culprits.join('; ')}]`).join(' | ')
        )
        check(`${label}: the page itself does not overflow sideways`, !m.docOverflow)
        check(
            `${label}: sidebar ${shownExpanded ? EXPANDED : COLLAPSED}px wide`,
            m.sidebarWidth === (shownExpanded ? EXPANDED : COLLAPSED),
            `${m.sidebarWidth}px`
        )
        if ((testCase.projects ?? 99) > 6) {
            check(`${label}: body still scrolls vertically`, m.verticalScrollable, `range ${m.verticalScrollRange}px`)
        }
        if (shownExpanded) check(`${label}: "Collapse sidebar" shown`, m.collapseTextVisible)
        check(`${label}: collapse row inside the window`, m.collapseRowInView, `${m.collapseRowHeight}px high`)
        // The reported "scrollbar": the scroll area stopped 8px short of the collapse row, and the row's
        // upward shadow showed through that strip.
        check(
            `${label}: scroll area ends exactly at the collapse row`,
            m.gapAboveCollapseRow === 0,
            `gap ${m.gapAboveCollapseRow}px`
        )
        check(`${label}: the strip above the collapse row is sidebar`, m.stripAboveCollapseRowIsSidebar)
        if (testCase.shot) {
            await page.screenshot({
                path: path.join(SHOT_DIR, `${label}.png`),
                clip: { x: 0, y: 0, width: Math.min(testCase.width, 420), height: testCase.height },
            })
        }
        // Scrolled to the end: still no sideways scroll, and the last rows are reachable.
        const scrolled = await page.evaluate(() => window.__scrollSidebarToEnd())
        if (scrolled) {
            const end = await page.evaluate(() => window.__measure())
            check(`${label} (scrolled to end): no horizontal scroll container`, end.scrollers.length === 0)
            if (testCase.shot) {
                await page.screenshot({
                    path: path.join(SHOT_DIR, `${label}-scrolled.png`),
                    clip: { x: 0, y: 0, width: Math.min(testCase.width, 420), height: testCase.height },
                })
            }
        }
        await page.close()
    }
    console.log(`(aborted ${blocked} requests to anything but the harness server)`)

    await browser.close()
    server.close()
    const failed = results.filter(result => !result.ok)
    console.log(`\n${results.length - failed.length}/${results.length} passed`)
    process.exit(failed.length ? 1 : 0)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
