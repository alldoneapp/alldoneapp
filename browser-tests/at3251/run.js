/**
 * AT-3251 browser-level check: the live recording animation, on an iPhone-sized viewport.
 *
 * Real Chromium (mobile emulation, touch, 390×844 @3x), real components (see harness.entry.js),
 * simulated recorder, synthetic data, no network. What it asserts from the DOM:
 *   - idle and "microphone opening" show NO waveform — nothing claims a recording that has not begun
 *   - recording with speech: the bars move (their scaleY spread over time is large)
 *   - recording in silence: the bars lie flat (no self-animation)
 *   - level cannot be measured: the bars lie flat and are marked `unavailable`
 *   - reduced motion: no bar movement and a still record dot
 *   - tapping again stops: processing spinner, no waveform (nothing after the recording ended)
 *   - the hold overlay of AT-2408 still appears for a press-and-hold
 *   - the note banner animates only in `recording`, never in `starting` / `stopping`
 *   - the recording pill stays inside its input on a 390px screen; no horizontal page overflow
 *   - no page errors
 * Screenshots (and a short video) go to AT3251_SHOTS (default .build/).
 *
 * Requirements: Node 22, (cd web-bundler && npm install), cp -R -f replacement_node_modules/*
 * node_modules/, Playwright with Chromium.  Usage: node browser-tests/at3251/run.js
 * Env: AT3251_SKIP_BUILD=1, AT3251_SHOTS=<dir>, AT3251_VIDEO=1 (also record webm clips).
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const SHOTS = process.env.AT3251_SHOTS || BUILD_DIR
const VIDEO = !!process.env.AT3251_VIDEO

const APP_TEMPLATE = path.join(ROOT, 'web-bundler', 'index.html')
const APP_RESET_CSS = (fs.readFileSync(APP_TEMPLATE, 'utf8').match(/(^|\n)\s*\*\s*\{[^}]*\}/g) || [])
    .map(rule => rule.trim())
    .join('\n')

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3251</title>
<style>
  ${APP_RESET_CSS}
  html, body, #root { margin:0; padding:0; height:100%; box-sizing:border-box; background:var(--ad-Surface, #fff); }
  body { display:flex; overflow-x:hidden; }
  #root { flex-shrink:0; flex-basis:auto; flex-grow:1; display:flex; flex:1; }
  @font-face { font-family: 'Roboto-Regular'; src: url('/fonts/Roboto-Regular.ttf'); }
  @font-face { font-family: 'Roboto-Medium'; src: url('/fonts/Roboto-Medium.ttf'); }
  @font-face { font-family: 'Roboto-Bold'; src: url('/fonts/Roboto-Bold.ttf'); }
  @font-face { font-family: 'alldone'; src: url('/fonts/alldone.ttf'); }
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
            `harnessSetup=${path.join(__dirname, 'setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
    fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = req.url.split('?')[0]
        const fontsDir = path.join(ROOT, 'assets', 'fonts')
        const file = url.startsWith('/fonts/')
            ? path.join(fontsDir, path.basename(url))
            : path.join(BUILD_DIR, url === '/' ? 'index.html' : url)
        if (
            !(file.startsWith(BUILD_DIR) || file.startsWith(fontsDir)) ||
            !fs.existsSync(file) ||
            fs.statSync(file).isDirectory()
        ) {
            res.writeHead(404)
            res.end('not found')
            return
        }
        const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.js') ? 'application/javascript' : ''
        res.writeHead(200, type ? { 'Content-Type': type } : {})
        res.end(fs.readFileSync(file))
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

function requirePlaywright() {
    try {
        return require('playwright')
    } catch (error) {
        return require(path.join(process.env.PLAYWRIGHT_HOME || '/home/user/pw', 'node_modules', 'playwright'))
    }
}

const IPHONE = { width: 390, height: 844 }

// Runs in the page: the scaleY of every bar of one waveform, sampled over time.
async function sampleBars(page, testId, { samples = 14, everyMs = 90 } = {}) {
    return page.evaluate(
        async ({ testId, samples, everyMs }) => {
            const wave = document.querySelector(`[data-testid="${testId}"]`)
            if (!wave) return null
            const read = () =>
                [...wave.children].map(bar => {
                    const t = getComputedStyle(bar).transform
                    if (!t || t === 'none') return 1
                    const m = t.match(/matrix\(([^)]+)\)/)
                    return m ? Number(m[1].split(',')[3]) : 1
                })
            const frames = []
            for (let i = 0; i < samples; i += 1) {
                frames.push(read())
                await new Promise(r => setTimeout(r, everyMs))
            }
            const flat = frames.flat()
            return {
                mode: wave.getAttribute('data-level-mode'),
                bars: wave.children.length,
                min: Math.min(...flat),
                max: Math.max(...flat),
                spread: Math.max(...flat) - Math.min(...flat),
            }
        },
        { testId, samples, everyMs }
    )
}

async function sampleDotOpacity(page, scope) {
    return page.evaluate(async scope => {
        const dot = document.querySelector(`${scope} [data-testid="recording-pulse-dot"]`)
        if (!dot) return null
        const values = []
        for (let i = 0; i < 14; i += 1) {
            values.push(Number(getComputedStyle(dot).opacity))
            await new Promise(r => setTimeout(r, 90))
        }
        return { min: Math.min(...values), max: Math.max(...values) }
    }, scope)
}

const exists = (page, testId) => page.evaluate(id => !!document.querySelector(`[data-testid="${id}"]`), testId)
const box = (page, testId) =>
    page.evaluate(id => {
        const n = document.querySelector(`[data-testid="${id}"]`)
        if (!n) return null
        const r = n.getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }, testId)

async function run() {
    if (!process.env.AT3251_SKIP_BUILD) {
        fs.mkdirSync(BUILD_DIR, { recursive: true })
        build()
    }
    fs.mkdirSync(SHOTS, { recursive: true })
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}/`
    const { chromium } = requirePlaywright()
    const browser = await chromium.launch()
    const failures = []
    const report = {}
    const check = (ok, msg) => {
        if (!ok) failures.push(msg)
    }

    const open = async (query, { reducedMotion = 'no-preference', video = false } = {}) => {
        const context = await browser.newContext({
            viewport: IPHONE,
            deviceScaleFactor: 3,
            isMobile: true,
            hasTouch: true,
            locale: 'de-DE',
            reducedMotion,
            ...(video ? { recordVideo: { dir: SHOTS, size: IPHONE } } : {}),
        })
        const page = await context.newPage()
        const errors = []
        page.on('pageerror', e => errors.push(String(e)))
        await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort())
        await page.goto(`${base}?${query}`)
        await page.waitForFunction(() => window.__ready)
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(400)
        return { page, context, errors }
    }
    const shot = (page, name, clipTestId) =>
        clipTestId
            ? page
                  .locator(`[data-testid="${clipTestId}"]`)
                  .first()
                  .screenshot({ path: path.join(SHOTS, `${name}.png`) })
            : page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
    const finish = async (name, { page, context, errors }) => {
        check(errors.length === 0, `${name}: page errors ${errors.join(' | ')}`)
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
        check(!overflow, `${name}: horizontal page overflow`)
        const video = page.video()
        await context.close()
        if (video) fs.renameSync(await video.path(), path.join(SHOTS, `${name}.webm`))
    }

    // --- Dictation mic in a chat composer ---------------------------------------------------
    for (const theme of ['light', 'dark']) {
        const name = `chat-${theme}`
        const session = await open(`view=chat&level=speech&elapsed=7&theme=${theme}`)
        const { page } = session
        check(!(await exists(page, 'ramble-recording-waveform')), `${name}: waveform while idle`)
        await shot(page, `${name}-1-idle`)

        await page.tap('[data-testid="send-mic"]')
        await page.waitForTimeout(120)
        const opening = await page.evaluate(() => window.__recorderState)
        check(opening === 'opening', `${name}: expected the microphone to be opening, got ${opening}`)
        check(!(await exists(page, 'send-mic-waveform')), `${name}: waveform before the recording started`)
        await shot(page, `${name}-2-opening`, 'composer')

        await page.waitForFunction(() => window.__recorderState === 'recording')
        await page.waitForTimeout(700)
        const live = await sampleBars(page, 'send-mic-waveform')
        report[`${name}-speech`] = live
        check(live && live.mode === 'live', `${name}: waveform mode ${live && live.mode}`)
        check(live && live.spread > 0.3, `${name}: bars barely move with speech (spread ${live && live.spread})`)
        await shot(page, `${name}-3-recording`)
        await shot(page, `${name}-3-recording-composer`, 'composer')
        const pill = await box(page, 'send-mic')
        check(
            pill && pill.right <= IPHONE.width - 8,
            `${name}: recording pill runs off screen (${JSON.stringify(pill)})`
        )
        report[`${name}-pill`] = pill

        await page.tap('[data-testid="send-mic"]')
        await page.waitForTimeout(250)
        check(!(await exists(page, 'send-mic-waveform')), `${name}: waveform after stop`)
        const spinner = await page.evaluate(
            () => !!document.querySelector('[data-testid="send-slot"] [role="progressbar"]')
        )
        check(spinner, `${name}: no processing spinner after stop`)
        await shot(page, `${name}-4-processing`, 'composer')
        await finish(name, session)
    }

    // --- Inline mic in a task title field ---------------------------------------------------
    {
        const name = 'task-inline-light'
        const session = await open('view=chat&level=speech&elapsed=12')
        const { page } = session
        await page.tap('[data-testid="inline-mic"]')
        await page.waitForFunction(() => window.__recorderState === 'recording')
        await page.waitForTimeout(700)
        const live = await sampleBars(page, 'inline-mic-waveform')
        report[name] = live
        check(live && live.mode === 'live' && live.spread > 0.3, `${name}: inline waveform not live`)
        const pill = await box(page, 'inline-mic')
        const field = await page.evaluate(() => {
            const r = document.querySelector('[data-testid="task-field"]').getBoundingClientRect()
            return { left: r.left, right: r.right }
        })
        check(pill.right <= field.right, `${name}: pill leaves its field`)
        await shot(page, `${name}-recording`, 'task-field')
        await finish(name, session)
    }

    // --- Truthfulness: silence, unmeasurable level, reduced motion --------------------------
    for (const [level, reducedMotion, expectMode] of [
        ['silence', 'no-preference', 'live'],
        ['unavailable', 'no-preference', 'unavailable'],
        ['speech', 'reduce', 'static'],
    ]) {
        const name = `chat-${level}${reducedMotion === 'reduce' ? '-reduced-motion' : ''}`
        const session = await open(`view=chat&level=${level}&elapsed=3`, { reducedMotion })
        const { page } = session
        await page.tap('[data-testid="send-mic"]')
        await page.waitForFunction(() => window.__recorderState === 'recording')
        await page.waitForTimeout(600)
        const bars = await sampleBars(page, 'send-mic-waveform')
        report[name] = bars
        check(bars && bars.mode === expectMode, `${name}: mode ${bars && bars.mode}, expected ${expectMode}`)
        check(bars && bars.spread < 0.02, `${name}: bars move without measured sound (spread ${bars && bars.spread})`)
        if (reducedMotion === 'reduce') {
            const dot = await sampleDotOpacity(page, '[data-testid="send-slot"]')
            report[`${name}-dot`] = dot
            check(dot && dot.max - dot.min < 0.01, `${name}: record dot pulses under reduced motion`)
        }
        await shot(page, `${name}`, 'composer')
        await finish(name, session)
    }

    // --- Press-and-hold keeps the AT-2408 overlay -------------------------------------------
    {
        const name = 'chat-hold-light'
        const session = await open('view=chat&level=speech')
        const { page } = session
        const mic = await box(page, 'send-mic')
        await page.mouse.move(mic.left + mic.width / 2, mic.top + mic.height / 2)
        await page.mouse.down()
        await page.waitForTimeout(900)
        check(await exists(page, 'ramble-hold-overlay'), `${name}: hold overlay missing`)
        await shot(page, `${name}`)
        await page.mouse.up()
        await finish(name, session)
    }

    // --- Note recording banner ---------------------------------------------------------------
    for (const [phase, theme, level] of [
        ['starting', 'light', 'speech'],
        ['recording', 'light', 'speech'],
        ['recording', 'dark', 'speech'],
        ['recording', 'light', 'unavailable'],
        ['stopping', 'light', 'speech'],
    ]) {
        const name = `note-${phase}-${theme}${level === 'speech' ? '' : `-${level}`}`
        const session = await open(
            `view=note&notePhase=${phase}&level=${level}&elapsed=${phase === 'recording' ? 42 : 0}&theme=${theme}`
        )
        const { page } = session
        const bars = await sampleBars(page, 'meeting-microphone-waveform')
        report[name] = bars
        if (phase !== 'recording') {
            check(bars === null, `${name}: waveform outside the recording phase`)
        } else if (level === 'speech') {
            check(bars && bars.mode === 'live' && bars.spread > 0.3, `${name}: note waveform not live`)
        } else {
            check(bars && bars.mode === 'unavailable' && bars.spread < 0.02, `${name}: unknown level not flat`)
        }
        await shot(page, `${name}`, 'note-toolbar')
        if (phase === 'recording' && theme === 'light' && level === 'speech') await shot(page, `${name}-full`)
        await finish(name, session)
    }

    // --- Short clips of the motion itself ---------------------------------------------------
    if (VIDEO) {
        for (const [name, query, testId] of [
            ['clip-chat', 'view=chat&level=speech&elapsed=4', 'send-mic'],
            ['clip-note', 'view=note&notePhase=recording&level=speech&elapsed=42', null],
        ]) {
            const session = await open(query, { video: true })
            const { page } = session
            if (testId) {
                await page.waitForTimeout(600)
                await page.tap(`[data-testid="${testId}"]`)
            }
            await page.waitForTimeout(4200)
            if (testId) {
                await page.tap(`[data-testid="${testId}"]`)
                await page.waitForTimeout(800)
            }
            await finish(name, session)
        }
    }

    await browser.close()
    server.close()
    fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify({ report, failures }, null, 2))
    console.log(JSON.stringify(report, null, 2))
    if (failures.length) {
        console.error(`\nAT-3251 FAILED:\n - ${failures.join('\n - ')}`)
        process.exit(1)
    }
    console.log('\nAT-3251 browser check passed')
}

run().catch(error => {
    console.error(error)
    process.exit(1)
})
