/**
 * AT-3447 browser-level test — the phone's section tabs and the text filter below them.
 *
 * Measured in Chromium with the app's fonts and its `flex-basis: auto !important` reset, at phone widths,
 * in every language and mode, for every section:
 * - one row of tabs, all inside it, none overlapping, each at least 40px; only the current section has a
 *   name, never cut off, and every tab has an accessible name;
 * - at 344px (a 390px phone, and the iPhone Duo's closed screen) five sections are inline;
 * - no card; the tabs start and end with the line above; the filter is one line of named options;
 * - a selection inside "…" shows there with its name; "…" opens the bottom sheet and picking works;
 * - where every name fits (a wide split) all names show; on desktop the filter stands
 *   beside the tabs instead of below (AT-3448).
 * Screenshots go to the given directory (default `.build/`).
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage: node browser-tests/at3447/run.js [screenshotDir]
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const FONTS_DIR = path.join(ROOT, 'assets', 'fonts')
const SHOT_DIR = process.argv[2] ? path.resolve(process.argv[2]) : BUILD_DIR

// The app's index.html resets every element to `flex-basis: auto !important`; the harness must too,
// or a layout that only works without it would pass here.
const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>AT-3447 phone section tabs</title>
<style>
* { flex-basis: auto !important; }
@font-face{font-family:'Roboto-Regular';src:url(/fonts/Roboto-Regular.ttf)}
@font-face{font-family:'Roboto-Medium';src:url(/fonts/Roboto-Medium.ttf)}
@font-face{font-family:'alldone';src:url(/fonts/alldone.ttf)}
html,body,#root{margin:0;padding:0;box-sizing:border-box}
</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

const SECTIONS = [
    'ROOT_TASKS',
    'ROOT_GOALS',
    'ROOT_NOTES',
    'ROOT_CONTACTS',
    'ROOT_ARTIFACTS',
    'ROOT_CHATS',
    'ROOT_WIKI',
]
const WIDTHS = [
    { viewportWidth: 466, width: 344 },
    { viewportWidth: 430, width: 398 },
    { viewportWidth: 390, width: 358 },
    { viewportWidth: 375, width: 343 },
    { viewportWidth: 320, width: 288 },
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

function checkPhone(tag, m, section) {
    const tops = new Set(m.tabs.map(tab => Math.round(tab.box.top)))
    const inside = m.tabs.every(tab => tab.box.left >= m.line.left - 0.5 && tab.box.right <= m.line.right + 0.5)
    const apart = m.tabs.every((tab, i) => i === 0 || tab.box.left >= m.tabs[i - 1].box.right - 0.5)
    check(
        `${tag}: one row inside the line's width, no overlap`,
        m.tabs.length > 1 && tops.size === 1 && inside && apart
    )
    check(
        `${tag}: every tab is at least 40x40`,
        m.tabs.every(tab => tab.box.width >= 39.5 && tab.box.height >= 39.5)
    )
    const current = m.tabs.filter(tab => tab.current === 'page')
    const named = m.tabs.filter(tab => tab.text)
    check(
        `${tag}: only the current section is named, in full`,
        current.length === 1 && named.length === 1 && named[0] === current[0] && !named[0].truncated,
        named.map(tab => tab.text).join(', ')
    )
    check(
        `${tag}: every tab has an accessible name`,
        m.tabs.every(tab => tab.ariaLabel)
    )
    check(`${tag}: no card`, !m.card)
    check(`${tag}: 12px below the line`, Math.abs(m.tabs[0].box.top - m.line.bottom - 12) < 0.6)
    if (section === 'ROOT_WIKI') {
        check(`${tag}: no filter`, !m.filter)
        return
    }
    // Spanish on a 320px phone is the one combination too long for a line: it wraps, nothing is cut.
    const maxRows = tag.startsWith('288px') && tag.includes(' es ') ? 2 : 1
    const rows = new Set((m.filter ? m.filter.options : []).map(option => Math.round(option.box.top)))
    check(
        `${tag}: the filter is a left-aligned line of named options, one pressed`,
        m.filter &&
            rows.size <= maxRows &&
            Math.abs(m.filter.options[0].box.left - m.line.left - 2) < 0.6 &&
            m.filter.options.every(option => /[A-Za-z]{3}/.test(option.text)) &&
            m.filter.options.filter(option => option.pressed === 'true').length === 1 &&
            m.filter.options.every(option => option.box.right <= m.line.right + 0.5),
        m.filter && m.filter.options.map(option => option.text).join(' | ')
    )
}

async function main() {
    build()
    const server = await serve()
    const { chromium } = require('playwright')
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const page = await browser.newPage({ viewport: { width: 466, height: 700 }, deviceScaleFactor: 2 })
    const errors = []
    page.on('pageerror', error => {
        errors.push(error.message)
        console.log('PAGE ERROR:', error.message)
    })
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.waitForFunction('window.__ready === true')
    fs.mkdirSync(SHOT_DIR, { recursive: true })
    const render = async options => {
        await page.setViewportSize({ width: options.viewportWidth, height: 700 })
        return page.evaluate(o => window.__render(o), options)
    }
    const shot = async name => {
        const box = await page.evaluate(() => document.getElementById('frame').getBoundingClientRect().toJSON())
        await page.screenshot({
            path: path.join(SHOT_DIR, `${name}.png`),
            clip: { x: 0, y: 0, width: Math.min(box.right, page.viewportSize().width), height: box.bottom },
        })
    }

    for (const mode of ['light', 'dark']) {
        for (const size of WIDTHS) {
            for (const language of ['de', 'en', 'es']) {
                for (const section of SECTIONS) {
                    const m = await render({ ...size, mode, language, section })
                    const tag = `${size.width}px ${mode} ${language} ${section}`
                    checkPhone(tag, m, section)
                    if (size.width === 344 && language === 'de') {
                        const inline = m.tabs.map(tab => tab.id).filter(id => id !== 'section-more')
                        check(
                            `${tag}: five sections inline`,
                            inline.join() === SECTIONS.slice(0, 5).join(),
                            inline.join()
                        )
                        await shot(`${mode}-344-${section}`)
                    }
                }
            }
        }
        for (const projectIndex of [0, 1, 2]) {
            await render({ ...WIDTHS[0], mode, language: 'de', section: 'ROOT_TASKS', projectIndex })
            await shot(`${mode}-344-project-${projectIndex}`)
        }
    }
    await render({ ...WIDTHS[4], mode: 'light', language: 'es', section: 'ROOT_TASKS' })
    await shot('light-288-es')

    // Height: tabs and filter with their gaps, from the line to what follows it.
    let m = await render({ ...WIDTHS[0], mode: 'light', language: 'de', section: 'ROOT_TASKS' })
    check(
        'height from the line to the list is at most 98px',
        m.below.top - m.line.bottom <= 98,
        `${m.below.top - m.line.bottom}px`
    )

    // Without a line above (All projects, Artifacts) the row keeps the card's old gap to the top bar.
    m = await render({ ...WIDTHS[2], mode: 'light', language: 'de', section: 'ROOT_ARTIFACTS', belowLine: false })
    check('without a line above: 14px of its own', Math.abs(m.tabs[0].box.top - m.host.top - 14) < 0.6)

    // Taps: a tab, a filter option, then a section out of the sheet.
    await render({ ...WIDTHS[0], mode: 'light', language: 'de', section: 'ROOT_TASKS' })
    await page.click('[data-testid="section-option-ROOT_NOTES"]')
    await page.waitForTimeout(100)
    m = await page.evaluate(() => window.__measure())
    checkPhone('after a tap on Notes', m, 'ROOT_NOTES')
    check('a tap on the notes icon opens Notes', (await page.evaluate(() => window.__selected())) === 'ROOT_NOTES')
    const before = await page.evaluate(() => window.__toggleIndex())
    await page.click('[data-testid="section-text-filter"] [aria-pressed="false"]')
    await page.waitForTimeout(100)
    const after = await page.evaluate(() => window.__toggleIndex())
    m = await page.evaluate(() => window.__measure())
    check('a tap on the other filter option selects it', before !== after && m.filter.options[after].pressed === 'true')
    await page.click('[data-testid="section-more"]')
    await page.waitForTimeout(600)
    await page.screenshot({ path: path.join(SHOT_DIR, 'light-344-sheet.png') })
    await page.click('[aria-label="Wiki"]')
    await page.waitForTimeout(300)
    m = await page.evaluate(() => window.__measure())
    check('Wiki out of the sheet is shown on More', (await page.evaluate(() => window.__selected())) === 'ROOT_WIKI')
    checkPhone('after picking Wiki', m, 'ROOT_WIKI')

    // Room for every name: all of them. Desktop (AT-3448): no card either, the filter as text on the right.
    m = await render({ viewportWidth: 810, width: 778, mode: 'light', language: 'en', section: 'ROOT_TASKS' })
    check('778px: every section with its name, no More', m.tabs.length === 7 && m.tabs.every(tab => tab.text))
    await shot('light-778')
    m = await render({ viewportWidth: 600, width: 568, mode: 'light', language: 'de', section: 'ROOT_TASKS' })
    check('568px: the tabs stay together at the left', m.tabs[m.tabs.length - 1].box.right - m.line.left <= 440.5)
    await shot('light-568')
    m = await render({ viewportWidth: 1280, width: 900, mode: 'light', language: 'de', section: 'ROOT_TASKS' })
    check(
        'desktop: no card, the filter as text beside the tabs',
        !m.card && !!m.filter && m.filter.box.left >= m.tabs[m.tabs.length - 1].box.right
    )
    await shot('light-desktop')
    check('no page errors', errors.length === 0, errors[0])

    await browser.close()
    server.close()
    const failed = results.filter(result => !result.ok)
    console.log(`\n${results.length - failed.length}/${results.length} passed`)
    if (failed.length) console.log('FAILED:\n' + failed.map(f => '  ' + f.name).join('\n'))
    process.exit(failed.length ? 1 : 0)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
