/**
 * AT-3206 browser-level check: task titles wrap before the trailing badges cover them.
 *
 * Reported: in a goal's task list, medium-length titles were cut ("Check Linear and check Q…")
 * because the recurrence chip ("Jeden Arbeitstag (Mo-Fr)") and the task-ID chip sat ON TOP of the
 * title's last line, while a longer title already wrapped. Links behind the chips could not be seen
 * or clicked.
 *
 * Real Chromium, real task rows (see harness.entry.js), synthetic data, no network. For every
 * width (360 / 560 / 1000 px, German; 560 px English) and every row it asserts, from the DOM:
 *   - no visible title word intersects a badge chip
 *   - every link in a title is visible, not under a chip, and the topmost element at its centre
 *     (clickable)
 *   - rows whose title fits next to the badges stay on ONE line (short ID-only row, short title
 *     with recurrence, and at 1000 px also the reported medium titles)
 *   - the reported medium titles wrap at 560 px instead of being cut
 *   - the title keeps up to three lines of its own; only a title longer than that is cut
 *   - no page errors
 *
 * Requirements: Node 22, (cd web-bundler && npm install), cp -R -f replacement_node_modules/*
 * node_modules/, npx playwright install chromium.  Usage: node browser-tests/at3206/run.js
 * Screenshots + report.json: browser-tests/at3206/.build/ (or $AT3206_SHOTS).
 * AT3206_REPORT_ONLY=1 prints the measurements without failing (used for the "before" run).
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const SHOTS = process.env.AT3206_SHOTS || BUILD_DIR
const REPORT_ONLY = !!process.env.AT3206_REPORT_ONLY

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3206</title>
<style>
  html, body, #root { margin:0; padding:0; height:100%; box-sizing:border-box; background:#fff; }
  body { display:flex; overflow-y:auto; }
  #root { flex-shrink:0; flex-basis:auto; flex-grow:1; display:flex; flex:1; }
  @font-face { font-family: 'Roboto-Regular'; src: url('/fonts/Roboto-Regular.ttf'); }
  @font-face { font-family: 'Roboto-Medium'; src: url('/fonts/Roboto-Medium.ttf'); }
  @font-face { font-family: 'Roboto-Bold'; src: url('/fonts/Roboto-Bold.ttf'); }
  @font-face { font-family: 'alldone'; src: url('/fonts/alldone.ttf'); }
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
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
    fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = req.url.split('?')[0]
        // The app's real fonts, so the measured widths are the real ones (Roboto + the icon font).
        const fontsDir = path.join(ROOT, 'assets', 'fonts')
        const file = url.startsWith('/fonts/')
            ? path.join(fontsDir, path.basename(url))
            : path.join(BUILD_DIR, url === '/' ? 'index.html' : url)
        if (
            !(file.startsWith(BUILD_DIR) || file.startsWith(fontsDir)) ||
            !fs.existsSync(file) ||
            fs.statSync(file).isDirectory()
        ) {
            res.writeHead(404)
            res.end('not found')
            return
        }
        const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.js') ? 'application/javascript' : ''
        res.writeHead(200, type ? { 'Content-Type': type } : {})
        res.end(fs.readFileSync(file))
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

function requirePlaywright() {
    try {
        return require('playwright')
    } catch (error) {
        return require(path.join(process.env.PLAYWRIGHT_HOME || '/home/user/repro', 'node_modules', 'playwright'))
    }
}

const CONFIGS = [
    { name: 'de-360', width: 360, lang: 'de', viewport: { width: 420, height: 1400 } },
    { name: 'de-560', width: 560, lang: 'de', viewport: { width: 1280, height: 1100 } },
    { name: 'de-1000', width: 1000, lang: 'de', viewport: { width: 1280, height: 1100 } },
    { name: 'en-560', width: 560, lang: 'en', viewport: { width: 1280, height: 1100 } },
]

async function run() {
    if (!process.env.AT3206_SKIP_BUILD) {
        fs.mkdirSync(BUILD_DIR, { recursive: true })
        build()
    }
    fs.mkdirSync(SHOTS, { recursive: true })
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}/`
    const { chromium } = requirePlaywright()
    const browser = await chromium.launch()
    const failures = []
    const results = []
    const check = (label, ok, detail = '') => {
        results.push(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`)
        if (!ok) failures.push(label)
    }
    const report = {}

    for (const config of CONFIGS) {
        const page = await browser.newPage({ viewport: config.viewport })
        const errors = []
        page.on('pageerror', error => error.message !== 'Event' && errors.push(error.message))
        page.on('console', message => process.env.HARNESS_DEBUG && console.log(`[console] ${message.text()}`))
        await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort())
        await page.goto(`${base}?w=${config.width}&lang=${config.lang}`)
        await page.waitForFunction(() => window.__ready === true && !!window.__rowReport('short'))
        await page.evaluate(() => document.fonts.ready)
        // Let the tag measurements (onLayout / ResizeObserver) settle.
        await page.waitForTimeout(800)

        const ids = await page.evaluate(() => window.__rowIds())
        const rows = {}
        for (const id of ids) rows[id] = await page.evaluate(taskId => window.__rowReport(taskId), id)
        report[config.name] = rows

        const column = await page.$('#task-column')
        await column.screenshot({ path: path.join(SHOTS, `${config.name}.png`) })

        const tag = `${config.name}:`
        for (const id of ids) {
            const row = rows[id]
            check(`${tag} ${id} rendered`, !!row)
            if (!row) continue
            check(`${tag} ${id} no title word under a badge`, row.overlaps.length === 0, row.overlaps.join(' '))
            for (const link of row.links) {
                // Only a title longer than its three-line box may lose a link to the cut (it is
                // then in the hidden part, never under a badge); every other link must be usable.
                if (!link.visible && id === 'very-long' && row.hiddenWords > 0) continue
                check(
                    `${tag} ${id} link visible and clickable`,
                    link.visible && link.clickable && !link.underTag,
                    JSON.stringify(link)
                )
            }
            if (id !== 'very-long') {
                check(`${tag} ${id} whole title shown`, row.hiddenWords === 0, `${row.hiddenWords} hidden`)
            }
        }
        if (config.width >= 560) {
            check(`${tag} ID-only row stays on one line`, rows.short.rowHeight <= 40, `${rows.short.rowHeight}`)
        }
        check(`${tag} short recurring row stays on one line`, rows.fits.rowHeight <= 40, `${rows.fits.rowHeight}`)
        if (config.width >= 1000) {
            for (const id of ['medium-1', 'medium-2', 'linked-end']) {
                check(`${tag} ${id} fits beside the badges on one line`, rows[id].rowHeight <= 40)
            }
        }
        if (config.width === 560) {
            // The reported rows: the title no longer fits beside the badges, so the row grows to
            // two lines (title, then the badges under it) instead of cutting the title.
            for (const id of ['medium-1', 'medium-2', 'linked-end']) {
                check(
                    `${tag} ${id} gets a second line instead of being cut`,
                    rows[id].rowHeight > rows.short.rowHeight && rows[id].hiddenWords === 0 && !rows[id].ellipsis,
                    `height ${Math.round(rows[id].rowHeight)}`
                )
            }
            // A wrapped title whose last line has room keeps its badges beside that line.
            const beside = rows['wrap-beside']
            check(
                `${tag} wrapped title with room on its last line keeps the badges beside it`,
                beside.titleLines === 2 && beside.rowHeight < rows['very-long'].rowHeight - 20,
                `${beside.titleLines} lines, height ${Math.round(beside.rowHeight)}`
            )
        }
        const veryLong = rows['very-long']
        check(
            `${tag} a title is only cut after three full lines of its own`,
            veryLong.hiddenWords === 0 || veryLong.titleLines === 3,
            `${veryLong.titleLines} lines, ${veryLong.hiddenWords} hidden`
        )
        check(`${tag} a cut title says so ("...")`, veryLong.hiddenWords === 0 || veryLong.ellipsis, veryLong.tagsText)
        check(`${tag} no page errors`, errors.length === 0, errors.join('; '))
        await page.close()
    }

    // ------------------------------------------------- live resize: wide → narrow → wide, one page
    {
        const page = await browser.newPage({ viewport: { width: 1100, height: 1200 } })
        const errors = []
        page.on('pageerror', error => error.message !== 'Event' && errors.push(error.message))
        await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort())
        await page.goto(`${base}?w=0&lang=de`)
        await page.waitForFunction(() => window.__ready === true && !!window.__rowReport('short'))
        await page.evaluate(() => document.fonts.ready)
        const snapshot = async () => {
            await page.waitForTimeout(800)
            const ids = await page.evaluate(() => window.__rowIds())
            const rows = {}
            for (const id of ids) rows[id] = await page.evaluate(taskId => window.__rowReport(taskId), id)
            return rows
        }
        const noOverlaps = rows => Object.values(rows).every(row => row && row.overlaps.length === 0)
        let rows = await snapshot()
        check(
            'resize: wide start, reported rows on one line',
            rows['medium-1'].rowHeight <= 40,
            `${rows['medium-1'].rowHeight}`
        )
        await page.setViewportSize({ width: 600, height: 1200 })
        rows = await snapshot()
        check('resize: narrowed to 600, no title under a badge', noOverlaps(rows))
        check(
            'resize: narrowed to 600, reported row grew',
            rows['medium-1'].rowHeight > 40,
            `${rows['medium-1'].rowHeight}`
        )
        await page.setViewportSize({ width: 380, height: 1400 })
        rows = await snapshot()
        check('resize: narrowed to 380, no title under a badge', noOverlaps(rows))
        await page.setViewportSize({ width: 1100, height: 1200 })
        rows = await snapshot()
        check('resize: back to wide, no title under a badge', noOverlaps(rows))
        check(
            'resize: back to wide, reported rows on one line again',
            rows['medium-1'].rowHeight <= 40 && rows.fits.rowHeight <= 40,
            `${rows['medium-1'].rowHeight}`
        )
        const heightsA = Object.values(rows).map(row => Math.round(row.rowHeight))
        await page.waitForTimeout(1000)
        const heightsB = Object.values(await snapshot()).map(row => Math.round(row.rowHeight))
        check('resize: layout is stable (no flip-flop)', JSON.stringify(heightsA) === JSON.stringify(heightsB))
        check('resize: no page errors', errors.length === 0, errors.join('; '))
        await page.close()
    }

    fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify(report, null, 2))
    await browser.close()
    server.close()

    for (const [name, rows] of Object.entries(report)) {
        console.log(`\n${name}`)
        for (const [id, row] of Object.entries(rows)) {
            if (!row) continue
            console.log(
                `  ${id.padEnd(11)} lines=${row.titleLines} height=${Math.round(row.rowHeight)} hidden=${row.hiddenWords} ` +
                    `overlaps=[${row.overlaps.join(' ')}] links=${row.links
                        .map(
                            link =>
                                `${link.visible ? 'v' : '-'}${link.clickable ? 'c' : '-'}${link.underTag ? 'U' : ''}`
                        )
                        .join(',')} tags="${row.tagsText}"`
            )
        }
    }
    console.log(`\n${results.join('\n')}`)
    if (failures.length && !REPORT_ONLY) {
        console.error(`\n${failures.length} check(s) failed`)
        process.exit(1)
    }
    console.log(REPORT_ONLY ? '\nreport only' : '\nall checks passed')
}

run().catch(error => {
    console.error(error)
    process.exit(1)
})
