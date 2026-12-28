/**
 * AT-3328 browser-level check: the task chat tab takes the compact header while its text field is
 * in use, and goes back to the scroll-driven decision when focus leaves.
 *
 * "Beim Task Chat den Chat gross anzeigen (mit kleinerem header), wenn chat textfield im Focus ist
 *  .. ähnliche Logik wie wir das bei Notes auch schon gerade eingebaut haben. Wir haben den
 *  kompakteren header schon wenn man hochscrollt."
 *
 * Drives the REAL task chat tab (see harness.entry.js) in Chromium, desktop (mouse + keyboard,
 * 1280x800) and phone (390x844, touch taps and raw CDP touch swipes), and checks:
 *   1. opening keeps the full header, also with the desktop auto-focus in the field;
 *   2. scroll only: mid-thread compact, back at the newest message full (unchanged);
 *   3. click/tap (and on desktop typing) into the field at the bottom → compact, still at the
 *      bottom, focus/caret kept, composer not remounted; scrolling while focused never flips it;
 *   4. blur at the bottom → full header, still at the bottom, draft kept;
 *   5. focus + blur near (not at) the bottom: the message next to the composer does not move,
 *      frame by frame;
 *   6. blur while scrolling calls for compact (mid-thread) → stays compact; scrolling to the bottom
 *      then restores the header as before;
 *   7. a touch swipe of the thread with the keyboard up keeps the compact header (phone).
 *
 * Network: every request that is not to the local harness server is aborted. Synthetic data only.
 *
 * Requirements: (cd web-bundler && npm install); Playwright with Chromium (PLAYWRIGHT_MODULE selects
 *               an external install); cp -R -f replacement_node_modules/* node_modules/
 * Usage: node browser-tests/at3328/run.js [--no-build] [--shots <dir>] [--expect-broken]
 *   --expect-broken  run against `expand=0` (the DV does not opt in = before AT-3328) and expect
 *                    the focus checks to fail; exits 0 when at least one does.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const shotsIndex = process.argv.indexOf('--shots')
const SHOTS_DIR = shotsIndex > 0 ? path.resolve(process.argv[shotsIndex + 1]) : null
const SKIP_BUILD = process.argv.includes('--no-build')
const EXPECT_BROKEN = process.argv.includes('--expect-broken')

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3328</title>
<style>
  html, body, #root { margin:0; padding:0; height:100%; box-sizing:border-box; font-family: Roboto-Regular, Arial, sans-serif; }
  body { display:flex; overflow:hidden; }
  #root { display:flex; flex:1; }
  * { flex-basis: auto !important; }
</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

function build() {
    const webpackBin = path.join(ROOT, 'web-bundler', 'node_modules', '.bin', 'webpack')
    if (!fs.existsSync(webpackBin)) throw new Error('Run: (cd web-bundler && npm install)')
    execFileSync(
        webpackBin,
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

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.ttf': 'font/ttf', '.png': 'image/png' }
function serve() {
    fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)
    const server = http.createServer((req, res) => {
        const url = decodeURIComponent(req.url.split('?')[0])
        const file = path.join(BUILD_DIR, url === '/' ? 'index.html' : url)
        if (!file.startsWith(BUILD_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
            res.writeHead(404)
            res.end('not found')
            return
        }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' })
        res.end(fs.readFileSync(file))
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

const VIEWPORTS = {
    desktop: { query: '', context: { viewport: { width: 1280, height: 800 } } },
    mobile: {
        query: '?mobile',
        context: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    },
}

const failures = []
const results = []
const check = (name, condition, detail) => {
    results.push({ name, ok: !!condition, detail })
    if (!condition) failures.push(`${name}: ${JSON.stringify(detail)}`)
    console.log(`${condition ? '  ok  ' : '  FAIL'} ${name}${condition ? '' : ' ' + JSON.stringify(detail)}`)
}

// Allowed drift of the thread across a layout switch (sub-pixel rounding of the header rows).
const STABLE_PX = 2

async function openPage(browser, port, kind) {
    const { query, context } = VIEWPORTS[kind]
    const ctx = await browser.newContext(context)
    const page = await ctx.newPage()
    const errors = []
    // Placeholder-config noise: Firestore's aborted transport reports a bare `Event`.
    page.on(
        'pageerror',
        error =>
            !/^(Event|(FirebaseError: )?(not-found|unavailable).*)$/.test(error.message) && errors.push(error.message)
    )
    if (process.env.HARNESS_DEBUG) page.on('console', m => console.log(`[${kind}] ${m.type()}: ${m.text()}`))
    await ctx.route('**/*', route => {
        const url = route.request().url()
        return url.startsWith(`http://127.0.0.1:${port}/`) ? route.continue() : route.abort()
    })
    const sep = query ? '&' : '?'
    await page.goto(`http://127.0.0.1:${port}/${query}${EXPECT_BROKEN ? `${sep}expand=0` : ''}`)
    try {
        await page.waitForFunction(() => window.__ready && window.__layout && window.__layout().ready, null, {
            timeout: 30000,
        })
    } catch (error) {
        console.error(`${kind}: chat never became ready. Errors: ${JSON.stringify(errors.slice(0, 5))}`)
        console.error((await page.evaluate(() => document.body.innerText)).slice(0, 800))
        throw error
    }
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(800)
    return { ctx, page, errors }
}

async function scenarios({ page, ctx, kind, shotsDir }) {
    const mobile = kind === 'mobile'
    const shots = []
    const layout = () => page.evaluate(() => window.__layout())
    const settle = (ms = 450) => page.waitForTimeout(ms) // > the 300ms layout cooldown
    const shot = async (name, caption) => {
        if (!shotsDir) return
        const file = `${kind}-${name}.png`
        await page.screenshot({ path: path.join(shotsDir, file) })
        shots.push({ file, kind, caption })
    }
    const cdp = mobile ? await ctx.newCDPSession(page) : null

    const tapOrClick = async point => {
        if (mobile) await page.touchscreen.tap(point.x, point.y)
        else await page.mouse.click(point.x, point.y)
    }
    const pressComposer = async () => {
        const box = await page.evaluate(() => window.__editorRect())
        await tapOrClick({ x: box.x + Math.min(120, box.width / 2), y: box.y + box.height / 2 })
        await settle()
    }
    // Focus leaving: desktop clicks the app sidebar; the phone closes the keyboard, which blurs
    // the field to nothing.
    const leaveComposer = async () => {
        if (mobile) await page.evaluate(() => document.activeElement && document.activeElement.blur())
        else {
            const box = await page.evaluate(() => window.__rectOfId('sidebar-link'))
            await page.mouse.click(box.x + 10, box.y + 8)
        }
        await settle()
    }
    // A real user scroll of the thread: wheel on desktop, a finger swipe on the phone.
    const scrollBy = async dy => {
        const box = await page.evaluate(() => window.__threadRect())
        const x = Math.round(box.x + box.width / 2)
        if (mobile) {
            const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
            const step = Math.sign(dy) * Math.min(Math.abs(dy), Math.max(120, box.height - 160))
            for (let left = Math.abs(dy); left > 0; left -= Math.abs(step)) {
                const move = Math.sign(dy) * Math.min(Math.abs(step), left)
                const startY = Math.round(move > 0 ? box.bottom - 40 : box.top + 40)
                await touch('touchStart', [{ x, y: startY }])
                for (let i = 1; i <= 10; i++) {
                    await touch('touchMove', [{ x, y: Math.round(startY - (move * i) / 10) }])
                    await page.waitForTimeout(16)
                }
                await touch('touchEnd', [])
                await page.waitForTimeout(80)
            }
        } else {
            await page.mouse.move(x, Math.round(box.y + box.height / 2))
            await page.mouse.wheel(0, dy)
        }
        await settle()
    }
    const scrollToDistanceFromBottom = async distance => {
        // Moves the thread to an exact spot as a user scroll would (the scroll event is real).
        await page.evaluate(d => {
            const { scrollHeight, clientHeight } = window.__threadMetrics()
            window.__setThreadScrollTop(Math.max(0, scrollHeight - clientHeight - d))
        }, distance)
        await settle()
    }
    const timeline = async (text, action) => {
        await page.evaluate(t => window.__startTimeline(t), text)
        await action()
        await page.waitForTimeout(300)
        return page.evaluate(() => window.__stopTimeline())
    }

    // 1. Open.
    const base = await layout()
    check(`${kind}: opens with the full header and tab bar`, !base.compact && base.navVisible, base)
    check(`${kind}: opens at the newest message`, base.distanceFromBottom <= STABLE_PX, base)
    if (!mobile)
        check(
            `desktop: the composer auto-focus on open does not switch the header`,
            base.editorFocused && !base.compact,
            base
        )
    await shot('01-open', 'Opened: full header with tags and tab bar, at the newest message.')

    // 2. Scroll only (unchanged behaviour).
    await scrollBy(-700)
    let state = await layout()
    check(
        `${kind}: scrolling into the thread still takes the compact header`,
        state.compact && !state.navVisible,
        state
    )
    await shot('02-scroll-mid', 'Scroll only, mid-thread: the existing compact header (unchanged).')
    await scrollBy(5000)
    state = await layout()
    check(
        `${kind}: scrolling back to the newest message still restores the full header`,
        !state.compact && state.distanceFromBottom <= STABLE_PX,
        state
    )

    if (!mobile) {
        // 3a. Keyboard: typing into the auto-focused field.
        await page.evaluate(() => document.querySelector('.ql-editor').focus())
        const before = await layout()
        await page.keyboard.press('Tab')
        await settle()
        state = await layout()
        check('desktop: Tab does not switch the header', !state.compact, state)
        await page.evaluate(() => document.querySelector('.ql-editor').focus())
        await page.keyboard.type('Hallo')
        await settle()
        state = await layout()
        check('desktop: typing into the field takes the compact header', state.compact && !state.navVisible, state)
        check('desktop: typing keeps focus and the text', state.editorFocused && state.draft.includes('Hallo'), state)
        check(
            'desktop: still at the newest message after the switch (keyboard)',
            state.distanceFromBottom <= STABLE_PX,
            state
        )
        check('desktop: composer not remounted (keyboard)', state.editorId === before.editorId, { before, state })
        await leaveComposer()
        await page.evaluate(() => document.querySelector('.ql-editor').focus())
        await page.keyboard.press('Control+A')
        await page.keyboard.press('Backspace')
        await leaveComposer()
    }

    // 3. Click / tap into the field at the bottom.
    let before = await layout()
    const aboveBefore = await page.evaluate(() => window.__messageAboveComposer())
    const line = await timeline(aboveBefore.text, pressComposer)
    state = await layout()
    check(
        `${kind}: ${mobile ? 'tap' : 'click'} into the field takes the compact header`,
        state.compact && !state.navVisible,
        state
    )
    check(`${kind}: the thread gets the header's height`, state.threadHeight > before.threadHeight + 40, {
        before,
        state,
    })
    check(`${kind}: the field keeps focus through the switch`, state.editorFocused, state)
    check(`${kind}: still at the newest message after the switch`, state.distanceFromBottom <= STABLE_PX, state)
    check(`${kind}: composer not remounted`, state.editorId === before.editorId, { before, state })
    const tops = line.map(sample => sample.messageTop).filter(top => top !== null)
    check(
        `${kind}: the newest message never jumps while the header collapses (every frame)`,
        tops.length > 3 && Math.max(...tops) - Math.min(...tops) <= STABLE_PX,
        { min: Math.min(...tops), max: Math.max(...tops), frames: tops.length }
    )
    await page.keyboard.type('Entwurf bleibt')
    await settle()
    state = await layout()
    check(
        `${kind}: typing goes into the field at the caret`,
        state.draft.endsWith('Entwurf bleibt') && state.caretOffset > 0,
        state
    )
    await shot(
        '03-focus-bottom',
        `${mobile ? 'Tap' : 'Click'} into the chat field at the bottom: compact header, tab bar hidden, thread stays on the newest message, draft typed.`
    )

    // 3b. While focused, scrolling anywhere keeps the compact header.
    await scrollBy(-700)
    state = await layout()
    check(`${kind}: focused + scrolled into the thread stays compact`, state.compact, state)
    if (mobile) check('mobile: a touch swipe with the keyboard up keeps focus in the field', state.editorFocused, state)
    await scrollBy(5000)
    state = await layout()
    check(`${kind}: focused + back at the newest message stays compact`, state.compact && state.editorFocused, state)
    await page.evaluate(() => window.__setThreadScrollTop(0))
    await settle()
    state = await layout()
    check(`${kind}: focused + at the very top stays compact`, state.compact, state)
    await scrollToDistanceFromBottom(0)

    // 4. Blur at the bottom.
    before = await layout()
    await leaveComposer()
    state = await layout()
    check(`${kind}: blur at the newest message restores the full header`, !state.compact && state.navVisible, state)
    check(`${kind}: still at the newest message after the header returns`, state.distanceFromBottom <= STABLE_PX, state)
    check(
        `${kind}: the draft survives the blur`,
        state.draft.endsWith('Entwurf bleibt') && state.editorId === before.editorId,
        state
    )
    await shot(
        '04-blur-bottom',
        'Focus left at the newest message: full header back, still at the newest message, draft kept.'
    )

    // 5. Near (not at) the bottom: inside the band where scrolling alone keeps the full header.
    await scrollToDistanceFromBottom(140)
    before = await layout()
    check(`${kind}: 140px above the newest message the header is full (scroll rule)`, !before.compact, before)
    let anchor = await page.evaluate(() => window.__messageAboveComposer())
    let frames = await timeline(anchor.text, pressComposer)
    state = await layout()
    let anchorTops = frames.map(sample => sample.messageTop).filter(top => top !== null)
    check(`${kind}: focus near the bottom takes the compact header`, state.compact && state.editorFocused, state)
    check(
        `${kind}: focus near the bottom keeps the message above the composer in place (every frame)`,
        anchorTops.length > 3 && Math.max(...anchorTops) - Math.min(...anchorTops) <= STABLE_PX,
        { anchor, min: Math.min(...anchorTops), max: Math.max(...anchorTops) }
    )
    check(
        `${kind}: focus near the bottom keeps the distance to the newest message`,
        Math.abs(state.distanceFromBottom - before.distanceFromBottom) <= STABLE_PX,
        { before, state }
    )
    await shot(
        '05-focus-near-bottom',
        'Focus slightly above the newest message: compact header; the messages next to the field do not move.'
    )
    anchor = await page.evaluate(() => window.__messageAboveComposer())
    frames = await timeline(anchor.text, leaveComposer)
    state = await layout()
    anchorTops = frames.map(sample => sample.messageTop).filter(top => top !== null)
    check(`${kind}: blur near the bottom restores the full header`, !state.compact && state.navVisible, state)
    check(
        `${kind}: blur near the bottom keeps the message above the composer in place (every frame)`,
        anchorTops.length > 3 && Math.max(...anchorTops) - Math.min(...anchorTops) <= STABLE_PX,
        { anchor, min: Math.min(...anchorTops), max: Math.max(...anchorTops) }
    )
    const flips = frames.reduce(
        (count, sample, index) => count + (index > 0 && sample.compact !== frames[index - 1].compact ? 1 : 0),
        0
    )
    check(`${kind}: the header switches exactly once on blur (no flicker)`, flips === 1, {
        flips,
        frames: frames.map(sample => (sample.compact ? 'C' : 'F')).join(''),
    })
    await settle(400)
    state = await layout()
    check(`${kind}: and it stays full after the blur`, !state.compact, state)

    // 6. Blur while scrolling calls for compact.
    await scrollBy(-900)
    state = await layout()
    check(`${kind}: mid-thread by scrolling: compact`, state.compact, state)
    await pressComposer()
    state = await layout()
    check(`${kind}: focus mid-thread keeps the compact header`, state.compact && state.editorFocused, state)
    await leaveComposer()
    state = await layout()
    check(`${kind}: blur mid-thread stays compact (scroll still calls for it)`, state.compact, state)
    await shot('06-blur-mid', 'Focus left while mid-thread: stays compact, because scrolling already calls for it.')
    await scrollBy(5000)
    state = await layout()
    check(
        `${kind}: then back at the newest message the header returns (scroll rule)`,
        !state.compact && state.navVisible,
        state
    )
    check(`${kind}: draft still there at the end`, state.draft.endsWith('Entwurf bleibt'), state)
    return shots
}

function requirePlaywright() {
    const candidates = [process.env.PLAYWRIGHT_MODULE, 'playwright', '/home/user/.cache/pw/node_modules/playwright']
    for (const candidate of candidates.filter(Boolean)) {
        try {
            return require(candidate)
        } catch (error) {
            // next
        }
    }
    throw new Error('Playwright not found (set PLAYWRIGHT_MODULE)')
}

async function main() {
    if (!SKIP_BUILD) build()
    const server = await serve()
    const { port } = server.address()
    const browser = await requirePlaywright().chromium.launch()
    const shots = []
    try {
        if (SHOTS_DIR) fs.mkdirSync(SHOTS_DIR, { recursive: true })
        for (const kind of Object.keys(VIEWPORTS)) {
            console.log(`\n${kind}${EXPECT_BROKEN ? ' (expand=0: before AT-3328)' : ''}`)
            const { ctx, page, errors } = await openPage(browser, port, kind)
            try {
                shots.push(...((await scenarios({ page, ctx, kind, shotsDir: SHOTS_DIR })) || []))
            } catch (error) {
                check(`${kind}: scenario ran to the end`, false, error.message)
            }
            check(`${kind}: no page errors`, errors.length === 0, errors.slice(0, 3))
            await ctx.close()
        }
    } finally {
        await browser.close()
        server.close()
    }
    const passed = results.filter(r => r.ok).length
    console.log(`\n${passed}/${results.length} checks passed`)
    if (SHOTS_DIR) fs.writeFileSync(path.join(SHOTS_DIR, 'results.json'), JSON.stringify({ results, shots }, null, 2))
    if (EXPECT_BROKEN) process.exit(failures.length ? 0 : 1)
    process.exit(failures.length ? 1 : 0)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
