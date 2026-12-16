/**
 * AT-3208 browser-level check — Calendar / Messages / Regular tasks chips in the task filters, in real Chromium.
 *
 * Drives the REAL TaskFiltersLine (chips, counts, visibility, selection clean-up on a new day) and
 * the REAL taskPriorityFilterHelper filters with real translations (German UI) against synthetic
 * days; the list under the chips is filtered by the same type → priority chain as
 * utils/backends/openTasks.js#filterOpTasks. Firebase leaves are stubbed (setup.js) and every
 * request that leaves 127.0.0.1 is aborted and fails the run.
 *
 * Checks: chips appear only for types present on the displayed day; each type and both types
 * switch on and back off; combination with priority chips (AND); type chips keep their unfiltered
 * counts while filtered; day switching drops a selection whose type left the day; days with one or
 * neither type; phone width without horizontal page overflow. AT-3208 follow-up: the "Normale
 * Aufgaben" (regular tasks) chip alone, in OR combinations with the other types and AND with
 * priorities, days without regular tasks or with only regular tasks, and the "All projects" view.
 *
 * Requirements (not part of CI's Jest jobs):
 *   nvm use 22
 *   (cd web-bundler && npm install)
 *   cp -R -f replacement_node_modules/* node_modules/
 *   npx playwright install chromium
 * Usage:
 *   node browser-tests/at3208/run.js [--skip-build] [--screenshots]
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

const html = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3208 harness</title>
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
// AT-3301: the message tasks m1/m2 are rows of the main list, priority-sorted with t1..t3.
const ALL_MIXED = ['t1', 't2', 'm1', 't3', 'm2', 'w1', 'c1', 'c2', 'c3']
const REGULAR_MIXED = ['t1', 't2', 't3', 'w1']
const MIXED_CHIPS = ['calendar:Kalender 3', 'messages:Nachrichten 2', 'regular:Normale Aufgaben 4']

async function openPage(browser, base, query, viewport, problems, locale = 'de-DE') {
    const context = await browser.newContext({ viewport, locale })
    const page = await context.newPage()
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
    await page.goto(`${base}?${query}`)
    await page.waitForSelector(tid('task-list'))
    await page.evaluate(() => document.fonts.ready)
    return page
}

const rows = page =>
    page.evaluate(() =>
        [...document.querySelectorAll('[data-testid^="row-"]')].map(node => node.getAttribute('data-testid').slice(4))
    )
const chips = page =>
    page.evaluate(() =>
        [...document.querySelectorAll('[data-testid^="task-type-filter-"]')]
            .filter(node => /^task-type-filter-[a-z]+$/.test(node.getAttribute('data-testid')))
            .map(
                node =>
                    node.getAttribute('data-testid').replace('task-type-filter-', '') +
                    ':' +
                    node.innerText
                        .replace(/[\uE000-\uF8FF]/g, '')
                        .replace(/\s+/g, ' ')
                        .trim()
            )
    )
const state = page =>
    page.evaluate(() => {
        const { taskTypeFilters, taskPriorityFilters } = window.__store.getState()
        return { types: taskTypeFilters, priorities: taskPriorityFilters }
    })
const amount = page => page.locator(tid('day-amount')).first().innerText().then(Number)
const click = (page, id) => page.click(tid(id))
const day = async (page, key) => {
    await click(page, `day-${key}`)
    await page.waitForTimeout(50)
}

async function main() {
    if (!process.argv.includes('--skip-build')) build()
    const wantShots = process.argv.includes('--screenshots')
    if (wantShots) fs.mkdirSync(shots, { recursive: true })
    const shot = async (page, name) => {
        if (wantShots)
            await page
                .locator('#root > div')
                .first()
                .screenshot({ path: path.join(shots, `${name}.png`) })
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
            results.push(`PASS ${name}`)
        } catch (error) {
            results.push(
                `FAIL ${name}\n     ${String(error.message || error)
                    .split('\n')
                    .join('\n     ')}`
            )
        }
    }

    try {
        const page = await openPage(browser, base, 'day=mixed', { width: 1040, height: 700 }, problems)

        await check('mixed day: all three type chips with unfiltered counts, everything listed', async () => {
            assert.deepEqual(await chips(page), MIXED_CHIPS)
            assert.deepEqual(await rows(page), ALL_MIXED)
            assert.equal(await amount(page), 9)
            await shot(page, '01-mixed-unfiltered')
        })

        await check('AT-3301: message tasks are rows of the normal list, no Messages section', async () => {
            const sectionOf = id =>
                page.evaluate(
                    rowId =>
                        document
                            .querySelector(`[data-testid="row-${rowId}"]`)
                            .closest('[data-testid^="list-section-"]')
                            .getAttribute('data-testid'),
                    id
                )
            assert.equal(await sectionOf('m1'), 'list-section-3')
            assert.equal(await sectionOf('m2'), 'list-section-3')
            assert.equal(await page.locator(tid('list-section-12')).count(), 0)
            assert.equal(await page.locator(tid('email-badge-m1')).count(), 1)
            assert.equal(await page.locator(tid('email-badge-t1')).count(), 0)
            const listed = await rows(page)
            assert.equal(new Set(listed).size, listed.length, 'no row is listed twice')
        })

        await check('Kalender alone shows only calendar tasks; switching it off restores the list', async () => {
            await click(page, 'task-type-filter-calendar')
            assert.deepEqual(await state(page), { types: ['calendar'], priorities: [] })
            assert.deepEqual(await rows(page), ['c1', 'c2', 'c3'])
            assert.equal(await amount(page), 3)
            assert.deepEqual(await chips(page), MIXED_CHIPS)
            await shot(page, '02-calendar-only')
            await click(page, 'task-type-filter-calendar')
            assert.deepEqual(await rows(page), ALL_MIXED)
        })

        await check('Nachrichten alone shows only message tasks; switching it off restores the list', async () => {
            await click(page, 'task-type-filter-messages')
            assert.deepEqual(await rows(page), ['m1', 'm2'])
            await shot(page, '03-messages-only')
            await click(page, 'task-type-filter-messages')
            assert.deepEqual(await rows(page), ALL_MIXED)
        })

        await check('both types on together (OR), then each back off', async () => {
            await click(page, 'task-type-filter-calendar')
            await click(page, 'task-type-filter-messages')
            assert.deepEqual(await rows(page), ['m1', 'm2', 'c1', 'c2', 'c3'])
            await shot(page, '04-both-types')
            await click(page, 'task-type-filter-calendar')
            assert.deepEqual(await rows(page), ['m1', 'm2'])
            await click(page, 'task-type-filter-messages')
            assert.deepEqual(await state(page), { types: [], priorities: [] })
            assert.deepEqual(await rows(page), ALL_MIXED)
        })

        await check('with a priority chip the groups combine with AND; type chips keep their counts', async () => {
            await click(page, 'task-priority-filter-must_do')
            assert.deepEqual(await rows(page), ['t1', 'c2'])
            await click(page, 'task-type-filter-calendar')
            assert.deepEqual(await rows(page), ['c2'])
            assert.deepEqual(await chips(page), MIXED_CHIPS)
            await shot(page, '05-must-do-and-calendar')
            await click(page, 'task-type-filter-messages')
            assert.deepEqual(await rows(page), ['c2'], 'no Must-do message exists')
            await click(page, 'task-priority-filter-must_do')
            assert.deepEqual(await rows(page), ['m1', 'm2', 'c1', 'c2', 'c3'])
            await click(page, 'task-priority-filter-should_do')
            assert.deepEqual(await rows(page), ['m1'])
        })

        await check('"Alle" clears priority and type chips together', async () => {
            await click(page, 'task-filter-all')
            assert.deepEqual(await state(page), { types: [], priorities: [] })
            assert.deepEqual(await rows(page), ALL_MIXED)
        })

        await check('day switch: a selected type that is not on the new day is dropped', async () => {
            await click(page, 'task-type-filter-calendar')
            assert.deepEqual(await rows(page), ['c1', 'c2', 'c3'])
            await day(page, 'messagesOnly')
            assert.deepEqual(await state(page), { types: [], priorities: [] })
            assert.deepEqual(await chips(page), ['messages:Nachrichten 1', 'regular:Normale Aufgaben 2'])
            assert.deepEqual(await rows(page), ['f1', 'fm1', 'f2'])
            await shot(page, '06-day-messages-only')
        })

        await check('day switch: a selected type that is still on the new day stays selected', async () => {
            await day(page, 'mixed')
            await click(page, 'task-type-filter-messages')
            await day(page, 'messagesOnly')
            assert.deepEqual(await state(page), { types: ['messages'], priorities: [] })
            assert.deepEqual(await rows(page), ['fm1'])
            await click(page, 'task-type-filter-messages')
            assert.deepEqual(await rows(page), ['f1', 'fm1', 'f2'])
        })

        await check(
            'day with calendar tasks and no priorities: only "Alle" + Kalender + Normale Aufgaben',
            async () => {
                await day(page, 'calendarOnly')
                assert.deepEqual(await chips(page), ['calendar:Kalender 1', 'regular:Normale Aufgaben 1'])
                assert.equal(await page.locator(tid('task-filter-priority-group')).count(), 0)
                assert.equal(await page.locator(tid('task-filter-auto-postpone')).count(), 0)
                await click(page, 'task-type-filter-calendar')
                assert.deepEqual(await rows(page), ['sc1'])
                await shot(page, '07-day-calendar-only')
                await day(page, 'neither')
                assert.deepEqual(await state(page), { types: [], priorities: [] })
            }
        )

        await check('day with neither type: no type chips, priority filters as before', async () => {
            assert.deepEqual(await chips(page), [])
            assert.equal(await page.locator(tid('task-filter-type-group')).count(), 0)
            assert.equal(await page.locator(tid('task-filter-priority-group')).count(), 1)
            assert.deepEqual(await rows(page), ['n1', 'n2'])
            await click(page, 'task-priority-filter-should_do')
            assert.deepEqual(await rows(page), ['n1'])
            await shot(page, '08-day-neither')
            await click(page, 'task-filter-all')
        })

        // AT-3208 follow-up - "Normale Aufgaben" (regular tasks).
        await check('Normale Aufgaben alone shows only regular tasks; switching it off restores the list', async () => {
            await day(page, 'mixed')
            await click(page, 'task-type-filter-regular')
            assert.deepEqual(await state(page), { types: ['regular'], priorities: [] })
            assert.deepEqual(await rows(page), REGULAR_MIXED)
            assert.equal(await amount(page), 4)
            assert.deepEqual(await chips(page), MIXED_CHIPS)
            await shot(page, '10-regular-only')
            await click(page, 'task-type-filter-regular')
            assert.deepEqual(await rows(page), ALL_MIXED)
        })

        await check('type combinations with Normale Aufgaben combine with OR', async () => {
            await click(page, 'task-type-filter-regular')
            await click(page, 'task-type-filter-calendar')
            assert.deepEqual(await rows(page), [...REGULAR_MIXED, 'c1', 'c2', 'c3'])
            await shot(page, '11-regular-and-calendar')
            await click(page, 'task-type-filter-calendar')
            await click(page, 'task-type-filter-messages')
            assert.deepEqual(await rows(page), ['t1', 't2', 'm1', 't3', 'm2', 'w1'])
            await click(page, 'task-type-filter-calendar')
            assert.deepEqual(await state(page), { types: ['regular', 'messages', 'calendar'], priorities: [] })
            assert.deepEqual(await rows(page), ALL_MIXED)
            await click(page, 'task-filter-all')
        })

        await check('Normale Aufgaben + priority combine with AND; "Alle" resets both', async () => {
            await click(page, 'task-type-filter-regular')
            await click(page, 'task-priority-filter-must_do')
            assert.deepEqual(await rows(page), ['t1'])
            assert.deepEqual(await chips(page), MIXED_CHIPS)
            await shot(page, '12-regular-and-must-do')
            await click(page, 'task-type-filter-calendar')
            assert.deepEqual(await rows(page), ['t1', 'c2'])
            await click(page, 'task-priority-filter-must_do')
            await click(page, 'task-priority-filter-could_do')
            assert.deepEqual(await rows(page), ['w1'])
            await click(page, 'task-filter-all')
            assert.deepEqual(await state(page), { types: [], priorities: [] })
            assert.deepEqual(await rows(page), ALL_MIXED)
        })

        await check('day without regular tasks: no Normale Aufgaben chip, its selection is dropped', async () => {
            await click(page, 'task-type-filter-regular')
            await click(page, 'task-type-filter-calendar')
            await day(page, 'noRegular')
            assert.deepEqual(await state(page), { types: ['calendar'], priorities: [] })
            assert.deepEqual(await chips(page), ['calendar:Kalender 1', 'messages:Nachrichten 1'])
            assert.deepEqual(await rows(page), ['rc1'])
            await click(page, 'task-type-filter-calendar')
            assert.deepEqual(await rows(page), ['rm1', 'rc1'])
            await shot(page, '13-day-no-regular')
        })

        await check(
            'day switch keeps Normale Aufgaben while the new day still has regular and typed tasks',
            async () => {
                await day(page, 'mixed')
                await click(page, 'task-type-filter-regular')
                await day(page, 'messagesOnly')
                assert.deepEqual(await state(page), { types: ['regular'], priorities: [] })
                assert.deepEqual(await rows(page), ['f1', 'f2'])
            }
        )

        await check('day with only regular tasks: type group hidden, Normale Aufgaben selection cleared', async () => {
            await day(page, 'neither')
            assert.deepEqual(await state(page), { types: [], priorities: [] })
            assert.equal(await page.locator(tid('task-filter-type-group')).count(), 0)
            assert.deepEqual(await rows(page), ['n1', 'n2'])
        })
        await page.context().close()

        await check(
            'All projects: counts over every project; Normale Aufgaben hides projects without match',
            async () => {
                const all = await openPage(
                    browser,
                    base,
                    'day=mixed&allProjects',
                    { width: 1040, height: 900 },
                    problems
                )
                assert.deepEqual(await chips(all), [
                    'calendar:Kalender 4',
                    'messages:Nachrichten 2',
                    'regular:Normale Aufgaben 5',
                ])
                assert.deepEqual(await rows(all), [...ALL_MIXED, 'tt1', 'tc1'])
                await shot(all, '14-all-projects-unfiltered')
                await click(all, 'task-type-filter-regular')
                assert.deepEqual(await rows(all), [...REGULAR_MIXED, 'tt1'])
                await shot(all, '15-all-projects-regular')
                await click(all, 'task-priority-filter-must_do')
                assert.deepEqual(await rows(all), ['t1', 'tt1'])
                await click(all, 'task-filter-all')
                assert.deepEqual(await rows(all), [...ALL_MIXED, 'tt1', 'tc1'])

                await click(all, 'task-type-filter-regular')
                await day(all, 'messagesOnly')
                assert.deepEqual(await chips(all), ['messages:Nachrichten 2', 'regular:Normale Aufgaben 2'])
                assert.deepEqual(await rows(all), ['f1', 'f2'])
                assert.equal(await all.locator(tid('project-team')).count(), 0, 'team has no regular task that day')
                await shot(all, '16-all-projects-day-switch')
                await click(all, 'task-type-filter-messages')
                assert.deepEqual(await rows(all), ['f1', 'fm1', 'f2', 'tm1'])

                await day(all, 'neither')
                assert.deepEqual(await state(all), { types: [], priorities: [] })
                assert.deepEqual(await chips(all), [])
                assert.deepEqual(await rows(all), ['n1', 'n2', 'tn1'])
                await all.context().close()
            }
        )

        await check('phone width 390 px: chips scroll inside their row, no page overflow', async () => {
            const phone = await openPage(browser, base, 'day=mixed&mobile', { width: 390, height: 700 }, problems)
            await click(phone, 'task-type-filter-messages')
            const regularBox = await phone.locator(tid('task-type-filter-regular')).first().boundingBox()
            assert.ok(regularBox, 'Normale Aufgaben chip is rendered at phone width')
            const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
            assert.ok(overflow <= 0, `page scrolls horizontally by ${overflow}px`)
            const scroller = phone.locator(tid('task-filters-horizontal-scroll'))
            await scroller.evaluate(node => {
                const inner = [...node.querySelectorAll('*')].find(el => el.scrollWidth > el.clientWidth) || node
                inner.scrollLeft = inner.scrollWidth
            })
            assert.deepEqual(await rows(phone), ['m1', 'm2'])
            await shot(phone, '09-phone-390')
            await phone.context().close()
        })

        await check('English UI: Calendar, Messages and Regular tasks labels', async () => {
            const en = await openPage(browser, base, 'day=mixed', { width: 1040, height: 700 }, problems, 'en-US')
            assert.deepEqual(await chips(en), ['calendar:Calendar 3', 'messages:Messages 2', 'regular:Regular tasks 4'])
            await click(en, 'task-type-filter-regular')
            assert.deepEqual(await rows(en), REGULAR_MIXED)
            await shot(en, '17-english-regular-tasks')
            await en.context().close()
        })

        await check('no network requests and no console errors', async () => {
            assert.deepEqual(problems.network, [])
            assert.deepEqual(problems.console, [])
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
