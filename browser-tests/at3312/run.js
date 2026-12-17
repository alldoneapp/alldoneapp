/**
 * AT-3312 browser-level test — the outline of the "Anna on top" navigation card.
 *
 * jsdom resolves no CSS, so the jest suite can only pin that the card and the selected option get the
 * same JS value. This checks what the browser paints, with the app's real colour tokens, in light and
 * dark mode, on desktop and on a phone:
 * - all four sides of the card's outline have exactly the computed colour of the selected option's fill,
 *   in All Projects and in each project, and again after switching projects on the same mount;
 * - the outline is SECTION_NAV_OUTLINE_WIDTH wide;
 * - the card's size and every option's place are the same as on the base branch, when a baseline is
 *   given (`--baseline <file>`, written by running this file on the base branch with `--dump <file>`).
 * Screenshots go to the given directory (default `.build/`), named after the cases.
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage:
 *   node browser-tests/at3312/run.js [screenshotDir] [--dump file] [--baseline file]
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const FONTS_DIR = path.join(ROOT, 'assets', 'fonts')

const argv = process.argv.slice(2)
const flag = name => {
    const index = argv.indexOf(name)
    if (index < 0) return null
    const value = argv[index + 1]
    argv.splice(index, 2)
    return value
}
const DUMP = flag('--dump')
const BASELINE = flag('--baseline')
const SHOT_DIR = argv[0] ? path.resolve(argv[0]) : BUILD_DIR
// SECTION_NAV_OUTLINE_WIDTH in MainSectionTabsHeader.js.
const EXPECTED_WIDTH = '3px'

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>AT-3312 navigation outline</title>
<style>
* { flex-basis: auto !important; }
@font-face{font-family:'Roboto-Regular';src:url(/fonts/Roboto-Regular.ttf)}
@font-face{font-family:'Roboto-Medium';src:url(/fonts/Roboto-Medium.ttf)}
@font-face{font-family:'alldone';src:url(/fonts/alldone.ttf)}
html,body,#root{margin:0;padding:0;box-sizing:border-box}
</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

const LAYOUTS = [
    { name: 'desktop', viewportWidth: 1440, containerWidth: 1100 },
    { name: 'phone-390', viewportWidth: 390, containerWidth: 358 },
]
const MODES = ['light', 'dark']
// -1 is All Projects; then the yellow ("DCDS" of the task screenshot), red and default blue projects.
const CONTEXTS = [
    { index: -1, name: 'all-projects' },
    { index: 0, name: 'project-yellow' },
    { index: 1, name: 'project-red' },
    { index: 2, name: 'project-default' },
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
        { cwd: ROOT, stdio: 'inherit', env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=2000' } }
    )
    fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = req.url === '/' ? '/index.html' : req.url.split('?')[0]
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

function checkOutline(tag, m) {
    const sides = [m.border.top, m.border.right, m.border.bottom, m.border.left]
    check(
        `${tag}: outline colour = selected option fill on all four sides`,
        !!m.selectedFill && sides.every(side => side === m.selectedFill),
        `outline ${m.border.top} / fill ${m.selectedFill} (${m.selectedTestID})`
    )
    // Same source too, not just the same pixels: both carry the identical token from the DOM style.
    check(
        `${tag}: outline and fill use the same colour source`,
        !!m.selectedFillSource && m.borderColorSource === m.selectedFillSource,
        `${m.borderColorSource} / ${m.selectedFillSource}`
    )
    check(
        `${tag}: outline is ${EXPECTED_WIDTH} solid`,
        m.border.widths.every(width => width === EXPECTED_WIDTH) && m.border.style === 'solid',
        m.border.widths.join(' ')
    )
}

// Geometry that must not move: the card, the group, every option, the toggle, the frame height.
const geometry = m => ({
    card: m.card,
    group: m.group,
    items: m.items,
    toggle: m.toggle,
    frameHeight: m.frameHeight,
})

function compareGeometry(tag, now, base) {
    const diffs = []
    const walk = (a, b, at) => {
        if (typeof a === 'number' || typeof b === 'number') {
            if (typeof a !== 'number' || typeof b !== 'number' || Math.abs(a - b) > 0.01)
                diffs.push(`${at}: ${b} -> ${a}`)
            return
        }
        if (a === null || b === null || typeof a !== 'object') {
            if (a !== b) diffs.push(`${at}: ${JSON.stringify(b)} -> ${JSON.stringify(a)}`)
            return
        }
        const keys = new Set([...Object.keys(a), ...Object.keys(b)])
        keys.forEach(key => walk(a[key], b[key], `${at}.${key}`))
    }
    walk(now, base, 'layout')
    check(`${tag}: layout identical to the base branch`, diffs.length === 0, diffs.slice(0, 4).join('; '))
}

async function main() {
    build()
    const server = await serve()
    const { chromium } = require('playwright')
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const page = await browser.newPage({ viewport: { width: 1440, height: 400 }, deviceScaleFactor: 2 })
    page.on('pageerror', error => console.log('PAGE ERROR:', error.message))
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.waitForFunction('window.__ready === true')
    fs.mkdirSync(SHOT_DIR, { recursive: true })

    const shot = async name => {
        const box = await page.evaluate(() => document.getElementById('frame').getBoundingClientRect().toJSON())
        await page.screenshot({
            path: path.join(SHOT_DIR, `${name}.png`),
            clip: { x: 0, y: 0, width: Math.min(box.right, page.viewportSize().width), height: box.bottom },
        })
    }

    const dump = {}
    const baseline = BASELINE ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : null
    const colorLog = []

    for (const mode of MODES) {
        for (const layout of LAYOUTS) {
            await page.setViewportSize({ width: layout.viewportWidth, height: 400 })
            for (const context of CONTEXTS) {
                const tag = `${mode} ${layout.name} ${context.name}`
                const m = await page.evaluate(args => window.__render(args), {
                    mode,
                    viewportWidth: layout.viewportWidth,
                    containerWidth: layout.containerWidth,
                    projectIndex: context.index,
                })
                dump[tag] = geometry(m)
                if (!DUMP) checkOutline(tag, m)
                if (baseline && baseline[tag]) compareGeometry(tag, geometry(m), baseline[tag])
                colorLog.push({
                    tag,
                    outline: m.border.top,
                    fill: m.selectedFill,
                    source: m.borderColorSource,
                    fillSource: m.selectedFillSource,
                })
                await shot(`${mode}-${layout.name}-${context.name}`)
            }

            if (DUMP) continue
            // Project switches on one mount: All Projects -> yellow -> red -> default -> All Projects.
            await page.evaluate(args => window.__render(args), {
                mode,
                viewportWidth: layout.viewportWidth,
                containerWidth: layout.containerWidth,
                projectIndex: -1,
            })
            const seen = []
            for (const index of [0, 1, 2, -1, 1]) {
                const m = await page.evaluate(i => window.__project(i), index)
                const tag = `${mode} ${layout.name} switch to ${CONTEXTS.find(c => c.index === index).name}`
                checkOutline(tag, m)
                seen.push(m.border.top)
                if (mode === 'light' && layout.name === 'desktop' && index === 1)
                    await shot('light-desktop-switched-to-red')
            }
            check(
                `${mode} ${layout.name}: each context has its own outline colour`,
                new Set(seen.slice(0, 4)).size === 4,
                seen.join(' | ')
            )

            // A selection that sits in the More menu on a phone: More carries the fill, the outline follows.
            const wiki = await page.evaluate(args => window.__render(args), {
                mode,
                viewportWidth: layout.viewportWidth,
                containerWidth: layout.containerWidth,
                projectIndex: 1,
                section: 'ROOT_WIKI',
            })
            checkOutline(`${mode} ${layout.name} project-red, Wiki selected`, wiki)
        }
    }

    await browser.close()
    server.close()

    if (DUMP) {
        fs.writeFileSync(DUMP, JSON.stringify(dump, null, 2))
        console.log(`geometry written to ${DUMP}`)
        return
    }
    fs.writeFileSync(path.join(SHOT_DIR, 'colors.json'), JSON.stringify(colorLog, null, 2))
    const failed = results.filter(r => !r.ok)
    console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
    process.exit(failed.length ? 1 : 0)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
