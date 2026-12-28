/**
 * AT-3372 browser-level check: in Both, a "Workflow changed" card opens its task on the Chat tab.
 *
 * Builds the REAL AnnaShell, activity cards, task route table and NavigationBar through the
 * anna-workspace harness (synthetic account and transport) and clicks the cards in Chromium:
 * - Both: the workflow card opens the task beside the chat with "Chat" as the active tab, no popup;
 * - Both: another task change still opens "Properties", "created artifact" still opens the artifact;
 * - Anna alone and a phone: the workflow card still opens "Properties".
 * Every request that leaves the local server is aborted. Screenshots go to the given directory
 * (default `.build/`).
 *
 * Usage: node browser-tests/at3372/run.js [screenshotDir] [--skip-build]   (see browser-tests/README.md)
 */
const path = require('path')
const fs = require('fs')
const http = require('http')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '../..')
const HARNESS = path.join(ROOT, 'browser-tests/anna-workspace')
const BUILD = path.join(__dirname, '.build')
const args = process.argv.slice(2)
const shotsArg = args.find(arg => !arg.startsWith('--'))
const SHOTS = shotsArg ? path.resolve(shotsArg) : BUILD

const loadPlaywright = () => {
    try {
        return require('playwright')
    } catch {
        return require(path.join(process.env.PLAYWRIGHT_HOME || '/home/user/repro', 'node_modules', 'playwright'))
    }
}

if (!args.includes('--skip-build'))
    execFileSync(
        path.join(ROOT, 'web-bundler/node_modules/.bin/webpack'),
        [
            '--config',
            path.join(ROOT, 'browser-tests/webpack.harness.js'),
            '--mode',
            'development',
            '--no-cache',
            '--env',
            `harnessEntry=${path.join(HARNESS, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${BUILD}`,
            '--env',
            `harnessSetup=${path.join(HARNESS, 'webpack.setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(
    path.join(BUILD, 'index.html'),
    '<!doctype html><html><head><meta charset="utf-8"><title>AT-3372 | Alldone</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex}*{flex-basis:auto!important}</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>'
)
const server = http.createServer((req, res) => {
    const name = req.url.split('?')[0]
    const file = path.join(BUILD, name.includes('.') ? name : 'index.html')
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) return res.writeHead(404).end()
    res.setHeader(
        'Content-Type',
        file.endsWith('.html') ? 'text/html' : file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript'
    )
    res.end(fs.readFileSync(file))
})

const DESKTOP = { viewport: { width: 1440, height: 900 } }
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
const FEED_TASK_MOVED_IN_WORKFLOW = 21

async function open(browser, options, assistant) {
    const context = await browser.newContext({ ...options, locale: 'de' })
    const origin = `http://127.0.0.1:${server.address().port}`
    await context.route('**/*', route =>
        route.request().url().startsWith(origin) || /^(data|blob):/.test(route.request().url())
            ? route.continue()
            : route.abort()
    )
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${origin}/?assistant=${assistant}&language=de&taskTabs=1`)
    await page.locator('.anna-conversation .anna-messages').waitFor({ state: 'visible' })
    await page.waitForTimeout(500)
    await page.evaluate(workflowType => {
        const now = Date.now()
        const feed = (id, objectTypes, objectId, extra) => ({
            id,
            creatorId: 'a1',
            objectId,
            objectTypes,
            lastChangeDate: now,
            entryText: '',
            ...extra,
        })
        window.__annaActivity({
            loggedUserProjectsMap: { p1: { id: 'p1', name: 'Alldone Product', index: 0 } },
            followedFeedsAmount: 3,
            followedFeedsData: {
                p1: [
                    feed('f1', 'tasks', 'chat1', { entryText: 'created task' }),
                    feed('f2', 'artifacts', 'art1', { entryText: 'created artifact' }),
                    feed('f3', 'tasks', 'task1', {
                        type: workflowType,
                        fromStepDescription: 'AI: please build',
                        toStepDescription: 'Check what AI did',
                    }),
                ],
            },
        })
    }, FEED_TASK_MOVED_IN_WORKFLOW)
    await card(page, 'Workflow geändert: AI: please build → Check what AI did').waitFor()
    return { page, context, errors }
}

const card = (page, text) => page.locator('a.anna-activity-card').filter({ hasText: text })
const WORKFLOW = 'Workflow geändert'
// The selected tab is the one drawn in another colour than all the others.
const activeTab = page =>
    page.getByTestId('task-tabs').evaluate((root, names) => {
        const tabs = [...root.querySelectorAll('*')].filter(
            node => !node.children.length && names.includes(node.textContent.trim())
        )
        const colors = tabs.map(node => getComputedStyle(node).color)
        const active = tabs.filter((_, index) => colors.filter(color => color === colors[index]).length === 1)
        return active.map(node => node.textContent.trim())
    }, TABS)
const TABS = ['Eigenschaften', 'Schätzung', 'Teilaufgaben', 'Backlinks', 'Notiz', 'Chat', 'Updates']
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
async function click(page, text, pathname) {
    await card(page, text).click()
    await page.waitForURL(url => url.pathname === pathname)
    await page.waitForTimeout(400)
    assert.equal(await page.getByTestId('task-chat-popup').count(), 0, `${text}: no comment popup`)
}

async function checkBoth(browser) {
    const { page, context, errors } = await open(browser, DESKTOP, '1')
    await shot(page, 'both-1-cards')
    await click(page, 'Aufgabe erstellt', '/projects/p1/tasks/chat1/properties')
    assert.deepEqual(await activeTab(page), ['Eigenschaften'], 'another task change keeps the properties')
    await shot(page, 'both-2-other-change')
    await click(page, WORKFLOW, '/projects/p1/tasks/task1/chat')
    assert.deepEqual(await activeTab(page), ['Chat'], 'the workflow card opens the Chat tab')
    assert.equal(await page.locator('.anna-conversation').getAttribute('aria-hidden'), 'false', 'still Both')
    assert.equal(await page.locator('.anna-stage-bar').isVisible(), true, 'still Both')
    await shot(page, 'both-3-workflow')
    await click(page, 'created artifact', '/projects/p1/artifacts/art1')
    assert.deepEqual(errors, [])
    await context.close()
}

async function checkElsewhere(browser, options, assistant, name) {
    const { page, context, errors } = await open(browser, options, assistant)
    await click(page, WORKFLOW, '/projects/p1/tasks/task1/properties')
    assert.deepEqual(errors, [])
    await shot(page, name)
    await context.close()
}

;(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await loadPlaywright().chromium.launch()
    try {
        await checkBoth(browser)
        console.info('PASS Both: workflow card -> Chat tab; other task change and artifact cards unchanged')
        await checkElsewhere(browser, DESKTOP, 'chat', 'chat-alone-workflow')
        await checkElsewhere(browser, PHONE, '1', 'phone-workflow')
        console.info('PASS Anna alone and phone: workflow card -> Properties, as before')
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exitCode = 1
})
