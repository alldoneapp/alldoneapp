/**
 * AT-3323 browser-level check: the Notes canvas follows editing focus, not scroll.
 *
 * "Currently in Notes we show a bigger note canvas when the user scrolls .. lets change that that
 *  we always show the bigger version of the note canvas when the note is in focus (being edited).
 *  When the note loses focus we should make the header bigger again."
 *
 * Drives the REAL note detailed view (see harness.entry.js) in Chromium with a real mouse,
 * keyboard and — for the phone viewport — real touch input (CDP touch events and touch scroll
 * gestures), asserting on where the writing canvas starts (`canvasTop`):
 *
 *   1. opening a note (the editor focuses itself) keeps the full header;
 *   2. scrolling without editing keeps the full header (the old scroll trigger is gone);
 *   3. a click/tap into the text expands the canvas at once, even at the top of the note;
 *   4. while editing, scrolling down and back to the very top keeps it expanded;
 *   5. editor controls (bold, heading picker, colour picker, timestamp) never flicker the header —
 *      checked frame by frame;
 *   6. focus leaving (sidebar click / header click / blur as when the phone keyboard closes)
 *      restores the full header while the note is still scrolled;
 *   7. keyboard: typing after the open auto-focus expands; Tab from the toolbar into the text expands;
 *   8. maximize/minimize stays a manual override.
 *
 * Network: every request that is not to the local harness server is aborted.
 *
 * Requirements: (cd web-bundler && npm install); npx playwright install chromium;
 *               cp -R -f replacement_node_modules/* node_modules/
 * Usage: node browser-tests/at3323/run.js [--shots <dir>]
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const SETUP = path.join(__dirname, 'setup.js')
const shotsIndex = process.argv.indexOf('--shots')
const SHOTS_DIR = shotsIndex > 0 ? path.resolve(process.argv[shotsIndex + 1]) : null
const SKIP_BUILD = process.argv.includes('--no-build')

// The canvas is "expanded" when it starts this much higher than with the full header.
const EXPANDED_MIN_DELTA_PX = 40

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3323</title>
<style>
  html, body, #root { margin:0; padding:0; height:100%; box-sizing:border-box; font-family: Roboto, Arial, sans-serif; }
  body { display:flex; overflow-y:auto; overscroll-behavior-y:none; }
  #root { flex-shrink:0; flex-basis:auto; flex-grow:1; display:flex; flex:1; }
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
            `harnessEntry=${ENTRY}`,
            '--env',
            `harnessOut=${BUILD_DIR}`,
            '--env',
            `harnessSetup=${SETUP}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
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
        context: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
    },
}

const failures = []
const results = []
const check = (name, condition, detail) => {
    results.push({ name, ok: !!condition, detail })
    if (!condition) failures.push(`${name}: ${JSON.stringify(detail)}`)
    console.log(`${condition ? '  ok  ' : '  FAIL'} ${name}${condition ? '' : ' ' + JSON.stringify(detail)}`)
}

function requirePlaywright() {
    try {
        return require('playwright')
    } catch (error) {
        const fallback = path.join(process.env.PLAYWRIGHT_HOME || '/home/user/repro', 'node_modules', 'playwright')
        return require(fallback)
    }
}

async function openPage(browser, port, kind) {
    const { query, context } = VIEWPORTS[kind]
    const ctx = await browser.newContext(context)
    const page = await ctx.newPage()
    const errors = []
    // Placeholder-config noise: Firestore's aborted transport reports a bare `Event`, and the
    // callable behind updateXpByEditingNote (awardXpSecondGen) answers 404 `not-found` locally.
    page.on(
        'pageerror',
        error => !/^(Event|(FirebaseError: )?not-found)$/.test(error.message) && errors.push(error.message)
    )
    if (process.env.HARNESS_DEBUG) page.on('console', m => console.log(`[${kind}] ${m.type()}: ${m.text()}`))
    await ctx.route('**/*', route => {
        const url = route.request().url()
        return url.startsWith(`http://127.0.0.1:${port}/`) ? route.continue() : route.abort()
    })
    await page.goto(`http://127.0.0.1:${port}/${query}`)
    try {
        await page.waitForFunction(() => window.__ready && window.__layout && window.__layout().ready, null, {
            timeout: 20000,
        })
    } catch (error) {
        console.error(`${kind}: note never became editable. Errors: ${JSON.stringify(errors.slice(0, 5))}`)
        console.error((await page.evaluate(() => document.body.innerText)).slice(0, 800))
        throw error
    }
    await page.waitForTimeout(400)
    return { ctx, page, errors }
}

module.exports = {
    requirePlaywright,
    build,
    serve,
    openPage,
    VIEWPORTS,
    check,
    failures,
    results,
    EXPANDED_MIN_DELTA_PX,
    SHOTS_DIR,
}

async function main() {
    if (!SKIP_BUILD) build()
    const server = await serve()
    const { port } = server.address()
    const browserName = process.env.HARNESS_BROWSER || 'chromium'
    const browser = await requirePlaywright()[browserName].launch()
    const shots = []
    try {
        const scenarios = require('./scenarios')
        if (SHOTS_DIR) fs.mkdirSync(SHOTS_DIR, { recursive: true })
        for (const kind of Object.keys(VIEWPORTS)) {
            console.log(`\n${kind} (${browserName})`)
            const { ctx, page, errors } = await openPage(browser, port, kind)
            const kindShots = await scenarios.run({
                page,
                ctx,
                kind,
                check,
                shotsDir: SHOTS_DIR,
                browserName,
                expandedDelta: EXPANDED_MIN_DELTA_PX,
            })
            shots.push(...(kindShots || []))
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
    process.exit(failures.length ? 1 : 0)
}

if (require.main === module) {
    main().catch(error => {
        console.error(error)
        process.exit(1)
    })
}
