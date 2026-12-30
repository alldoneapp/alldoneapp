/**
 * AT-3436 browser-level test — the project selector starts at the left padding of its line.
 *
 * "Das Projekt bitte linksbündig." (Karsten, 2026-12-30, on a phone-size line that read "Alldone …" with an
 * empty area on its left.) jsdom has no layout, so this measures the REAL ProjectHeader in Chromium and
 * WebKit at phone and desktop widths, with a short, a normal and a very long project name:
 * - the colour dot sits at the line's left padding, at every width;
 * - dot, name, arrow, person and actions follow each other without overlapping, inside the line;
 * - the name is truncated only when there is no room left for it, and its arrow stays visible;
 * - the actions keep their place at the right padding, whatever the name;
 * - the project picker, the person picker, the workflow button and ⋮ still work.
 *
 * "Bitte auch bei all projects": the same for the REAL AllProjectsLine as Notes, Chats and the task boards
 * mount it (Goals and Contacts pass the props of Notes), in German, English and Spanish: its avatar
 * sits at the left padding, the title is cut only without room, "by project" stands under the title on
 * mobile, and the picker, the grouping toggle and each view's actions on the right work.
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage:
 *   node browser-tests/at3436/run.js [screenshotDir] [--skip-build] [--before]
 * `--before` only takes the screenshots and prints the figures (for a build of the old code).
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const FONTS_DIR = path.join(ROOT, 'assets', 'fonts')
const args = process.argv.slice(2)
const BEFORE = args.includes('--before')
const shotArg = args.find(arg => !arg.startsWith('--'))
const SHOT_DIR = shotArg ? path.resolve(shotArg) : path.join(__dirname, '.build-shots')

// The app's index.html resets every element to `flex-basis: auto !important`; the harness must too.
const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3436 project line</title>
<style>
* { flex-basis: auto !important; }
@font-face{font-family:'Roboto-Regular';src:url(/fonts/Roboto-Regular.ttf)}
@font-face{font-family:'Roboto-Medium';src:url(/fonts/Roboto-Medium.ttf)}
@font-face{font-family:'alldone';src:url(/fonts/alldone.ttf)}
html,body,#root{margin:0;padding:0;height:100%}
</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

const PROJECTS = ['short', 'product', 'long']
// 350 is the line of the task's screenshot (iPhone Duo, side rail on the right).
const LAYOUTS = [
    { name: 'phone-304', mobile: true, lineWidth: 304, viewport: 320 },
    { name: 'phone-350', mobile: true, lineWidth: 350, viewport: 366 },
    { name: 'phone-414', mobile: true, lineWidth: 414, viewport: 430 },
    { name: 'phone-640', mobile: true, lineWidth: 640, viewport: 656 },
    { name: 'desktop-860', mobile: false, lineWidth: 860, viewport: 1100 },
]
// The line's padding (12) plus the dot's own margin (4), as on the per-project lines of All projects.
const DOT_INSET = 16
const ACTIONS_INSET = 12
const ALL_PROJECTS_VIEWS = ['notes', 'chats', 'tasks']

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
            `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${BUILD_DIR}`,
            '--env',
            `harnessSetup=${path.join(__dirname, 'setup.js')}`,
        ],
        { cwd: ROOT, stdio: 'inherit', env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=2000' } }
    )
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = req.url.split('?')[0]
        if (url === '/') {
            res.writeHead(200, { 'Content-Type': 'text/html' })
            return res.end(HTML)
        }
        const file = url.startsWith('/fonts/')
            ? path.join(FONTS_DIR, path.basename(url))
            : path.join(BUILD_DIR, path.basename(url))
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
const near = (a, b, tolerance = 1) => Math.abs(a - b) <= tolerance
const round = value => Math.round(value * 10) / 10

async function openPage(browser, host, layout, scale = 1) {
    const page = await browser.newPage({
        viewport: { width: layout.viewport, height: 640 },
        deviceScaleFactor: scale,
        hasTouch: layout.mobile,
    })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    // A UI fixture must never read or write production data.
    await page.route(/https?:\/\/(?!127\.0\.0\.1)/, route => route.abort())
    await page.goto(`http://${host}/`)
    await page.waitForFunction(() => window.__ready)
    return { page, errors }
}

async function render(page, layout, selectedIndex, mode = 'light') {
    await page.evaluate(options => window.__render(options), {
        mobile: layout.mobile,
        lineWidth: layout.lineWidth,
        selectedIndex,
        mode,
    })
    await page.waitForTimeout(300)
    return page.evaluate(() => window.__measure())
}

async function geometry(browser, engine, host) {
    for (const layout of LAYOUTS) {
        const { page, errors } = await openPage(browser, host, layout, 2)
        for (const [index, project] of PROJECTS.entries()) {
            const tag = `${engine} ${layout.name} ${project}`
            const m = await render(page, layout, index, 'light')
            const summary = `dot ${round(m.dot.left - m.line.left)}, name ${round(m.name.width)}${
                m.truncated ? ' (truncated)' : ''
            }, actions end ${round(m.line.right - m.actions.right)}`
            if (engine === 'chromium') {
                fs.mkdirSync(SHOT_DIR, { recursive: true })
                for (const mode of ['light', 'dark']) {
                    await render(page, layout, index, mode)
                    await page.screenshot({
                        path: path.join(SHOT_DIR, `${layout.name}-${project}-${mode}.png`),
                        clip: { x: 0, y: 0, width: Math.min(layout.viewport, layout.lineWidth + 16), height: 190 },
                    })
                }
            }
            if (BEFORE) {
                console.log(`${tag}: ${summary}`)
                continue
            }
            check(`${tag}: the dot sits at the left padding`, near(m.dot.left - m.line.left, DOT_INSET), summary)
            check(
                `${tag}: the actions end at the right padding`,
                near(m.line.right - m.actions.right, ACTIONS_INSET) && m.workflow.width >= 24
            )
            const order = [m.dot, m.name, m.arrow, m.user, m.userArrow, m.workflow]
            check(
                `${tag}: nothing overlaps and both arrows are fully drawn`,
                order.every((item, i) => i === 0 || item.left >= order[i - 1].right - 0.5) &&
                    near(m.arrow.width, 18) &&
                    near(m.userArrow.width, 18),
                order.map(item => `${round(item.left)}–${round(item.right)}`).join(' | ')
            )
            const free = m.actions.left - m.userArrow.right
            check(
                `${tag}: the name is cut only when no room is left`,
                !m.truncated || free <= 1.5,
                `free ${round(free)}px`
            )
            // On a 320px phone even "Alldone Product" has 104 of the 121px it needs.
            if (project === 'short' || (project === 'product' && layout.lineWidth >= 350))
                check(`${tag}: the name is shown in full`, !m.truncated)
            check(`${tag}: no horizontal overflow`, m.scrollOverflow <= 0)
        }
        check(`${engine} ${layout.name}: no page errors`, errors.length === 0, errors.join(' | '))
        await page.close()
    }
}

const popupOpen = page => page.evaluate(() => !!document.querySelector('.react-tiny-popover-container, [aria-modal]'))

async function controls(browser, engine, host) {
    for (const layout of [LAYOUTS[1], LAYOUTS[4]]) {
        const { page, errors } = await openPage(browser, host, layout)
        const tag = `${engine} ${layout.name}`
        const press = async box => {
            if (layout.mobile) await page.touchscreen.tap(box.cx, box.cy)
            else await page.mouse.click(box.cx, box.cy)
            await page.waitForTimeout(600)
        }
        const shot = name =>
            engine === 'chromium' ? page.screenshot({ path: path.join(SHOT_DIR, `${layout.name}-${name}.png`) }) : null

        for (const target of ['dot', 'name', 'arrow']) {
            const m = await render(page, layout, 2)
            await press(m[target])
            const open = await page.evaluate(() => document.body.textContent.includes('Wähle das Projekt aus'))
            check(`${tag}: a press on the ${target} opens the project picker`, open)
        }
        await shot('project-picker')
        await page.getByText('DCDS', { exact: true }).last().click()
        await page.waitForTimeout(500)
        const picked = await page.evaluate(() => window.__state().selectedIndex)
        check(`${tag}: picking a project in it switches to it`, picked === 0, `selectedProjectIndex ${picked}`)

        let m = await render(page, layout, 2)
        await press(m.user)
        const userPicker = await page.evaluate(() => document.body.textContent.includes('Wechsle Nutzer'))
        check(`${tag}: the person opens the person picker`, (await popupOpen(page)) && userPicker)
        await shot('person-picker')

        m = await render(page, layout, 2)
        await press({ cx: m.actions.right - 16, cy: m.actions.cy })
        check(`${tag}: ⋮ opens its menu`, await popupOpen(page))
        await shot('more-menu')

        m = await render(page, layout, 2)
        await press(m.workflow)
        const { navigations } = await page.evaluate(() => window.__state())
        check(
            `${tag}: the workflow button opens the workflow of the project`,
            navigations.length === 1 &&
                navigations[0].name === 'UserDetailedView' &&
                navigations[0].projectId === 'p-long',
            JSON.stringify(navigations)
        )
        check(`${tag}: no page errors while using the controls`, errors.length === 0, errors.join(' | '))
        await page.close()
    }
}

async function renderAllProjects(page, layout, view, options = {}) {
    await page.evaluate(props => window.__render(props), {
        mobile: layout.mobile,
        lineWidth: layout.lineWidth,
        view,
        ...options,
    })
    await page.waitForTimeout(300)
    return page.evaluate(() => window.__measureAllProjects())
}

async function allProjectsGeometry(browser, engine, host) {
    for (const layout of LAYOUTS) {
        const { page, errors } = await openPage(browser, host, layout, 2)
        for (const view of ALL_PROJECTS_VIEWS) {
            if (engine === 'chromium') {
                fs.mkdirSync(SHOT_DIR, { recursive: true })
                for (const mode of ['light', 'dark']) {
                    await renderAllProjects(page, layout, view, { mode })
                    await page.screenshot({
                        path: path.join(SHOT_DIR, `${layout.name}-all-${view}-${mode}.png`),
                        clip: { x: 0, y: 0, width: Math.min(layout.viewport, layout.lineWidth + 16), height: 150 },
                    })
                }
            }
            for (const language of ['de', 'en', 'es']) {
                const tag = `${engine} ${layout.name} All projects in ${view} (${language})`
                const m = await renderAllProjects(page, layout, view, { language })
                const summary = `avatar ${round(m.avatar.left - m.line.left)}, "${m.nameText}" ${round(m.name.width)}${
                    m.truncated ? ' (truncated)' : ''
                }, actions ${round(m.actions.left - m.line.left)}–${round(m.actions.right - m.line.left)}, buttons ${m.buttons
                    .map(
                        b => `${b.label.split('. ')[0]} ${round(b.left - m.line.left)}–${round(b.right - m.line.left)}`
                    )
                    .join('; ')}`
                if (BEFORE) {
                    console.log(`${tag}: ${summary}`)
                    continue
                }
                check(
                    `${tag}: the avatar sits at the left padding`,
                    near(m.avatar.left - m.line.left, ACTIONS_INSET),
                    summary
                )
                check(
                    `${tag}: the actions end at the right padding`,
                    near(m.line.right - m.actions.right, ACTIONS_INSET)
                )
                const order = [m.avatar, m.name, m.arrow, ...(layout.mobile ? [] : [m.toggle]), m.actions]
                check(
                    `${tag}: nothing overlaps and the arrow is fully drawn`,
                    order.every((item, i) => i === 0 || item.left >= order[i - 1].right - 0.5) &&
                        near(m.arrow.width, 18) &&
                        m.toggle.right <= m.actions.left + 0.5
                )
                if (layout.mobile)
                    check(`${tag}: the grouping stands under the title`, near(m.toggle.left, m.name.left))
                const free = m.actions.left - m.arrow.right
                check(`${tag}: the title is cut only when no room is left`, !m.truncated || free <= 9)
                // Beside the figures of the task boards a phone may cut it (AT-3136).
                if (view !== 'tasks') check(`${tag}: the title is shown in full`, !m.truncated, `free ${round(free)}px`)
                check(`${tag}: no horizontal overflow`, m.scrollOverflow <= 0)
            }
        }
        check(`${engine} ${layout.name} All projects: no page errors`, errors.length === 0, errors.join(' | '))
        await page.close()
    }
}

async function allProjectsControls(browser, engine, host) {
    for (const layout of [LAYOUTS[1], LAYOUTS[4]]) {
        const { page, errors } = await openPage(browser, host, layout)
        const press = async box => {
            if (layout.mobile) await page.touchscreen.tap(box.cx, box.cy)
            else await page.mouse.click(box.cx, box.cy)
            await page.waitForTimeout(600)
        }
        const state = () => page.evaluate(() => window.__state())
        for (const view of ALL_PROJECTS_VIEWS) {
            const tag = `${engine} ${layout.name} All projects in ${view}`
            for (const target of ['name', 'arrow']) {
                const m = await renderAllProjects(page, layout, view)
                await press(m[target])
                const open = await page.evaluate(() => document.body.textContent.includes('Wähle das Projekt aus'))
                check(`${tag}: a press on the ${target} opens the project picker`, open)
            }
            if (engine === 'chromium')
                await page.screenshot({ path: path.join(SHOT_DIR, `${layout.name}-all-${view}-picker.png`) })
            await page.getByText('DCDS', { exact: true }).last().click()
            await page.waitForTimeout(500)
            check(`${tag}: picking a project in it switches to it`, (await state()).selectedIndex === 0)

            let m = await renderAllProjects(page, layout, view)
            await press(m.toggle)
            check(`${tag}: the grouping toggle switches to "by time"`, (await state()).byTime)

            if (view === 'chats') {
                for (const [label, call] of [
                    ['Alle E-Mails archivieren', 'archiveAndMarkReadLinkedEmails'],
                    ['Alle als gelesen markieren', 'markMessagesAsRead'],
                ]) {
                    m = await renderAllProjects(page, layout, view)
                    await press(m.buttons.find(button => button.label === label))
                    const { backendCalls } = await state()
                    check(
                        `${tag}: "${label}" does its work and nothing else`,
                        backendCalls.length > 0 && backendCalls.every(({ name }) => name === call),
                        backendCalls.map(({ name }) => name).join(', ')
                    )
                }
            }
            if (view === 'tasks') {
                m = await renderAllProjects(page, layout, view)
                await press({ cx: m.actions.right - 16, cy: m.actions.cy })
                check(`${tag}: ⋮ opens its menu`, await popupOpen(page))
            }
        }
        check(
            `${engine} ${layout.name} All projects: no page errors while using the controls`,
            errors.length === 0,
            errors.join(' | ')
        )
        await page.close()
    }
}

async function main() {
    if (!args.includes('--skip-build')) build()
    const server = await serve()
    const host = `127.0.0.1:${server.address().port}`
    const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
    try {
        for (const engine of BEFORE ? ['chromium'] : ['chromium', 'webkit']) {
            const browser = await playwright[engine].launch(engine === 'chromium' ? { args: ['--no-sandbox'] } : {})
            await geometry(browser, engine, host)
            if (!BEFORE) await controls(browser, engine, host)
            await allProjectsGeometry(browser, engine, host)
            if (!BEFORE) await allProjectsControls(browser, engine, host)
            await browser.close()
        }
    } finally {
        server.close()
    }
    if (BEFORE) return
    const failed = results.filter(result => !result.ok)
    console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
    process.exit(failed.length ? 1 : 0)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
