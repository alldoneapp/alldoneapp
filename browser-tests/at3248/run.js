/**
 * AT-3248: the comment popup reads like every chat.
 *
 *   node browser-tests/at3248/run.js [--skip-build] [--shots <dir>] [--before]
 *
 * Needs `web-bundler/node_modules`, the `replacement_node_modules` overlay and Playwright with
 * Chromium (PLAYWRIGHT_MODULE selects an external install). Every request that does not go to the
 * local harness server is aborted, so nothing reaches Firebase or any other service.
 *
 * For desktop (1280×900 dark and light, a short 1280×560 window) and phones (390×844, 375×600, the
 * bottom sheet) it checks:
 *   - header on top, then the thread, then the composer with the footer links at the bottom, all
 *     inside the window;
 *   - the newest five comments, oldest first, the newest right above the composer;
 *   - the thread opens scrolled to the newest comment and scrolls on its own: scrolling it moves
 *     neither the header nor the composer;
 *   - sending (Enter in the real Quill composer) shows the comment at the bottom, the assistant's
 *     answer then lands below it, and the thread stays on the newest comment; the popup stays open;
 *   - with 2 comments the card fits its content; with none the empty state sits above the composer.
 * `--before` only takes the same screenshots (for a build of the old layout), without assertions.
 * Screenshots land in `.build/screenshots/` (or `--shots`).
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BEFORE = process.argv.includes('--before')
const BUILD_DIR = path.join(__dirname, BEFORE ? '.build-before' : '.build')
const shotsArg = process.argv.indexOf('--shots')
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(BUILD_DIR, 'screenshots')
const PREFIX = BEFORE ? 'before-' : ''

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3248</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex;flex-direction:column}</style>
</head><body><div id="root"></div><script src="/harness.js"></script></body></html>`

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
fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)

const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.ttf': 'font/ttf', '.png': 'image/png' }
const serve = () =>
    new Promise(resolve => {
        const server = http.createServer((req, res) => {
            const url = decodeURIComponent(req.url.split('?')[0])
            const file = path.join(BUILD_DIR, url === '/' ? 'index.html' : url)
            if (!file.startsWith(BUILD_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
                res.writeHead(404).end()
                return
            }
            res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream')
            res.end(fs.readFileSync(file))
        })
        server.listen(0, '127.0.0.1', () => resolve(server))
    })

const ORDINALS = ['Erster', 'Zweiter', 'Dritter', 'Vierter', 'Fünfter', 'Sechster', 'Siebter']

// Where everything is: the popup's parts, the thread's scroller and the comments in DOM order.
const layout = page =>
    page.evaluate(ordinals => {
        const rect = element => {
            if (!element) return null
            const box = element.getBoundingClientRect()
            return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, height: box.height }
        }
        const popup = document.querySelector('[data-testid="comment-popup"]')
        const thread = document.getElementById('comment-popup-thread')
        const scroller = thread && [...thread.children].find(child => child.scrollHeight >= child.clientHeight)
        const editor = popup?.querySelector('.ql-editor')
        // A comment's text is split into one span per word; measure the deepest element that holds
        // the whole text (its own text starts with the pattern, none of its children's does).
        const elements = popup ? [...popup.querySelectorAll('*')] : []
        const holders = pattern =>
            elements.filter(
                element =>
                    pattern.test(element.textContent.trim()) &&
                    ![...element.children].some(child => pattern.test(child.textContent.trim()))
            )
        const commentNodes = holders(new RegExp(`^(${ordinals.join('|')}) Kommentar`))
        const anyComments = holders(/^(\S+ Kommentar|Antwort des Assistenten|Neue Frage)/)
        return {
            popup: rect(popup),
            header: rect(document.querySelector('[data-testid="comment-popup-header"]')),
            thread: rect(thread),
            composer: rect(document.querySelector('[data-testid="comment-popup-composer"]')),
            // The Quill document may be longer than its own scrollable input frame.
            editor: rect(editor?.closest('[id^="ql-scroll-boundary-"]') || editor),
            scroll: scroller
                ? {
                      top: scroller.scrollTop,
                      height: scroller.scrollHeight,
                      client: scroller.clientHeight,
                      fromBottom: scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop,
                  }
                : null,
            ordinals: commentNodes.map(node => node.textContent.trim().split(' ')[0]),
            texts: anyComments.map(node => ({ text: node.textContent.trim().slice(0, 40), ...rect(node) })),
            emptyState: rect(holders(/^Noch keine Kommentare$/)[0]),
            window: { width: window.innerWidth, height: window.innerHeight },
        }
    }, ORDINALS)

const check = (condition, message) => {
    if (!BEFORE) assert.ok(condition, message)
}

const openPopup = async (
    browser,
    base,
    { viewport, mode = 'dark', comments, touch = false, inset = 0, top = 0, workflow = false, topic = false }
) => {
    const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, locale: 'de-DE' })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route =>
        route.request().url().startsWith(base) ? route.continue() : route.abort('blockedbyclient')
    )
    const query = new URLSearchParams({ mode, ...(comments != null ? { comments: String(comments) } : {}) })
    if (workflow) query.set('workflow', '1')
    if (topic) query.set('topic', topic)
    if (inset || top)
        await page.addInitScript(
            ({ right, top }) => {
                // iOS reports the same system glyphs when the keyboard shrinks the viewport.
                if (right) window.__alldoneStatusColumnTop = window.innerHeight > window.innerWidth ? 168 : 120
                const style = document.createElement('style')
                style.textContent =
                    '[data-safe-area-inset-probe]{padding-right:' +
                    right +
                    'px!important}' +
                    '@media(max-width:720px){[data-safe-area-inset-probe]{padding-top:' +
                    top +
                    'px!important}}'
                document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style), { once: true })
            },
            { right: inset, top }
        )
    await page.goto(`${base}/?${query}`)
    await page.waitForFunction(() => window.harnessReady && document.querySelector('[data-testid="open-popup"]'))
    await page.click('[data-testid="open-popup"]')
    await page.waitForSelector('[data-testid="comment-popup"] .ql-editor', { timeout: 10000 }).catch(async () => {
        await page.waitForSelector('.ql-editor', { timeout: 10000 })
    })
    await page.waitForTimeout(900)
    return { context, page, errors }
}

const shot = async (page, name, box) => {
    const file = path.join(SHOTS, `${PREFIX}${name}.png`)
    if (box && box.popup) {
        const margin = 16
        const vp = page.viewportSize()
        const x = Math.max(0, box.popup.left - margin)
        const y = Math.max(0, box.popup.top - margin)
        await page.screenshot({
            path: file,
            clip: {
                x,
                y,
                width: Math.min(vp.width - x, box.popup.right - box.popup.left + 2 * margin),
                height: Math.min(vp.height - y, box.popup.bottom - box.popup.top + 2 * margin),
            },
        })
    } else {
        await page.screenshot({ path: file })
    }
}

const assertChatLayout = (box, name) => {
    check(box.popup && box.header && box.thread && box.composer, `${name}: popup parts rendered`)
    check(box.header.top < box.thread.top, `${name}: header above the thread`)
    check(box.thread.bottom <= box.composer.top + 1, `${name}: thread above the composer`)
    check(box.popup.bottom - box.composer.bottom < 24, `${name}: composer at the bottom of the popup`)
    check(box.popup.top >= -1 && box.popup.bottom <= box.window.height + 1, `${name}: popup inside the window`)
    check(box.editor && box.editor.bottom <= box.window.height, `${name}: input visible`)
}

// AT-3294: reproduce iOS 27.3 shrinking the layout viewport while typing.
async function duoCase(
    browser,
    base,
    { name, width, height, keyboardHeight, inset = 0, top = 0, workflow = false, topic = false }
) {
    const { context, page, errors } = await openPopup(browser, base, {
        viewport: { width, height },
        touch: true,
        inset,
        top,
        topic,
        workflow,
    })
    try {
        const initial = await layout(page)
        assertChatLayout(initial, name)
        check(
            initial.popup.left <= 9 && Math.abs(initial.popup.right - (width - inset - 8)) <= 1,
            name + ' fills safe width ' + JSON.stringify(initial.popup)
        )
        const checkColumn = async () => {
            if (!inset) return
            const buttons = ['comment-popup-close', 'comment-popup-open-chat']
            if (topic === 'email') buttons.push('comment-popup-archive-all')
            if (workflow) buttons.push('comment-popup-workflow-selector')
            let bottom = width < height ? 168 : 120
            for (const id of buttons) {
                const button = await page.getByTestId(id).boundingBox({ timeout: 2000 })
                check(button && button.x >= width - inset && button.x + button.width <= width, name + ' column ' + id)
                check(
                    button.y >= bottom && button.y + button.height <= page.viewportSize().height,
                    name + ' visible ' + id
                )
                bottom = button.y + button.height
            }
            check(
                (await page.getByTestId('sheet-status-column-close-button').count()) === 0,
                name + ' no duplicate close'
            )
            check((await page.locator('[aria-label="open-chat"]').count()) === 0, name + ' no duplicate expand')
        }
        await checkColumn()
        await shot(page, name + '-open')
        if (topic) {
            const header = await page.getByTestId('comment-popup-object-topics').textContent()
            check(header.includes(topic === 'email' ? 'Tägliche' : 'Projektplanung'), name + ' topic title')
            check(!header.includes('Vorschautext'), name + ' no duplicate preview under the title')
            check(
                (await page.locator('#comment-popup-thread').innerText()).includes('Siebter'),
                name + ' thread visible'
            )
        }
        if (topic === 'email') {
            check(initial.header.height <= (inset ? 122 : 152), name + ' compact topic and archive controls')
            check(
                (await page.getByText('Alle E-Mails archivieren').count()) === (inset ? 0 : 1),
                name + ' archive label only without a column'
            )
            if (inset)
                check(
                    (await page.getByTestId('comment-popup-archive-all').getAttribute('aria-label')) ===
                        'Alle E-Mails archivieren',
                    name + ' accessible archive action'
                )
        }
        check(initial.composer.height <= 52, name + ' opens with one input row')
        check((await page.locator('.ql-editor:focus').count()) === 0, name + ' lets the user read first')
        if (workflow && !inset) {
            check((await page.locator('[data-testid="workflow-step-bar"]').count()) === 1, name + ' slim workflow')
            const project = await page.getByTestId('comment-popup-project-line').boundingBox()
            const task = await page.getByTestId('comment-popup-object-surface-tasks').boundingBox()
            if (width > 720)
                check(
                    Math.abs(project.y - task.y) <= 1 && project.x + project.width <= task.x,
                    name + ' project and task share a row'
                )
            // AT-3352: upright the project has its own row, so the task gets the full width.
            else check(project.y + project.height <= task.y, name + ' project above the task')
            check(initial.header.height < (width > 720 ? 100 : 136), name + ' compact workflow header')
        }
        await page.tap('[data-testid="comment-composer-field"] .ql-editor')
        await page.setViewportSize({ width, height: height - keyboardHeight })
        await page.waitForTimeout(300)
        await page.keyboard.type('Neue Frage')
        const send = page.locator('[check-box-id="buttonContainerId"]')
        const checkVisible = async () => {
            const box = await layout(page)
            assertChatLayout(box, name)
            check(box.window.height - box.composer.bottom <= 18, name + ' composer directly above the keyboard')
            check(box.popup.top >= top, name + ' clears status area')
            const button = await send.boundingBox()
            check(
                button && button.y + button.height <= box.popup.bottom && button.x + button.width <= box.popup.right,
                name + ' send reachable'
            )
            check(
                box.thread.height >= 39 && box.composer.bottom <= box.popup.bottom + 1,
                name + ' thread and composer fit'
            )
            check(
                await page
                    .locator('[data-testid="comment-popup"]')
                    .evaluate(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1),
                name + ' no popup overflow'
            )
            return box
        }
        check((await checkVisible()).composer.height <= 52, name + ' types in one row')
        await checkColumn()
        await shot(page, name + '-typing')
        if (topic === 'email' && !inset) {
            // Rotate the open sheet with the keyboard up and come back to portrait.
            for (const viewport of [
                { width: 951, height: 297 },
                { width, height: height - keyboardHeight },
            ]) {
                await page.setViewportSize(viewport)
                await page.waitForTimeout(350)
                const rotated = await layout(page)
                check(Math.abs(rotated.popup.right - (viewport.width - 8)) <= 1, name + ' sheet follows rotation')
                check((await page.locator('.ql-editor:focus').count()) === 1, name + ' editor keeps focus')
                check(
                    (await page.locator('.ql-editor').innerText()).includes('Neue Frage'),
                    name + ' draft survives rotation'
                )
            }
            await checkVisible()
        }
        await page.keyboard.insertText(' Ein längerer Kommentar.'.repeat(35) + ' Ende')
        await page.waitForTimeout(200)
        await checkVisible()
        await shot(page, name + '-long')
        const caretVisible = await page.locator('.ql-editor').evaluate(editor => {
            const frame = editor.closest('[id^="ql-scroll-boundary-"]').getBoundingClientRect()
            const caret = window.getSelection().getRangeAt(0).getBoundingClientRect()
            return caret.top >= frame.top - 1 && caret.bottom <= frame.bottom + 1
        })
        check(caretVisible, name + ' keeps the caret in the input after paste')
        if (inset && width < 640) {
            const tools = page.locator('[data-testid="comment-composer-tools"]')
            await tools.tap({ timeout: 3000 })
            check((await checkVisible()).composer.height > 52, name + ' tools expanded')
            await tools.tap()
            await checkVisible()
        }
        await send.tap({ timeout: 3000 })
        await page.waitForFunction(() => window.__sent?.length === 1, null, { timeout: 3000 })
        check(await page.evaluate(() => window.__sent[0].includes('Ende')), name + ' entire draft sent')
        assert.deepEqual(errors, [], name + ' page errors')
    } finally {
        await context.close()
    }
}

async function checkColumnActions(browser, base) {
    for (const topic of ['email', 'discussion', false]) {
        const { context, page, errors } = await openPopup(browser, base, {
            viewport: { width: 466, height: 678 },
            touch: true,
            inset: 84,
            topic,
        })
        try {
            if (topic === 'email') {
                await page.getByTestId('comment-popup-archive-all').tap({ timeout: 3000 })
                await page.waitForFunction(() => window.__archived?.length === 2, null, { timeout: 3000 })
                assert.deepEqual(await page.evaluate(() => window.__archived.sort()), ['demo-1', 'older-email'])
            } else if (topic) {
                await page.getByTestId('comment-popup-open-chat').tap({ timeout: 3000 })
                await page.waitForFunction(() => window.__navigated?.length === 1, null, { timeout: 3000 })
            } else {
                await page.getByTestId('comment-popup-close').tap({ timeout: 3000 })
            }
            await page.getByTestId('comment-popup').waitFor({ state: 'hidden', timeout: 3000 })
            assert.deepEqual(errors, [], 'column action errors')
        } finally {
            await context.close()
        }
    }
}

async function fullCase(browser, base, { name, viewport, mode, touch }) {
    const { context, page, errors } = await openPopup(browser, base, { viewport, mode, touch })

    // 1. Opens on the newest comment, oldest first, newest right above the composer.
    let box = await layout(page)
    if (BEFORE) {
        // The old layout has none of the markers measured below: screenshots only.
        await page.screenshot({ path: path.join(SHOTS, `${PREFIX}${name}-1-open.png`) })
        await page.click('.ql-editor')
        await page.keyboard.type('Neue Frage aus dem Test: Passt die Reihenfolge jetzt?')
        await page.keyboard.press('Enter')
        await page.waitForTimeout(7000)
        await page.screenshot({ path: path.join(SHOTS, `${PREFIX}${name}-4-answer.png`) })
        await context.close()
        return { name }
    }
    await shot(page, `${name}-1-open`, touch ? null : box)
    assertChatLayout(box, name)
    check(
        JSON.stringify(box.ordinals) === JSON.stringify(['Dritter', 'Vierter', 'Fünfter', 'Sechster', 'Siebter']),
        `${name}: the newest five, oldest first (got ${box.ordinals})`
    )
    check(
        box.scroll && box.scroll.fromBottom <= 2,
        `${name}: opens on the newest comment (${JSON.stringify(box.scroll)})`
    )
    const newest = box.texts.find(text => text.text.startsWith('Siebter'))
    check(
        newest && newest.bottom <= box.composer.top + 1 && newest.top >= box.thread.top - 1,
        `${name}: newest visible`
    )

    // 2. The thread scrolls on its own.
    const scrollable = box.scroll && box.scroll.height > box.scroll.client + 4
    if (scrollable) {
        await page.evaluate(() => {
            const thread = document.getElementById('comment-popup-thread')
            const scroller = [...thread.children].find(child => child.scrollHeight >= child.clientHeight)
            scroller.scrollTop = 0
        })
        await page.waitForTimeout(300)
        const scrolled = await layout(page)
        await shot(page, `${name}-2-scrolled-up`, touch ? null : scrolled)
        check(scrolled.scroll.top === 0, `${name}: thread scrolled to its top`)
        check(Math.abs(scrolled.header.top - box.header.top) < 1, `${name}: header did not move`)
        check(Math.abs(scrolled.composer.top - box.composer.top) < 1, `${name}: composer did not move`)
        check(scrolled.ordinals[0] === 'Dritter', `${name}: oldest shown comment on top`)
    }

    // 3. Send: the comment appears at the bottom, the assistant's answer below it, the thread follows.
    await page.click('.ql-editor')
    await page.keyboard.type('Neue Frage aus dem Test: Passt die Reihenfolge jetzt?')
    await page.keyboard.press('Enter')
    const sentAt = Date.now()
    while (Date.now() - sentAt < 5000 && !(await page.evaluate(() => (window.__sent || []).length))) {
        await page.waitForTimeout(50)
    }
    await page.waitForTimeout(250)
    box = await layout(page)
    // The question at the bottom with the assistant's waiting card under it (the answer comes 6s later).
    await shot(page, `${name}-3-sent`, touch ? null : box)
    if (!BEFORE) {
        assert.equal(await page.evaluate(() => (window.__sent || []).length), 1, `${name}: comment sent`)
        const sent = box.texts.find(text => text.text.startsWith('Neue Frage'))
        check(sent, `${name}: sent comment shown`)
        check(box.scroll.fromBottom <= 2, `${name}: pinned to the newest after sending`)
        check(sent.bottom <= box.composer.top + 1, `${name}: sent comment above the composer`)
    }
    await page.waitForFunction(() => document.body.innerText.includes('Antwort des Assistenten'), null, {
        timeout: 15000,
    })
    await page.waitForTimeout(500)
    box = await layout(page)
    await shot(page, `${name}-4-answer`, touch ? null : box)
    if (!BEFORE) {
        assertChatLayout(box, `${name} after the answer`)
        const answer = box.texts.find(text => text.text.startsWith('Antwort des Assistenten'))
        const sent = box.texts.find(text => text.text.startsWith('Neue Frage'))
        check(answer && sent && answer.top > sent.top, `${name}: the answer below the question`)
        check(box.scroll.fromBottom <= 2, `${name}: answer followed to the bottom`)
        check(answer.bottom <= box.composer.top + 1 && answer.bottom > box.thread.top, `${name}: answer visible`)
        assert.deepEqual(errors, [], `${name}: no page errors`)
    }
    await context.close()
    return { name, opened: box.popup, scroll: box.scroll }
}

async function shortThreadCase(browser, base, { name, comments }) {
    const { context, page, errors } = await openPopup(browser, base, {
        viewport: { width: 1280, height: 900 },
        mode: 'dark',
        comments,
    })
    const box = await layout(page)
    await shot(page, name, box)
    if (!BEFORE) {
        assertChatLayout(box, name)
        // The card fits its content instead of stretching to its maximum height.
        check(box.popup.bottom - box.popup.top < 700, `${name}: card sized to its content`)
        check(box.scroll.height <= box.scroll.client + 1, `${name}: nothing to scroll`)
        if (comments === 0)
            check(box.emptyState && box.emptyState.bottom <= box.composer.top, `${name}: empty state above`)
        else check(box.ordinals.length === comments, `${name}: ${comments} comments`)
        assert.deepEqual(errors, [], `${name}: no page errors`)
    }
    await context.close()
}

;(async () => {
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}`
    const browser = await (process.argv.includes('--webkit') ? webkit : chromium).launch(
        process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}
    )
    try {
        const results = []
        if (!BEFORE) {
            await checkColumnActions(browser, base)
            await duoCase(browser, base, {
                name: 'duo-portrait-topic',
                width: 669,
                height: 951,
                keyboardHeight: 366,
                top: 82,
                topic: 'email',
            })
            await duoCase(browser, base, {
                name: 'duo-portrait-task',
                width: 669,
                height: 951,
                keyboardHeight: 366,
                top: 82,
                workflow: true,
            })
            await duoCase(browser, base, {
                name: 'duo-inner',
                width: 951,
                height: 669,
                keyboardHeight: 372,
                workflow: true,
            })
            await duoCase(browser, base, {
                name: 'duo-outer-topic',
                width: 466,
                height: 678,
                keyboardHeight: 372,
                inset: 84,
                topic: 'discussion',
            })
            await duoCase(browser, base, {
                name: 'duo-outer-email',
                width: 466,
                height: 678,
                keyboardHeight: 372,
                inset: 84,
                topic: 'email',
            })
            await duoCase(browser, base, {
                name: 'duo-inner-workflow',
                width: 951,
                height: 669,
                keyboardHeight: 372,
                inset: 84,
                workflow: true,
            })
            await duoCase(browser, base, { name: 'duo-outer', width: 466, height: 678, keyboardHeight: 372, inset: 84 })
            console.log('Duo comment sheets passed')
            if (process.argv.includes('--duo-only')) return
        }
        results.push(
            await fullCase(browser, base, {
                name: 'desktop-dark',
                viewport: { width: 1280, height: 900 },
                mode: 'dark',
            })
        )
        results.push(
            await fullCase(browser, base, {
                name: 'desktop-light',
                viewport: { width: 1280, height: 900 },
                mode: 'light',
            })
        )
        results.push(
            await fullCase(browser, base, {
                name: 'desktop-short',
                viewport: { width: 1280, height: 560 },
                mode: 'dark',
            })
        )
        results.push(
            await fullCase(browser, base, {
                name: 'phone',
                viewport: { width: 390, height: 844 },
                mode: 'dark',
                touch: true,
            })
        )
        results.push(
            await fullCase(browser, base, {
                name: 'phone-small',
                viewport: { width: 375, height: 600 },
                mode: 'dark',
                touch: true,
            })
        )
        await shortThreadCase(browser, base, { name: 'desktop-two-comments', comments: 2 })
        await shortThreadCase(browser, base, { name: 'desktop-no-comments', comments: 0 })
        console.log(JSON.stringify(results, null, 2))
        console.log(BEFORE ? 'AT-3248 harness: before screenshots taken' : 'AT-3248 harness: all checks passed')
    } finally {
        await browser.close()
        server.close()
    }
})().catch(error => {
    console.error(error)
    process.exit(1)
})
