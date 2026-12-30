/**
 * AT-3373: on a phone an artifact's activity card opens the artifact in a popup over the chat.
 *
 *   node browser-tests/at3373/run.js [--skip-build] [--shots <dir>] [--expect-broken]
 *
 * Two bundles, synthetic data only, every request that leaves the local server is aborted:
 * - `shell`: the REAL AnnaShell, conversation, activity cards, target check, ArtifactPopup and
 *   preview (anna-workspace harness; the comment modal is a stand-in);
 * - `popup`: the REAL ArtifactPopup with the REAL comment modal and redux store.
 * `--expect-broken` only shows, on code from before the change, that the card leaves the chat.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '../..')
const BUILD = path.join(__dirname, '.build')
const args = process.argv.slice(2)
const SHOTS = args.includes('--shots') ? path.resolve(args[args.indexOf('--shots') + 1]) : path.join(BUILD, 'shots')
const BROKEN = args.includes('--expect-broken')
const { FRAME_HEIGHT_SCRIPT_TAG } = require(path.join(ROOT, 'functions/Artifacts/artifactFrameHeight'))

const BUNDLES = { shell: '../anna-workspace/harness.entry.js', popup: 'popup.entry.js' }
if (!args.includes('--skip-build'))
    Object.entries(BUNDLES)
        .filter(([name]) => !BROKEN || name === 'shell')
        .forEach(([name, entry]) =>
            execFileSync(
                path.join(ROOT, 'web-bundler/node_modules/.bin/webpack'),
                [
                    '--config',
                    path.join(ROOT, 'browser-tests/webpack.harness.js'),
                    '--mode',
                    'development',
                    '--no-cache',
                    '--env',
                    `harnessEntry=${path.join(__dirname, entry)}`,
                    '--env',
                    `harnessOut=${path.join(BUILD, name)}`,
                    '--env',
                    `harnessSetup=${path.join(__dirname, `${name}.setup.js`)}`,
                ],
                { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
            )
        )
fs.mkdirSync(SHOTS, { recursive: true })

const html = name =>
    `<!doctype html><html><head><meta charset="utf-8"><title>AT-3373</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex;flex-direction:${name === 'popup' ? 'column' : 'row'}}*{flex-basis:auto!important}</style></head><body><div id="root"></div><script src="/${name}/harness.js"></script></body></html>`
const artifactPage = id =>
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0;padding:20px;font:16px/1.5 Arial;background:#fff;color:#15243b"><h1 style="font-size:24px">Demo-Artefakt ${id}</h1>${Array.from({ length: 14 }, (_, i) => `<div style="margin:0 0 14px;padding:14px;border-radius:10px;background:hsl(${210 + i * 9} 70% 94%)"><b>Abschnitt ${i + 1}</b><br>Synthetischer Inhalt für den Test.</div>`).join('')}<p id="end">Ende von ${id}</p></body></html>`
const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0])
    if (url === '/artifact/art3')
        return res
            .writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
            .end('# Notizen\n\nEin **synthetisches** Dokument.\n\n- Erster Punkt\n- Zweiter Punkt')
    if (url.startsWith('/artifact/'))
        return res
            .writeHead(200, { 'Content-Type': 'text/html' })
            .end(artifactPage(url.split('/')[2]) + FRAME_HEIGHT_SCRIPT_TAG)
    const file = path.join(BUILD, url)
    // The shell navigates by pushing app paths; assets keep their bundle's directory.
    if (!path.extname(url))
        return res.writeHead(200, { 'Content-Type': 'text/html' }).end(html(url === '/popup' ? 'popup' : 'shell'))
    const found = [file, path.join(BUILD, 'shell', url), path.join(BUILD, 'popup', url)]
    const hit = found.find(candidate => candidate.startsWith(BUILD) && fs.existsSync(candidate))
    if (!hit) return res.writeHead(404).end()
    res.setHeader('Content-Type', hit.endsWith('.ttf') ? 'font/ttf' : 'application/javascript')
    res.end(fs.readFileSync(hit))
})

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
const SMALL_PHONE = { viewport: { width: 375, height: 600 }, hasTouch: true, isMobile: true }
const WIDE_PHONE_LAYOUT = { viewport: { width: 700, height: 900 } }
const DESKTOP = { viewport: { width: 1440, height: 900 } }
let origin

async function open(browser, options, url, dark = false) {
    const context = await browser.newContext({ ...options, locale: 'de', colorScheme: dark ? 'dark' : 'light' })
    await context.route('**/*', route =>
        route.request().url().startsWith(origin) || /^(data|blob):/.test(route.request().url())
            ? route.continue()
            : route.abort()
    )
    if (dark) await context.addInitScript(() => document.documentElement?.setAttribute('data-theme', 'dark'))
    const page = await context.newPage()
    const errors = []
    const navigations = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
        const match = message.text().match(/^Anna fixture navigation: (.*)$/)
        if (match) navigations.push(match[1])
    })
    await page.goto(`${origin}${url}`)
    return { page, context, errors, navigations }
}

const popup = page => page.locator('[data-testid="artifact-popup"]')
const card = (page, id) => page.locator(`a[data-anna-activity-link][href$="/${id}"]`)
const press = (locator, touch) => (touch ? locator.tap() : locator.click())
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
const closed = page => popup(page).waitFor({ state: 'detached' })

async function openChat(browser, options, dark) {
    const session = await open(browser, options, '/?assistant=chat&assistantFocus&language=de', dark)
    const { page } = session
    await page.locator('.anna-conversation .anna-messages').waitFor({ state: 'visible' })
    await page.waitForTimeout(800)
    await page.evaluate(() => {
        const now = Date.now()
        const feed = (id, objectTypes, objectId, entryText, index) => ({
            id,
            objectTypes,
            objectId,
            entryText,
            lastChangeDate: now + index,
        })
        let unread = [
            feed('f1', 'tasks', 'task1', 'Workflow geändert', 0),
            feed('f2', 'artifacts', 'art1', 'created artifact', 1),
            feed('f5', 'artifacts', 'art1', 'saved version 2', 1),
            feed('f3', 'artifacts', 'art2', 'saved version 2', 2),
            feed('f4', 'artifacts', 'gone', 'created artifact', 3),
        ]
        const deliver = () =>
            window.__annaActivity({ followedFeedsAmount: unread.length, followedFeedsData: { p1: unread } })
        // The read state's backend: a saved clear comes back through the badge listeners, as in the app.
        window.__readWrites = []
        window.__annaBatchCommit = async writes => {
            const cleared = writes
                .filter(({ path }) => path === 'feedsCount/p1/demo/followed')
                .flatMap(({ patch }) =>
                    Object.entries(patch).flatMap(([type, objects]) => Object.keys(objects).map(id => `${type}/${id}`))
                )
            window.__readWrites.push({ paths: writes.map(({ path }) => path), cleared })
            if (window.__failRead) throw Object.assign(new Error('synthetic failure'), { code: 'unavailable' })
            unread = unread.filter(({ objectTypes, objectId }) => !cleared.includes(`${objectTypes}/${objectId}`))
            deliver()
        }
        window.__annaActivity({
            loggedUserProjectsMap: { p1: { id: 'p1', name: 'Launch', index: 0, userIds: ['demo'] } },
        })
        deliver()
    })
    await card(page, 'art1').waitFor()
    await page.waitForTimeout(700)
    return session
}

// The chat as the user sees it: which one, where it is scrolled to, its draft, and what is in front.
const chatState = page =>
    page.evaluate(() => {
        const log = document.querySelector('.anna-messages')
        window.__log = window.__log || log
        return {
            sameChat: window.__log === log,
            scrollTop: Math.round(log.scrollTop),
            draft: document.querySelector('.anna-rich-composer .ql-editor')?.textContent,
            chatInert: document.querySelector('.anna-conversation').hasAttribute('inert'),
            path: window.location.pathname,
        }
    })

// The cards still marked unread, and what opening one of them saved.
const unreadCards = page =>
    page
        .locator('a.anna-activity-card-unread')
        .evaluateAll(links => links.map(link => link.getAttribute('href').split('/').slice(3, 5).join('/')))
const readWrites = page => page.evaluate(() => window.__readWrites.map(({ cleared }) => cleared))

const assertSheet = async (page, label) => {
    const box = await popup(page).boundingBox()
    const { width, height } = page.viewportSize()
    assert.ok(box.x >= -1 && box.x + box.width <= width + 1, `${label}: inside the window (x)`)
    assert.ok(box.y >= 0 && box.y + box.height <= height + 1, `${label}: inside the window (y)`)
    // A sheet starts below the header of the assistant, as the comment popup does there.
    assert.ok(box.height > height * 0.65, `${label}: most of the height, got ${box.height}`)
}
const frameText = page => page.frameLocator('[data-testid="artifact-preview-frame"]').locator('h1')

async function phoneCase(browser, name, options, dark) {
    const touch = !!options.hasTouch
    const { page, context, errors, navigations } = await openChat(browser, options, dark)
    await page.locator('.anna-rich-composer .ql-editor').fill('Mein Entwurf')
    // A reader's place that is not simply the end of the chat.
    await page.evaluate(() => {
        document.activeElement?.blur()
        document.querySelector('.anna-messages').scrollBy(0, -70)
    })
    await page.waitForTimeout(500)
    const start = await chatState(page)
    assert.equal(start.draft, 'Mein Entwurf')
    const end = await page.evaluate(() => {
        const log = document.querySelector('.anna-messages')
        return log.scrollHeight - log.clientHeight
    })
    assert.ok(start.scrollTop > 0 && start.scrollTop < end - 20, `${name}: scrolled to the middle of the chat`)
    await shot(page, `${name}-1-chat`)

    // Each way to close, alternating two artifacts: the card always opens its own one.
    const ways = [
        ['close', 'art1', () => press(page.locator('[data-testid="artifact-popup-close"]'), touch)],
        ['backdrop', 'art2', () => (touch ? page.touchscreen.tap(190, 6) : page.mouse.click(20, 300))],
        ['escape', 'art1', () => page.keyboard.press('Escape')],
        ...(touch ? [['back', 'art2', () => page.goBack()]] : []),
    ]
    // Saving the read state fails for the first tap on art2; the popup must not care.
    const failing = 'backdrop'
    const all = ['tasks/task1', 'artifacts/art1', 'artifacts/art2', 'artifacts/gone']
    assert.deepEqual(await unreadCards(page), all, `${name}: every card starts unread`)
    const expected = {
        close: { unread: ['tasks/task1', 'artifacts/art2', 'artifacts/gone'], saved: [['artifacts/art1']] },
        backdrop: {
            unread: ['tasks/task1', 'artifacts/art2', 'artifacts/gone'],
            saved: [['artifacts/art1'], ['artifacts/art2']],
        },
        // art1 is read already: nothing more is written.
        escape: {
            unread: ['tasks/task1', 'artifacts/art2', 'artifacts/gone'],
            saved: [['artifacts/art1'], ['artifacts/art2']],
        },
        back: {
            unread: ['tasks/task1', 'artifacts/gone'],
            saved: [['artifacts/art1'], ['artifacts/art2'], ['artifacts/art2']],
        },
    }
    for (const [way, id, close] of ways) {
        const label = `${name} ${way}`
        await page.evaluate(fail => (window.__failRead = fail), way === failing)
        // "Mark all as read" floats over the last cards: Playwright scrolls a covered card free before
        // it taps, so the reader's place is taken right before the tap itself.
        await card(page, id).click({ trial: true })
        await page.waitForTimeout(300)
        const before = await chatState(page)
        await press(card(page, id), touch)
        await popup(page).waitFor()
        await frameText(page).waitFor()
        assert.equal(await frameText(page).textContent(), `Demo-Artefakt ${id}`, `${label}: exactly this artifact`)
        await page.waitForTimeout(700)
        await assertSheet(page, label)
        if (way === 'close') {
            assert.equal(before.scrollTop, start.scrollTop, `${label}: opened from the middle of the chat`)
            await shot(page, `${name}-2-popup`)
            const body = page.locator('[data-testid="artifact-popup-body"]')
            // A real scroll over the framed page: it moves the popup's body, never the chat behind it.
            const box = await body.boundingBox()
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
            await page.mouse.wheel(0, 400)
            await page.waitForTimeout(500)
            const scrolls = (await body.evaluate(node => node.scrollTop)) > 100
            assert.ok(scrolls, `${label}: the artifact scrolls inside the popup`)
        }
        assert.deepEqual(await chatState(page), before, `${label}: the chat stays behind the popup`)
        await close()
        await closed(page)
        await page.waitForTimeout(500)
        assert.deepEqual(await chatState(page), before, `${label}: same chat, scroll position and draft`)
        assert.deepEqual(await unreadCards(page), expected[way].unread, `${label}: only this artifact is read`)
        assert.deepEqual(await readWrites(page), expected[way].saved, `${label}: only this artifact is saved`)
        if (way === 'close') await shot(page, `${name}-3-closed`)
    }
    assert.deepEqual(navigations, [], `${name}: nothing navigated`)
    assert.equal(await page.evaluate(() => window.__historyPops || 0), 0, `${name}: no history step reached the app`)

    // A deleted artifact says so in the chat.
    const saved = await readWrites(page)
    await press(card(page, 'gone'), touch)
    await page.locator('.anna-error[role="alert"]').waitFor()
    assert.equal(await popup(page).count(), 0)
    assert.deepEqual(navigations, [])

    // Other cards are as they were.
    await press(card(page, 'task1/properties'), touch)
    await page.waitForTimeout(500)
    assert.deepEqual(navigations, ['/projects/p1/tasks/task1/properties'], `${name}: a task card navigates`)
    assert.deepEqual(await readWrites(page), saved, `${name}: neither marks anything as read`)
    assert.equal(await popup(page).count(), 0)
    assert.deepEqual(errors, [], `${name}: no page errors`)
    await context.close()
    console.log(`ok ${name}`)
}

async function desktopCase(browser) {
    const { page, context, errors, navigations } = await openChat(browser, DESKTOP)
    // AT-3426: with the chat alone it opens in the popup here too; beside the chat only in an open Both.
    await card(page, 'art1').click()
    await popup(page).waitFor()
    assert.deepEqual(navigations, [], 'desktop: the chat alone keeps its page')
    assert.equal((await chatState(page)).chatInert, false)
    await shot(page, 'desktop-popup')
    await page.keyboard.press('Escape')
    await closed(page)
    await page.waitForTimeout(700)
    const saved = await readWrites(page)
    await page.getByTestId('anna-open-beside').click()
    await page.waitForTimeout(400)
    await card(page, 'art1').click()
    await page.waitForTimeout(800)
    assert.deepEqual(navigations, ['/projects/p1/artifacts/art1'], 'desktop: Both opens the artifact view')
    assert.equal(await popup(page).count(), 0, 'desktop: no popup in Both')
    assert.deepEqual(await readWrites(page), saved, 'desktop: the click itself marks nothing as read in Both')
    assert.ok(await page.locator('.anna-conversation').isVisible(), 'desktop: the chat stays beside it')
    assert.equal((await chatState(page)).chatInert, false)
    await shot(page, 'desktop-card')
    assert.deepEqual(errors, [])
    await context.close()
    console.log('ok desktop')
}

async function brokenCase(browser) {
    const { page, context, navigations } = await openChat(browser, PHONE)
    await shot(page, 'before-1-chat')
    await card(page, 'art1').tap()
    await page.waitForTimeout(1000)
    await shot(page, 'before-2-card')
    assert.deepEqual(navigations, ['/projects/p1/artifacts/art1'])
    assert.equal(await popup(page).count(), 0)
    assert.equal((await chatState(page)).chatInert, true, 'the chat was replaced')
    await context.close()
    console.log('ok before the change: the card replaces the chat')
}

async function commentsCase(browser, name, options, mode) {
    const touch = !!options.hasTouch
    const { page, context, errors } = await open(browser, options, `/popup?mode=${mode}`)
    await page.waitForFunction(() => window.harnessReady)
    const openPopup = async () => {
        await press(page.locator('#open'), touch)
        await popup(page).waitFor()
        await frameText(page).waitFor()
        await page.waitForTimeout(800)
    }
    const thread = page.locator('[data-testid="comment-popup"]')
    const openComments = async () => {
        await press(page.locator('[data-testid="artifact-popup-comments"]'), touch)
        await thread.waitFor()
        await page.getByText('Version 2 enthält').first().waitFor()
        await page.waitForTimeout(900)
    }
    await openPopup()
    await assertSheet(page, name)
    await shot(page, `${name}-1-artifact`)
    await openComments()
    await shot(page, `${name}-2-comments`)
    // Closing the comments leads back to the artifact, closing that to the chat.
    await page.keyboard.press('Escape')
    await thread.waitFor({ state: 'detached' })
    await page.waitForTimeout(400)
    assert.equal(await popup(page).count(), 1, `${name}: the artifact is still open`)
    await page.keyboard.press('Escape')
    await closed(page)
    await page.waitForTimeout(700)

    // The comments' "open chat" is handed to Anna.
    await openPopup()
    await openComments()
    await press(page.locator('[data-testid="comment-popup"] [aria-label="open-chat"]').first(), touch)
    await closed(page)
    assert.equal(await page.evaluate(() => window.__openChat), '/projects/p1/artifacts/art1/chat')
    assert.deepEqual(errors, [], `${name}: no page errors`)
    await context.close()
    console.log(`ok ${name}`)
}

async function markdownCase(browser) {
    const { page, context, errors } = await open(browser, PHONE, '/popup?mode=dark&artifact=art3')
    await page.waitForFunction(() => window.harnessReady)
    await page.locator('#open').tap()
    await page.locator('[data-testid="artifact-preview-markdown"]').waitFor()
    await page.waitForTimeout(700)
    await shot(page, 'markdown-dark')
    assert.deepEqual(errors, [])
    await context.close()
    console.log('ok markdown')
}

;(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${server.address().port}`
    const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
    const browser = await chromium.launch(
        process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}
    )
    try {
        if (BROKEN) return await brokenCase(browser)
        await phoneCase(browser, 'phone', PHONE)
        await phoneCase(browser, 'phone-dark', PHONE, true)
        await phoneCase(browser, 'phone-small', SMALL_PHONE)
        // The phone layout up to 760px, wider than a sheet: the same card as a popover.
        await phoneCase(browser, 'phone-layout-wide', WIDE_PHONE_LAYOUT)
        await desktopCase(browser)
        await commentsCase(browser, 'comments-light', PHONE, 'light')
        await commentsCase(browser, 'comments-dark', PHONE, 'dark')
        await commentsCase(browser, 'comments-wide', WIDE_PHONE_LAYOUT, 'light')
        await markdownCase(browser)
        console.log('AT-3373 harness: all checks passed')
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
