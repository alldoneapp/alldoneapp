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
 *   - the General tasks header has no progress box and at most one outline (its position: at3235)
 *   - follow-up 3, for EVERY task row (calendar, priority, VM status, Email badge, inbox envelope,
 *     reminder, combinations, and rows without a leading chip): the chips are the title row's first
 *     items; the first title item sits beside the checkbox (no "phantom first line"); the first
 *     word follows the last chip when it fits; every wrapped line starts directly below the FIRST
 *     chip's left edge (the first word's without chips); chip slots are one title line tall; the
 *     three-line box never cuts a line in half; no word under a leading or trailing chip
 *   - badge clicks (dark-586-email): Email badge opens the mail, time badge opens the event,
 *     priority chip opens its picker; none puts the task into edit mode
 *   - no page errors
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
        // title row's direct child that holds the text node.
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
                        node,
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
        // The title row (SocialText → Content): leading chips, markers, words and spacer share it.
        const titleRowNode = startMarker.parentElement
        const lineStarts = lineTops.map(top =>
            Math.min(...words.filter(w => Math.abs(w.top - top) <= 12).map(w => w.itemLeft))
        )
        // Follow-up 3 — every leading chip (VM status, calendar time, priority, Email badge, inbox
        // envelope, reminder) is its own item of the title row, in a slot one title line tall
        // (`data-title-leading-chip`). Found WITHOUT relying on that marker, so the same check runs on
        // older layouts too: the chips of !984's hanging block (`data-title-leading-chips`) and the
        // children of every row item before the start-of-text marker (a slot holds one chip, the old
        // inline wrapper the Email badge and the reminder).
        const slots = [...titleRowNode.children].filter(n => n.dataset.titleLeadingChip === 'true')
        const precedingItems = []
        for (let n = titleRowNode.firstElementChild; n && n !== startMarker; n = n.nextElementSibling)
            precedingItems.push(n)
        const hangingBlock = line.querySelector('[data-title-leading-chips="true"]')
        const chipEntries = [
            ...(hangingBlock ? [...hangingBlock.children].map(chip => ({ chip, slot: null })) : []),
            ...precedingItems.flatMap(item =>
                [...item.children].map(chip => ({ chip, slot: item.dataset.titleLeadingChip === 'true' ? item : null }))
            ),
        ]
        const leadingChips = chipEntries
            .filter(({ chip }) => visible(chip))
            .map(({ chip, slot }) => ({
                ...box(chip),
                slot: slot && box(slot),
                text: chip.innerText.trim(),
            }))
        const rowItems = [...titleRowNode.children]
        return {
            id,
            lines: lineTops.length,
            lineStarts,
            // Pitch of the title's lines (distance between the first two text lines), when it wraps.
            titleLinePitch: lineTops.length > 1 ? lineTops[1] - lineTops[0] : null,
            firstWordLeft: firstWord && firstWord.itemLeft,
            firstWordItem: firstWord && box(itemOf(firstWord.node)),
            titleRowBox: box(titleRowNode),
            // The box SocialText puts around the row: a row below its top is a "phantom first line".
            titleOuter: box(titleRowNode.parentElement),
            // All chip slots come first in the row, before the start-of-text marker.
            chipsLeadRow: slots.every((n, i) => rowItems[i] === n) && rowItems[slots.length] === startMarker,
            leadingChips,
            chipOverlap: words.filter(w => leadingChips.some(c => intersects(w, c))).map(w => w.text),
            badge: calendarChip && box(calendarChip),
            emailBadge: emailBadgeNode && box(emailBadgeNode),
            checkbox: checkbox && box(checkbox),
            firstWordBox: firstWord && { ...firstWord, node: undefined },
            // Only words the title box actually shows (a title over three lines is cut with "...").
            overlaps: words
                .filter(w => w.top < clipBottom - 2)
                .filter(w => tagChips.some(c => intersects(w, c)))
                .map(w => w.text),
            visibleLines: lineTops.filter(top => top < clipBottom - 2).length,
            hiddenWords: words.filter(w => w.top >= clipBottom - 2).length,
            // A line the three-line box cuts through (half a line of text showing).
            cutWords: words.filter(w => w.top < clipBottom - 2 && w.bottom > clipBottom + 1).map(w => w.text),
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
        // The banner is fixed to the viewport, so it lands mid-image in a tall element screenshot.
        await page.evaluate(() =>
            [...document.querySelectorAll('body > div, body > p, #firebase-emulator-warning')]
                .filter(n => /Running in emulator mode/.test(n.textContent || '') && n.id !== 'root')
                .forEach(n => n.remove())
        )
        await page
            .locator('#project-column')
            .screenshot({ path: path.join(SHOTS, `${config.name}.png`), style: HIDE_EMULATOR_BANNER })
        await page
            .locator('#email-tasks')
            .screenshot({ path: path.join(SHOTS, `${config.name}-email.png`), style: HIDE_EMULATOR_BANNER })
        await page
            .locator('#combo-tasks')
            .screenshot({ path: path.join(SHOTS, `${config.name}-combo.png`), style: HIDE_EMULATOR_BANNER })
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

            // Follow-up 3 — the other leading chips keep their own clicks inside the flow too: the
            // time badge opens the event, the priority chip opens its picker; neither edits the task.
            await page.evaluate(() => (window.__opened = []))
            await page
                .locator('#line-cal-priority [tabindex="0"]', { hasText: /\d\d:\d\d - \d\d:\d\d/ })
                .first()
                .click()
            await page.waitForTimeout(300)
            const openedCalendar = await page.evaluate(() => window.__opened)
            if (openedCalendar.length !== 1 || !/calendar\.example\.com/.test(openedCalendar[0][0]))
                failures.push(`${config.name}: time badge click opened ${JSON.stringify(openedCalendar)}`)
            await page.locator('#line-cal-priority').getByText('Soll', { exact: true }).first().click()
            await page.waitForTimeout(400)
            if (!(await page.getByText('Priorität auswählen').count()))
                failures.push(`${config.name}: priority chip click did not open the priority picker`)
            await page.keyboard.press('Escape')
            const calEditors = await page
                .locator('#line-cal-priority [contenteditable="true"], #line-cal-priority textarea')
                .count()
            if (calEditors) failures.push(`${config.name}: a chip click put the task into edit mode`)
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
        // AT-3235 superseded "the title starts where goal titles start" (the 71px goal inset): the
        // header is now a section label on the add-task / checkbox column. Pinned by at3235/run.js.
        // Task rows — follow-up 3: ONE rule for every row, with or without leading chips.
        const WRAPPING = [
            'cal-long',
            'cal-very-long',
            'cal-reminder',
            'priority-long',
            'plain-links',
            'plain-estimate',
            'email-long',
            'email-links',
            'email-priority',
            'vm-long',
            'vm-priority',
            'cal-priority',
            'email-priority-reminder',
            'cal-vm-priority-reminder',
            'inbox-summary',
        ]
        const COMBO = [
            'vm-long',
            'vm-priority',
            'cal-priority',
            'email-priority-reminder',
            'cal-vm-priority-reminder',
            'inbox-summary',
        ]
        const SHORT = ['plain-short', 'email-short', 'cal-short', 'cal-priority-short']
        rows.forEach(r => {
            const chips = r.leadingChips
            // Where the title starts: the first leading chip, or the first word without one.
            const titleStart = chips.length ? chips[0].left : r.firstWordLeft
            if (r.overlaps.length) fail(`${r.id}: words under trailing chips: ${r.overlaps.join(' ')}`)
            if (r.chipOverlap.length) fail(`${r.id}: words overlap a leading chip: ${r.chipOverlap.join(' ')}`)
            if (!r.chipsLeadRow) fail(`${r.id}: leading chips are not the row's first items`)
            if (!r.firstWordBox || !r.checkbox) {
                fail(`${r.id}: checkbox or first word not found`)
                return
            }
            // The row starts where the title starts, right of the checkbox.
            if (Math.abs(r.titleRowBox.left - titleStart) > 1.5)
                fail(`${r.id}: title starts at ${titleStart.toFixed(1)}, row at ${r.titleRowBox.left.toFixed(1)}`)
            if (titleStart < r.checkbox.right) fail(`${r.id}: title starts left of the checkbox's right edge`)
            // No phantom first line: the row sits at the top of its box, and the first title item
            // (first chip, or first word) is centred on the checkbox.
            if (r.titleRowBox.top > r.titleOuter.top + 1)
                fail(`${r.id}: title row starts ${(r.titleRowBox.top - r.titleOuter.top).toFixed(1)}px low`)
            const first = chips.length ? chips[0] : r.firstWordBox
            const checkboxMid = r.checkbox.top + r.checkbox.height / 2
            const firstMid = first.top + first.height / 2
            if (Math.abs(checkboxMid - firstMid) > 3)
                fail(`${r.id}: first title line not beside the checkbox (${checkboxMid} vs ${firstMid})`)
            if (chips.length) {
                // Every chip is centred on its line (each chip-only line is one title line tall), and
                // the first word follows the last chip on its line when it fits there.
                const firstLineChips = chips.filter(c => Math.abs(c.top - chips[0].top) < 6)
                firstLineChips.forEach(c => {
                    if (Math.abs(c.top + c.height / 2 - firstMid) > 3)
                        fail(`${r.id}: chip "${c.text}" not centred on the first line`)
                })
                chips.forEach(c => {
                    if (!c.slot) return
                    const pitch = c.slot.height
                    if (Math.abs(pitch - (r.titleLinePitch || pitch)) > 1)
                        fail(`${r.id}: chip slot "${c.text}" ${pitch}px tall, title line ${r.titleLinePitch}px`)
                })
                const lastChip = chips[chips.length - 1]
                const lastMid = lastChip.top + lastChip.height / 2
                const wordMid = r.firstWordBox.top + r.firstWordBox.height / 2
                const wordBesideChips = Math.abs(wordMid - lastMid) <= 3 && r.firstWordLeft >= lastChip.right - 1
                const lastChipEnd = lastChip.slot ? lastChip.slot.right : lastChip.right + 8
                const roomForWord = r.titleRowBox.right - lastChipEnd >= r.firstWordItem.width + 2
                if (!wordBesideChips && roomForWord)
                    fail(`${r.id}: first word not beside the chips although it fits there`)
                if (r.firstWordLeft < lastChip.right - 1 && Math.abs(wordMid - lastMid) <= 3)
                    fail(`${r.id}: first word left of the last chip`)
                // Chips never spill out of the row.
                chips.forEach(c => {
                    if (c.right > r.titleRowBox.right + 1) fail(`${r.id}: chip "${c.text}" past the row's right edge`)
                })
            }
            // THE RULE: every wrapped line starts directly below the first chip's left edge (or the
            // first word's, without chips) - never under the first word after the chips.
            r.lineStarts.forEach((x, i) => {
                const onFirstChipLine = chips.length && i === 0
                if (!onFirstChipLine && i > 0 && Math.abs(x - titleStart) > 1.5)
                    fail(`${r.id}: line ${i + 1} starts at ${x.toFixed(1)}, title at ${titleStart.toFixed(1)}`)
            })
            if (!chips.length && Math.abs(r.firstWordLeft - r.titleRowBox.left) > 1.5)
                fail(`${r.id}: first word at ${r.firstWordLeft}, row at ${r.titleRowBox.left}`)
            if (r.cutWords.length) fail(`${r.id}: title box cuts a line in half: ${r.cutWords.join(' ')}`)
            if (r.visibleLines > 3) fail(`${r.id}: ${r.visibleLines} visible title lines (max 3)`)
            // The !985 rows wrap at the reported 466 px; the Email/combination rows already at ~570 px.
            const wrapWidth = r.id.startsWith('email-') || COMBO.includes(r.id) ? 600 : 466
            if (config.width <= wrapWidth && WRAPPING.includes(r.id) && r.lines < 2)
                fail(`${r.id}: expected a wrapped title`)
            if (config.width >= 466 && SHORT.includes(r.id) && r.lines !== 1)
                fail(`${r.id}: short title should be one line`)
            if (r.id.startsWith('email-') && !r.emailBadge) fail(`${r.id}: no Email badge`)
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
