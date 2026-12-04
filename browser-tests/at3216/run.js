/**
 * AT-3216 browser-level check: a calendar task is Done only after an explicit answer.
 *
 * Real Chromium, real task rows (TaskItem → CheckBoxWrapper → AppPopover/BottomSheet), the real
 * MeetingReviewSheet / MeetingReviewHost, the real task-detail status picker, fake task writes and
 * a fake meeting review backend with failure injection (see harness.setup.js and ./fakes).
 * Synthetic data, every non-local request aborted.
 *
 * Desktop (1280×900):
 *   - dot on the unanswered own calendar tasks (also one "skipped" before AT-3216), none on a plain,
 *     rated, "didn't happen", someone else's or all-day row
 *   - the popup shows the three ratings plus "Meeting didn't happen" and the "answer required" hint;
 *     nothing is written while it is open
 *   - each of the four answers (keys 1–4) saves FIRST, then completes once; "didn't happen" is stored
 *     as reviewStatus did_not_happen without usefulness
 *   - Escape, ×, "Later" and a click outside close it: nothing saved, nothing completed, the popup
 *     opens again on the next tick
 *   - a failed save keeps the popup with the error and the task open; the retry completes
 *   - a failed completion takes the saved answer back (restoreMeetingReview) and says so
 *   - the plain task and the answered / other / all-day calendar tasks complete directly
 *   - task detail status picker "Done" opens the meeting dialog instead of completing; the answer
 *     completes it, Escape leaves it open
 * Mobile (390×844, touch): the standard bottom sheet; a backdrop tap leaves the task open; tapping
 *   "didn't happen" completes it.
 * German: screenshots of the popup and the mobile sheet with ?lang=de.
 *
 * Requirements: Node 22, (cd web-bundler && npm install), cp -R -f replacement_node_modules/*
 * node_modules/, npx playwright install chromium.  Usage: node browser-tests/at3216/run.js
 * Screenshots: browser-tests/at3216/.build/*.png (or $AT3216_SHOTS).
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const SETUP = path.join(__dirname, 'harness.setup.js')
const SHOTS = process.env.AT3216_SHOTS || BUILD_DIR

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3216</title>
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
// Long enough for the completion hold (COMPLETION_HOLD_MS) plus the writes around it.
const COMPLETION_WAIT_MS = 2500

async function run() {
    if (!process.env.AT3216_SKIP_BUILD) {
        fs.mkdirSync(BUILD_DIR, { recursive: true })
        build()
    }
    fs.mkdirSync(SHOTS, { recursive: true })
    const server = await serve()
    const baseUrl = `http://127.0.0.1:${server.address().port}/`
    const { chromium } = requirePlaywright()
    const browser = await chromium.launch()
    const failures = []
    const results = []
    const check = (label, ok, detail = '') => {
        results.push(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`)
        if (!ok) failures.push(label)
    }

    const openPage = async (options, lang = 'en') => {
        const page = await browser.newPage(options)
        const errors = []
        page.on('pageerror', error => error.message !== 'Event' && errors.push(error.message))
        page.on('console', message => process.env.HARNESS_DEBUG && console.log(`[console] ${message.text()}`))
        await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort())
        await page.goto(`${baseUrl}?lang=${lang}`)
        await page.waitForFunction(() => window.__ready === true && !!window.__checkboxRect('cal-open'))
        // Let the fake review listener deliver the seeded reviews.
        await page.waitForTimeout(500)
        page.__errors = errors
        return page
    }
    const calls = page => page.evaluate(() => window.__calls.map(call => ({ ...call })))
    const named = (list, name, taskId) =>
        list.filter(call => call.name === name && (!taskId || call.args.taskId === taskId))
    const completions = (list, taskId) => named(list, 'moveTasksFromOpen', taskId)
    const reviewSaves = (list, taskId) => named(list, 'saveMeetingReview', taskId)
    const clickCheckbox = async (page, taskId, touch = false) => {
        const box = await page.evaluate(id => window.__checkboxRect(id), taskId)
        if (!box) throw new Error(`no checkbox for ${taskId}`)
        const x = box.x + box.width / 2
        const y = box.y + box.height / 2
        if (touch) await page.touchscreen.tap(x, y)
        else await page.mouse.click(x, y)
        return box
    }
    const clickTestId = async (page, id, touch = false) => {
        const box = await page.evaluate(testId => window.__testIdRect(testId), id)
        if (!box) throw new Error(`no element ${id}`)
        if (touch) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
        else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    }
    const meetingOpen = async page => !!(await page.evaluate(() => window.__meetingSheet()))
    // The × of the standard header: the right-most press target in the top 48px of the sheet.
    const clickClose = async page => {
        const box = await page.evaluate(() => {
            const sheet = document.querySelector('[data-testid="meeting-review-sheet"]')
            const top = sheet.getBoundingClientRect().top
            const targets = [...sheet.querySelectorAll('[tabindex], [role="button"]')]
                .map(node => node.getBoundingClientRect())
                .filter(box => box.width > 0 && box.top < top + 48)
                .sort((a, b) => b.right - a.right)
            const box = targets[0]
            return box && { x: box.x, y: box.y, width: box.width, height: box.height }
        })
        if (!box) throw new Error('no close button')
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    }
    const shot = (page, name, options = {}) => page.screenshot({ path: path.join(SHOTS, name), ...options })

    // ---------------------------------------------------------------- desktop
    const desktop = { viewport: { width: 1280, height: 900 } }
    let page = await openPage(desktop)
    const dots = {}
    for (const id of ['task-regular', 'cal-open', 'cal-skipped', 'cal-gone', 'cal-rated', 'cal-other', 'cal-allday']) {
        dots[id] = await page.evaluate(taskId => window.__hasDot(taskId), id)
    }
    check(
        'desktop: dot on the unanswered calendar tasks (also a former "skipped")',
        dots['cal-open'] === true && dots['cal-skipped'] === true,
        JSON.stringify(dots)
    )
    check(
        "desktop: no dot on regular / rated / didn't happen / other user / all-day rows",
        !dots['task-regular'] && !dots['cal-rated'] && !dots['cal-gone'] && !dots['cal-other'] && !dots['cal-allday']
    )
    await shot(page, '01-desktop-rows.png', { clip: { x: 0, y: 320, width: 900, height: 420 } })

    await clickCheckbox(page, 'cal-open')
    await page.waitForTimeout(500)
    const sheet = await page.evaluate(() => window.__meetingSheet())
    check(
        'desktop: the popup offers three ratings plus "Meeting didn\'t happen" and says an answer is needed',
        !!sheet &&
            /Worthwhile|Gelohnt/i.test(sheet.text) &&
            /Meeting didn't happen/.test(sheet.text) &&
            !!(await page.evaluate(() => window.__testIdRect('meeting-review-answer-required'))),
        sheet && sheet.text.replace(/\n+/g, ' | ').slice(0, 220)
    )
    check('desktop: nothing written while the popup is open', (await calls(page)).length === 0)
    await shot(page, '02-desktop-popup-en.png')
    await page.close()

    // The four answers.
    const answers = [
        ['1', { usefulness: 'worthwhile', reviewStatus: 'rated' }, /Rated/],
        ['2', { usefulness: 'partly', reviewStatus: 'rated' }, /Rated/],
        ['3', { usefulness: 'not_helpful', reviewStatus: 'rated' }, /Rated/],
        ['4', { usefulness: null, reviewStatus: 'did_not_happen' }, /Didn't happen/],
    ]
    for (const [key, expected, toastPattern] of answers) {
        page = await openPage(desktop)
        await clickCheckbox(page, 'cal-open')
        await page.waitForTimeout(500)
        await page.keyboard.press(key)
        await page.waitForTimeout(COMPLETION_WAIT_MS)
        const list = await calls(page)
        const saves = reviewSaves(list, 'cal-open')
        const done = completions(list, 'cal-open')
        check(
            `desktop: answer ${key} (${expected.reviewStatus}/${expected.usefulness}) is saved, then the task completes once`,
            saves.length === 1 &&
                saves[0].args.update.reviewStatus === expected.reviewStatus &&
                saves[0].args.update.usefulness === expected.usefulness &&
                done.length === 1 &&
                done[0].args.stepToMoveId === DONE_STEP &&
                list.indexOf(saves[0]) < list.indexOf(done[0]),
            JSON.stringify(list.map(call => call.name))
        )
        const toast = await page.evaluate(() => window.__toast())
        check(
            `desktop: answer ${key} shows its toast with Undo`,
            !!toast && toastPattern.test(toast) && /Undo/.test(toast),
            toast
        )
        check(`desktop: answer ${key} closes the popup`, !(await meetingOpen(page)))
        if (key === '4') await shot(page, '04-desktop-did-not-happen-toast.png')
        check(`desktop: no page errors (answer ${key})`, page.__errors.length === 0, page.__errors.join('; '))
        await page.close()
    }

    // Ways out: nothing saved, nothing completed, asked again on the next tick.
    const waysOut = [
        ['Escape', p => p.keyboard.press('Escape')],
        ['×', p => clickClose(p)],
        ['"Later"', p => clickTestId(p, 'meeting-review-later')],
        ['a click outside', p => p.mouse.click(1200, 40)],
    ]
    for (const [label, leave] of waysOut) {
        page = await openPage(desktop)
        await clickCheckbox(page, 'cal-open')
        await page.waitForTimeout(500)
        await leave(page)
        await page.waitForTimeout(COMPLETION_WAIT_MS)
        const list = await calls(page)
        check(
            `desktop: ${label} closes and leaves the task open (nothing saved or completed)`,
            !(await meetingOpen(page)) && list.length === 0,
            JSON.stringify(list.map(call => call.name))
        )
        await clickCheckbox(page, 'cal-open')
        await page.waitForTimeout(500)
        check(`desktop: after ${label} the next tick asks again`, await meetingOpen(page))
        await page.close()
    }

    // Save failure → popup stays with the error, task open; the retry completes.
    page = await openPage(desktop)
    await page.evaluate(() => (window.__failSaves = 1))
    await clickCheckbox(page, 'cal-open')
    await page.waitForTimeout(500)
    await page.keyboard.press('2')
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    let list = await calls(page)
    const errorText = await page.evaluate(
        () => document.querySelector('[data-testid="meeting-review-error"]')?.innerText || ''
    )
    check(
        'desktop: a failed save keeps the popup open with the error and the task open',
        (await meetingOpen(page)) && /could not be saved/.test(errorText) && completions(list, 'cal-open').length === 0,
        errorText
    )
    await shot(page, '05-desktop-save-failed.png')
    await page.keyboard.press('2')
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    list = await calls(page)
    check(
        'desktop: the retry saves and completes',
        reviewSaves(list, 'cal-open').length === 1 && completions(list, 'cal-open').length === 1
    )
    await page.close()

    // Completion failure → the answer is taken back, the user is told.
    page = await openPage(desktop)
    await page.evaluate(() => (window.__failCompletions = 1))
    await clickCheckbox(page, 'cal-open')
    await page.waitForTimeout(500)
    await page.keyboard.press('4')
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    list = await calls(page)
    const restored = named(list, 'restoreMeetingReview', 'cal-open')
    const failToast = await page.evaluate(() => window.__toast())
    check(
        'desktop: a failed completion takes the saved answer back and says so',
        reviewSaves(list, 'cal-open').length === 1 &&
            named(list, 'moveTasksFromOpenFailed', 'cal-open').length === 1 &&
            restored.length === 1 &&
            restored[0].args.previous === null &&
            /could not be marked done/.test(failToast || ''),
        JSON.stringify({ calls: list.map(call => call.name), failToast })
    )
    await shot(page, '06-desktop-complete-failed.png')
    await page.close()

    // A former "skipped" asks again.
    page = await openPage(desktop)
    await clickCheckbox(page, 'cal-skipped')
    await page.waitForTimeout(500)
    check(
        'desktop: a task "skipped" before AT-3216 asks for an answer',
        (await meetingOpen(page)) && (await calls(page)).length === 0
    )
    await page.close()

    // Direct completion, no popup.
    for (const id of ['task-regular', 'cal-rated', 'cal-gone', 'cal-other', 'cal-allday']) {
        page = await openPage(desktop)
        await clickCheckbox(page, id)
        await page.waitForTimeout(300)
        const popupShown = await meetingOpen(page)
        await page.waitForTimeout(COMPLETION_WAIT_MS)
        list = await calls(page)
        check(
            `desktop: ${id} completes directly without popup (unchanged)`,
            !popupShown && completions(list, id).length === 1 && reviewSaves(list, id).length === 0,
            JSON.stringify({ popupShown, completions: completions(list, id).length })
        )
        check(`desktop: no page errors (${id})`, page.__errors.length === 0, page.__errors.join('; '))
        await page.close()
    }

    // Task detail status picker "Done": the meeting dialog, not a completion.
    page = await openPage(desktop)
    await page.evaluate(() => {
        const node = document.getElementById('detail-done')
        node.querySelector('[tabindex], [role="button"]').click()
    })
    await page.waitForTimeout(600)
    list = await calls(page)
    const hostSheet = await page.evaluate(() => window.__meetingSheet())
    check(
        'desktop: detail status picker "Done" opens the meeting dialog instead of completing',
        !!hostSheet &&
            /Steering Committee/.test(hostSheet.text) &&
            completions(list, 'cal-detail').length === 0 &&
            named(list, 'hidePopover').length === 1 &&
            named(list, 'statusPickerOnPress').length === 0,
        JSON.stringify(list.map(call => call.name))
    )
    await shot(page, '07-desktop-detail-dialog.png')
    await page.keyboard.press('4')
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    list = await calls(page)
    const detailSave = reviewSaves(list, 'cal-detail')
    const detailDone = completions(list, 'cal-detail')
    check(
        'desktop: answering there saves first, then completes the task',
        detailSave.length === 1 &&
            detailSave[0].args.update.reviewStatus === 'did_not_happen' &&
            detailDone.length === 1 &&
            list.indexOf(detailSave[0]) < list.indexOf(detailDone[0]) &&
            !(await meetingOpen(page)),
        JSON.stringify(list.map(call => call.name))
    )
    check('desktop: no page errors (detail)', page.__errors.length === 0, page.__errors.join('; '))
    await page.close()

    page = await openPage(desktop)
    await page.evaluate(() =>
        document.getElementById('detail-done').querySelector('[tabindex], [role="button"]').click()
    )
    await page.waitForTimeout(600)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    list = await calls(page)
    check(
        'desktop: Escape in the detail dialog leaves the task open',
        !(await meetingOpen(page)) && completions(list, 'cal-detail').length === 0 && reviewSaves(list).length === 0
    )
    await page.close()

    // ----------------------------------------------------------------- German
    page = await openPage(desktop, 'de')
    await clickCheckbox(page, 'cal-open')
    await page.waitForTimeout(500)
    const sheetDe = await page.evaluate(() => window.__meetingSheet())
    check(
        'german: "Termin hat nicht stattgefunden" and the three ratings',
        !!sheetDe &&
            /Termin hat nicht stattgefunden/.test(sheetDe.text) &&
            /Gelohnt/.test(sheetDe.text) &&
            /Teilweise/.test(sheetDe.text) &&
            /Nicht hilfreich/.test(sheetDe.text),
        sheetDe && sheetDe.text.replace(/\n+/g, ' | ').slice(0, 260)
    )
    await shot(page, '03-desktop-popup-de.png')
    await page.close()

    // ----------------------------------------------------------------- mobile
    const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
    page = await openPage(mobile, 'de')
    await clickCheckbox(page, 'cal-open', true)
    await page.waitForTimeout(800)
    const bottomSheet = await page.evaluate(() => window.__sheet())
    check(
        'mobile: ticking opens the standard bottom sheet with the four answers',
        !!bottomSheet &&
            /Termin hat nicht stattgefunden/.test(
                bottomSheet.text + (await page.evaluate(() => window.__meetingSheet()?.text || ''))
            ),
        bottomSheet && `sheet ${Math.round(bottomSheet.top)}-${Math.round(bottomSheet.bottom)}`
    )
    await shot(page, '08-mobile-sheet-de.png')
    await page.touchscreen.tap(195, 40)
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    list = await calls(page)
    check(
        'mobile: a backdrop tap leaves the task open (nothing saved or completed)',
        !(await page.evaluate(() => window.__sheet())) && list.length === 0,
        JSON.stringify(list.map(call => call.name))
    )
    await clickCheckbox(page, 'cal-open', true)
    await page.waitForTimeout(800)
    await clickTestId(page, 'meeting-did-not-happen', true)
    await page.waitForTimeout(COMPLETION_WAIT_MS)
    list = await calls(page)
    check(
        'mobile: tapping "Termin hat nicht stattgefunden" saves it, then completes',
        reviewSaves(list, 'cal-open').length === 1 &&
            reviewSaves(list, 'cal-open')[0].args.update.reviewStatus === 'did_not_happen' &&
            completions(list, 'cal-open').length === 1
    )
    check('mobile: no page errors', page.__errors.length === 0, page.__errors.join('; '))
    await page.close()

    await browser.close()
    server.close()
    console.log(results.join('\n'))
    if (failures.length) {
        console.error(`\nAT-3216: ${failures.length} FAILURE(S)`)
        process.exit(1)
    }
    console.log('\nAT-3216 passed.')
}

run().catch(error => {
    console.error(error)
    process.exit(1)
})
