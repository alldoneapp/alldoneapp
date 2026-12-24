/**
 * AT-3355: the project line with "Archive emails" and "Mark as read" sticks to the top of the list
 * while the unread emails of its project scroll by.
 *
 *   node browser-tests/at3355/run.js [--webkit] [--before] [--skip-build] [--shots <dir>]
 *
 * Needs `web-bundler/node_modules`, the `replacement_node_modules` overlay and Playwright
 * (PLAYWRIGHT_MODULE selects an external install). Every request that does not go to the local
 * harness server is aborted, and the mailbox and read-state writes are recorded stand-ins.
 * `--before` uses `.build-before`: build it with the old `components/` checked out, then the sticky checks
 * must fail there.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const WEBKIT = process.argv.includes('--webkit')
const BUILD_DIR = path.join(__dirname, process.argv.includes('--before') ? '.build-before' : '.build')
const FONTS_DIR = path.join(ROOT, 'assets', 'fonts')
const shotsArg = process.argv.indexOf('--shots')
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(BUILD_DIR, 'screenshots')

if (!process.argv.includes('--skip-build')) {
    execFileSync(
        path.join(ROOT, 'web-bundler', 'node_modules', '.bin', 'webpack'),
        [
            '--config',
            path.join(ROOT, 'browser-tests', 'webpack.harness.js'),
            '--mode',
            'development',
            '--env',
            `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${BUILD_DIR}`,
            '--env',
            `harnessSetup=${path.join(__dirname, 'setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}
fs.mkdirSync(SHOTS, { recursive: true })

const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

// The shipped shell rules: they decide which element scrolls.
const SHELL_CSS = fs
    .readFileSync(path.join(ROOT, 'web-bundler', 'index.html'), 'utf8')
    .match(/<style>([\s\S]*?)<\/style>/)[1]
const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3355</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>${SHELL_CSS}</style><style>
@font-face{font-family:'Roboto-Regular';src:url(/fonts/Roboto-Regular.ttf)}
@font-face{font-family:'Roboto-Medium';src:url(/fonts/Roboto-Medium.ttf)}
@font-face{font-family:'alldone';src:url(/fonts/alldone.ttf)}
.firebase-emulator-warning{display:none!important}
</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>`

const serve = () =>
    new Promise(resolve => {
        const server = http.createServer((req, res) => {
            const url = decodeURIComponent(req.url.split('?')[0])
            if (url === '/') return res.setHeader('Content-Type', 'text/html').end(HTML)
            const dir = url.startsWith('/fonts/') ? FONTS_DIR : BUILD_DIR
            const file = path.join(dir, path.basename(url))
            if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end()
            res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : 'font/ttf')
            res.end(fs.readFileSync(file))
        })
        server.listen(0, '127.0.0.1', () => resolve(server))
    })

const SCENARIOS = [
    { name: 'duo-inner', width: 669, height: 951 }, // the reported screenshot's size
    { name: 'duo-inner-dark', width: 669, height: 951, query: { mode: 'dark' } },
    { name: 'iphone', width: 390, height: 844 },
    { name: 'tablet', width: 768, height: 1024 },
    { name: 'desktop', width: 1440, height: 900, mouse: true, query: { expanded: '1' } },
    { name: 'desktop-narrow', width: 1100, height: 760, mouse: true },
    { name: 'duo-inner-project', width: 669, height: 951, query: { project: '0' } },
    { name: 'iphone-project', width: 390, height: 844, query: { project: '0' } },
    { name: 'desktop-project', width: 1440, height: 900, mouse: true, query: { project: '0', expanded: '1' } },
]
const ARCHIVE = 'E-Mails archivieren'
const MARK_READ = 'Als gelesen markieren'
const LINE_HEIGHT = 56

const failures = []
let passed = 0
const check = (scenario, ok, message) => {
    if (ok) passed += 1
    else failures.push(`${scenario}: ${message}`)
}

async function open(browser, base, { width, height, mouse, query = {} }) {
    const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: !mouse,
        isMobile: !mouse,
        locale: 'de-DE',
        deviceScaleFactor: 2,
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route =>
        route.request().url().startsWith(base) ? route.continue() : route.abort('blockedbyclient')
    )
    await page.goto(`${base}/?${new URLSearchParams(query)}`)
    await page.waitForSelector('[data-testid="project-line"]')
    await page.waitForTimeout(1200)
    return { context, page, errors }
}

// Everything is read from the laid-out page; `scroller` is the element that really scrolls the list.
const measure = page =>
    page.evaluate(
        labels => {
            const box = node => {
                if (!node) return null
                const { top, bottom, left, right, width, height } = node.getBoundingClientRect()
                return { top, bottom, left, right, width, height }
            }
            const viewport = document.getElementById('main-task-list-viewport')
            const scrollers = []
            for (let node = document.querySelector('[data-testid="project-line"]'); node; node = node.parentElement) {
                const { overflowY } = getComputedStyle(node)
                if (/auto|scroll/.test(overflowY) && node.scrollHeight > node.clientHeight + 1) scrollers.push(node)
            }
            const scroller = scrollers[0]
            const topBar = viewport.previousElementSibling
            const lines = [...document.querySelectorAll('[data-testid="project-line"]')].map(line => {
                const buttons = labels.map(label => {
                    const button = line.querySelector(`[aria-label="${label}"]`)
                    if (!button) return null
                    const rect = box(button)
                    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
                    return { ...rect, reachable: button === hit || button.contains(hit) }
                })
                return { ...box(line), buttons, position: getComputedStyle(line).position }
            })
            return {
                scrollerInViewport: scrollers.length === 1 && scroller.parentElement === viewport,
                documentScroll: document.scrollingElement.scrollTop,
                scrollTop: scroller?.scrollTop,
                maxScroll: scroller ? scroller.scrollHeight - scroller.clientHeight : 0,
                view: box(viewport),
                topBar: box(topBar),
                filters: box(document.querySelector('[data-testid="chat-filters"]')),
                sections: [...document.querySelectorAll('[data-testid="project-section"]')].map(box),
                lines,
            }
        },
        [ARCHIVE, MARK_READ]
    )

const scrollTo = async (page, top) => {
    await page.evaluate(value => {
        document.querySelector('#main-task-list-viewport > div').scrollTop = value
    }, top)
    await page.waitForTimeout(60)
}
const near = (a, b) => Math.abs(a - b) <= 1
const overlaps = (a, b) => a.top < b.bottom - 1 && b.top < a.bottom - 1 && a.left < b.right - 1 && b.left < a.right - 1
// The scroll position where the middle of a project's list is on screen.
const middleOf = async (page, index) => {
    const box = await measure(page)
    const section = box.sections[index]
    return box.scrollTop + section.top - box.view.top + section.height / 2
}
const press = (page, scenario, index, label) => {
    const button = page.getByTestId('project-line').nth(index).getByRole('button', { name: label, exact: true })
    return scenario.mouse ? button.click({ timeout: 3000 }) : button.tap({ timeout: 3000 })
}
const calls = page => page.evaluate(() => window.__calls || [])

async function checkGeometry(page, scenario) {
    const { name } = scenario
    const verify = (ok, message) => check(name, ok, message)
    const start = await measure(page)
    verify(start.scrollerInViewport, 'the list scrolls in the main view, below the top bar, and nowhere else')
    verify(near(start.topBar.bottom, start.view.top), 'the scroll container starts where the top bar ends')
    verify(start.filters.bottom <= start.lines[0].top + 1, 'at rest the line sits below the chat filters')
    await page.screenshot({ path: path.join(SHOTS, `${name}-1-top.png`) })

    // Down the whole page in small steps: no step may cover the top bar, the filters or another line.
    let covered = 0
    let filterHit = 0
    let twoLines = 0
    let missing = 0
    for (let top = 0; top <= start.maxScroll; top += 90) {
        await scrollTo(page, top)
        const box = await measure(page)
        const shown = box.lines.filter(line => line.bottom > box.view.top && line.top < box.view.bottom)
        if (box.coveredTopBar) covered += 1
        if (shown.some(line => overlaps(line, box.filters))) filterHit += 1
        if (shown.some((line, index) => shown.slice(index + 1).some(other => overlaps(line, other)))) twoLines += 1
        // While a project fills the top of the view, its own line is there with reachable buttons.
        const current = box.sections.findIndex(
            section => section.top <= box.view.top && section.bottom >= box.view.top + LINE_HEIGHT
        )
        if (current >= 0) {
            const line = box.lines[current]
            if (!near(line.top, box.view.top) || !line.buttons.every(button => button?.reachable)) missing += 1
        }
    }
    verify(covered === 0, `the line covered the top bar in ${covered} scroll steps`)
    verify(filterHit === 0, `the line covered the chat filters in ${filterHit} scroll steps`)
    verify(twoLines === 0, `two project lines overlapped in ${twoLines} scroll steps`)
    verify(missing === 0, `the current project's buttons were not at the top and tappable in ${missing} scroll steps`)

    await scrollTo(page, await middleOf(page, 0))
    const stuck = await measure(page)
    verify(near(stuck.lines[0].top, stuck.view.top), 'halfway down the line is at the top of the list area')
    verify(near(stuck.lines[0].height, LINE_HEIGHT), 'the stuck line keeps its height')
    verify(
        near(stuck.lines[0].left, start.lines[0].left) && near(stuck.lines[0].width, start.lines[0].width),
        'the stuck line keeps its place and width'
    )
    verify(stuck.documentScroll === 0, 'the page itself does not scroll')
    await page.screenshot({ path: path.join(SHOTS, `${name}-2-scrolled.png`) })

    if (stuck.sections.length > 1) {
        // The next project's line pushes the first one out.
        const next = stuck.scrollTop + stuck.sections[1].top - stuck.view.top
        await scrollTo(page, next - LINE_HEIGHT / 2 - 24)
        await page.screenshot({ path: path.join(SHOTS, `${name}-3-handover.png`) })
        await scrollTo(page, await middleOf(page, 1))
        const second = await measure(page)
        verify(near(second.lines[1].top, second.view.top), "the second project's line sticks in its turn")
        verify(second.lines[0].bottom <= second.view.top + 1, "the first project's line is gone")
        await page.screenshot({ path: path.join(SHOTS, `${name}-4-second-project.png`) })
    }
}

const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
const mailIds = (project, kind, count) => Array.from({ length: count }, (_, index) => `${project}-${kind}-${index}`)

async function checkPresses(browser, base, scenario) {
    const project = scenario.query?.project ? 0 : 1
    const id = project ? 'p-product' : 'p-private'
    const count = project ? 14 : 18
    const run = async (title, index, action) => {
        const { context, page, errors } = await open(browser, base, scenario)
        try {
            await scrollTo(page, await middleOf(page, index))
            await action(page)
        } catch (error) {
            check(scenario.name, false, `${title}: ${error.message.split('\n')[0]}`)
        } finally {
            check(scenario.name, errors.length === 0, `${title}: page errors ${errors.join(' | ')}`)
            await context.close()
        }
    }
    // Presses only where the line really is at the top: Playwright would otherwise scroll it into view.
    const stuckPress = async (page, label) => {
        const box = await measure(page)
        if (!near(box.lines[project].top, box.view.top)) throw new Error('the line is not at the top')
        await press(page, scenario, project, label)
        const after = await measure(page)
        return { before: box.scrollTop, after: after.scrollTop }
    }

    await run('archive', project, async page => {
        await stuckPress(page, ARCHIVE)
        await page.waitForFunction(() => (window.__calls || []).some(call => call.name === 'mailbox'))
        const recorded = await calls(page)
        const mailbox = recorded.filter(call => call.name === 'mailbox')
        check(
            scenario.name,
            mailbox.length === 1 &&
                mailbox[0].args[1].action === 'archive' &&
                same(mailbox[0].args[1].messageIds, mailIds(id, 'gmail', count)),
            `archive reaches exactly this project's emails: ${JSON.stringify(mailbox)}`
        )
    })
    await run('mark as read', project, async page => {
        await stuckPress(page, MARK_READ)
        await page.waitForFunction(() => (window.__calls || []).length > 0)
        const recorded = await calls(page)
        check(
            scenario.name,
            JSON.stringify(recorded) === JSON.stringify([{ name: 'markProjectRead', args: [id] }]),
            `mark as read clears exactly this project: ${JSON.stringify(recorded)}`
        )
    })
    await run('more menu', project, async page => {
        const more = page.getByTestId('project-line').nth(project).locator('[aria-label], [tabindex="0"]').last()
        await (scenario.mouse ? more.click({ timeout: 3000 }) : more.tap({ timeout: 3000 }))
        await page.getByText('Alle ungelesenen als gelesen markieren').waitFor({ timeout: 3000 })
    })
    // With a tag chip on, both buttons still act on the filtered rows only.
    await run('tag filter', project, async page => {
        await scrollTo(page, 0)
        const chip = page.getByTestId('chat-filters').getByText('Werbung', { exact: true })
        await (scenario.mouse ? chip.click() : chip.tap())
        await page.waitForTimeout(300)
        const box = await measure(page)
        await scrollTo(page, box.scrollTop + box.sections[project].top - box.view.top + 60)
        await press(page, scenario, project, ARCHIVE)
        await page.waitForFunction(() => (window.__calls || []).some(call => call.name === 'mailbox'))
        const mailbox = (await calls(page)).filter(call => call.name === 'mailbox')
        const ads = mailIds(id, 'gmail', count).filter((_, index) => index % 3 === 1)
        check(scenario.name, same(mailbox[0].args[1].messageIds, ads), 'with a tag filter only its emails are archived')
    })
}

;(async () => {
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}`
    const browser = await (WEBKIT ? playwright.webkit : playwright.chromium).launch()
    try {
        for (const scenario of SCENARIOS) {
            const { context, page, errors } = await open(browser, base, scenario)
            await checkGeometry(page, scenario)
            check(scenario.name, errors.length === 0, `page errors: ${errors.join(' | ')}`)
            await context.close()
            if (!scenario.name.endsWith('dark')) await checkPresses(browser, base, scenario)
            console.log(`${scenario.name} done`)
        }
        // The "All" filter keeps the line in the flow (decided with Karsten, 2026-12-24).
        for (const query of [{ filter: 'all' }, { filter: 'all', project: '0' }]) {
            const { context, page } = await open(browser, base, { ...SCENARIOS[0], query })
            const box = await measure(page)
            check(
                'filter-all',
                box.lines.length > 0 && box.lines.every(line => line.position !== 'sticky'),
                'not sticky'
            )
            await context.close()
        }
    } finally {
        await browser.close()
        server.close()
    }
    console.log(`${WEBKIT ? 'webkit' : 'chromium'}: ${passed} checks passed, ${failures.length} failed`)
    failures.forEach(failure => console.log(`FAIL ${failure}`))
    process.exit(failures.length ? 1 : 0)
})().catch(error => {
    console.error(error)
    process.exit(1)
})
