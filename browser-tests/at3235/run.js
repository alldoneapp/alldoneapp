/**
 * AT-3235 browser-level check: the "General tasks" header in a real project card.
 *
 * Reported (screenshot 2026-12-08): the "General tasks: Alldone Product" header had the outlined
 * card treatment and 71px title indent of a goal row but no progress badge, so it read as a goal
 * with something missing and crowded the add-task line below it.
 *
 * Real Chromium, real components (see harness.entry.js), synthetic data, no network. For every
 * config it screenshots the project column and, for `variant=real`, asserts from the DOM:
 *   - the header is a section label: no progress box, no frame of its own around the row
 *   - the label starts where the add-task icon / task checkboxes start (not at the goal inset)
 *   - it reads "General tasks" (translated) and adds the project name ONLY where no project card
 *     line shows it (`ctx=embedded`)
 *   - one line, ellipsized, no horizontal page overflow; at most 40px tall
 *   - a divider separates it from the add-task line, which follows directly and stays visible
 *   - swiping the header still opens the postpone popup for the General tasks (task behaviour)
 *   - no page errors
 *
 * Requirements: Node 22, (cd web-bundler && npm install), cp -R -f replacement_node_modules/*
 * node_modules/, Playwright with Chromium.  Usage: node browser-tests/at3235/run.js
 * Env: AT3235_VARIANTS=real,a,b,c (default real), AT3235_PREFIX=<file prefix>,
 * AT3235_REPORT_ONLY=1 (measure without failing, used for the "before" capture),
 * AT3235_SKIP_BUILD=1, AT3235_SHOTS=<dir>.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const SHOTS = process.env.AT3235_SHOTS || BUILD_DIR
const REPORT_ONLY = !!process.env.AT3235_REPORT_ONLY
const PREFIX = process.env.AT3235_PREFIX || ''
const VARIANTS = (process.env.AT3235_VARIANTS || 'real').split(',')

// The app template resets every element with `* { flex-basis: auto !important }`; copy its
// universal-selector rules so the harness lays out like the shipped app (see at3217/run.js).
const APP_TEMPLATE = path.join(ROOT, 'web-bundler', 'index.html')
const APP_RESET_CSS = (fs.readFileSync(APP_TEMPLATE, 'utf8').match(/(^|\n)\s*\*\s*\{[^}]*\}/g) || [])
    .map(rule => rule.trim())
    .join('\n')

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3235</title>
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

const HIDE_EMULATOR_BANNER = '#firebase-emulator-warning { display: none !important; }'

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
        return require(path.join(process.env.PLAYWRIGHT_HOME || '/home/user/pw', 'node_modules', 'playwright'))
    }
}

// 360 = phone-like column, 466 = the narrow column of AT-3217, 860 = the reported desktop width
// (1742 physical px / 2), 1200 = a wide desktop column.
const BASE_CONFIGS = [
    { name: 'all-860-light', width: 860, ctx: 'all' },
    { name: 'all-860-dark', width: 860, ctx: 'all', theme: 'dark' },
    { name: 'single-860-light', width: 860, ctx: 'single' },
    { name: 'single-360-light', width: 360, ctx: 'single' },
    { name: 'all-360-dark', width: 360, ctx: 'all', theme: 'dark' },
    { name: 'single-1200-dark', width: 1200, ctx: 'single', theme: 'dark' },
    { name: 'embedded-466-light', width: 466, ctx: 'embedded' },
    { name: 'all-466-en-light', width: 466, ctx: 'all', lang: 'en' },
]

// Runs in the page.
function measure() {
    const box = n => {
        const r = n.getBoundingClientRect()
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }
    const header =
        document.querySelector('#general-header [data-testid="general-tasks-header"]') ||
        document.getElementById('general-header')
    const headerBox = box(header)
    const all = [header, ...header.querySelectorAll('*')]
    const label = all.filter(n => /General tasks|Allgemeine Aufgaben/.test(n.innerText || '')).pop()
    const labelText = header.innerText.replace(/\s+/g, ' ').trim()
    const range = document.createRange()
    range.selectNodeContents(label)
    const labelInk = range.getBoundingClientRect()
    // A frame: an element (or the swipe row) about as wide as the header with all four borders.
    const frames = all.filter(n => {
        const s = getComputedStyle(n)
        const b = box(n)
        return (
            ['Top', 'Right', 'Bottom', 'Left'].every(side => parseFloat(s[`border${side}Width`]) > 0) &&
            b.width > headerBox.width - 6
        )
    }).length
    const progressBoxes = all.filter(n => {
        const b = box(n)
        return Math.abs(b.width - 52) < 1 && Math.abs(b.height - 32) < 1
    }).length
    // A divider: a full-width-ish 1px rule (a border-bottom or a 1px tall element).
    const dividers = all.filter(n => {
        const s = getComputedStyle(n)
        const b = box(n)
        if (b.width < headerBox.width * 0.6) return false
        const ruleElement = b.height > 0 && b.height <= 1.5 && s.backgroundColor !== 'rgba(0, 0, 0, 0)'
        const bottomBorderOnly = parseFloat(s.borderBottomWidth) > 0 && parseFloat(s.borderTopWidth) === 0
        return ruleElement || bottomBorderOnly
    }).length

    const addTask = document.getElementById('general-add-task')
    const addTaskBox = box(addTask)
    const addTaskText = addTask.innerText.replace(/\s+/g, ' ').trim()
    const addIcon = [...addTask.querySelectorAll('*')]
        .map(box)
        .filter(b => b.width >= 14 && b.width <= 28 && b.height >= 14 && b.height <= 28)
        .sort((a, b) => a.left - b.left)[0]
    const firstTask = document.getElementById(`line-${window.__generalTaskIds[0]}`)
    const checkbox = [...firstTask.querySelectorAll('*')]
        .map(box)
        .filter(b => b.width >= 16 && b.width <= 26 && Math.abs(b.width - b.height) < 1)
        .sort((a, b) => a.left - b.left)[0]
    const goalTitle = document.getElementById('social_text_proj-1_goal-1')
    return {
        header: headerBox,
        labelText,
        labelLeft: labelInk.left,
        labelLines: Math.round(labelInk.height / parseFloat(getComputedStyle(label).lineHeight || '20')) || 1,
        labelEllipsized: label.scrollWidth > label.clientWidth + 1,
        labelColor: getComputedStyle(label).color,
        frames,
        progressBoxes,
        dividers,
        addTask: addTaskBox,
        addTaskText,
        addIconLeft: addIcon ? addIcon.left : null,
        checkboxLeft: checkbox ? checkbox.left : null,
        goalTitleLeft: goalTitle ? goalTitle.parentElement.getBoundingClientRect().left : null,
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
    }
}

async function swipeOpensPostpone(page) {
    const header = page.locator('#general-header')
    const b = await header.boundingBox()
    const y = b.y + b.height / 2
    await page.mouse.move(b.x + b.width - 20, y)
    await page.mouse.down()
    for (let i = 1; i <= 20; i++) await page.mouse.move(b.x + b.width - 20 - i * 12, y)
    await page.mouse.up()
    await page.waitForTimeout(600)
    return page.evaluate(() => {
        const { visible, data } = window.__store.getState().showSwipeDueDatePopup
        return { visible, multipleTasks: !!(data && data.multipleTasks), projectId: data && data.projectId }
    })
}

async function run() {
    if (!process.env.AT3235_SKIP_BUILD) {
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

    for (const variant of VARIANTS) {
        for (const config of BASE_CONFIGS) {
            const name = `${PREFIX}${variant}-${config.name}`
            const lang = config.lang || 'de'
            const context = await browser.newContext({
                viewport: { width: Math.max(config.width + 48, 420), height: 1000 },
                deviceScaleFactor: 2,
                locale: lang === 'de' ? 'de-DE' : 'en-US',
            })
            const page = await context.newPage()
            const errors = []
            page.on('pageerror', e => errors.push(String(e)))
            await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort())
            await page.goto(
                `${base}?variant=${variant}&w=${config.width}&ctx=${config.ctx}&theme=${config.theme || ''}&lang=${lang}`
            )
            await page.waitForFunction(() => window.__ready && document.getElementById('general-add-task'))
            await page.evaluate(() => document.fonts.ready)
            await page.waitForTimeout(1200)
            const report = await page.evaluate(measure)
            await page.evaluate(() =>
                [...document.querySelectorAll('body > div, body > p, #firebase-emulator-warning')]
                    .filter(n => /Running in emulator mode/.test(n.textContent || '') && n.id !== 'root')
                    .forEach(n => n.remove())
            )
            await page
                .locator('#project-column')
                .screenshot({ path: path.join(SHOTS, `${name}.png`), style: HIDE_EMULATOR_BANNER })
            if (variant === 'real') report.swipe = await swipeOpensPostpone(page)
            results.push({ name, variant, config, report, errors })
            await context.close()

            if (variant !== 'real' || REPORT_ONLY) continue
            const fail = msg => failures.push(`${name}: ${msg}`)
            const label = lang === 'de' ? 'Allgemeine Aufgaben' : 'General tasks'
            const expected = config.ctx === 'embedded' ? `${label} · Alldone Product` : label
            if (report.labelText !== expected) fail(`header reads "${report.labelText}", expected "${expected}"`)
            if (report.progressBoxes) fail(`header draws ${report.progressBoxes} progress box(es)`)
            if (report.frames) fail(`header draws ${report.frames} frame(s) of its own`)
            if (report.dividers < 1) fail('no divider under the header')
            if (report.header.height > 40.5) fail(`header is ${report.header.height}px tall`)
            if (report.checkboxLeft === null || Math.abs(report.labelLeft - report.checkboxLeft) > 1.5)
                fail(`label starts at ${report.labelLeft}, task checkbox at ${report.checkboxLeft}`)
            if (report.addIconLeft === null || Math.abs(report.labelLeft - report.addIconLeft) > 1.5)
                fail(`label starts at ${report.labelLeft}, add-task icon at ${report.addIconLeft}`)
            if (report.addTask.top < report.header.bottom - 0.5 || report.addTask.top - report.header.bottom > 8)
                fail(`add-task line is ${report.addTask.top - report.header.bottom}px below the header`)
            if (!/Neue Aufgabe hinzufügen|Add new task|Add task/i.test(report.addTaskText))
                fail(`add-task line reads "${report.addTaskText}"`)
            if (report.labelLines !== 1) fail(`label wraps to ${report.labelLines} lines`)
            if (report.pageOverflow) fail('page overflows horizontally')
            if (!report.swipe.visible || !report.swipe.multipleTasks || report.swipe.projectId !== 'proj-1')
                fail(`swipe did not open the postpone popup for the group: ${JSON.stringify(report.swipe)}`)
            if (errors.length) fail(`page errors: ${errors.join(' | ')}`)
        }
    }

    await browser.close()
    server.close()
    fs.writeFileSync(path.join(SHOTS, `${PREFIX}report.json`), JSON.stringify(results, null, 2))
    results.forEach(({ name, report, errors }) =>
        console.log(
            name,
            JSON.stringify({
                label: report.labelText,
                h: report.header.height,
                labelLeft: report.labelLeft,
                checkboxLeft: report.checkboxLeft,
                addIconLeft: report.addIconLeft,
                goalTitleLeft: report.goalTitleLeft,
                frames: report.frames,
                dividers: report.dividers,
                boxes: report.progressBoxes,
                gap: report.addTask.top - report.header.bottom,
                swipe: report.swipe,
                errors: errors.length,
            })
        )
    )
    if (failures.length) {
        console.error(`\nFAIL (${failures.length})\n` + failures.join('\n'))
        process.exit(1)
    }
    console.log(`\nPASS: ${results.length} configs`)
}

run().catch(error => {
    console.error(error)
    process.exit(1)
})
