/**
 * AT-3142 browser-level test — "Plan my day" in real Chromium.
 *
 * Drives the REAL DailyPlanEntry → DailyPlanModal (WorkspaceModal, useModalSizing, the
 * suggestions and the Must step, utils/dailyPlan/dailyPlanModel.js) → the button for the planned day with real
 * translations, against synthetic tasks. The callable wrapper is an in-memory fake
 * (dailyPlanBackend.js); every request that leaves 127.0.0.1 is aborted and fails the run.
 *
 * Checks: every open task is listed under its project line in sidebar order, the numbers in the texts match
 * the rows, one tap changes one Must without moving a row, Apply sends one payload that postpones nothing
 * and leaves Today unfiltered, the button opens the dialog again on a planned day, a milestone at risk is proposed first, the
 * suggested postpones come first and are applied on their own, and nothing overflows at 390 px.
 *
 * Requirements (not part of CI's Jest jobs):
 *   nvm use 22
 *   (cd web-bundler && npm install)
 *   cp -R -f replacement_node_modules/* node_modules/
 *   npx playwright install chromium
 * Usage:
 *   node browser-tests/at3142/run.js [--skip-build] [--screenshots]
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const root = path.resolve(__dirname, '../..')
const output = path.join(__dirname, '.build')
const shots = path.join(output, 'screenshots')

function build() {
    execFileSync(
        path.join(root, 'web-bundler/node_modules/.bin/webpack'),
        [
            '--config',
            path.join(root, 'browser-tests/webpack.harness.js'),
            '--mode',
            'development',
            '--env',
            `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${output}`,
            '--env',
            `harnessSetup=${path.join(__dirname, 'setup.js')}`,
        ],
        { cwd: root, stdio: 'inherit' }
    )
}

const html = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3142 harness</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
@font-face {font-family:Roboto-Regular;src:url('/regular.ttf')}
@font-face {font-family:Roboto-Medium;src:url('/medium.ttf')}
@font-face {font-family:alldone;src:url('/icons.ttf')}
html, body {margin:0;background:#fff;font-family:Roboto-Regular}
</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>`

function serve() {
    const fonts = {
        '/icons.ttf': 'alldone.ttf',
        '/regular.ttf': 'Roboto-Regular.ttf',
        '/medium.ttf': 'Roboto-Medium.ttf',
    }
    const server = http.createServer((req, res) => {
        const url = req.url.split('?')[0]
        if (fonts[url]) {
            res.setHeader('Content-Type', 'font/ttf')
            res.end(fs.readFileSync(path.join(root, 'assets/fonts', fonts[url])))
        } else if (url.endsWith('.js') && fs.existsSync(path.join(output, url))) {
            res.setHeader('Content-Type', 'application/javascript')
            res.end(fs.readFileSync(path.join(output, url)))
        } else {
            res.setHeader('Content-Type', 'text/html')
            res.end(html)
        }
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

const tid = id => `[data-testid="${id}"]`
async function openPage(browser, base, query, viewport, problems) {
    // The checks read the English texts, whatever language the computer is set to.
    const page = await browser.newPage({ viewport, locale: process.env.HARNESS_LOCALE || 'en-US' })
    await page.route('**/*', route => {
        const url = route.request().url()
        if (url.startsWith(base)) return route.continue()
        problems.network.push(url)
        return route.abort()
    })
    page.on('console', message => {
        if (message.type() === 'error') problems.console.push(message.text())
    })
    page.on('pageerror', error => problems.console.push(String(error)))
    page.setDefaultTimeout(8000)
    // Every step the dialog ever showed, frame by frame: a flash of the priorities would be in here.
    await page.addInitScript(() => {
        window.__steps = []
        const steps = {
            'daily-plan-must': 'must',
            'daily-plan-suggestions': 'postpone',
            'daily-plan-postpone-empty': 'postpone',
        }
        new MutationObserver(() => {
            const found = Object.keys(steps).find(id => document.querySelector(`[data-testid="${id}"]`))
            const step = found ? steps[found] : 'closed'
            if (window.__steps[window.__steps.length - 1] !== step) window.__steps.push(step)
        }).observe(document, { childList: true, subtree: true })
    })
    await page.goto(`${base}?${query}`)
    await page.waitForSelector(tid('daily-plan-open'))
    return page
}

/** Opens the dialog without suggestions: it starts on the first step, and only a click leads to the priorities. */
async function openMust(page, button = 'daily-plan-open') {
    await page.evaluate(() => (window.__steps.length = 0))
    await page.click(tid(button))
    await page.waitForSelector(tid('daily-plan-postpone-empty'))
    await page.waitForSelector(tid('daily-plan-suggestions-apply'))
    assert.equal(await page.locator(tid('daily-plan-must')).count(), 0)
    await page.click(tid('daily-plan-suggestions-apply'))
    await page.waitForSelector(tid('daily-plan-must'))
    assert.deepEqual(await page.evaluate(() => window.__steps.filter(step => step !== 'closed')), ['postpone', 'must'])
}

async function noHorizontalOverflow(page, label) {
    const result = await page.evaluate(() => {
        const card = document.querySelector('[data-testid="daily-plan-modal"]')
        const overflowing = []
        if (card) {
            const box = card.getBoundingClientRect()
            card.querySelectorAll('*').forEach(node => {
                const rect = node.getBoundingClientRect()
                if (rect.width > 0 && (rect.right > box.right + 1 || rect.left < box.left - 1)) {
                    overflowing.push((node.getAttribute('data-testid') || node.tagName) + ':' + Math.round(rect.right))
                }
            })
        }
        return {
            page: document.documentElement.scrollWidth - window.innerWidth,
            card: card ? { right: card.getBoundingClientRect().right, width: window.innerWidth } : null,
            overflowing: overflowing.slice(0, 5),
        }
    })
    assert(result.page <= 0, `${label}: page scrolls horizontally by ${result.page}px`)
    if (result.card) assert(result.card.right <= result.card.width, `${label}: card leaves the viewport`)
    assert.deepEqual(result.overflowing, [], `${label}: elements overflow the card`)
}

const text = (page, id) => page.locator(tid(id)).first().innerText()

/** The rows as the DOM shows them, per project, and the numbers written in the texts. */
async function readMust(page) {
    return page.evaluate(() => {
        const id = node => node.getAttribute('data-testid')
        const projects = [...document.querySelectorAll('[data-testid^="daily-plan-must-project-"]')].map(node => {
            const checked = button => button.getAttribute('aria-checked') === 'true'
            const rows = [...node.querySelectorAll('[role="switch"][data-testid^="daily-plan-must-"]')].map(button => {
                const key = id(button).replace('daily-plan-must-', '')
                const should = node.querySelector(`[data-testid="daily-plan-should-${key}"]`)
                const [left, right] = [should, button].map(element => element.getBoundingClientRect())
                const besides = left.right <= right.left + 1 && Math.abs(left.top - right.top) < 1
                return { key, must: checked(button), should: checked(should), besides }
            })
            return { projectId: id(node).replace('daily-plan-must-project-', ''), rows, text: node.innerText }
        })
        const read = name => document.querySelector(`[data-testid="${name}"]`)?.innerText || ''
        return { projects, title: read('daily-plan-title'), button: read('daily-plan-apply') }
    })
}

/** The project lines, the sentence at the top and the button all count the same rows. */
async function assertCounts(page, label) {
    const view = await readMust(page)
    view.projects.forEach(({ projectId, rows, text: projectText }) => {
        const [must, should, open] = projectText
            .match(/(\d+) Must(?: · (\d+) Should)? · (\d+) open/)
            .slice(1)
            .map(value => Number(value || 0))
        assert.equal(should, rows.filter(row => row.should).length, `${label}: Should count of ${projectId}`)
        assert(
            rows.every(row => row.besides && !(row.must && row.should)),
            `${label}: Should is not left of Must, or both are on`
        )
        assert.equal(must, rows.filter(row => row.must).length, `${label}: Must count of ${projectId}`)
        assert.equal(open, rows.length, `${label}: open count of ${projectId}`)
    })
    const rows = view.projects.flatMap(project => project.rows)
    const must = rows.filter(row => row.must).map(row => row.key)
    assert.equal(view.title, `You still have ${rows.length} open tasks`, label)
    assert.match(view.button, new RegExp(`Set ${must.length} Must`), `${label}: ${view.button}`)
    const should = rows.filter(row => row.should).map(row => row.key)
    if (should.length > 0)
        assert.match(view.button, new RegExp(`, ${should.length} Should$`), `${label}: ${view.button}`)
    return { ...view, rows, must, should }
}

async function main() {
    if (!process.argv.includes('--skip-build')) build()
    if (process.argv.includes('--screenshots')) fs.mkdirSync(shots, { recursive: true })
    const shot = async (page, name) => {
        if (process.argv.includes('--screenshots'))
            await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: false })
    }
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}/`
    const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
    const browser = await chromium.launch({ args: ['--no-sandbox'] })
    const problems = { network: [], console: [] }
    const results = []
    const check = async (name, fn) => {
        try {
            await fn()
            results.push(`ok   ${name}`)
        } catch (error) {
            results.push(`FAIL ${name}\n     ${error.message.split('\n').join('\n     ')}`)
        }
    }

    try {
        await check('normal day: Must tasks, one tap, apply, unfiltered Today, open again (desktop)', async () => {
            const page = await openPage(browser, base, 'scenario=normal', { width: 1280, height: 900 }, problems)
            await openMust(page)
            assert.match(
                await text(page, 'daily-plan-modal'),
                /You still have 34 open tasks\s+Decide which ones matter most to you today\./
            )
            const first = await assertCounts(page, 'initial')
            assert.match(await text(page, 'daily-plan-throughput'), /you usually finish 30–35 tasks\.$/)
            assert.deepEqual(
                first.projects.map(project => project.projectId),
                ['product', 'client', 'home']
            )
            // The fixture has 3 Must tasks of the user, one of them in Home.
            assert(first.must.length >= 3)
            await noHorizontalOverflow(page, 'must desktop')
            await shot(page, '1-must-desktop')

            // The button for all stands above the column of the Must buttons.
            const clear = await page.locator(tid('daily-plan-clear-priorities')).boundingBox()
            const chip = await page.locator(`${tid(`daily-plan-must-${first.rows[0].key}`)} > div`).boundingBox()
            assert(Math.abs(clear.x + clear.width - chip.x - chip.width) <= 1, 'the button is not above its column')
            assert(clear.y + clear.height < chip.y, 'the button is not above the list')

            // Everything off with one tap; opened again, the proposal is back because nothing was written.
            await page.click(tid('daily-plan-clear-priorities'))
            assert.equal(await page.locator('[role="switch"][aria-checked="true"]').count(), 0)
            assert.equal(await text(page, 'daily-plan-apply'), 'Continue without Must or Should')
            await page.click(tid('daily-plan-close'))
            await openMust(page)
            assert.deepEqual((await assertCounts(page, 'opened again')).must, first.must)

            // One tap away, one tap added; no row moves.
            const off = first.must[0]
            const on = first.rows.find(row => !row.must).key
            const should = first.rows.filter(row => !row.must && !row.should).pop().key
            await page.click(tid(`daily-plan-must-${off}`))
            await page.click(tid(`daily-plan-must-${on}`))
            await page.click(tid(`daily-plan-should-${should}`))
            const changed = await assertCounts(page, 'after two taps')
            assert(changed.must.includes(on) && !changed.must.includes(off), 'a tap did not change its task')
            assert(changed.should.includes(should), 'the Should button did not change its task')
            assert.deepEqual(
                changed.rows.map(row => row.key),
                first.rows.map(row => row.key)
            )
            await shot(page, '2-must-changed-desktop')

            await page.click(tid('daily-plan-apply'))
            await page.waitForSelector(tid('daily-plan-pill'))
            const calls = await page.evaluate(() => window.__applyCalls)
            assert.equal(calls.length, 1)
            const keyOf = item => `${item.projectId}:${item.taskId}`
            const sent = calls[0].filter(item => item.decision === 'plan').map(keyOf)
            assert.deepEqual(sent.sort(), [...changed.must, ...changed.should].sort())
            assert(!calls[0].some(item => item.decision === 'postpone'), 'the plan postponed something')
            assert(!calls[0].some(item => item.taskId === 'meeting'), 'a meeting was part of the plan')
            const filters = () => page.evaluate(() => window.__store.getState().taskPriorityFilters)
            assert.deepEqual(await filters(), [], 'Today is filtered after Apply')
            // The planned day: only the time left; a click opens the dialog again with what was chosen.
            assert.match(await text(page, 'daily-plan-pill'), /free to get it all done$/)
            await shot(page, '3-planned-desktop')
            await openMust(page, 'daily-plan-pill')
            const again = await assertCounts(page, 'planned, opened again')
            // The confirmed choice stands (AT-3359): nothing taken away comes back, nothing is filled up.
            assert.deepEqual(again.must.sort(), changed.must.sort())
            assert.deepEqual(again.should.sort(), changed.should.sort())
            await page.close()
        })

        await check('done today and a new user: only true sentences about the day', async () => {
            const open = async query => {
                const page = await openPage(browser, base, query, { width: 1280, height: 900 }, problems)
                await openMust(page)
                const line = await text(page, 'daily-plan-must-intro')
                await page.close()
                return line
            }
            assert.match(await open('scenario=normal&done=12'), /30–35 tasks\. Already finished today: 12\.$/)
            assert.equal(
                await open('scenario=normal&nostats'),
                'Anna suggests 3 as Must. Tap Should or Must on a task.'
            )
        })

        await check('milestone at risk: proposed ahead of the project order with its reason', async () => {
            const page = await openPage(browser, base, 'scenario=milestone', { width: 1280, height: 900 }, problems)
            await openMust(page)
            const reasons = await page.locator('[data-testid^="daily-plan-must-reason-home:"]').allInnerTexts()
            assert(reasons.length > 0, 'the goal work due today is not proposed')
            reasons.forEach(reason => assert.match(reason, /^• Milestone \w{3} \d+ \w{3}/))
            await assertCounts(page, 'milestone')
            await noHorizontalOverflow(page, 'milestone desktop')
            await shot(page, '4-milestone-desktop')
            await page.close()
        })

        await check('AT-3177 too few measured days: explained in the first step, nothing suggested (390)', async () => {
            const query = 'scenario=normal&mobile&measured=3'
            const page = await openPage(browser, base, query, { width: 390, height: 844 }, problems)
            await page.click(tid('daily-plan-open'))
            await page.waitForSelector(tid('daily-plan-measuring'))
            assert.match(await text(page, 'daily-plan-measuring'), /3 of 7 days measured/)
            assert.equal(await page.locator(tid('daily-plan-must')).count(), 0)
            assert.equal(await page.locator(tid('daily-plan-suggestions')).count(), 0)
            await noHorizontalOverflow(page, 'measuring 390')
            await shot(page, '8-measuring-390')
            await page.close()
        })

        for (const [label, query, viewport] of [
            ['desktop', 'scenario=suggestions', { width: 1280, height: 900 }],
            ['390', 'scenario=suggestions&mobile', { width: 390, height: 844 }],
        ]) {
            await check(`AT-3177 suggested to postpone: tick, change the date, apply, plan on (${label})`, async () => {
                const page = await openPage(browser, base, query, viewport, problems)
                await page.click(tid('daily-plan-open'))
                await page.waitForSelector(tid('daily-plan-suggestions'))
                assert.match(
                    await text(page, 'daily-plan-postpone-project-client'),
                    /0 of 3 ticked\s*prediction less reliable/
                )
                // Ticked from 80 %, shown from 60 %: the two 60 % tasks are listed, unticked.
                assert.equal(await page.locator('[data-testid^="daily-plan-postpone-date-"]').count(), 12)
                assert.equal(await text(page, 'daily-plan-certainty-value'), '80%')
                assert.equal(await text(page, 'daily-plan-show-from-value'), '60%')
                assert.match(await text(page, 'daily-plan-postpone-project-product'), /5 of 7 ticked/)
                const sliders = await Promise.all(
                    ['certainty', 'show-from'].map(name => page.locator(tid(`daily-plan-${name}-slider`)).boundingBox())
                )
                assert(Math.abs(sliders[0].y - sliders[1].y) < 2, 'the two sliders are not in one row')
                assert(sliders[0].x + sliders[0].width < sliders[1].x, 'the two sliders overlap')
                assert(sliders[1].width > 120, `the sliders are too narrow (${sliders[1].width})`)
                // Goal cards start at the project line, and all rows at one edge just inside them.
                const lefts = await page.evaluate(() =>
                    ['project-', 'product:', 'client:', 'home:'].map(name => [
                        ...new Set(
                            [...document.querySelectorAll(`[data-testid^="daily-plan-postpone-${name}"]`)].map(node =>
                                Math.round(node.getBoundingClientRect().left)
                            )
                        ),
                    ])
                )
                const [[projectLeft], ...rowLefts] = lefts
                assert.deepEqual([...new Set(rowLefts.flat())], [projectLeft + 9], `row edges: ${lefts}`)
                // Clearly apart: the next project starts well below the last card.
                const gaps = await page.evaluate(() => {
                    const boxes = [...document.querySelectorAll('[data-testid^="daily-plan-postpone-project-"]')]
                    return boxes.slice(1).map((node, i) => {
                        const [above, below] = [boxes[i], node].map(box => box.getBoundingClientRect())
                        return Math.round(below.top - above.bottom)
                    })
                })
                assert(gaps.length > 0 && gaps.every(gap => gap === 32), `project gaps: ${gaps}`)
                await shot(page, `6-suggestions-${label}`)
                // Usually 30–35: green up to 35, yellow up to 42. 20 finished + 27 left = 47, 12 beyond green.
                const full = await openPage(browser, base, `${query}&done=20`, viewport, problems)
                await full.click(tid('daily-plan-open'))
                await full.waitForSelector(tid('daily-plan-load-bar'))
                assert.equal(await text(full, 'daily-plan-load-over'), '12 too many')
                const bar = await full.locator(tid('daily-plan-load-bar')).boundingBox()
                for (const [level, count] of [
                    ['fits', 35],
                    ['tight', 7],
                    ['over', 12],
                ]) {
                    const zone = await full.locator(tid(`daily-plan-load-zone-${level}`)).boundingBox()
                    assert(Math.abs(zone.width / bar.width - count / 54) < 0.01, `${level} ${zone.width}/${bar.width}`)
                }
                await noHorizontalOverflow(full, `too many ${label}`)
                await shot(full, `13-too-many-${label}`)
                await full.close()
                // The slider: fewer or more tasks, and the numbers for today with it.
                const slider = page.locator(tid('daily-plan-certainty-slider'))
                const numbers = async () => {
                    const left = Number(await text(page, 'daily-plan-load-left'))
                    const button = await text(page, 'daily-plan-suggestions-apply')
                    const moved = Number(button.match(/\d+/)?.[0] || 0)
                    assert.equal(moved + left, 34, `${button}, ${left} left`)
                    return moved
                }
                assert.match(
                    await text(page, 'daily-plan-load-explanation'),
                    /up to 35, yellow up to 42, red above\. .*30–35/
                )
                assert.equal(await text(page, 'daily-plan-load-over'), 'fits')
                // The goals of a project, its general tasks last; goal line and tasks start at the same edge.
                const groups = await page
                    .locator('[data-testid^="daily-plan-goal-product-"]')
                    .evaluateAll(nodes => nodes.map(node => [node.dataset.testid, node.innerText]))
                assert.deepEqual(
                    groups.map(([id]) => id),
                    ['daily-plan-goal-product-goal-1', 'daily-plan-goal-product-general']
                )
                assert.match(groups[0][1], /^40%\s*Launch\s+the\s+new/)
                assert.match(groups[1][1], /^General tasks/)
                const rowCount = () => page.locator('[data-testid^="daily-plan-postpone-date-"]').count()
                const showFrom = page.locator(tid('daily-plan-show-from-slider'))
                assert.equal(await numbers(), 7)
                await slider.fill('60')
                assert.equal(await rowCount(), 12)
                assert.equal(await numbers(), 9)
                await slider.fill('95')
                assert.equal(await rowCount(), 12)
                assert.equal(await numbers(), 0)
                await showFrom.fill('65')
                assert.equal(await rowCount(), 10)
                await showFrom.fill('95')
                assert.equal(await rowCount(), 0)
                await shot(page, `9-nothing-sure-${label}`)
                // "Ticked from" below "shown from" pulls it along.
                await slider.fill('80')
                assert.equal(await text(page, 'daily-plan-show-from-value'), '80%')
                assert.equal(await rowCount(), 10)
                await showFrom.fill('60')
                assert.equal(await rowCount(), 12)
                // Names as in the task lists; a tag opens its target and does not tick the row.
                const linkRow = page.locator(tid('daily-plan-postpone-product:product-3'))
                assert.equal(await linkRow.locator('a[href="https://example.com/issues/42"]').count(), 1)
                assert.doesNotMatch(await linkRow.innerText(), /https:/)
                await page.evaluate(() => (window.open = url => (window.__opened = url)))
                await linkRow.locator('a').click()
                assert.equal(await page.evaluate(() => window.__opened), 'https://example.com/issues/42')
                assert.equal(await numbers(), 7)
                assert.equal(await page.locator(tid('daily-plan-modal')).count(), 1)
                const chip = tid('daily-plan-postpone-date-product:product-3')
                const dateBefore = await page.innerText(chip)
                const distance = tid('daily-plan-postpone-distance-product:product-3')
                assert.match(await page.innerText(distance), /^• (Tomorrow|In \d+ \w+)$/)
                assert.match(dateBefore, /^\w{3} \d+ \w{3}/)
                // The date opens the app's postpone popup; nothing changes before a date is picked.
                const popup = page.getByText('Select reminder', { exact: true })
                const isOpen = async open => {
                    await popup.waitFor({ state: open ? 'visible' : 'detached' })
                    assert.equal(await page.locator(tid('daily-plan-modal')).count(), 1, 'the dialog closed')
                }
                await page.click(chip)
                await isOpen(true)
                await page.waitForTimeout(400)
                await shot(page, `14-date-popup-${label}`)
                await noHorizontalOverflow(page, `date popup ${label}`)
                // Escape and a click beside it close only the popup.
                await page.keyboard.press('Escape')
                await isOpen(false)
                await page.click(chip)
                await isOpen(true)
                await page.mouse.click(5, 5)
                await isOpen(false)
                await page.click(chip)
                await isOpen(true)
                // On another row (the sheet leaves only the header free): the popup closes, the row keeps its tick.
                const before = await text(page, 'daily-plan-suggestions-apply')
                // A visible row below the chip's (the list is longer than the desktop window).
                const row = await page.evaluate(height => {
                    const boxes = ['product-11', 'product-12', 'product-5', 'product-6']
                        .map(id => document.querySelector(`[data-testid="daily-plan-postpone-product:${id}"]`))
                        .map(node => node.getBoundingClientRect())
                    return boxes.find(box => box.y > 0 && box.y + box.height < height - 100)
                }, viewport.height)
                await page.mouse.click(row.x + 10, viewport.width > 600 ? row.y + row.height / 2 : 60)
                await isOpen(false)
                assert.equal(await text(page, 'daily-plan-suggestions-apply'), before)
                assert.equal(await page.innerText(chip), dateBefore)
                await page.click(chip)
                await page.getByText(/^In 14 days/).click()
                await isOpen(false)
                assert.match(await page.innerText(distance), /^• In 14 days$/)
                assert.notEqual(await page.innerText(chip), dateBefore, 'picking a date changed nothing')
                // The calendar of the popup.
                await page.click(chip)
                await page.getByText('Custom date', { exact: true }).click()
                await page.waitForTimeout(200)
                await shot(page, `15-date-calendar-${label}`)
                await page.keyboard.press('Escape')
                await isOpen(false)
                const button = () => text(page, 'daily-plan-suggestions-apply')
                const count = Number((await button()).match(/\d+/)[0])
                await page.click(tid('daily-plan-postpone-product:product-12'))
                assert.equal(Number((await button()).match(/\d+/)[0]), count - 1)
                await noHorizontalOverflow(page, `suggestions ${label}`)
                await page.click(tid('daily-plan-suggestions-apply'))
                await page.waitForSelector(tid('daily-plan-must'))
                const [call] = await page.evaluate(() => window.__suggestionCalls)
                assert.equal(call.tasks.length, count - 1)
                assert.equal(call.offered.length, 12)
                assert.equal(call.offered.filter(item => item.preselected).length, 7)
                const picked = call.tasks.find(item => item.taskId === 'product-3')
                assert.match(picked.destinationKey, /^\d{4}-\d{2}-\d{2}$/)
                const after = await assertCounts(page, 'after suggestions')
                const postponed = call.tasks.map(item => `${item.projectId}:${item.taskId}`)
                assert(!after.rows.some(row => postponed.includes(row.key)), 'a postponed task is still listed')
                await noHorizontalOverflow(page, `plan after suggestions ${label}`)
                assert.equal(await text(page, 'daily-plan-back-to-suggestions'), 'Back to postponing')
                const [back, apply] = await Promise.all(
                    ['daily-plan-back-to-suggestions', 'daily-plan-apply'].map(name =>
                        page.locator(tid(name)).boundingBox()
                    )
                )
                if (viewport.width === 390) assert(back.width === apply.width && back.y > apply.y, 'not stacked')
                else assert.equal(back.y, apply.y, 'the two buttons are not next to each other')
                await shot(page, `7-suggestions-applied-${label}`)

                // Later the same day: with the plan active, back to the slider and postpone more.
                await page.click(tid('daily-plan-apply'))
                await page.waitForSelector(tid('daily-plan-pill'))
                await page.click(tid('daily-plan-pill'))
                await page.waitForSelector(tid('daily-plan-suggestions'))
                const tickedNow = async () =>
                    Number((await text(page, 'daily-plan-suggestions-apply')).match(/\d+/)?.[0] || 0)
                const tickedAt80 = await tickedNow()
                await page.locator(tid('daily-plan-certainty-slider')).fill('55')
                assert.equal(await tickedNow(), tickedAt80 + 2)
                await shot(page, `10-postpone-more-${label}`)
                await page.click(tid('daily-plan-suggestions-apply'))
                await page.waitForSelector(tid('daily-plan-must'))
                const calls = await page.evaluate(() => window.__suggestionCalls)
                assert.equal(calls.length, 2)
                assert(
                    calls[1].tasks.some(item => item.taskId === 'product-7'),
                    'the lower level was not postponed'
                )
                await noHorizontalOverflow(page, `postpone more ${label}`)
                await page.close()
            })
        }

        await check('AT-3177 / AT-3359 slow or failed read: the first step stays until a click (390)', async () => {
            const viewport = { width: 390, height: 844 }
            const steps = page => page.evaluate(() => window.__steps.filter(step => step !== 'closed'))
            const open = async query => {
                const page = await openPage(browser, base, query, viewport, problems)
                await page.click(tid('daily-plan-open'))
                await page.waitForSelector(tid('daily-plan-postpone-empty'))
                return page
            }
            const waiting = await open('scenario=suggestions&mobile&slow')
            assert.match(await text(waiting, 'daily-plan-suggestions-status'), /still loading/)
            await noHorizontalOverflow(waiting, 'loading 390')
            await shot(waiting, '11-loading-390')
            await waiting.waitForSelector(tid('daily-plan-suggestions'))
            assert.deepEqual(await steps(waiting), ['postpone'])
            await waiting.close()

            const nothing = await open('scenario=normal&mobile&slow')
            await nothing.waitForSelector(tid('daily-plan-suggestions-apply'))
            await nothing.waitForTimeout(500)
            assert.match(await text(nothing, 'daily-plan-suggestions-status'), /nothing more to postpone/)
            assert.deepEqual(await steps(nothing), ['postpone'])
            await shot(nothing, '16-nothing-390')
            await nothing.close()

            const skipped = await open('scenario=suggestions&mobile&slow')
            await skipped.click(tid('daily-plan-suggestions-skip'))
            await skipped.waitForSelector(tid('daily-plan-must'))
            assert.match(await text(skipped, 'daily-plan-suggestions-status'), /still loading/)
            const { must } = await assertCounts(skipped, 'skipped')
            await skipped.waitForSelector(tid('daily-plan-back-to-suggestions'))
            assert.deepEqual((await assertCounts(skipped, 'skipped, loaded')).must, must)
            assert.deepEqual(await steps(skipped), ['postpone', 'must'])
            await noHorizontalOverflow(skipped, 'late suggestions 390')
            await skipped.click(tid('daily-plan-back-to-suggestions'))
            await skipped.waitForSelector(tid('daily-plan-suggestions'))
            await skipped.close()

            const broken = await open('scenario=suggestions&mobile&broken')
            await broken.waitForSelector(tid('daily-plan-suggestions-retry'))
            await noHorizontalOverflow(broken, 'failed suggestions 390')
            await shot(broken, '12-failed-390')
            await broken.click(tid('daily-plan-suggestions-retry'))
            await broken.waitForSelector(tid('daily-plan-suggestions'))
            assert.deepEqual(await steps(broken), ['postpone'])
            await broken.close()
        })

        for (const [label, query, viewport] of [
            ['desktop', 'scenario=normal', { width: 1280, height: 900 }],
            ['390', 'scenario=normal&mobile', { width: 390, height: 844 }],
        ]) {
            await check(
                `AT-3359 reset, confirm without Must and Should, open again: still empty (${label})`,
                async () => {
                    const page = await openPage(browser, base, query, viewport, problems)
                    const priorities = () =>
                        page.evaluate(() =>
                            Object.values(window.__store.getState().openTasksMap)
                                .flatMap(tasks => Object.values(tasks))
                                .reduce((all, { id, priority }) => ({ ...all, [id]: priority }), {})
                        )
                    const before = await priorities()
                    await openMust(page)
                    await shot(page, `17-before-reset-${label}`)
                    assert.equal(await text(page, 'daily-plan-clear-priorities'), 'Reset all priorities')
                    await page.click(tid('daily-plan-clear-priorities'))
                    assert.equal(await page.locator('[role="switch"][aria-checked="true"]').count(), 0)
                    assert.equal(await text(page, 'daily-plan-apply'), 'Continue without Must or Should')
                    await noHorizontalOverflow(page, `reset ${label}`)
                    const [cancel, apply] = await Promise.all(
                        ['daily-plan-cancel', 'daily-plan-apply'].map(name => page.locator(tid(name)).boundingBox())
                    )
                    if (viewport.width === 390)
                        assert(cancel.width === apply.width && cancel.y > apply.y, 'not stacked')
                    else assert.equal(cancel.y, apply.y, 'the two buttons are not next to each other')
                    await shot(page, `18-after-reset-${label}`)
                    await page.click(tid('daily-plan-apply'))
                    await page.waitForSelector(tid('daily-plan-modal'), { state: 'detached' })
                    await page.waitForSelector(tid('daily-plan-pill'))
                    // Only Must and Should are gone; Could do, Do later and none are as they were.
                    const expected = Object.fromEntries(
                        Object.entries(before).map(([id, value]) => [
                            id,
                            ['must_do', 'should_do'].includes(value) ? 'none' : value,
                        ])
                    )
                    assert.deepEqual(await priorities(), expected)

                    // Twice: now also a confirmation that changes no task at all.
                    for (const round of [1, 2]) {
                        await openMust(page, 'daily-plan-pill')
                        assert.equal(
                            await page.locator('[role="switch"][aria-checked="true"]').count(),
                            0,
                            `round ${round}`
                        )
                        assert.equal(
                            await text(page, 'daily-plan-must-intro').then(value => /suggests/.test(value)),
                            false
                        )
                        if (round === 1) await shot(page, `19-opened-again-${label}`)
                        await page.click(tid('daily-plan-apply'))
                        await page.waitForSelector(tid('daily-plan-modal'), { state: 'detached' })
                    }
                    assert.equal(await page.evaluate(() => window.__applyCalls.length), 3)
                    assert.deepEqual(await priorities(), expected)
                    await page.close()
                }
            )
        }

        await check(
            'AT-3152 goals worked on yesterday: unticked with a reason, then at most 2 Must (390)',
            async () => {
                const viewport = { width: 390, height: 844 }
                const page = await openPage(browser, base, 'scenario=suggestions&mobile&yesterday', viewport, problems)
                await page.click(tid('daily-plan-open'))
                await page.waitForSelector(tid('daily-plan-suggestions'))
                assert.match(await text(page, 'daily-plan-postpone-project-product'), /4 of 7 ticked/)
                const reason = /you worked on this goal (yesterday|on Friday)/
                assert.match(await text(page, 'daily-plan-postpone-yesterday-product:product-5'), reason)
                assert.equal(await page.locator('[data-testid^="daily-plan-postpone-yesterday-"]').count(), 1)
                await noHorizontalOverflow(page, 'yesterday 390')
                await page.locator(tid('daily-plan-postpone-product:product-5')).scrollIntoViewIfNeeded()
                await shot(page, '9-yesterday-postpone-390')
                await page.click(tid('daily-plan-suggestions-skip'))
                await page.waitForSelector(tid('daily-plan-must'))
                const reasons = await page.locator('[data-testid^="daily-plan-must-reason-"]').allInnerTexts()
                assert.equal(reasons.filter(value => reason.test(value)).length, 2, reasons.join(' | '))
                await noHorizontalOverflow(page, 'yesterday must 390')
                const covered = await page.evaluate(
                    () =>
                        [...document.querySelectorAll('[data-testid^="daily-plan-must-reason-"]')].filter(node => {
                            const button = node
                                .closest('[data-testid^="daily-plan-row-"]')
                                .querySelector('[role="switch"]')
                            return node.getBoundingClientRect().right > button.getBoundingClientRect().left
                        }).length
                )
                assert.equal(covered, 0, 'a reason runs under the buttons')
                await page.locator('[data-testid^="daily-plan-must-reason-"]').first().scrollIntoViewIfNeeded()
                await shot(page, '10-yesterday-must-390')
                await page.close()
            }
        )

        await check('phone width 390 px: fits without horizontal overflow; Escape changes nothing', async () => {
            const page = await openPage(browser, base, 'scenario=normal&mobile', { width: 390, height: 844 }, problems)
            await openMust(page)
            await assertCounts(page, '390')
            await noHorizontalOverflow(page, 'must 390')
            // Must and Should in the button: too long for one row, so both take the full width, the main one on top.
            const [cancel, apply] = await Promise.all(
                ['daily-plan-cancel', 'daily-plan-apply'].map(name => page.locator(tid(name)).boundingBox())
            )
            assert(cancel.width === apply.width && apply.width > 300, `${cancel.width}/${apply.width}`)
            assert(apply.y + apply.height <= cancel.y, 'the main button is not on top')
            await shot(page, '5-must-390')
            await page.keyboard.press('Escape')
            await page.waitForSelector(tid('daily-plan-modal'), { state: 'detached' })
            assert.equal(await page.evaluate(() => window.__applyCalls.length), 0, 'Escape applied the plan')
            await page.close()
        })

        await check('no network requests and no console errors', async () => {
            assert.deepEqual(problems.network, [])
            // The vendored react-tiny-popover inside AppPopover (the shared popover every new popup
            // must use) triggers React's dev-only findDOMNode deprecation warning; it is not from
            // this feature and does not exist in production builds. Anything else fails.
            const unexpected = problems.console.filter(
                message => !(/findDOMNode is deprecated/.test(message) && /at Popover /.test(message))
            )
            assert.deepEqual(unexpected, [])
        })
    } finally {
        await browser.close()
        server.close()
    }
    console.log(results.join('\n'))
    if (results.some(line => line.startsWith('FAIL'))) process.exit(1)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
