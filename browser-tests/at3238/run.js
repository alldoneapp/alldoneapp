/**
 * AT-3238: the live "assistant is working" card glows blue → violet in light and dark mode,
 * calmly animated and still under reduced motion; the workspace frame glows while a tool works.
 *
 *   node browser-tests/at3238/run.js [--skip-build]
 *
 * Needs `web-bundler/node_modules` and Playwright with Chromium (PLAYWRIGHT_MODULE selects an
 * external install). Every request that does not go to the local harness server is aborted, so
 * nothing reaches Firebase or any other service. For Assistant Mode, the task chat tab and the
 * comment popup, light and dark, with and without `prefers-reduced-motion`, it checks:
 *   - no flat border is left on the card (the old #DFE7FA read as a white outline in dark mode);
 *     the glow layers have a box-shadow / gradient and are hidden from assistive technology;
 *   - the card keeps its old geometry: the content box sits 1px inside the frame, as with the
 *     1px border, and nothing moves while the glow animates (no layout shift);
 *   - the animations only touch opacity and transform (compositor-only, no flicker), and they
 *     really run; under reduced motion they are off and the glow stands still;
 *   - the current step keeps `aria-live="polite"` and at least 4.5:1 text contrast on the card;
 *   - Assistant Mode's working workspace frame has its glow, the label its gradient (white text
 *     at least 4.5:1) and breathing glow, which stops under reduced motion.
 * Screenshots land in `.build/screenshots/`, a results summary in `.build/results.json`.
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const SHOTS = path.join(BUILD_DIR, 'screenshots')

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3238</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex}</style>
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
            `harnessSetup=${path.join(ROOT, 'browser-tests', 'at3236', 'setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)

const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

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

const SCENES = [
    { name: 'anna', viewport: { width: 1280, height: 640 }, cards: 2 },
    { name: 'chat', viewport: { width: 900, height: 560 }, cards: 2 },
    { name: 'popup', viewport: { width: 360, height: 620 }, cards: 2 },
]

// Runs in the page: everything the assertions need about the cards and the workspace frame.
const measure = () => {
    const parse = value => (value.match(/[\d.]+/g) || []).slice(0, 4).map(Number)
    const luminance = ([r, g, b]) => {
        const lin = c => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
        return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    }
    const contrast = (a, b) => {
        const [x, y] = [luminance(parse(a)), luminance(parse(b))].sort((p, q) => q - p)
        return (x + 0.05) / (y + 0.05)
    }
    const keyframeProps = name => {
        const props = new Set()
        for (const sheet of document.styleSheets) {
            let rules
            try {
                rules = sheet.cssRules
            } catch (e) {
                continue
            }
            for (const rule of rules) {
                if (rule.type === CSSRule.KEYFRAMES_RULE && rule.name === name) {
                    for (const frame of rule.cssRules)
                        for (let i = 0; i < frame.style.length; i++) props.add(frame.style[i])
                }
            }
        }
        return [...props]
    }
    const rect = node => {
        const r = node.getBoundingClientRect()
        return { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    const cards = [...document.querySelectorAll('[data-testid="assistant-progress"]')].map(frame => {
        const q = id => frame.querySelector(`[data-testid="${id}"]`)
        const card = q('assistant-progress-card')
        const halo = q('assistant-progress-glow-halo')
        const ring = q('assistant-progress-glow-ring')
        const sweep = q('assistant-progress-glow-sweep')
        const current = q('assistant-progress-current')
        const text = current.querySelector('[data-testid="assistant-progress-step-text"]')
        const cardCss = getComputedStyle(card)
        const haloCss = getComputedStyle(halo)
        const sweepCss = getComputedStyle(sweep)
        const rowCss = getComputedStyle(current)
        const textCss = getComputedStyle(text)
        // The current step sits on its own fill (white, or a translucent tint over the card).
        const [r, g, b, a = 1] = parse(rowCss.backgroundColor)
        const base = parse(cardCss.backgroundColor)
        const background = `rgb(${[r, g, b].map((v, k) => v * a + base[k] * (1 - a)).join(',')})`
        return {
            frame: rect(frame),
            card: rect(card),
            text: rect(text),
            frameBorder: getComputedStyle(frame).borderTopWidth,
            cardBorders: ['Top', 'Right', 'Bottom', 'Left'].map(side => cardCss[`border${side}Width`]),
            haloShadow: haloCss.boxShadow,
            haloOpacity: Number(haloCss.opacity),
            haloAnimation: haloCss.animationName,
            haloKeyframes: haloCss.animationName === 'none' ? [] : keyframeProps(haloCss.animationName),
            ringImage: getComputedStyle(ring).backgroundImage,
            sweepImage: sweepCss.backgroundImage,
            sweepTransform: sweepCss.transform,
            sweepAnimation: sweepCss.animationName,
            sweepKeyframes: sweepCss.animationName === 'none' ? [] : keyframeProps(sweepCss.animationName),
            ariaHidden: [halo, ring].map(node => node.getAttribute('aria-hidden')),
            pointerEvents: [halo, ring].map(node => getComputedStyle(node).pointerEvents),
            live: text.getAttribute('aria-live'),
            textContrast: contrast(textCss.color, background),
        }
    })
    const stage = document.querySelector('.anna-stage-working')
    const label = document.querySelector('.anna-working-label')
    const workspace = stage && {
        shadow: getComputedStyle(stage).boxShadow,
        border: getComputedStyle(stage).borderTopColor,
        labelImage: getComputedStyle(label).backgroundImage,
        labelAnimation: getComputedStyle(label).animationName,
        labelKeyframes: keyframeProps(getComputedStyle(label).animationName),
        labelRole: label.getAttribute('role'),
        labelShadow: getComputedStyle(label).boxShadow,
        labelText: getComputedStyle(label).color,
    }
    return { cards, workspace }
}

async function main() {
    const server = await serve()
    const origin = `http://127.0.0.1:${server.address().port}`
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const results = []
    try {
        for (const scene of SCENES) {
            for (const dark of [false, true]) {
                for (const reduced of [false, true]) {
                    const context = await browser.newContext({
                        viewport: scene.viewport,
                        deviceScaleFactor: 2,
                        colorScheme: dark ? 'dark' : 'light',
                        reducedMotion: reduced ? 'reduce' : 'no-preference',
                    })
                    const page = await context.newPage()
                    const blocked = new Set()
                    await page.route('**/*', route => {
                        const url = route.request().url()
                        if (url.startsWith(origin) || url.startsWith('data:')) return route.continue()
                        blocked.add(new URL(url).host)
                        return route.abort()
                    })
                    const errors = []
                    page.on('pageerror', error => errors.push(error.message))
                    await page.goto(`${origin}/?scene=${scene.name}${dark ? '&dark=1' : ''}`)
                    await page
                        .locator('[data-testid="assistant-progress"]')
                        .nth(scene.cards - 1)
                        .waitFor()
                    await page.evaluate(() => document.fonts.ready)
                    await page.waitForTimeout(600)
                    const label = `${scene.name}-${dark ? 'dark' : 'light'}${reduced ? '-reduced' : ''}`
                    const first = await page.evaluate(measure)
                    await page.waitForTimeout(1700)
                    const later = await page.evaluate(measure)

                    assert.equal(errors.length, 0, `${label}: page errors ${errors.join(' | ')}`)
                    assert.equal(first.cards.length, scene.cards, `${label}: every render path shows its card`)
                    first.cards.forEach((c, i) => {
                        const at = `${label} card ${i}`
                        const after = later.cards[i]
                        // No flat border is left; the ring is the frame's 1px padding.
                        assert.deepEqual(c.cardBorders, ['0px', '0px', '0px', '0px'], `${at}: card border`)
                        assert.equal(c.frameBorder, '0px', `${at}: frame border`)
                        for (const side of ['x', 'y']) assert.ok(Math.abs(c.card[side] - c.frame[side] - 1) < 0.01)
                        assert.ok(Math.abs(c.frame.width - c.card.width - 2) < 0.01, `${at}: 1px ring left/right`)
                        assert.ok(Math.abs(c.frame.height - c.card.height - 2) < 0.01, `${at}: 1px ring top/bottom`)
                        // The glow layers.
                        assert.notEqual(c.haloShadow, 'none', `${at}: halo shadow`)
                        assert.match(c.ringImage, /linear-gradient/, `${at}: gradient ring`)
                        assert.match(c.sweepImage, /conic-gradient/, `${at}: light arc`)
                        assert.deepEqual(c.ariaHidden, ['true', 'true'], `${at}: glow hidden from AT`)
                        assert.deepEqual(c.pointerEvents, ['none', 'none'], `${at}: glow takes no clicks`)
                        // Semantics and legibility unchanged.
                        assert.equal(c.live, 'polite', `${at}: current step is still a polite live region`)
                        assert.ok(c.textContrast >= 4.5, `${at}: text contrast ${c.textContrast.toFixed(2)}`)
                        // Nothing moves while the glow animates.
                        assert.deepEqual(after.frame, c.frame, `${at}: frame moved`)
                        assert.deepEqual(after.text, c.text, `${at}: text moved`)
                        if (reduced) {
                            assert.equal(c.haloAnimation, 'none', `${at}: halo still under reduced motion`)
                            assert.equal(c.sweepAnimation, 'none', `${at}: arc still under reduced motion`)
                            assert.equal(after.haloOpacity, c.haloOpacity, `${at}: halo opacity constant`)
                            assert.equal(after.sweepTransform, c.sweepTransform, `${at}: arc does not turn`)
                            assert.ok(c.haloOpacity > 0.5, `${at}: static glow is visible`)
                        } else {
                            assert.notEqual(c.haloAnimation, 'none', `${at}: halo breathes`)
                            assert.notEqual(c.sweepAnimation, 'none', `${at}: arc turns`)
                            assert.deepEqual(c.haloKeyframes, ['opacity'], `${at}: halo animates opacity only`)
                            assert.deepEqual(c.sweepKeyframes, ['transform'], `${at}: arc animates transform only`)
                            assert.notEqual(after.sweepTransform, c.sweepTransform, `${at}: the arc really moves`)
                        }
                    })
                    if (scene.name === 'anna') {
                        const w = first.workspace
                        assert.notEqual(w.shadow, 'none', `${label}: workspace frame glows`)
                        assert.equal(w.border, 'rgb(12, 102, 255)', `${label}: bezel keeps the accent`)
                        assert.match(w.labelImage, /linear-gradient/, `${label}: label gradient`)
                        assert.equal(w.labelRole, 'status', `${label}: label is still a status`)
                        assert.equal(w.labelText, 'rgb(255, 255, 255)', `${label}: label text white`)
                        if (reduced) {
                            assert.equal(w.labelAnimation, 'none', `${label}: label still under reduced motion`)
                            assert.notEqual(w.labelShadow, 'none', `${label}: label still glows`)
                        } else {
                            assert.equal(w.labelAnimation, 'anna-working-glow-breathe', `${label}: label breathes`)
                            assert.deepEqual(w.labelKeyframes, ['box-shadow'], `${label}: label animates its glow`)
                        }
                    }

                    await page.screenshot({ path: path.join(SHOTS, `${label}.png`) })
                    // Close-ups of every card, with room for the glow around it.
                    const cardBoxes = first.cards.map(c => c.frame)
                    for (const [i, box] of cardBoxes.entries()) {
                        const pad = 18
                        const clip = {
                            x: Math.max(0, box.x - pad),
                            y: Math.max(0, box.y - pad),
                            width: Math.min(scene.viewport.width - Math.max(0, box.x - pad), box.width + 2 * pad),
                            height: Math.min(scene.viewport.height - Math.max(0, box.y - pad), box.height + 2 * pad),
                        }
                        await page.screenshot({ path: path.join(SHOTS, `${label}-card${i}.png`), clip })
                    }
                    // The motion itself: four frames of the live card, 1.5s apart.
                    if (!reduced && scene.name === 'anna') {
                        const box = first.cards[0].frame
                        const clip = { x: box.x - 18, y: box.y - 18, width: box.width + 36, height: box.height + 36 }
                        for (let frame = 0; frame < 4; frame++) {
                            await page.screenshot({ path: path.join(SHOTS, `${label}-frame${frame}.png`), clip })
                            await page.waitForTimeout(1500)
                        }
                        const label2 = await page.locator('.anna-working-label').boundingBox()
                        await page.screenshot({
                            path: path.join(SHOTS, `${label}-label.png`),
                            clip: { x: label2.x - 60, y: label2.y - 40, width: label2.width + 120, height: 60 },
                        })
                    }
                    results.push({
                        label,
                        cards: first.cards.map(c => ({
                            width: Math.round(c.frame.width),
                            textContrast: Number(c.textContrast.toFixed(2)),
                            haloAnimation: c.haloAnimation,
                            sweepAnimation: c.sweepAnimation,
                            haloOpacity: c.haloOpacity,
                        })),
                        workspace: first.workspace && {
                            labelAnimation: first.workspace.labelAnimation,
                            shadow: first.workspace.shadow !== 'none',
                        },
                        blocked: [...blocked],
                    })
                    console.log(
                        `PASS ${label}: ${first.cards.length} cards, text contrast ` +
                            first.cards.map(c => c.textContrast.toFixed(2)).join('/') +
                            (reduced ? ', glow still' : ', glow animated (opacity/transform only)') +
                            (first.workspace ? ', workspace frame glows' : '') +
                            (blocked.size ? `, blocked ${[...blocked].join(',')}` : '')
                    )
                    await context.close()
                }
            }
        }
    } finally {
        await browser.close()
        server.close()
    }
    fs.writeFileSync(path.join(BUILD_DIR, 'results.json'), JSON.stringify(results, null, 2))
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
