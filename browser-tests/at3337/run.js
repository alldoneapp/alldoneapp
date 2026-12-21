/**
 * AT-3337 browser-level test: the contact profile header shows the whole name.
 *
 * Reported on the iPhone Duo (outer display): the name was cut mid-surname while the job title
 * beside it took the rest of the row (`UserTitle`: name `maxWidth: '50%'`, one unwrapped line).
 * Checked here for synthetic contacts (a long two-part name with a long title, an unbroken word,
 * a many-word name, a short one) at phone widths, on the Duo (status column right, the left inset
 * after a 180° turn, the inner display with the sidebar beside the content, docked or desktop)
 * and on desktop:
 *
 *   - every word of the name is inside the title block, none clipped (the full name is there);
 *   - the title never overlaps the name and stays inside the row (beside it when both fit,
 *     otherwise on its own line, cut with "…");
 *   - avatar, type icon and every button (back, copy link, search, assistant, new window) are
 *     whole, on screen, not covered, outside the inset, and do not overlap the name;
 *   - nothing overflows horizontally (page and header);
 *   - tapping the name still opens the name editor (contact view);
 *   - the user detail header, which shares `UserTitle`, follows the same rules.
 *
 * Requirements (not part of CI's Jest jobs):
 *   nvm use 22
 *   (cd web-bundler && npm install)
 *   npx playwright install chromium webkit   (PLAYWRIGHT_HOME=<dir with node_modules/playwright>)
 * Usage:
 *   node browser-tests/at3337/run.js [--webkit] [--skip-build]
 *   SCREENSHOTS=1 ... writes PNGs into browser-tests/at3337/.build/shots/
 *   AT3337_BUILD_DIR=<dir> node browser-tests/at3337/run.js --before   (screenshots only, for master)
 */
const assert = require('assert/strict')
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = process.env.AT3337_BUILD_DIR || path.join(__dirname, '.build')
const SHOTS_DIR = path.join(BUILD_DIR, 'shots')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const BEFORE = process.argv.includes('--before')
const WEBKIT = process.argv.includes('--webkit')
const TOLERANCE = 0.5

const VIEWPORTS = {
    'phone-320': { width: 320, height: 640 },
    'iphone-390': { width: 390, height: 844, top: 47, bottom: 34 },
    // The closed Duo: the status-bar column down the right edge (as in the report).
    'duo-outer-portrait': { width: 466, height: 678, right: 84, bottom: 34 },
    // The closed Duo turned 180°: the inset on the left.
    'duo-outer-landscape-left': { width: 678, height: 466, left: 84, bottom: 21 },
    'duo-outer-landscape-right': { width: 678, height: 466, right: 106, bottom: 21 },
    // The open Duo, landscape: sidebar on the left, status column on the right.
    'duo-inner-sidebar-expanded': { width: 951, height: 669, right: 84, sidebar: 'expanded' },
    'duo-inner-sidebar-collapsed': { width: 951, height: 669, right: 84, sidebar: 'collapsed' },
    // The open Duo, portrait (669 wide): the expanded sidebar docked beside the phone layout.
    'duo-inner-portrait-docked': { width: 669, height: 951, sidebar: 'docked' },
    tablet: { width: 1024, height: 768, sidebar: 'expanded' },
    'desktop-1440': { width: 1440, height: 900, sidebar: 'expanded' },
}

const CASES = [
    ...Object.keys(VIEWPORTS).map(viewport => ({ viewport, contact: 'report' })),
    ...['phone-320', 'duo-outer-portrait', 'duo-outer-landscape-left', 'desktop-1440'].flatMap(viewport => [
        { viewport, contact: 'unbroken' },
        { viewport, contact: 'manyWords' },
        { viewport, contact: 'short' },
    ]),
    { viewport: 'duo-outer-portrait', contact: 'report', dark: true },
    { viewport: 'phone-320', contact: 'report', view: 'user' },
    { viewport: 'duo-outer-portrait', contact: 'report', view: 'user' },
    { viewport: 'desktop-1440', contact: 'report', view: 'user' },
]

const insetCss = ({ top = 0, right = 0, bottom = 0, left = 0 }) =>
    `[data-safe-area-inset-probe] { padding: ${top}px ${right}px ${bottom}px ${left}px !important; }
  [data-safe-area-inset-watch="top"] { padding: ${top}px 0 0 0 !important; }
  [data-safe-area-inset-watch="right"] { padding: 0 ${right}px 0 0 !important; }
  [data-safe-area-inset-watch="bottom"] { padding: 0 0 ${bottom}px 0 !important; }
  [data-safe-area-inset-watch="left"] { padding: 0 0 0 ${left}px !important; }
  body { padding: ${top}px ${right}px 0 ${left}px !important; }`

// The app template's resets that matter for layout (web-bundler/index.html).
const html = insets => `<!doctype html>
<html><head><meta charset="utf-8"><title>AT-3337</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html, body, #root { margin:0; height:100%; box-sizing:border-box; }
  body { display:flex; overflow-y:auto; background: var(--ad-Surface, #fff); }
  #root { flex-shrink:0; flex-grow:1; display:flex; flex:1; }
  * { flex-basis: auto !important; }
  .sim-inset { position: fixed; top: 0; bottom: 0; background: repeating-linear-gradient(45deg, rgba(127,127,127,.10) 0 6px, rgba(127,127,127,.18) 6px 12px); pointer-events: none; z-index: 0; }
</style>
<style id="sim-insets">${insetCss(insets)}</style>
</head>
<body><div id="root"></div>
${insets.right ? `<div class="sim-inset" style="right:0;width:${insets.right}px"></div>` : ''}
${insets.left ? `<div class="sim-inset" style="left:0;width:${insets.left}px"></div>` : ''}
<script src="/harness.js"></script></body></html>`

function build() {
    const webpackBin = path.join(ROOT, 'web-bundler', 'node_modules', '.bin', 'webpack')
    if (!fs.existsSync(webpackBin)) {
        throw new Error('web-bundler dependencies are missing. Run: (cd web-bundler && npm install)')
    }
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
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost')
        if (url.pathname === '/') {
            const read = key => Number(url.searchParams.get(key) || 0)
            res.writeHead(200, { 'Content-Type': 'text/html' })
            res.end(html({ top: read('top'), right: read('right'), bottom: read('bottom'), left: read('left') }))
            return
        }
        const file = path.join(BUILD_DIR, url.pathname)
        if (!file.startsWith(BUILD_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
            res.writeHead(404)
            res.end('not found')
            return
        }
        const type = file.endsWith('.js') ? 'application/javascript' : undefined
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

const caseName = c =>
    [c.view === 'user' ? 'user' : null, c.viewport, c.contact, c.dark ? 'dark' : null].filter(Boolean).join('--')

// Runs in the page: everything the assertions need, as plain rectangles.
function measure({ left, right }) {
    const rect = el => {
        const r = el.getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const texts = document.querySelector('[data-user-title-texts]')
    const nameBox = document.querySelector('[data-user-title-name]')
    const roleBox = document.querySelector('[data-user-title-role]')
    const avatar = texts.previousElementSibling
    const indicator = document.querySelector('[data-dv-type-indicator]')
    const scrollPanel = document.querySelector('[data-sim-scroll-panel]')
    const header = scrollPanel.firstElementChild
    // Leaves of the name: the word texts (and chips) SocialText renders, or the plain Text.
    const words = [...nameBox.querySelectorAll('div[dir], span')].filter(
        el => el.children.length === 0 && el.textContent.trim()
    )
    const roleText = roleBox.querySelector('div[dir]') || roleBox.firstElementChild
    const visible = el => {
        const r = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
    }
    // RN-web pressables: focusable, pointer cursor. The press area around the name (it opens the
    // name editor) holds the name itself and is checked through the tap instead.
    const pressable = '[role="button"], button, [tabindex="0"]'
    const buttons = [...document.querySelectorAll(pressable)]
        .filter(visible)
        .filter(el => getComputedStyle(el).cursor === 'pointer')
        .filter(el => !el.parentElement.closest(pressable))
        .filter(el => !el.contains(nameBox) && !nameBox.contains(el))
        .map(el => {
            const r = el.getBoundingClientRect()
            const x = r.left + r.width / 2
            const y = r.top + r.height / 2
            let hit = document.elementFromPoint(x, y)
            // A column capsule that does not fit becomes a scroll box (StatusColumnBar `maxHeight`):
            // its buttons count as reachable once scrolled to.
            let scrolled = false
            if (!(hit && (el === hit || el.contains(hit))) && el.closest('.status-column-capsule')) {
                el.scrollIntoView({ block: 'nearest' })
                const s = el.getBoundingClientRect()
                hit = document.elementFromPoint(s.left + s.width / 2, s.top + s.height / 2)
                scrolled = true
            }
            return {
                scrolled,
                label:
                    el.getAttribute('aria-label') ||
                    el.getAttribute('data-testid') ||
                    el.textContent.trim().slice(0, 24) ||
                    `${Math.round(r.left)},${Math.round(r.top)}`,
                rect: rect(el),
                reachable: !!hit && (el === hit || el.contains(hit)),
                inColumn: !!el.closest('.status-column-capsule'),
            }
        })
    // Anything in the header (in place, not portaled to the column) past the content's sides.
    const contentLeft = left
    const contentRight = window.innerWidth - right
    const overflowing = [...header.querySelectorAll('*')]
        .filter(visible)
        .filter(el => {
            const r = el.getBoundingClientRect()
            return r.right > contentRight + 0.5 || r.left < contentLeft - 0.5
        })
        .map(el => el.textContent.trim().slice(0, 30) || el.tagName)
    return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        flags: window.__flags,
        content: { left: contentLeft, right: contentRight },
        pageScrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        header: rect(header),
        headerScroll: { scrollWidth: header.scrollWidth, clientWidth: header.clientWidth },
        texts: rect(texts),
        name: rect(nameBox),
        nameText: nameBox.textContent.replace(/\s+/g, ' ').trim(),
        words: words.map(el => ({ rect: rect(el), clipped: el.scrollWidth > el.clientWidth + 1 })),
        role: rect(roleBox),
        roleText: roleBox.textContent,
        roleTruncated: roleText ? roleText.scrollWidth > roleText.clientWidth + 1 : false,
        avatar: rect(avatar),
        indicator: rect(indicator),
        buttons,
        overflowing,
    }
}

const overlaps = (a, b) =>
    a.right > b.left + TOLERANCE &&
    b.right > a.left + TOLERANCE &&
    a.bottom > b.top + TOLERANCE &&
    b.bottom > a.top + TOLERANCE
const inside = (inner, outer) =>
    inner.left >= outer.left - TOLERANCE &&
    inner.right <= outer.right + TOLERANCE &&
    inner.top >= outer.top - TOLERANCE &&
    inner.bottom <= outer.bottom + TOLERANCE

const { CONTACTS } = (() => {
    // The harness entry is ES module source; read the synthetic names from it for the assertions.
    const source = fs.readFileSync(ENTRY, 'utf8')
    const names = {}
    for (const [, key, name] of source.matchAll(/^ {4}(\w+): \{\s*\n?\s*displayName: '([^']+)'/gm)) names[key] = name
    const short = source.match(/short: \{ displayName: '([^']+)'/)
    if (short) names.short = short[1]
    return { CONTACTS: names }
})()

function check(c, m) {
    const label = caseName(c)
    const fail = message => assert.fail(`${label}: ${message}\n${JSON.stringify(m.buttons)}`)
    const expectedName = CONTACTS[c.contact]
    if (!expectedName) fail(`unknown synthetic contact ${c.contact}`)

    // The whole name is there, word for word, and nothing of it is cut.
    if (m.nameText.replace(/\s/g, '') !== expectedName.replace(/\s/g, '')) fail(`name text "${m.nameText}"`)
    if (!m.words.length) fail('no name words found')
    for (const word of m.words) {
        if (word.clipped) fail('a name word is clipped')
        if (!inside(word.rect, m.texts)) fail('a name word runs out of the title block')
        if (!inside(word.rect, m.header)) fail('a name word is outside the header (cut by its overflow)')
    }
    if (!inside(m.name, m.texts)) fail('name box outside the title block')

    // The title: inside the row, never over the name; beside it only on the name's line.
    if (!inside(m.role, m.texts)) fail('role outside the title block')
    if (overlaps(m.role, m.name)) fail('role overlaps the name')
    const roleBeside = m.role.top < m.name.bottom - TOLERANCE
    if (roleBeside && m.role.left < m.name.right) fail('role beside but left of the name end')

    // Avatar and type icon: whole, on screen, clear of the name.
    if (Math.round(m.avatar.width) !== 32 || Math.round(m.avatar.height) !== 32) fail('avatar is not 32x32')
    for (const [what, r] of [
        ['avatar', m.avatar],
        ['indicator', m.indicator],
    ]) {
        if (r.width <= 0) fail(`${what} has no width`)
        if (r.left < m.content.left - TOLERANCE || r.right > m.content.right + TOLERANCE)
            fail(`${what} off the content`)
        if (overlaps(r, m.texts)) fail(`${what} overlaps the title block`)
    }

    // Buttons: whole, on screen, reachable; in place they stay out of the inset and off the name.
    for (const button of m.buttons) {
        const r = button.rect
        if (r.left < -TOLERANCE || r.right > m.viewport.width + TOLERANCE || r.top < -TOLERANCE) {
            fail(`button ${button.label} off screen`)
        }
        if (!button.reachable) fail(`button ${button.label} is covered`)
        if (!button.inColumn && (r.left < m.content.left - TOLERANCE || r.right > m.content.right + TOLERANCE)) {
            fail(`button ${button.label} in the inset`)
        }
        if (overlaps(r, m.name)) fail(`button ${button.label} overlaps the name`)
    }
    const minimumButtons = c.view === 'user' ? 1 : 4
    if (m.buttons.length < minimumButtons) fail(`only ${m.buttons.length} buttons`)

    // No horizontal overflow.
    if (m.pageScrollWidth > m.viewport.width + TOLERANCE) fail(`page scrolls sideways (${m.pageScrollWidth})`)
    if (m.headerScroll.scrollWidth > m.headerScroll.clientWidth + 1) fail('header overflows sideways')
    if (m.overflowing.length) fail(`header content past the side: ${m.overflowing.join(', ')}`)

    const lines = Math.round(m.name.height / 32)
    return { lines, roleBeside, roleTruncated: m.roleTruncated, buttons: m.buttons.length, flags: m.flags }
}

async function main() {
    if (!process.argv.includes('--skip-build')) build()
    const server = await serve()
    const port = server.address().port
    const base = `http://127.0.0.1:${port}`
    const playwright = requirePlaywright()
    const browser = await (WEBKIT ? playwright.webkit : playwright.chromium).launch()
    const summary = []
    let failures = 0
    try {
        for (const c of CASES) {
            const viewport = VIEWPORTS[c.viewport]
            const { width, height, top = 0, right = 0, bottom = 0, left = 0, sidebar = 'none' } = viewport
            const context = await browser.newContext({
                viewport: { width, height },
                deviceScaleFactor: 2,
                hasTouch: width < 1000,
                isMobile: !WEBKIT && width < 1000,
            })
            const page = await context.newPage()
            const errors = []
            page.on('pageerror', error => {
                if (!/auth\/invalid-api-key|^Event$/.test(error.message)) errors.push(error.message)
            })
            // Synthetic data only: nothing leaves the machine.
            await page.route('**/*', route =>
                route.request().url().startsWith(base) ? route.continue() : route.abort()
            )
            if (right) await page.addInitScript(() => (window.__alldoneStatusColumnTop = 168))
            const query = new URLSearchParams({
                top,
                right,
                bottom,
                left,
                sidebar,
                contact: c.contact,
                view: c.view || 'contact',
                ...(c.dark && { dark: 1 }),
            })
            await page.goto(`${base}/?${query}`)
            await page.waitForFunction(() => window.__ready === true && window.__fontsReady === true)
            await page.waitForTimeout(700)
            const name = caseName(c)
            if (process.env.SCREENSHOTS || BEFORE) {
                fs.mkdirSync(SHOTS_DIR, { recursive: true })
                await page.screenshot({
                    path: path.join(SHOTS_DIR, `${BEFORE ? 'before-' : ''}${name}.png`),
                    clip: { x: 0, y: 0, width, height: Math.min(height, 440) },
                })
            }
            if (!BEFORE) {
                try {
                    const m = await page.evaluate(measure, { left, right })
                    const result = check(c, m)
                    // Tapping the name still opens the editor (contact view only; the user view opens the profile tab).
                    if (!c.view && c.viewport !== 'desktop-1440') {
                        await page.locator('[data-user-title-name]').click()
                        await page.waitForSelector('.ql-editor', { timeout: 5000 })
                        await page.keyboard.press('Escape')
                        result.editorOpens = true
                    }
                    if (errors.length) throw new Error(`${name}: page errors: ${errors.join(' | ')}`)
                    summary.push({ name, ok: true, ...result })
                    console.log(`ok   ${name.padEnd(52)} ${JSON.stringify({ ...result, flags: undefined })}`)
                } catch (error) {
                    failures++
                    summary.push({ name, ok: false, error: error.message.split('\n')[0] })
                    console.log(`FAIL ${name}\n${error.message}`)
                }
            }
            await context.close()
        }
    } finally {
        await browser.close()
        server.close()
    }
    fs.mkdirSync(BUILD_DIR, { recursive: true })
    fs.writeFileSync(path.join(BUILD_DIR, `summary${WEBKIT ? '-webkit' : ''}.json`), JSON.stringify(summary, null, 2))
    if (failures) {
        console.log(`\n${failures} of ${CASES.length} cases failed`)
        process.exit(1)
    }
    console.log(
        `\n${BEFORE ? 'screenshots written' : `all ${CASES.length} cases passed`} (${WEBKIT ? 'WebKit' : 'Chromium'})`
    )
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
