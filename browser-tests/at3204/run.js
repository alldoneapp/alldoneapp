/**
 * AT-3204 browser-level check: calendar tasks use the standard completion popup.
 *
 * Real Chromium, real task rows (TaskItem → CheckBoxWrapper → AppPopover/BottomSheet), fake task
 * writes and a fake meeting review backend (see harness.setup.js). Synthetic data, no network.
 *
 * Desktop (1280×900):
 *   - the popup dot is on the ratable calendar task only (not on the plain, already rated,
 *     someone else's or all-day calendar task)
 *   - ticking it opens the rating in the standard react-tiny-popover, placed and sized exactly like
 *     the standard "Congrats" completion popup (desktop centres it, popoverToSafePosition); nothing
 *     is written yet; key 1 rates → the task is completed (moveTasksFromOpen → done) and the rating
 *     is saved afterwards, "Rated" toast shows
 *   - a click outside completes it too and stores a skip; Escape the same
 *   - the plain task and the other calendar tasks complete directly, without any popup
 * Mobile (390×844, touch):
 *   - ticking opens the standard BottomSheet with the rating (no popover); a usefulness tap rates
 *     and completes; a backdrop tap completes with a skip
 *
 * Requirements: Node 22, (cd web-bundler && npm install), cp -R -f replacement_node_modules/*
 * node_modules/, npx playwright install chromium.  Usage: node browser-tests/at3204/run.js
 * Screenshots: browser-tests/at3204/.build/*.png (or $AT3204_SHOTS).
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const SETUP = path.join(__dirname, 'harness.setup.js')
const SHOTS = process.env.AT3204_SHOTS || BUILD_DIR

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3204</title>
<style>
  html, body, #root { margin:0; padding:0; height:100%; box-sizing:border-box; background:#fff; }
  body { display:flex; overflow-y:auto; }
  #root { flex-shrink:0; flex-basis:auto; flex-grow:1; display:flex; flex:1; }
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
            `harnessSetup=${SETUP}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
    fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = req.url.split('?')[0]
        const file = path.join(BUILD_DIR, url === '/' ? 'index.html' : url)
        if (!file.startsWith(BUILD_DIR) || !fs.existsSync(file)) {
            res.writeHead(404)
            res.end('not found')
            return
        }
        res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html' : 'application/javascript' })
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

// TasksHelper.DONE_STEP
const DONE_STEP = -2
// Long enough for the completion hold (COMPLETION_HOLD_MS) plus the after-completion save.
const COMPLETION_WAIT_MS = 2500

async function run() {
    if (!process.env.AT3204_SKIP_BUILD) {
        fs.mkdirSync(BUILD_DIR, { recursive: true })
        build()
    }
    fs.mkdirSync(SHOTS, { recursive: true })
    const server = await serve()
    const url = `http://127.0.0.1:${server.address().port}/`
    const { chromium } = requirePlaywright()
    const browser = await chromium.launch()
    const failures = []
    const results = []
    const check = (label, ok, detail = '') => {
        results.push(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`)
        if (!ok) failures.push(label)
    }

    const openPage = async options => {
        const page = await browser.newPage(options)
        const errors = []
        page.on('pageerror', error => error.message !== 'Event' && errors.push(error.message))
        page.on('console', message => process.env.HARNESS_DEBUG && console.log(`[console] ${message.text()}`))
        await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort())
        await page.goto(url)
        await page.waitForFunction(() => window.__ready === true && !!window.__checkboxRect('cal-open'))
        // Let the fake review listener deliver the seeded rating of cal-rated.
        await page.waitForTimeout(500)
        page.__errors = errors
        return page
    }
    const calls = page => page.evaluate(() => window.__calls.map(call => ({ ...call })))
    const completions = (list, taskId) =>
        list.filter(call => call.name === 'moveTasksFromOpen' && call.args.taskId === taskId)
    const reviewSaves = (list, taskId) =>
        list.filter(call => call.name === 'saveMeetingReview' && call.args.taskId === taskId)
    const clickCheckbox = async (page, taskId, touch = false) => {
        const box = await page.evaluate(id => window.__checkboxRect(id), taskId)
        if (!box) throw new Error(`no checkbox for ${taskId}`)
        const x = box.x + box.width / 2
        const y = box.y + box.height / 2
        if (touch) await page.touchscreen.tap(x, y)
        else await page.mouse.click(x, y)
        return box
    }

    // ---------------------------------------------------------------- desktop
    const desktop = { viewport: { width: 1280, height: 900 } }
    let page = await openPage(desktop)
    const dots = {}
    for (const id of ['task-regular', 'cal-open', 'cal-rated', 'cal-other', 'cal-allday']) {
        dots[id] = await page.evaluate(taskId => window.__hasDot(taskId), id)
    }
    check('desktop: dot on the ratable calendar task', dots['cal-open'] === true, JSON.stringify(dots))
    check(
        'desktop: no dot on regular / rated / other user / all-day rows',
        !dots['task-regular'] && !dots['cal-rated'] && !dots['cal-other'] && !dots['cal-allday']
    )
    await page.screenshot({
        path: path.join(SHOTS, 'desktop-rows.png'),
        clip: { x: 0, y: 300, width: 900, height: 260 },
    })

    await clickCheckbox(page, 'cal-open')
    await page.waitForTimeout(500)
    let popovers = await page.evaluate(() => window.__popover())
    const meetingSheet = await page.evaluate(() => window.__meetingSheet())
    check('desktop: ticking opens one popover with the rating', popovers.length === 1 && !!meetingSheet)
    check(
        'desktop: standard header (title "Meeting rating" + task name)',
        !!meetingSheet &&
            /Meeting rating/.test(meetingSheet.text) &&
            /JTL MCP - Daily Standups/.test(meetingSheet.text),
        meetingSheet && meetingSheet.text.split('\n').slice(0, 3).join(' | ')
    )
    check('desktop: no bottom sheet on desktop', !(await page.evaluate(() => window.__sheet())))
    check('desktop: nothing written while the popup is open', (await calls(page)).length === 0)
    await page.screenshot({ path: path.join(SHOTS, 'desktop-popup.png') })

    await page.keyboard.press('1')
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    let list = await calls(page)
    check('desktop: key 1 closes the popup', (await page.evaluate(() => window.__popover())).length === 0)
    check(
        'desktop: rating completes the task once (moveTasksFromOpen → done)',
        completions(list, 'cal-open').length === 1 && completions(list, 'cal-open')[0].args.stepToMoveId === DONE_STEP
    )
    const rated = reviewSaves(list, 'cal-open')
    check(
        'desktop: rating saved after the completion (worthwhile)',
        rated.length === 1 &&
            rated[0].args.update.usefulness === 'worthwhile' &&
            list.indexOf(rated[0]) > list.indexOf(completions(list, 'cal-open')[0])
    )
    const toast = await page.evaluate(() => window.__toast())
    check('desktop: "Rated" toast with Undo', !!toast && /Rated/.test(toast) && /Undo/.test(toast), toast)
    check('desktop: no page errors (rating)', page.__errors.length === 0, page.__errors.join('; '))
    await page.close()

    // click outside
    page = await openPage(desktop)
    await clickCheckbox(page, 'cal-open')
    await page.waitForTimeout(500)
    await page.mouse.click(1200, 40)
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    list = await calls(page)
    check('desktop: click outside closes the popup', (await page.evaluate(() => window.__popover())).length === 0)
    check('desktop: click outside completes the task once', completions(list, 'cal-open').length === 1)
    check(
        'desktop: click outside stores a skip',
        reviewSaves(list, 'cal-open').length === 1 &&
            reviewSaves(list, 'cal-open')[0].args.update.reviewStatus === 'skipped',
        JSON.stringify(reviewSaves(list, 'cal-open').map(call => call.args.update.reviewStatus))
    )
    await page.close()

    // Escape
    page = await openPage(desktop)
    await clickCheckbox(page, 'cal-open')
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    list = await calls(page)
    check(
        'desktop: Escape completes the task once with a skip',
        completions(list, 'cal-open').length === 1 &&
            reviewSaves(list, 'cal-open').length === 1 &&
            reviewSaves(list, 'cal-open')[0].args.update.reviewStatus === 'skipped'
    )
    await page.close()

    // Other rows: direct completion, no popup
    for (const id of ['task-regular', 'cal-rated', 'cal-other', 'cal-allday']) {
        page = await openPage(desktop)
        await clickCheckbox(page, id)
        await page.waitForTimeout(300)
        const popupShown =
            (await page.evaluate(() => window.__popover())).length > 0 ||
            !!(await page.evaluate(() => window.__meetingSheet()))
        await page.waitForTimeout(COMPLETION_WAIT_MS)
        list = await calls(page)
        check(
            `desktop: ${id} completes directly without popup (as before)`,
            !popupShown && completions(list, id).length === 1 && reviewSaves(list, id).length === 0,
            JSON.stringify({ popupShown, completions: completions(list, id).length })
        )
        check(`desktop: no page errors (${id})`, page.__errors.length === 0, page.__errors.join('; '))
        await page.close()
    }

    // Same desktop placement as the standard completion popup: a long press on the regular task
    // opens the usual "Congrats, you have done it!" popup (FollowUpModal via TaskFlowModal) through
    // the same AppPopover + popoverToSafePosition; both must land in the same place.
    page = await openPage(desktop)
    const regularBox = await page.evaluate(() => window.__checkboxRect('task-regular'))
    await page.mouse.move(regularBox.x + regularBox.width / 2, regularBox.y + regularBox.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(900)
    await page.mouse.up()
    await page.waitForTimeout(600)
    const standard = await page.evaluate(() => window.__popover())
    await page.screenshot({ path: path.join(SHOTS, 'desktop-standard-popup.png') })
    await page.close()
    page = await openPage(desktop)
    await clickCheckbox(page, 'cal-open')
    await page.waitForTimeout(600)
    const meeting = await page.evaluate(() => window.__popover())
    await page.close()
    const centre = box => box && { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    const standardCentre = centre(standard[0])
    const meetingCentre = centre(meeting[0])
    check(
        'desktop: placed like the standard completion popup (same centre)',
        standard.length === 1 &&
            /Congrats/.test(standard[0].text) &&
            meeting.length === 1 &&
            Math.abs(standardCentre.x - meetingCentre.x) <= 2 &&
            Math.abs(standardCentre.y - meetingCentre.y) <= 2,
        JSON.stringify({
            standard: standard[0] && { ...standardCentre, w: standard[0].width, h: standard[0].height },
            meeting: meeting[0] && { ...meetingCentre, w: meeting[0].width, h: meeting[0].height },
        })
    )
    check(
        'desktop: same popup width as the standard completion popup',
        standard.length === 1 && meeting.length === 1 && Math.abs(standard[0].width - meeting[0].width) <= 1
    )

    // ----------------------------------------------------------------- mobile
    const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
    page = await openPage(mobile)
    check('mobile: dot on the ratable calendar task', (await page.evaluate(() => window.__hasDot('cal-open'))) === true)
    check('mobile: no dot on the regular task', (await page.evaluate(() => window.__hasDot('task-regular'))) === false)
    await clickCheckbox(page, 'cal-open', true)
    await page.waitForTimeout(800)
    const sheet = await page.evaluate(() => window.__sheet())
    popovers = await page.evaluate(() => window.__popover())
    check(
        'mobile: ticking opens the standard bottom sheet with the rating',
        !!sheet && /Meeting rating/.test(sheet.text) && sheet.bottom >= 844 - 2,
        sheet && `sheet ${Math.round(sheet.top)}-${Math.round(sheet.bottom)}`
    )
    check('mobile: no desktop popover on mobile', popovers.length === 0)
    check('mobile: nothing written while the sheet is open', (await calls(page)).length === 0)
    await page.screenshot({ path: path.join(SHOTS, 'mobile-sheet.png') })
    const partly = await page.evaluate(() => window.__testIdRect('meeting-usefulness-partly'))
    await page.touchscreen.tap(partly.x + partly.width / 2, partly.y + partly.height / 2)
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    list = await calls(page)
    check(
        'mobile: tapping a usefulness completes the task and saves the rating',
        completions(list, 'cal-open').length === 1 &&
            reviewSaves(list, 'cal-open').length === 1 &&
            reviewSaves(list, 'cal-open')[0].args.update.usefulness === 'partly'
    )
    check('mobile: sheet closed', !(await page.evaluate(() => window.__sheet())))
    check('mobile: no page errors (rating)', page.__errors.length === 0, page.__errors.join('; '))
    await page.close()

    page = await openPage(mobile)
    await clickCheckbox(page, 'cal-open', true)
    await page.waitForTimeout(800)
    await page.touchscreen.tap(195, 40)
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    list = await calls(page)
    check(
        'mobile: backdrop tap completes the task with a skip',
        completions(list, 'cal-open').length === 1 &&
            reviewSaves(list, 'cal-open').length === 1 &&
            reviewSaves(list, 'cal-open')[0].args.update.reviewStatus === 'skipped'
    )
    await page.close()

    page = await openPage(mobile)
    await clickCheckbox(page, 'task-regular', true)
    await page.waitForTimeout(300)
    const regularSheet = !!(await page.evaluate(() => window.__sheet()))
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    list = await calls(page)
    check(
        'mobile: regular task completes directly without sheet',
        !regularSheet && completions(list, 'task-regular').length === 1
    )
    await page.close()

    await browser.close()
    server.close()
    console.log(results.join('\n'))
    if (failures.length) {
        console.error(`\nAT-3204: ${failures.length} FAILURE(S)`)
        process.exit(1)
    }
    console.log('\nAT-3204 passed.')
}

run().catch(error => {
    console.error(error)
    process.exit(1)
})
