/**
 * AT-3448 browser-level check: the flat list on the task board and the goals view.
 *
 * Real Chromium, real components (harness.entry.js), synthetic data, no network. For phone, middle
 * and desktop width, light and dark, it asserts from the DOM:
 *   - nothing runs past the right edge, and nothing scrolls sideways
 *   - the strip is 44px (phone, edge to edge) or 48px high and stays at the top while its rows scroll
 *   - checkboxes and rings share one column, all titles start at one edge
 *   - a title takes at most two lines (phone, middle) or one (desktop); a cut one ends in "…"
 *   - the info line is under the title on narrow widths and beside it on desktop, without overlap
 *   - its words are 13px, its chips have no pill background; status chips keep theirs
 *   - only the focused task has the outline
 *   - the distances say the rank: 64px above a project, 40 above a heading, 24 above a row, 16
 *     between a heading and its first row (from one text's line to the next)
 *   - the next AI step and a task waiting for someone else have a sign inside a normal grey box
 *   - "Later tasks | Later tasks across all projects" is one row at the last project, with a line
 *     between the two; where it wraps, no line is left at the start of a row
 *   - no page errors
 *
 * Requirements and usage as in browser-tests/at3217/run.js. Screenshots + report.json: .build/ (or
 * $AT3448_SHOTS). AT3448_SKIP_BUILD=1 reuses the last bundle.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const SHOTS = process.env.AT3448_SHOTS || BUILD_DIR
const REPORT_ONLY = !!process.env.AT3448_REPORT_ONLY

// AT-3448 follow-up — the app's HTML template resets EVERY element with
// `* { flex-basis: auto !important; }` (web-bundler/index.html). It overrides any `flexBasis` a
// component sets, and the first version of this harness did not load it, so the hanging-indent
// column looked right here and dropped below an empty chip block in production. Copy the
// template's universal-selector rules verbatim, so the harness lays out like the shipped app.
const APP_TEMPLATE = path.join(__dirname, '..', '..', 'web-bundler', 'index.html')
const APP_RESET_CSS = (fs.readFileSync(APP_TEMPLATE, 'utf8').match(/(^|\n)\s*\*\s*\{[^}]*\}/g) || [])
    .map(rule => rule.trim())
    .join('\n')

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3448</title>
<style>
  ${APP_RESET_CSS}
  html, body, #root { margin:0; padding:0; height:100%; box-sizing:border-box; background:var(--ad-Surface, #fff); }
  body { display:flex; overflow-y:auto; }
  #root { flex-shrink:0; flex-basis:auto; flex-grow:1; display:flex; flex:1; }
  @font-face { font-family: 'Roboto-Regular'; src: url('/fonts/Roboto-Regular.ttf'); }
  @font-face { font-family: 'Roboto-Medium'; src: url('/fonts/Roboto-Medium.ttf'); }
  @font-face { font-family: 'Roboto-Bold'; src: url('/fonts/Roboto-Bold.ttf'); }
  @font-face { font-family: 'alldone'; src: url('/fonts/alldone.ttf'); }
</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

// The Firebase SDK pins a "Running in emulator mode" banner to the viewport bottom; keep it out of
// the screenshots (layout is measured without it either way).
const HIDE_EMULATOR_BANNER = '.firebase-emulator-warning { display: none !important; }'

function build() {
    const webpackBin = path.join(ROOT, 'web-bundler', 'node_modules', '.bin', 'webpack')
    if (!fs.existsSync(webpackBin)) throw new Error('web-bundler deps missing: (cd web-bundler && npm install)')
    execFileSync(
        webpackBin,
        [
            '--config',
            path.join(ROOT, 'browser-tests', 'webpack.harness.js'),
            '--mode',
            process.env.AT3448_MODE || 'development',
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
    // The fonts arrive after the first layout, as on a cold start: titles must be cut again.
    { screen: 'phone', width: 390, height: 844, slowFonts: true },
    { screen: 'phone', width: 390, height: 844, theme: 'dark' },
    { screen: 'phone', width: 320, height: 640 },
    { screen: 'middle', width: 720, height: 900 },
    { screen: 'desktop', width: 1100, height: 900 },
    { screen: 'desktop', width: 1100, height: 900, theme: 'dark' },
].flatMap(config => [
    { ...config, view: 'tasks' },
    { ...config, view: 'goals' },
    { ...config, view: 'goals', selected: true },
    { ...config, view: 'objects' },
    { ...config, view: 'later' },
])

// Runs in the page: the links after each change of the board, as rows of texts, "|" for a visible line.
async function measureLater() {
    const read = () => {
        const rows = []
        document.querySelectorAll('[data-flat-link="true"]').forEach(link => {
            const { top, left } = link.getBoundingClientRect()
            const divider = link.querySelector('[data-testid="link-divider"]').getBoundingClientRect()
            let clip = link.parentElement
            while (getComputedStyle(clip).overflowX !== 'hidden') clip = clip.parentElement
            const range = document.createRange()
            range.selectNodeContents(link.querySelector('[role="button"], [tabindex]') || link)
            const text = range.getBoundingClientRect()
            const part = {
                text: `${divider.left >= clip.getBoundingClientRect().left ? '| ' : ''}${link.innerText.trim()}`,
                left: text.left,
                right: text.right,
                project: link.closest('[id^="section-"]')?.id || '',
            }
            const row = rows.find(known => Math.abs(known.top - top) < 2)
            if (row) row.parts.push(part)
            else rows.push({ top, left, parts: [part] })
        })
        return rows.map(({ parts }) => ({
            text: parts.map(({ text }) => text).join(' '),
            left: parts[0].left,
            right: Math.max(...parts.map(({ right }) => right)),
            project: parts[parts.length - 1].project,
        }))
    }
    const after = async change => {
        window.__later(change)
        await new Promise(resolve => setTimeout(resolve, 100))
        return read()
    }
    return {
        start: read(),
        lastHidden: await after({ shown: [true, false] }),
        lastWithoutLink: await after({ links: [true, false] }),
        lastLoading: await after({ shown: [true, false], loaded: [true, false] }),
        again: await after({}),
    }
}

function checkLater(config, later) {
    const problems = []
    const own = 'Spätere Aufgaben'
    const all = 'Spätere Aufgaben in allen Projekten'
    const joined = config.width < 380 ? [own, all] : [`${own} | ${all}`]
    const wanted = {
        start: [own, ...joined],
        lastHidden: joined,
        lastWithoutLink: [own, all],
        lastLoading: [own, all],
        again: [own, ...joined],
    }
    const strip = config.screen === 'phone' ? 0 : 56
    Object.entries(wanted).forEach(([step, texts]) => {
        const found = later[step].map(({ text }) => text)
        if (JSON.stringify(found) !== JSON.stringify(texts)) problems.push(`${step}: ${JSON.stringify(found)}`)
        later[step].forEach(({ text, left, right }) => {
            if (Math.abs(left - strip - 16) > 1) problems.push(`${step}: "${text}" at ${left}`)
            if (right > config.width - strip) problems.push(`${step}: "${text}" ends at ${right}`)
        })
    })
    return problems
}

// Runs in the page.
function measure() {
    const box = node => {
        const { left, top, right, bottom, width, height } = node.getBoundingClientRect()
        return { left, top, right, bottom, width, height }
    }
    const drawn = node => {
        const { width, height } = node.getBoundingClientRect()
        return width > 0 && height > 0
    }
    const byTestId = (id, root = document) => Array.from(root.querySelectorAll(`[data-testid="${id}"]`))
    const overflow = Array.from(document.querySelectorAll('#root *'))
        .filter(
            node =>
                drawn(node) &&
                !node.closest('[data-testid*="skeleton"]') &&
                node.getBoundingClientRect().right > window.innerWidth + 0.5
        )
        .map(node => (node.id || node.getAttribute('data-testid') || node.textContent || node.tagName).slice(0, 60))
    const strips = byTestId('project-line').map(box)
    const rows = (window.__taskIds || [])
        .map(id => document.getElementById(`line-${id}`))
        .filter(Boolean)
        .map(line => {
            const marker = line.querySelector('[id^="social_text_"]')
            const items = Array.from(marker.parentElement.children).filter(node => node !== marker && drawn(node))
            const centers = []
            items.forEach(node => {
                const { top, bottom } = node.getBoundingClientRect()
                const center = (top + bottom) / 2
                if (!centers.some(known => Math.abs(known - center) <= 6)) centers.push(center)
            })
            const last = items[items.length - 1]
            const info = line.querySelector('[data-flat-info="true"]')
            const chips = Array.from(info.querySelectorAll('*')).filter(
                node => drawn(node) && !node.closest('[data-keep-pill]') && !node.closest('[data-unread-dot]')
            )
            return {
                id: line.id.slice(5),
                row: box(line),
                titleLeft: Math.min(...items.map(node => node.getBoundingClientRect().left)),
                title: {
                    top: Math.min(...items.map(node => node.getBoundingClientRect().top)),
                    right: Math.max(...items.map(node => node.getBoundingClientRect().right)),
                    bottom: Math.max(...items.map(node => node.getBoundingClientRect().bottom)),
                },
                titleCenter: centers[0],
                checkboxCenter: line.getBoundingClientRect().top + 23,
                lines: centers.length,
                cut: !!line.querySelector('[data-title-cut]'),
                hidden: line.querySelectorAll('[data-flat-title-hidden]').length,
                ellipsis: line.querySelector('[data-title-cut]') ? getComputedStyle(last, '::after').content : null,
                info: drawn(info) ? { ...box(info), text: info.innerText.replace(/\s+/g, ' ').trim() } : null,
                pills: chips.filter(
                    node => !['rgba(0, 0, 0, 0)', 'transparent'].includes(getComputedStyle(node).backgroundColor)
                ).length,
                focusOutline: byTestId('flat-focus-outline', line).length,
                stepBox: (
                    line.querySelector('[data-testid^="flat-step-box"]')?.getAttribute('data-testid') || ''
                ).slice(14),
            }
        })
    const objectRows = () => Array.from(document.querySelectorAll('[data-flat-row="row"]'))
    // Every heading and row in the order of the page, by where its text starts and ends.
    const blocks = [
        ...byTestId('project-line').map(node => ({ kind: 'project', ...box(node) })),
        ...byTestId('flat-heading-text').map(node => ({ kind: 'heading', ...box(node) })),
        ...byTestId('flat-goal-row').map(node => ({
            kind: 'row',
            top: box(node).top + 12,
            bottom: box(node).bottom - 12,
        })),
        ...rows.map(({ row }) => ({ kind: 'row', top: row.top + 12, bottom: row.bottom - 12 })),
        ...objectRows().map(node => ({ kind: 'row', top: box(node).top + 12, bottom: box(node).bottom - 12 })),
        ...Array.from(document.querySelectorAll('[data-flat-link="true"]')).map(node => ({
            kind: 'link',
            ...box(node),
        })),
    ].sort((a, b) => a.top - b.top)
    const gaps = blocks
        .slice(1)
        .map((block, index) => ({ pair: `${blocks[index].kind}>${block.kind}`, gap: block.top - blocks[index].bottom }))
    return {
        overflow,
        gaps,
        sideways: document.documentElement.scrollWidth > window.innerWidth,
        strips,
        links: Array.from(document.querySelectorAll('[data-flat-link="true"]')).map(node => {
            const range = document.createRange()
            range.selectNodeContents(node)
            return range.getBoundingClientRect().left
        }),
        rows,
        objects: objectRows().map(row => {
            const part = name => row.querySelector(`[data-flat-row="${name}"]`)
            const [title, info, right] = ['title', 'info', 'right'].map(name => part(name) && box(part(name)))
            return { row: box(row), title, info, right, text: row.innerText.replace(/\s+/g, ' ').trim() }
        }),
        rings: byTestId('goal-progress-ring').map(box),
        milestones: byTestId('flat-milestone-line').map(node => node.innerText.replace(/\s+/g, ' ').trim()),
        stripTexts: byTestId('project-line').map(node => node.innerText.replace(/\s+/g, ' ').trim()),
    }
}

function check(config, result, stuckTop) {
    const problems = []
    const expect = (ok, message) => ok || problems.push(message)
    const near = (a, b, tolerance = 1) => Math.abs(a - b) <= tolerance
    const phone = config.screen === 'phone'
    const desktop = config.screen === 'desktop'
    expect(!result.sideways && result.overflow.length === 0, `past the right edge: ${result.overflow.slice(0, 5)}`)
    expect(
        result.strips.length === (config.selected ? 1 : config.view === 'objects' ? 5 : 2),
        `strips: ${result.strips.length}`
    )
    result.strips.forEach(strip => {
        expect(near(strip.height, phone ? 44 : 48), `strip height ${strip.height}`)
        if (phone) expect(near(strip.left, 0) && near(strip.right, config.width), 'strip not edge to edge')
    })
    // AT-3449: "Later tasks" and "Show more" start where the rows do, not in line with their titles.
    result.links.forEach(left => expect(near(left - result.strips[0].left, 16), `link at ${left}`))
    expect(near(stuckTop, 0), `strip not at the top while scrolling: ${stuckTop}`)
    if (config.view !== 'objects') expect(result.rings.length > 0, 'no rings')
    const wanted = { 'row>project': 64, 'row>heading': 40, 'row>row': 24, 'heading>row': 16, 'project>heading': 24 }
    result.gaps.forEach(({ pair, gap }) => {
        // The note about automatic milestones stands between two headings of a selected project.
        if (config.selected && pair === 'row>heading') return
        if (pair in wanted) expect(near(gap, wanted[pair]), `${pair}: ${gap}px, not ${wanted[pair]}px`)
    })
    if (config.view === 'objects') {
        expect(result.objects.length === 11, `object rows: ${result.objects.length}`)
        const left = result.strips[0].left
        result.objects.forEach(({ row, title, info, right, text }) => {
            const inset = title.left - left
            expect(near(inset, 50) || near(inset, 70), `${text}: title at ${inset}`)
            expect(near(title.height, 22), `${text}: title ${title.height}px high`)
            if (info) expect(near(info.top, title.bottom + 2) && near(info.height, 20), `${text}: second line off`)
            if (right)
                expect(title.right <= right.left && right.right <= row.right - 15, `${text}: right part overlaps`)
        })
    }
    if (config.view === 'goals') expect(result.milestones.length === 2, `milestone lines: ${result.milestones}`)
    if (config.view === 'tasks') {
        expect(result.rows.length === 8, `rows: ${result.rows.length}`)
        const left = result.strips[0].left + 50
        result.rows.forEach(row => {
            const offset = Math.abs(row.titleCenter - row.checkboxCenter)
            expect(offset <= 3, `${row.id}: first title line ${offset}px off the checkbox`)
        })
        result.rows.forEach(row => {
            expect(near(row.titleLeft, left, 2), `${row.id}: title at ${row.titleLeft}, not ${left}`)
            expect(row.lines <= (desktop ? 1 : 2), `${row.id}: ${row.lines} title lines`)
            expect(row.cut === row.hidden > 0, `${row.id}: cut ${row.cut}, hidden ${row.hidden}`)
            if (row.cut) expect(/…/.test(row.ellipsis), `${row.id}: no ellipsis (${row.ellipsis})`)
            expect(row.pills === 0, `${row.id}: ${row.pills} pill backgrounds in the info line`)
            expect(row.focusOutline === (row.id === 'focus' ? 1 : 0), `${row.id}: focus outline ${row.focusOutline}`)
            if (row.info && desktop) expect(row.info.left >= row.title.right, `${row.id}: info over title`)
            if (row.info && !desktop) expect(row.info.top >= row.title.bottom - 2, `${row.id}: info not below title`)
        })
        const stepBoxes = { vm: 'ai-running', 'ai-step': 'ai', waiting: 'waiting' }
        result.rows.forEach(row =>
            expect(row.stepBox === (stepBoxes[row.id] || ''), `${row.id}: sign in the box "${row.stepBox}"`)
        )
        expect(/KI arbeitet/.test(result.rows.find(row => row.id === 'vm').info?.text), 'no words for the working AI')
        expect(/KI-Schritt/.test(result.rows.find(row => row.id === 'ai-step').info?.text), 'no words for the AI step')
        expect(!/ 0 |^0 /.test(result.rows.find(row => row.id === 'waiting').info?.text), 'says "0 comments"')
        expect(result.rows.find(row => row.id === 'long').cut, 'the long title is not cut')
        expect(result.rows.find(row => row.id === 'bare').info === null, 'a task without info has an info line')
    }
    return problems
}

async function run() {
    if (!process.env.AT3448_SKIP_BUILD) build()
    fs.mkdirSync(SHOTS, { recursive: true })
    const server = await serve()
    const browser = await requirePlaywright().chromium.launch()
    const report = []
    try {
        await Promise.all(
            CONFIGS.map(async config => {
                const name = [config.view, config.selected && 'selected', config.screen, config.width, config.theme]
                    .filter(Boolean)
                    .join('-')
                const page = await browser.newPage({
                    viewport: { width: config.width, height: config.height },
                    deviceScaleFactor: 2,
                })
                const errors = []
                page.on('pageerror', error => errors.push(error.message))
                await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort())
                if (config.slowFonts)
                    await page.route('**/fonts/*', async route => {
                        await new Promise(resolve => setTimeout(resolve, 900))
                        await route.continue()
                    })
                const query = new URLSearchParams({
                    view: config.view,
                    screen: config.screen,
                    theme: config.theme || '',
                })
                if (config.selected) query.set('selected', '1')
                await page.goto(`http://127.0.0.1:${server.address().port}/?${query}`)
                await page.addStyleTag({ content: HIDE_EMULATOR_BANNER })
                await page.waitForSelector('[data-testid="project-line"]', { timeout: 30000 })
                await page.evaluate(() => document.fonts.ready)
                await page.waitForTimeout(1500)
                await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true })
                if (config.view === 'later') {
                    const later = await page.evaluate(measureLater)
                    const found = [...checkLater(config, later), ...errors.map(error => `page error: ${error}`)]
                    report.push({ name, problems: found, later })
                    await page.close()
                    return
                }
                const result = await page.evaluate(measure)
                // Scroll 30px into the first section: its strip must stay at the top of the screen.
                await page.setViewportSize({ width: config.width, height: 200 })
                const stuckTop = await page.evaluate(async () => {
                    const strip = document.querySelector('[data-testid="project-line"]')
                    window.scrollTo(0, strip.getBoundingClientRect().top + 30)
                    document.body.scrollTop = strip.getBoundingClientRect().top + 30
                    await new Promise(resolve => setTimeout(resolve, 100))
                    return strip.getBoundingClientRect().top
                })
                const problems = [...check(config, result, stuckTop), ...errors.map(error => `page error: ${error}`)]
                report.push({ name, problems, stuckTop, ...result })
                await page.close()
            })
        )
    } finally {
        await browser.close()
        server.close()
    }
    fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify(report, null, 2))
    report.sort((a, b) => a.name.localeCompare(b.name))
    report.forEach(({ name, problems }) =>
        console.log(problems.length ? `FAIL ${name}\n  ${problems.join('\n  ')}` : `ok   ${name}`)
    )
    if (!REPORT_ONLY && report.some(({ problems }) => problems.length)) process.exitCode = 1
}

run().catch(error => {
    console.error(error)
    process.exitCode = 1
})
