/**
 * AT-3217 browser-level check: the Google Calendar block of a project card at narrow width.
 *
 * Reported (screenshot 1130x858 px at 144 dpi = 565x429 CSS px; project body 466 CSS px):
 *   - the goal header's metadata chips ran past the card's LEFT border (no wrap, right-anchored)
 *   - the "General tasks" header drew an empty progress box and a doubled outline
 *   - a long calendar title wrapped its second line under the time badge, not under the title
 *
 * Real Chromium, real components (see harness.entry.js), synthetic data, no network. For every
 * width it asserts, from the DOM:
 *   - every goal chip and the avatar sit inside the goal header, chip rows 8px apart, no overlaps
 *   - the progress fill stays inside the header and is `progress`% of its width
 *   - the General tasks header has no progress box and exactly one outline
 *   - every wrapped title line of a calendar task starts at the title's first word, not under the
 *     time badge; checkbox, badge and first line share a line; no word under a trailing chip
 *   - no page errors
 *   - follow-up 2: Gmail "Email" badge rows (dark mode, ~570px row): the first line sits beside the
 *     badge, every wrapped line starts directly below the badge's LEFT edge (not under the first
 *     word), a click on the badge still opens the mail and nothing else
 *   - follow-up: ordinary rows (no leading chip; inline links, trailing estimate/ID badges) and every
 *     chip row start their first title line beside the checkbox: the words column sits at the top
 *     of the title row, never on a flex line of its own (the "phantom first line")
 *
 * The page carries the app template's `* { flex-basis: auto !important }` reset (APP_RESET_CSS);
 * without it the phantom line does not reproduce.
 *
 * Requirements: Node 22, (cd web-bundler && npm install), cp -R -f replacement_node_modules/*
 * node_modules/, npx playwright install chromium.  Usage: node browser-tests/at3217/run.js
 * Screenshots + report.json: browser-tests/at3217/.build/ (or $AT3217_SHOTS).
 * AT3217_REPORT_ONLY=1 prints the measurements without failing (used for the "before" run).
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const SHOTS = process.env.AT3217_SHOTS || BUILD_DIR
const REPORT_ONLY = !!process.env.AT3217_REPORT_ONLY

// AT-3217 follow-up — the app's HTML template resets EVERY element with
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
<title>AT-3217</title>
<style>
  ${APP_RESET_CSS}
  html, body, #root { margin:0; padding:0; height:100%; box-sizing:border-box; background:var(--ad-AppBackground, #fff); }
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
            process.env.AT3217_MODE || 'development',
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

// 466 = the screenshot's project body (932 physical px / 2). 360 = phone-like narrow column,
// 900 = a roomy desktop column. `deviceScaleFactor: 2` matches the reported Retina capture.
const CONFIGS = [
    { name: 'de-466', width: 466, progress: 'dynamic:89' },
    { name: 'de-900', width: 900, progress: 'dynamic:89' },
    { name: 'de-360', width: 360, progress: 'dynamic:89' },
    { name: 'de-466-0pct', width: 466, progress: '0' },
    { name: 'de-900-short', width: 900, progress: 'dynamic:89', goal: 'short', besideTitle: true },
    { name: 'de-466-short', width: 466, progress: 'dynamic:89', goal: 'short' },
    // Follow-up 2 — the Messages (Nachrichten) Email-badge report: dark mode, task row ~570 CSS px
    // wide (project body 586 → rows 570). Also clicks the Email badge.
    { name: 'dark-586-email', width: 586, progress: 'dynamic:89', theme: 'dark', clickEmailBadge: true },
    { name: 'dark-360-email', width: 360, progress: 'dynamic:89', theme: 'dark' },
]

// Runs in the page: geometry of the three reported areas.
function measure() {
    const box = node => {
        const { left, top, right, bottom, width, height } = node.getBoundingClientRect()
        return { left, top, right, bottom, width, height }
    }
    const visible = node => {
        const r = node.getBoundingClientRect()
        return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== 'hidden'
    }
    // Where the first glyph of `node`'s text is drawn.
    const textLeft = node => {
        const range = document.createRange()
        range.selectNodeContents(node)
        const rects = [...range.getClientRects()].filter(r => r.width > 0)
        return rects.length ? Math.min(...rects.map(r => r.left)) : null
    }
    const intersects = (a, b, t = 1) =>
        a.left < b.right - t && a.right > b.left + t && a.top < b.bottom - t && a.bottom > b.top + t

    // ---- goal header
    const header = document.querySelector('[id^="goal_container_proj-1_goal-1"]')
    const headerBox = box(header)
    const swipeRow = header.parentElement
    const rowBox = box(swipeRow)
    const tags = document.getElementById('social_tags_proj-1_goal-1')
    const chips = tags
        ? [...tags.children].filter(n => !n.id && visible(n)).map(n => ({ ...box(n), text: n.innerText }))
        : []
    const chipRows = [...new Set(chips.map(c => Math.round(c.top)))].sort((a, b) => a - b)
    const chipOverlaps = []
    chips.forEach((a, i) => chips.slice(i + 1).forEach(b => intersects(a, b) && chipOverlaps.push([a.text, b.text])))
    // The progress fill is the absolutely positioned sibling with a percentage/fixed width; find it
    // as the swipe row child whose left is the row's left and whose height equals the row's.
    const fill = [...swipeRow.children]
        .map(n => ({ node: n, b: box(n), bg: getComputedStyle(n).backgroundColor }))
        .find(
            ({ node, b, bg }) =>
                node !== header &&
                getComputedStyle(node).position === 'absolute' &&
                bg !== 'rgba(0, 0, 0, 0)' &&
                Math.abs(b.left - rowBox.left) < 1 &&
                b.width < rowBox.width - 1
        )
    const titleNode = document.getElementById('social_text_proj-1_goal-1')
    const progressText = [...swipeRow.querySelectorAll('div')].map(n => n.innerText).find(t => /^\d+%$/.test(t || ''))

    // ---- general header
    const general = document.getElementById('general-header').firstElementChild
    const generalBox = box(general)
    const generalBorders = [general, ...general.querySelectorAll('div')].filter(n => {
        const s = getComputedStyle(n)
        return (
            parseFloat(s.borderTopWidth) > 0 && parseFloat(s.borderLeftWidth) > 0 && box(n).width > generalBox.width - 4
        )
    }).length
    const emptyBoxes = [...general.querySelectorAll('div')].filter(n => {
        const b = box(n)
        return b.width > 40 && b.width < 70 && b.height > 25 && b.height < 40 && !n.innerText.trim()
    }).length
    const generalText = [...general.querySelectorAll('div')].find(
        n => /General tasks|Allgemeine/.test(n.innerText) && !n.children.length
    )

    // ---- calendar task rows
    const rows = window.__taskIds.map(id => {
        const line = document.getElementById(`line-${id}`)
        const endMarker = document.querySelector(
            `[id^="social_text_proj-1_${id}_"]:not([id$="__text_start"]):not([id^="social_text_container"])`
        )
        const startMarker = document.querySelector(`[id^="social_text_proj-1_${id}_"][id$="__text_start"]`)
        // The title TEXT only (never the leading chips): text rects between the two markers, the
        // way the completion sweep measures it. One rect per text run, so group them into lines.
        const range = document.createRange()
        range.setStartAfter(startMarker)
        range.setEndBefore(endMarker)
        const textRects = []
        // A word's own box (a link chip's left edge, not its glyph after the chip padding): the
        // words column's direct child that holds the text node.
        const column = startMarker.parentElement
        const itemOf = node => {
            let item = node.parentElement
            while (item && item.parentElement !== column) item = item.parentElement
            return item || node.parentElement
        }
        const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT)
        while (walker.nextNode()) {
            const node = walker.currentNode
            if (!range.intersectsNode(node) || !node.textContent.trim()) continue
            const r = document.createRange()
            r.selectNodeContents(node)
            ;[...r.getClientRects()].forEach(rect => {
                if (rect.width > 0)
                    textRects.push({
                        ...box({ getBoundingClientRect: () => rect }),
                        itemLeft: box(itemOf(node)).left,
                        text: node.textContent,
                    })
            })
        }
        const words = textRects
        // The clipping title box: SocialText's <Text>, which carries the max height.
        let clipNode = endMarker.parentElement
        while (clipNode && getComputedStyle(clipNode).maxHeight === 'none') clipNode = clipNode.parentElement
        const clipBottom = clipNode ? box(clipNode).bottom : Infinity
        const calendarChip = [...line.querySelectorAll('[tabindex="0"]')].find(d =>
            /\d\d:\d\d - \d\d:\d\d$/.test(d.innerText.trim())
        )
        // The Gmail "Email" badge (GmailTag: a touchable with the envelope icon and the label).
        const emailBadgeNode = [...line.querySelectorAll('[aria-label="social-text-block"]')].find(d =>
            /E-?Mail/i.test(d.innerText.trim())
        )
        const checkbox =
            line.querySelector('[id^="checkbox"], [data-testid*="checkbox"]') ||
            [...line.querySelectorAll('div')].find(d => {
                const b = box(d)
                return b.width >= 20 && b.width <= 26 && Math.abs(b.width - b.height) < 1
            })
        const tagsNode = document.getElementById(`social_tags_proj-1_${id}`)
        const tagChips = tagsNode ? [...tagsNode.children].filter(visible).map(box) : []
        const lineTops = words
            .map(w => w.top)
            .sort((a, b) => a - b)
            .filter((top, i, tops) => i === 0 || top - tops[i - 1] > 12)
        const firstWord = words[0]
        // Where wrapped lines must start: the title column (the words' own container under the
        // hanging indent). An inline reminder chip sits at its start, ahead of the first word.
        const columnLeft = box(startMarker.parentElement).left
        const lineStarts = lineTops.map(top =>
            Math.min(...words.filter(w => Math.abs(w.top - top) <= 12).map(w => w.itemLeft))
        )
        return {
            id,
            lines: lineTops.length,
            lineStarts,
            firstWordLeft: firstWord && firstWord.itemLeft,
            columnLeft,
            // The words column and the row that holds it beside the leading chips: a column below
            // the row's top is the "phantom first line" (AT-3217 follow-up).
            column: box(column),
            titleRow: box(column.parentElement),
            leadingChips: (() => {
                const chips = line.querySelector('[data-title-leading-chips="true"]')
                return chips ? { ...box(chips), empty: !chips.children.length } : null
            })(),
            columnFirst: box(startMarker.parentElement.firstElementChild),
            badge: calendarChip && box(calendarChip),
            emailBadge: emailBadgeNode && box(emailBadgeNode),
            emailBadgeOverlap: emailBadgeNode
                ? words.filter(w => intersects(w, box(emailBadgeNode))).map(w => w.text)
                : [],
            checkbox: checkbox && box(checkbox),
            firstLineTop: firstWord && firstWord.top,
            firstWordBox: firstWord,
            // Only words the title box actually shows (a title over three lines is cut with "...").
            overlaps: words
                .filter(w => w.top < clipBottom - 2)
                .filter(w => tagChips.some(c => intersects(w, c)))
                .map(w => w.text),
            hiddenWords: words.filter(w => w.top >= clipBottom - 2).length,
            badgeOverlap: calendarChip ? words.filter(w => intersects(w, box(calendarChip))).map(w => w.text) : [],
            row: box(line),
            tagChips,
        }
    })

    return {
        goal: {
            header: headerBox,
            row: rowBox,
            chips,
            chipRows,
            chipOverlaps,
            fill: fill && fill.b,
            title: titleNode && box(titleNode),
            progressText,
        },
        general: {
            box: generalBox,
            outlines: generalBorders,
            emptyBoxes,
            textLeft: generalText && textLeft(generalText),
            goalTitleLeft: textLeft(document.getElementById('social_text_proj-1_goal-1').parentElement),
        },
        rows,
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
    }
}

async function run() {
    if (!process.env.AT3217_SKIP_BUILD) {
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

    for (const config of CONFIGS) {
        const context = await browser.newContext({
            viewport: { width: Math.max(config.width + 48, 520), height: 1600 },
            deviceScaleFactor: 2,
            locale: 'de-DE',
        })
        const page = await context.newPage()
        const errors = []
        page.on('pageerror', e => errors.push(String(e)))
        await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort())
        await page.goto(
            `${base}?w=${config.width}&progress=${encodeURIComponent(config.progress)}&goal=${
                config.goal || ''
            }&theme=${config.theme || ''}`
        )
        await page.waitForFunction(() => window.__ready && document.getElementById('social_tags_proj-1_goal-1'))
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(800)
        const report = await page.evaluate(measure)
        await page
            .locator('#project-column')
            .screenshot({ path: path.join(SHOTS, `${config.name}.png`), style: HIDE_EMULATOR_BANNER })
        await page
            .locator('#email-tasks')
            .screenshot({ path: path.join(SHOTS, `${config.name}-email.png`), style: HIDE_EMULATOR_BANNER })
        results.push({ config, report, errors })

        // Follow-up 2 — the Email badge keeps its own click: it opens the mail (window.open,
        // stubbed here so nothing leaves the page) and nothing else.
        if (config.clickEmailBadge) {
            await page.evaluate(() => {
                window.__opened = []
                window.open = (...args) => window.__opened.push(args)
            })
            const badge = page.locator('#line-email-long [aria-label="social-text-block"]', { hasText: 'Email' })
            await badge.click()
            await page.waitForTimeout(300)
            const opened = await page.evaluate(() => window.__opened)
            if (opened.length !== 1 || !/mail\.google\.com/.test(decodeURIComponent(opened[0][0])))
                failures.push(`${config.name}: Email badge click opened ${JSON.stringify(opened)}`)
            const editors = await page
                .locator('#line-email-long [contenteditable="true"], #line-email-long textarea')
                .count()
            if (editors) failures.push(`${config.name}: Email badge click put the task into edit mode`)
        }

        const fail = msg => failures.push(`${config.name}: ${msg}`)
        const { goal, general, rows } = report
        const tol = 1
        if (report.pageOverflow) fail('page overflows horizontally')
        // Goal header
        goal.chips.forEach(c => {
            if (c.left < goal.row.left - tol || c.right > goal.row.right + tol)
                fail(
                    `goal chip "${c.text}" outside header horizontally (${c.left}-${c.right} vs ${goal.row.left}-${goal.row.right})`
                )
            if (c.top < goal.row.top - tol || c.bottom > goal.row.bottom + tol)
                fail(`goal chip "${c.text}" outside header vertically`)
        })
        if (goal.chipOverlaps.length) fail(`goal chips overlap: ${JSON.stringify(goal.chipOverlaps)}`)
        for (let i = 1; i < goal.chipRows.length; i++) {
            const prevBottom = Math.max(
                ...goal.chips.filter(c => Math.round(c.top) === goal.chipRows[i - 1]).map(c => c.bottom)
            )
            const gap = goal.chipRows[i] - prevBottom
            if (Math.abs(gap - 8) > 1.5) fail(`chip row gap ${gap.toFixed(1)}px, expected 8`)
        }
        if (goal.title && goal.chips.some(c => intersects(c, goal.title))) fail('goal chip overlaps the title')
        // A short title keeps the one-row layout: chips beside the title, header one line tall.
        if (config.besideTitle && (goal.chipRows.length !== 1 || goal.chips[0].top > goal.title.bottom))
            fail('chips should sit beside a short title')
        if (!goal.fill) fail('no progress fill found')
        else {
            if (
                goal.fill.right > goal.row.right + tol ||
                goal.fill.bottom > goal.row.bottom + tol ||
                goal.fill.top < goal.row.top - tol
            )
                fail('progress fill leaves the header')
            const pct = Number(config.progress.split(':').pop())
            if (pct > 0) {
                const ratio = (goal.fill.width / goal.row.width) * 100
                if (Math.abs(ratio - pct) > 1) fail(`progress fill ${ratio.toFixed(1)}% of header, expected ${pct}%`)
            }
        }
        // General tasks header
        if (general.emptyBoxes) fail(`general header renders ${general.emptyBoxes} empty progress box(es)`)
        if (general.outlines > 1) fail(`general header draws ${general.outlines} outlines`)
        if (Math.abs(general.textLeft - general.goalTitleLeft) > 1)
            fail(`general title starts at ${general.textLeft}, goal title at ${general.goalTitleLeft}`)
        // Calendar rows
        rows.forEach(r => {
            if (r.badgeOverlap.length) fail(`${r.id}: words overlap the time badge`)
            if (r.overlaps.length) fail(`${r.id}: words under trailing chips: ${r.overlaps.join(' ')}`)
            if (
                config.width <= 466 &&
                r.lines < 2 &&
                ['cal-long', 'cal-very-long', 'cal-reminder', 'priority-long'].includes(r.id)
            )
                fail(`${r.id}: expected a wrapped title`)
            if (config.width <= 466 && r.lines < 2 && ['plain-links', 'plain-estimate'].includes(r.id))
                fail(`${r.id}: expected a wrapped title`)
            if (r.badge && r.firstWordLeft < r.badge.right) fail(`${r.id}: first word left of the time badge`)
            // AT-3217 follow-up — no phantom first line: the first title line sits beside the
            // checkbox. The words column starts at the top of the title row (not on a flex line of
            // its own below the leading chips), and the first line is centred on the checkbox.
            const first = r.id === 'cal-reminder' || r.id.startsWith('email-') ? r.columnFirst : r.firstWordBox
            if (r.column.top > r.titleRow.top + 1)
                fail(`${r.id}: words column starts ${(r.column.top - r.titleRow.top).toFixed(1)}px below the title row`)
            if (r.checkbox && first) {
                const checkboxMid = r.checkbox.top + r.checkbox.height / 2
                const firstMid = first.top + first.height / 2
                if (Math.abs(checkboxMid - firstMid) > 3)
                    fail(`${r.id}: first title line not beside the checkbox (${checkboxMid} vs ${firstMid})`)
            } else fail(`${r.id}: checkbox or first word not found`)
            // Wrapped lines of an ordinary title start where its first line starts.
            const isEmail = r.id.startsWith('email-')
            if (!r.badge && r.id !== 'cal-reminder' && !isEmail && Math.abs(r.firstWordLeft - r.columnLeft) > 1.5)
                fail(`${r.id}: first word at ${r.firstWordLeft}, column at ${r.columnLeft}`)
            // Follow-up 2 — the Email badge leads the words column; the first word follows it on
            // the same line, and wrapped lines start at the badge's LEFT edge.
            if (isEmail) {
                if (!r.emailBadge) fail(`${r.id}: no Email badge`)
                else {
                    if (Math.abs(r.emailBadge.left - r.columnLeft) > 1.5)
                        fail(`${r.id}: Email badge at ${r.emailBadge.left}, words column at ${r.columnLeft}`)
                    if (r.emailBadgeOverlap.length) fail(`${r.id}: words overlap the Email badge`)
                    const badgeMid = r.emailBadge.top + r.emailBadge.height / 2
                    const wordMid = r.firstWordBox.top + r.firstWordBox.height / 2
                    if (Math.abs(badgeMid - wordMid) > 3)
                        fail(`${r.id}: first word not beside the Email badge (${badgeMid} vs ${wordMid})`)
                    if (r.firstWordLeft < r.emailBadge.right) fail(`${r.id}: first word left of the Email badge`)
                    if (r.checkbox) {
                        const checkboxMid = r.checkbox.top + r.checkbox.height / 2
                        if (Math.abs(checkboxMid - badgeMid) > 3)
                            fail(`${r.id}: Email badge not beside the checkbox (${checkboxMid} vs ${badgeMid})`)
                    }
                }
                if (config.width <= 600 && r.id !== 'email-short' && r.lines < 2)
                    fail(`${r.id}: expected a wrapped title`)
                if (r.id === 'email-short' && config.width >= 466 && r.lines !== 1)
                    fail(`${r.id}: short title should be one line`)
            }
            // Wrapped lines start where the title starts: at its first word, or - with the inline
            // reminder chip ahead of the words (AT-2598) - at the title column, right of the badge;
            // with the Email badge, directly below the badge's left edge.
            const titleStart =
                r.id === 'cal-reminder' ? r.columnLeft : isEmail && r.emailBadge ? r.emailBadge.left : r.firstWordLeft
            if (r.badge && titleStart < r.badge.right) fail(`${r.id}: title column starts under the time badge`)
            r.lineStarts.forEach((x, i) => {
                if (i > 0 && Math.abs(x - titleStart) > 1.5)
                    fail(`${r.id}: line ${i + 1} starts at ${x.toFixed(1)}, title at ${titleStart.toFixed(1)}`)
            })
            if (r.badge && r.firstWordBox) {
                // The first item of the title line: the first word, or the inline reminder chip.
                const first = r.id === 'cal-reminder' ? r.columnFirst : r.firstWordBox
                const badgeMid = r.badge.top + r.badge.height / 2
                const wordMid = first.top + first.height / 2
                if (Math.abs(badgeMid - wordMid) > 2)
                    fail(`${r.id}: badge not centred on the first title line (${badgeMid} vs ${wordMid})`)
            }
            r.tagChips.forEach(c => {
                if (c.right > r.row.right + tol || c.bottom > r.row.bottom + tol) fail(`${r.id}: trailing chip clipped`)
            })
        })
        if (errors.length) fail(`page errors: ${errors.join(' | ')}`)
        await context.close()
    }

    // Live resize of a fluid column (900 → 466 → 360 → 900 CSS px): the chips move between
    // "beside the title" and "own line" without spilling, and settle (no toggle loop).
    {
        const context = await browser.newContext({ viewport: { width: 950, height: 900 }, deviceScaleFactor: 1 })
        const page = await context.newPage()
        const errors = []
        page.on('pageerror', e => errors.push(String(e)))
        await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort())
        await page.goto(`${base}?w=0&goal=short`)
        await page.waitForFunction(() => window.__ready && document.getElementById('social_tags_proj-1_goal-1'))
        await page.evaluate(() => document.fonts.ready)
        for (const width of [950, 514, 408, 950]) {
            await page.setViewportSize({ width, height: 900 })
            await page.waitForTimeout(600)
            const heights = []
            for (let i = 0; i < 4; i++) {
                heights.push(
                    await page.evaluate(
                        () =>
                            document.querySelector('[id^="goal_container_proj-1_goal-1"]').getBoundingClientRect()
                                .height
                    )
                )
                await page.waitForTimeout(150)
            }
            const report = await page.evaluate(measure)
            const name = `resize-${width}`
            if (new Set(heights).size > 1) failures.push(`${name}: goal header keeps changing height ${heights}`)
            report.goal.chips.forEach(c => {
                if (c.left < report.goal.row.left - 1 || c.right > report.goal.row.right + 1)
                    failures.push(`${name}: goal chip "${c.text}" outside header`)
                if (c.bottom > report.goal.row.bottom + 1) failures.push(`${name}: goal chip "${c.text}" below header`)
            })
            results.push({ config: { name, width }, report, errors })
        }
        if (errors.length) failures.push(`resize: page errors: ${errors.join(' | ')}`)
        await context.close()
    }

    await browser.close()
    server.close()
    fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify(results, null, 2))
    function intersects(a, b, t = 1) {
        return a.left < b.right - t && a.right > b.left + t && a.top < b.bottom - t && a.bottom > b.top + t
    }
    if (failures.length) {
        console.log(`\n${failures.length} finding(s):\n - ${failures.join('\n - ')}`)
        if (!REPORT_ONLY) process.exit(1)
    } else {
        console.log('AT-3217: all checks passed')
    }
}

run().catch(error => {
    console.error(error)
    process.exit(1)
})
