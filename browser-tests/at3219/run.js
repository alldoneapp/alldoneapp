/**
 * AT-3219 browser-level test — the sections of the "Anna on top" card inline with a "More" menu.
 *
 * jsdom has no layout, so the jest suites pin the fitting rule with made-up widths. This measures the
 * real thing in Chromium with the app's fonts and the app's `flex-basis: auto !important` reset:
 * - at every width the inline options are the leading ones in order, each fully visible, and as many
 *   as fit (the next one would not, with the room More needs), More only when something overflows;
 * - the group never reaches the Open / Done toggle, whose size stays the same;
 * - the selection is marked inline, or on More (its icon and name) when it is in the menu;
 * - the group follows its row and its labels without a window resize (host width, language);
 * - keyboard: Tab reaches each option and More, Enter / Space pick, the menu takes the focus,
 *   Up / Down move in it, Escape closes it and gives the focus back to More, digit shortcuts work;
 * - on a phone the menu is the bottom sheet.
 * Screenshots go to the given directory (default `.build/`), named after the cases.
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage:
 *   node browser-tests/at3219/run.js [screenshotDir]
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const FONTS_DIR = path.join(ROOT, 'assets', 'fonts')
const SHOT_DIR = process.argv[2] ? path.resolve(process.argv[2]) : BUILD_DIR

// The app's index.html resets every element to `flex-basis: auto !important`; the harness must too,
// or a layout that only works without it would pass here.
const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>AT-3219 inline sections</title>
<style>
* { flex-basis: auto !important; }
@font-face{font-family:'Roboto-Regular';src:url(/fonts/Roboto-Regular.ttf)}
@font-face{font-family:'Roboto-Medium';src:url(/fonts/Roboto-Medium.ttf)}
@font-face{font-family:'alldone';src:url(/fonts/alldone.ttf)}
html,body,#root{margin:0;padding:0;box-sizing:border-box}
</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

const SECTIONS = [
    'ROOT_TASKS',
    'ROOT_GOALS',
    'ROOT_NOTES',
    'ROOT_CONTACTS',
    'ROOT_CHATS',
    'ROOT_ARTIFACTS',
    'ROOT_WIKI',
]

const LAYOUTS = [
    { name: 'desktop-wide', viewportWidth: 1440, containerWidth: 1100, mobile: false },
    { name: 'desktop-medium', viewportWidth: 1280, containerWidth: 720, mobile: false },
    { name: 'desktop-narrow', viewportWidth: 1024, containerWidth: 560, mobile: false },
    { name: 'phone-390', viewportWidth: 390, containerWidth: 358, mobile: true },
    { name: 'phone-320', viewportWidth: 320, containerWidth: 272, mobile: true },
    { name: 'very-narrow-200', viewportWidth: 320, containerWidth: 200, mobile: true },
]
const LANGUAGES = ['de', 'en', 'es']
const MODES = ['dark', 'light']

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
    fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = req.url === '/' ? '/index.html' : req.url.split('?')[0]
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
        const type = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.ttf') ? 'font/ttf' : 'text/html'
        res.writeHead(200, { 'Content-Type': type })
        res.end(fs.readFileSync(file))
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

const results = []
const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok })
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

const optionValue = item => item.testID.replace('section-option-', '')

/**
 * Everything a layout must satisfy, from the DOM alone: the measuring copies give each option's width,
 * so "as many as fit" is checked against the real widths, not against the code's own arithmetic.
 */
function checkLayout(tag, m, { mobile, toggleWidth }) {
    const options = m.items.filter(item => item.testID.startsWith('section-option-'))
    const more = m.items.find(item => item.testID === 'section-more')
    const values = options.map(optionValue)
    const width = id => (m.measures.find(entry => entry.testID === id) || {}).width
    const optionWidths = SECTIONS.map(value => width(`section-measure-${value}`))
    const available = m.group.width
    const selectedIndex = SECTIONS.indexOf(m.selected)

    check(
        `${tag}: inline options are the leading ones, in order`,
        values.join() === SECTIONS.slice(0, values.length).join(),
        values.join(' ')
    )
    check(
        `${tag}: More exactly when something overflows`,
        !!more === values.length < SECTIONS.length,
        more ? `More "${more.text}"` : 'no More'
    )

    const inside = m.items.every(item => item.box.left >= m.group.left - 0.5 && item.box.right <= m.group.right + 0.5)
    const noOverlap = m.items.every((item, i) => i === 0 || item.box.left >= m.items[i - 1].box.right - 0.5)
    check(`${tag}: every control inside the row, none overlapping`, inside && noOverlap)

    const cut = m.items.filter(item => item.truncated)
    check(`${tag}: no label cut off`, cut.length === 0, cut.map(item => item.text).join(', '))

    // Maximal: with one more option inline (and More sized for the then selection), it would not fit.
    if (more) {
        const k = values.length
        const used = optionWidths.slice(0, k + 1).reduce((a, b) => a + b, 0)
        const isLast = k + 1 === SECTIONS.length
        const moreNeeded = isLast
            ? 0
            : selectedIndex > k
              ? width('section-measure-more-active')
              : width('section-measure-more')
        check(
            `${tag}: no further option would fit`,
            used + moreNeeded > available + 0.5,
            `next needs ${(used + moreNeeded).toFixed(1)} of ${available.toFixed(1)}px`
        )
    }

    // Selection marked where it is.
    const selectedInline = options.find(item => optionValue(item) === m.selected)
    const marked = m.items.filter(item => item.current === 'page')
    if (selectedInline) {
        check(`${tag}: selection marked inline`, marked.length === 1 && marked[0] === selectedInline)
    } else {
        check(
            `${tag}: selection in the menu marked on More with its name`,
            more &&
                marked.length === 1 &&
                marked[0] === more &&
                more.text &&
                more.text !== 'Mehr' &&
                more.text !== 'More' &&
                more.text !== 'Más',
            more ? `More shows "${more.text}"` : 'no More'
        )
    }

    if (!mobile) {
        check(
            `${tag}: the group stays left of the toggle`,
            m.group.right <= m.toggle.left + 0.5,
            `${m.group.right.toFixed(1)} <= ${m.toggle.left.toFixed(1)}`
        )
        check(
            `${tag}: the toggle keeps its size`,
            Math.abs(m.toggle.width - toggleWidth) < 0.5,
            `${m.toggle.width.toFixed(1)}px`
        )
    } else {
        check(
            `${tag}: the group has its own full-width row above the toggle`,
            m.group.bottom <= m.toggle.top + 0.5 && m.group.width > m.card.width - 40
        )
    }
    return { values, more }
}

async function main() {
    build()
    const server = await serve()
    const { chromium } = require('playwright')
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
    page.on('pageerror', error => console.log('PAGE ERROR:', error.message))
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.waitForFunction('window.__ready === true')
    fs.mkdirSync(SHOT_DIR, { recursive: true })

    // The frame, and an open popover with it (it may reach past the frame).
    const shot = async name => {
        const size = await page.evaluate(() => {
            const boxes = [
                document.getElementById('frame'),
                ...document.querySelectorAll('.react-tiny-popover-container'),
            ]
                .map(node => node.getBoundingClientRect())
                .filter(r => r.width > 0 && r.height > 0)
            return {
                width: Math.max(...boxes.map(r => r.right)) + 16,
                height: Math.max(...boxes.map(r => r.bottom)) + 16,
            }
        })
        await page.screenshot({
            path: path.join(SHOT_DIR, `${name}.png`),
            clip: { x: 0, y: 0, width: Math.min(size.width, page.viewportSize().width), height: size.height },
        })
    }
    const render = async (options, viewportWidth) => {
        await page.setViewportSize({ width: Math.max(viewportWidth, 200), height: 900 })
        return page.evaluate(o => window.__render(o), options)
    }

    // The toggle's own width, as a reference: the group must never squeeze it.
    const reference = await render({ language: 'de', mode: 'dark', viewportWidth: 1440, containerWidth: 1100 }, 1440)
    const toggleWidths = { de: reference.toggle.width }
    for (const language of ['en', 'es']) {
        const m = await render({ language, mode: 'dark', viewportWidth: 1440, containerWidth: 1100 }, 1440)
        toggleWidths[language] = m.toggle.width
    }

    // 1. Every layout, language, mode, with the selection first inline and then in the menu.
    for (const mode of MODES) {
        for (const layout of LAYOUTS) {
            for (const language of LANGUAGES) {
                for (const section of ['ROOT_TASKS', 'ROOT_WIKI']) {
                    const m = await render({ ...layout, language, mode, section }, layout.viewportWidth)
                    checkLayout(`${layout.name} ${mode} ${language} ${section}`, m, {
                        mobile: layout.mobile,
                        toggleWidth: toggleWidths[language],
                    })
                    if (language === 'de' && (mode === 'dark' || layout.name === 'desktop-medium')) {
                        await shot(`${mode}-${layout.name}-${section === 'ROOT_WIKI' ? 'wiki' : 'tasks'}`)
                    }
                }
            }
        }
    }

    // 2. The group follows its row (no window resize) and its labels (language) on the same mount.
    let m = await render({ language: 'de', mode: 'dark', viewportWidth: 1440, containerWidth: 1100 }, 1440)
    const wideCount = m.items.length
    m = await page.evaluate(() => window.__resize(560))
    const narrowCount = m.items.filter(item => item.testID.startsWith('section-option-')).length
    checkLayout('resize 1100→560 de', m, { mobile: false, toggleWidth: toggleWidths.de })
    check(
        'resize 1100→560: fewer options inline, More appears',
        narrowCount < 7 && m.items.some(i => i.testID === 'section-more'),
        `${wideCount} → ${narrowCount} + More`
    )
    m = await page.evaluate(() => window.__resize(1100))
    check(
        'resize 560→1100: all options back, no More',
        m.items.length === 7 && !m.items.some(i => i.testID === 'section-more')
    )

    // English fits exactly: then German labels, same mount and width, must overflow into More.
    m = await render({ language: 'en', mode: 'dark', viewportWidth: 1440, containerWidth: 1100 }, 1440)
    const enOptions = m.measures
        .filter(e => SECTIONS.some(s => e.testID === `section-measure-${s}`))
        .reduce((a, e) => a + e.width, 0)
    const fitEn = Math.ceil(1100 - (m.group.width - enOptions)) + 2
    m = await page.evaluate(w => window.__resize(w), fitEn)
    check(`language: all English options fit at ${fitEn}px`, m.items.length === 7)
    m = await page.evaluate(() => window.__language('de'))
    checkLayout(`language en→de at ${fitEn}px`, m, { mobile: false, toggleWidth: toggleWidths.de })
    check(
        'language en→de: German overflows into Mehr on the same mount',
        m.items.some(i => i.testID === 'section-more' && i.text === 'Mehr')
    )

    // 3. Keyboard on desktop-medium, German, dark.
    await render({ language: 'de', mode: 'dark', viewportWidth: 1280, containerWidth: 720 }, 1280)
    const activeId = () =>
        page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid'))
    const activeLabel = () =>
        page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label'))
    const tabTo = async testID => {
        await page.evaluate(() => document.activeElement && document.activeElement.blur())
        for (let i = 0; i < 20; i++) {
            await page.keyboard.press('Tab')
            if ((await activeId()) === testID) return true
        }
        return false
    }
    check('keyboard: Tab reaches the inline option Ziele', await tabTo('section-option-ROOT_GOALS'))
    await page.keyboard.press('Enter')
    await page.waitForTimeout(100)
    check('keyboard: Enter on Ziele selects it', (await page.evaluate(() => window.__selected())) === 'ROOT_GOALS')
    check('keyboard: Tab reaches the inline option Aufgaben', await tabTo('section-option-ROOT_TASKS'))
    await page.keyboard.press(' ')
    await page.waitForTimeout(100)
    check('keyboard: Space on Aufgaben selects it', (await page.evaluate(() => window.__selected())) === 'ROOT_TASKS')

    check('keyboard: Tab reaches Mehr', await tabTo('section-more'))
    await shot('dark-keyboard-focus-more')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(250)
    const expanded = await page.evaluate(() =>
        document.querySelector('[data-testid="section-more"]').getAttribute('aria-expanded')
    )
    const firstFocused = await activeLabel()
    m = await page.evaluate(() => window.__measure())
    const firstOverflow = SECTIONS[m.items.length - 1]
    check('keyboard: Enter opens the menu (aria-expanded)', expanded === 'true')
    check(
        'keyboard: the menu takes the focus on its first row',
        !!firstFocused,
        `focus on "${firstFocused}" (first overflow ${firstOverflow})`
    )
    await shot('dark-menu-open-keyboard')
    await page.keyboard.press('ArrowDown')
    const secondFocused = await activeLabel()
    check(
        'keyboard: ArrowDown moves to the next row',
        secondFocused && secondFocused !== firstFocused,
        `"${firstFocused}" → "${secondFocused}"`
    )
    await page.keyboard.press('Enter')
    await page.waitForTimeout(250)
    const picked = await page.evaluate(() => window.__selected())
    m = await page.evaluate(() => window.__measure())
    const moreAfter = m.items.find(i => i.testID === 'section-more')
    check(
        'keyboard: Enter in the menu picks that section',
        picked !== 'ROOT_TASKS' && SECTIONS.indexOf(picked) >= m.items.length - 1,
        picked
    )
    check(
        'keyboard: More now shows the picked section and is marked',
        moreAfter && moreAfter.current === 'page' && moreAfter.text === secondFocused,
        moreAfter && `"${moreAfter.text}"`
    )
    check('keyboard: the focus is back on More after a pick', (await activeId()) === 'section-more')
    checkLayout('after the pick', m, { mobile: false, toggleWidth: toggleWidths.de })
    await shot('dark-active-in-more-after-pick')

    await page.keyboard.press('Enter')
    await page.waitForTimeout(250)
    check('keyboard: reopening focuses the selected row', (await activeLabel()) === moreAfter.text, await activeLabel())
    await page.keyboard.press('Escape')
    await page.waitForTimeout(250)
    const closed = await page.evaluate(() =>
        document.querySelector('[data-testid="section-more"]').getAttribute('aria-expanded')
    )
    check('keyboard: Escape closes the menu', closed === 'false')
    check('keyboard: and gives the focus back to More', (await activeId()) === 'section-more')

    // Digit shortcuts of the picker keep their numbers in the menu: 7 is Wiki.
    await page.keyboard.press('Enter')
    await page.waitForTimeout(250)
    await page.keyboard.press('7')
    await page.waitForTimeout(250)
    check(
        'keyboard: shortcut 7 in the menu picks Wiki',
        (await page.evaluate(() => window.__selected())) === 'ROOT_WIKI'
    )

    // 4. Phone: the menu is the bottom sheet.
    await render({ language: 'de', mode: 'dark', viewportWidth: 390, containerWidth: 358 }, 390)
    await page.setViewportSize({ width: 390, height: 760 })
    await page.click('[data-testid="section-more"]')
    await page.waitForTimeout(600)
    const sheetRows = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[aria-label]'))
            .filter(n => n.getBoundingClientRect().top > 300 && n.getAttribute('role') === 'button')
            .map(n => n.getAttribute('aria-label'))
    )
    check('phone: More opens the overflow sections in the bottom sheet', sheetRows.length > 0, sheetRows.join(', '))
    await page.screenshot({ path: path.join(SHOT_DIR, 'dark-phone-390-sheet.png') })

    await browser.close()
    server.close()
    const failed = results.filter(result => !result.ok)
    console.log(`\n${results.length - failed.length}/${results.length} passed`)
    if (failed.length) console.log('FAILED:\n' + failed.map(f => '  ' + f.name).join('\n'))
    process.exit(failed.length ? 1 : 0)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
