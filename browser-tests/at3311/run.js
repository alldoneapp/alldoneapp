/**
 * AT-3311 browser-level test — the whole project line of a list view selects its project.
 *
 * "Ich sollte überall auf die Projektzeile klicken können um das Projekt auszuwählen - nicht nur auf
 * den Namen selber." (Karsten, 2026-12-17: "Ich meinte klicken auf die Projektzeile im List view".)
 *
 * jsdom has no layout and no hit testing, so "a click on the empty part of the line" only means
 * something in a real browser. This renders the REAL ProjectHeader lines (All projects list, and
 * the selected project's own line) in Chromium and WebKit and checks:
 * - mouse: the name, the empty middle of the line, the empty part just left of ⋮ and the line's
 *   top padding each select the project;
 * - touch (phone width): tapping the name and the empty part select it;
 * - the line's own controls keep their behaviour and never select: ⋮ opens its menu, the user
 *   name opens the user picker, and a click inside that open picker does not select the line's
 *   project either (React bubbles portal events through the component tree);
 * - a text selection dragged across the line, and a swipe on the line, do not select;
 * - the selected project's own line: the empty part stays inert, the name still opens the picker;
 * - keyboard: the line adds no tab stop (no button around buttons), ⋮ still opens with Enter.
 * Screenshots go to the given directory (default `.build/`), with the click point marked.
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage:
 *   node browser-tests/at3311/run.js [screenshotDir] [--skip-build]
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const FONTS_DIR = path.join(ROOT, 'assets', 'fonts')
const args = process.argv.slice(2)
const SHOT_DIR = args.find(arg => !arg.startsWith('--')) ? path.resolve(args.find(a => !a.startsWith('--'))) : BUILD_DIR

// The app's index.html resets every element to `flex-basis: auto !important`; the harness must too.
const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3311 project line</title>
<style>
* { flex-basis: auto !important; }
@font-face{font-family:'Roboto-Regular';src:url(/fonts/Roboto-Regular.ttf)}
@font-face{font-family:'Roboto-Medium';src:url(/fonts/Roboto-Medium.ttf)}
@font-face{font-family:'alldone';src:url(/fonts/alldone.ttf)}
html,body,#root{margin:0;padding:0;height:100%}
</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

const ALL_PROJECTS_INDEX = -1
const PRIVAT = { id: 'p-private', index: 2, name: 'Privat' }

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
        ],
        { cwd: ROOT, stdio: 'inherit', env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=2000' } }
    )
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = req.url === '/' ? '/index.html' : req.url.split('?')[0]
        if (url === '/index.html') {
            res.writeHead(200, { 'Content-Type': 'text/html' })
            return res.end(HTML)
        }
        const file = url.startsWith('/fonts/')
            ? path.join(FONTS_DIR, path.basename(url))
            : path.join(BUILD_DIR, path.normalize(url))
        if (!file.startsWith(BUILD_DIR) && !file.startsWith(FONTS_DIR)) {
            res.writeHead(403)
            return res.end('forbidden')
        }
        if (!fs.existsSync(file)) {
            res.writeHead(404)
            return res.end('not found')
        }
        res.writeHead(200, { 'Content-Type': file.endsWith('.js') ? 'application/javascript' : 'font/ttf' })
        res.end(fs.readFileSync(file))
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

const results = []
const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok })
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

async function render(page, selectedIndex = ALL_PROJECTS_INDEX) {
    await page.evaluate(index => window.__render({ selectedIndex: index }), selectedIndex)
    await page.waitForTimeout(350)
}

const selected = page => page.evaluate(() => window.__selectedIndex())
const popupOpen = page => page.evaluate(() => !!document.querySelector('.react-tiny-popover-container, [aria-modal]'))

// Geometry of one project line: the band, its name, its user name and its ⋮ button.
async function lineGeometry(page, projectId, projectName) {
    return page.evaluate(
        ({ projectId, projectName }) => {
            const wrapper = document.getElementById(`line-${projectId}`)
            const line = wrapper.querySelector('[data-testid="project-line"]')
            const box = node => {
                const r = node.getBoundingClientRect()
                return {
                    x: r.left,
                    y: r.top,
                    w: r.width,
                    h: r.height,
                    cx: r.left + r.width / 2,
                    cy: r.top + r.height / 2,
                }
            }
            const texts = [...line.querySelectorAll('div[dir="auto"]')]
            const name = texts.find(node => node.textContent === projectName)
            const user = texts.find(node => node.textContent === 'Karsten')
            const buttons = [...line.querySelectorAll('[tabindex="0"], [role="button"]')]
            const more = buttons.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0]
            // Where the drawn title (name, user, bubbles) ends: the empty part starts there.
            const title = line.querySelector('[data-testid="project-and-user-data"]')
            const titleEnd = Math.max(
                ...[...title.querySelectorAll('div[dir="auto"], img, svg')].map(
                    node => node.getBoundingClientRect().right
                )
            )
            return {
                line: box(line),
                name: box(name),
                user: user ? box(user) : null,
                more: more ? box(more) : null,
                titleEnd,
            }
        },
        { projectId, projectName }
    )
}

async function mark(page, x, y) {
    await page.evaluate(
        ({ x, y }) => {
            const dot = document.createElement('div')
            dot.className = 'at3311-mark'
            Object.assign(dot.style, {
                position: 'fixed',
                left: `${x - 9}px`,
                top: `${y - 9}px`,
                width: '18px',
                height: '18px',
                borderRadius: '50%',
                border: '3px solid #e5484d',
                background: 'rgba(229,72,77,0.25)',
                zIndex: 100000,
                pointerEvents: 'none',
            })
            document.body.appendChild(dot)
        },
        { x, y }
    )
}
const unmark = page => page.evaluate(() => document.querySelectorAll('.at3311-mark').forEach(node => node.remove()))

async function shot(page, name) {
    fs.mkdirSync(SHOT_DIR, { recursive: true })
    await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`) })
}

async function desktop(browser, engine) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 520 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    // A UI fixture must never read or write production data.
    await page.route(/https?:\/\/(?!127\.0\.0\.1)/, route => route.abort())
    await page.goto(`http://${page.__host}/`)
    await page.waitForFunction(() => window.__ready)
    const tag = `${engine} desktop`
    const takeShots = engine === 'chromium'

    const clickAt = async (label, point, { expectSelect, shotName }) => {
        await render(page)
        const g = await lineGeometry(page, PRIVAT.id, PRIVAT.name)
        const p = point(g)
        if (takeShots && shotName) {
            await mark(page, p.x, p.y)
            await shot(page, `${shotName}-before`)
            await unmark(page)
        }
        await page.mouse.click(p.x, p.y)
        await page.waitForTimeout(350)
        const index = await selected(page)
        if (takeShots && shotName) await shot(page, `${shotName}-after`)
        check(
            `${tag}: ${label} ${expectSelect ? 'selects' : 'does not select'} the project`,
            expectSelect ? index === PRIVAT.index : index === ALL_PROJECTS_INDEX,
            `selectedProjectIndex ${index}`
        )
        return index
    }

    await clickAt('click on the name', g => ({ x: g.name.cx, y: g.name.cy }), {
        expectSelect: true,
        shotName: 'desktop-name',
    })
    await clickAt('click on the empty middle of the line', g => ({ x: g.line.cx, y: g.name.cy }), {
        expectSelect: true,
        shotName: 'desktop-blank',
    })
    await clickAt('click on the empty part just left of ⋮', g => ({ x: g.more.x - 40, y: g.name.cy }), {
        expectSelect: true,
    })
    await clickAt('click on the top padding of the line', g => ({ x: g.line.cx, y: g.line.y + 6 }), {
        expectSelect: true,
    })

    // Pointer cursor on the empty part, so the line reads as clickable.
    await render(page)
    let g = await lineGeometry(page, PRIVAT.id, PRIVAT.name)
    const cursor = await page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)).cursor, {
        x: g.line.cx,
        y: g.name.cy,
    })
    check(`${tag}: the empty part shows the pointer cursor`, cursor === 'pointer', cursor)

    // ⋮ keeps its menu.
    await render(page)
    g = await lineGeometry(page, PRIVAT.id, PRIVAT.name)
    await page.mouse.click(g.more.cx, g.more.cy)
    await page.waitForTimeout(400)
    const moreOpen = await popupOpen(page)
    if (takeShots) await shot(page, 'desktop-more-menu')
    check(
        `${tag}: ⋮ opens its menu and does not select`,
        moreOpen && (await selected(page)) === ALL_PROJECTS_INDEX,
        `menu ${moreOpen}, selectedProjectIndex ${await selected(page)}`
    )

    // The user name keeps its picker; a click inside the open picker must not reach the line.
    await render(page)
    g = await lineGeometry(page, PRIVAT.id, PRIVAT.name)
    await page.mouse.click(g.user.cx, g.user.cy)
    await page.waitForTimeout(400)
    const userOpen = await popupOpen(page)
    check(
        `${tag}: the user name opens the user picker and does not select`,
        userOpen && (await selected(page)) === ALL_PROJECTS_INDEX,
        `picker ${userOpen}, selectedProjectIndex ${await selected(page)}`
    )
    const insidePicker = await page.evaluate(() => {
        const card = document.querySelector('.react-tiny-popover-container')
        if (!card) return null
        const r = card.getBoundingClientRect()
        return { x: r.left + r.width - 60, y: r.top + 24 }
    })
    if (insidePicker) {
        if (takeShots) {
            await mark(page, insidePicker.x, insidePicker.y)
            await shot(page, 'desktop-user-picker')
            await unmark(page)
        }
        await page.mouse.click(insidePicker.x, insidePicker.y)
        await page.waitForTimeout(350)
    }
    check(
        `${tag}: a click inside the open user picker does not select the line's project`,
        !!insidePicker && (await selected(page)) === ALL_PROJECTS_INDEX,
        `selectedProjectIndex ${await selected(page)}`
    )

    // A mouse drag across the line (from the name into the empty part) is not a pick.
    await render(page)
    g = await lineGeometry(page, PRIVAT.id, PRIVAT.name)
    await page.mouse.move(g.name.x + 1, g.name.cy)
    await page.mouse.down()
    await page.mouse.move(g.titleEnd + 80, g.name.cy, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(350)
    check(
        `${tag}: a mouse drag from the name across the line does not select`,
        (await selected(page)) === ALL_PROJECTS_INDEX,
        `selectedProjectIndex ${await selected(page)}`
    )
    await page.evaluate(() => window.getSelection().removeAllRanges())

    // Modified clicks are left to the browser.
    await render(page)
    g = await lineGeometry(page, PRIVAT.id, PRIVAT.name)
    await page.keyboard.down('Shift')
    await page.mouse.click(g.line.cx, g.name.cy)
    await page.keyboard.up('Shift')
    await page.waitForTimeout(300)
    check(`${tag}: a shift-click on the empty part does not select`, (await selected(page)) === ALL_PROJECTS_INDEX)

    // The selected project's own line: empty part inert, name still opens the picker.
    await render(page, 0)
    g = await lineGeometry(page, 'p-dcds', 'DCDS')
    await page.mouse.click(g.line.cx, g.name.cy)
    await page.waitForTimeout(350)
    const selectedLineCursor = await page.evaluate(
        ({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)).cursor,
        { x: g.line.cx, y: g.name.cy }
    )
    check(
        `${tag}: on the selected project's line the empty part does nothing`,
        (await selected(page)) === 0 && !(await popupOpen(page)) && selectedLineCursor !== 'pointer',
        `selectedProjectIndex ${await selected(page)}, cursor ${selectedLineCursor}`
    )
    await page.mouse.click(g.name.cx, g.name.cy)
    await page.waitForTimeout(500)
    const pickerText = await page.evaluate(() => document.body.textContent.includes('Wähle das Projekt aus'))
    if (takeShots) await shot(page, 'desktop-selected-line-picker')
    check(`${tag}: on the selected project's line the name still opens the project picker`, pickerText)

    // Keyboard: no new tab stop on the line, ⋮ still opens with Enter.
    await render(page)
    const stops = await page.evaluate(() => {
        const line = document.querySelector('#line-p-private [data-testid="project-line"]')
        const focusables = [...document.querySelectorAll('#line-p-private [tabindex]')].filter(
            node => node.tabIndex >= 0
        )
        return {
            lineFocusable: line.tabIndex >= 0 || line.hasAttribute('role'),
            count: focusables.length,
            roles: focusables.map(node => node.getAttribute('role') || node.tagName.toLowerCase()),
            nestedButtons: [...document.querySelectorAll('[role="button"] [role="button"], button button')].length,
        }
    })
    check(
        `${tag}: the line is not a control itself and adds no tab stop`,
        !stops.lineFocusable && stops.nestedButtons === 0,
        `tab stops in the line: ${stops.count} (${stops.roles.join(', ')}), nested buttons ${stops.nestedButtons}`
    )
    await page.evaluate(() => {
        const focusables = [...document.querySelectorAll('#line-p-private [tabindex]')].filter(
            node => node.tabIndex >= 0
        )
        focusables[focusables.length - 1].focus()
    })
    await page.keyboard.press('Enter')
    await page.waitForTimeout(400)
    check(
        `${tag}: Enter on the focused ⋮ opens its menu and does not select`,
        (await popupOpen(page)) && (await selected(page)) === ALL_PROJECTS_INDEX,
        `selectedProjectIndex ${await selected(page)}`
    )

    const unexpected = errors.filter(message => !/onComplete is not a function/.test(message))
    check(`${tag}: no page errors`, unexpected.length === 0, unexpected.join(' | '))
    await page.close()
}

async function phone(browser, engine) {
    const page = await browser.newPage({ viewport: { width: 390, height: 640 }, hasTouch: true, isMobile: false })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route(/https?:\/\/(?!127\.0\.0\.1)/, route => route.abort())
    await page.goto(`http://${page.__host}/`)
    await page.waitForFunction(() => window.__ready)
    const tag = `${engine} phone (touch)`
    const takeShots = engine === 'chromium'

    for (const [label, point, shotName] of [
        ['tap on the name', g => ({ x: g.name.cx, y: g.name.cy }), 'phone-name'],
        ['tap on the empty part of the line', g => ({ x: (g.titleEnd + g.more.x) / 2, y: g.name.cy }), 'phone-blank'],
    ]) {
        await render(page)
        const g = await lineGeometry(page, PRIVAT.id, PRIVAT.name)
        const p = point(g)
        if (takeShots) {
            await mark(page, p.x, p.y)
            await shot(page, `${shotName}-before`)
            await unmark(page)
        }
        await page.touchscreen.tap(p.x, p.y)
        await page.waitForTimeout(400)
        if (takeShots) await shot(page, `${shotName}-after`)
        check(`${tag}: ${label} selects the project`, (await selected(page)) === PRIVAT.index)
    }

    await render(page)
    let g = await lineGeometry(page, PRIVAT.id, PRIVAT.name)
    await page.touchscreen.tap(g.more.cx, g.more.cy)
    await page.waitForTimeout(600)
    const sheetOpen = await popupOpen(page)
    if (takeShots) await shot(page, 'phone-more-sheet')
    check(
        `${tag}: tapping ⋮ opens its menu and does not select`,
        sheetOpen && (await selected(page)) === ALL_PROJECTS_INDEX,
        `menu ${sheetOpen}, selectedProjectIndex ${await selected(page)}`
    )

    // A swipe on the line (the postpone gesture) is not a tap. Chromium only: real touch moves
    // through CDP; WebKit's Playwright driver has no touch-move.
    if (engine === 'chromium') {
        await render(page)
        g = await lineGeometry(page, PRIVAT.id, PRIVAT.name)
        const client = await page.context().newCDPSession(page)
        const y = g.name.cy
        const x0 = g.line.x + g.line.w - 40
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] })
        for (let step = 1; step <= 10; step++) {
            await client.send('Input.dispatchTouchEvent', {
                type: 'touchMove',
                touchPoints: [{ x: x0 - step * 18, y }],
            })
            await page.waitForTimeout(16)
        }
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await page.waitForTimeout(500)
        check(`${tag}: a swipe on the line does not select`, (await selected(page)) === ALL_PROJECTS_INDEX)
    }

    const unexpected = errors.filter(message => !/onComplete is not a function/.test(message))
    check(`${tag}: no page errors`, unexpected.length === 0, unexpected.join(' | '))
    await page.close()
}

async function main() {
    if (!args.includes('--skip-build')) build()
    const server = await serve()
    const host = `127.0.0.1:${server.address().port}`
    const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
    try {
        for (const engine of ['chromium', 'webkit']) {
            const browser = await playwright[engine].launch(engine === 'chromium' ? { args: ['--no-sandbox'] } : {})
            const newPage = browser.newPage.bind(browser)
            browser.newPage = async options => {
                const page = await newPage(options)
                page.__host = host
                return page
            }
            await desktop(browser, engine)
            await phone(browser, engine)
            await browser.close()
        }
    } finally {
        server.close()
    }
    const failed = results.filter(result => !result.ok)
    console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
    process.exit(failed.length ? 1 : 0)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
