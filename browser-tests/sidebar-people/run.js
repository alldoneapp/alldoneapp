/**
 * Browser-level check for the people variant of the "Anna on top" sidebar.
 *
 * Builds the REAL logged-in sidebar and the REAL Settings → Customizations screen and checks in Chromium:
 * - the selected project lists its members and assistants, no sections, contacts or workstreams;
 * - the person is marked on tasks only, and nobody is on the wiki or the project settings;
 * - a press on a member or an assistant on the wiki opens their tasks;
 * - All projects lists only the settings; the default sidebar keeps its sections;
 * - Settings shows the "Sidebar shows" row with the stored pick (en, de, es).
 * Every request that is not to the harness's own server is aborted, so nothing can reach Firebase.
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage:
 *   [PLAYWRIGHT_HOME=dir] node browser-tests/sidebar-people/run.js [screenshotDir] [--no-build]
 */
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const ENTRY = path.join(__dirname, 'harness.entry.js')
const FONTS_DIR = path.join(ROOT, 'assets', 'fonts')
const SHOT_ARG = process.argv.slice(2).find(arg => !arg.startsWith('--'))
const SHOT_DIR = SHOT_ARG ? path.resolve(SHOT_ARG) : BUILD_DIR

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>Sidebar people variant</title>
<style>
* { flex-basis: auto !important; }
@font-face{font-family:'Roboto-Regular';src:url(/fonts/Roboto-Regular.ttf)}
@font-face{font-family:'Roboto-Medium';src:url(/fonts/Roboto-Medium.ttf)}
@font-face{font-family:'Roboto-Bold';src:url(/fonts/Roboto-Bold.ttf)}
@font-face{font-family:'alldone';src:url(/fonts/alldone.ttf)}
html,body,#root{margin:0;padding:0;box-sizing:border-box}
</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

const SECTIONS = ['Aufgaben', 'Ziele', 'Notizen', 'Kontakte', 'Chats', 'Artefakte', 'Wiki']
const PEOPLE = ['user-1', 'user-2', 'user-3', 'anna', 'cto']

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
        { cwd: ROOT, stdio: 'inherit', env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=3000' } }
    )
    fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = req.url === '/' ? '/index.html' : req.url.split('?')[0]
        const file = url.startsWith('/fonts/')
            ? path.join(FONTS_DIR, path.basename(url))
            : path.join(BUILD_DIR, path.normalize(url))
        if ((!file.startsWith(BUILD_DIR) && !file.startsWith(FONTS_DIR)) || !fs.existsSync(file)) {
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

async function main() {
    if (!process.argv.includes('--no-build')) build()
    const server = await serve()
    const origin = `http://127.0.0.1:${server.address().port}`
    const { chromium } = require(
        process.env.PLAYWRIGHT_HOME
            ? path.join(process.env.PLAYWRIGHT_HOME, 'node_modules', 'playwright')
            : 'playwright'
    )
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const page = await browser.newPage({ viewport: { width: 1300, height: 800 }, deviceScaleFactor: 1 })
    page.setDefaultTimeout(5000)
    let blocked = 0
    await page.route('**/*', route => {
        if (route.request().url().startsWith(origin)) return route.continue()
        blocked++
        return route.abort()
    })
    page.on('pageerror', error => console.log('PAGE ERROR:', error.message))
    await page.goto(`${origin}/`)
    await page.waitForFunction('window.__ready === true', null, { timeout: 30000 })
    fs.mkdirSync(SHOT_DIR, { recursive: true })

    const render = options => page.evaluate(o => window.__render(o), options)
    const shot = (name, width = 263) =>
        page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), clip: { x: 0, y: 0, width, height: 560 } })
    const ids = m => m.people.map(person => person.id)
    const marked = m => {
        const counts = {}
        m.people.forEach(({ background }) => (counts[background] = (counts[background] || 0) + 1))
        return m.people.filter(({ background }) => counts[background] === 1).map(({ id }) => id)
    }
    const sectionsIn = m => SECTIONS.filter(name => m.sidebarText.split('\n').includes(name))

    // The project data loader answers once, with no assistants, as there is no Firestore to ask. Let that
    // happen before the checks: later renders keep the harness's own list.
    await render({ stored: 'people' })

    for (const mode of ['light', 'dark']) {
        const m = await render({ stored: 'people', mode })
        check(`${mode}: lists the members and assistants only`, ids(m).join() === PEOPLE.join(), ids(m).join())
        check(`${mode}: lists no sections`, sectionsIn(m).length === 0, sectionsIn(m).join())
        check(`${mode}: ends with the project settings`, m.sidebarText.includes('Projekteinstellungen'))
        check(`${mode}: marks the person whose tasks are open`, marked(m).join() === 'user-1', marked(m).join())
        await shot(`people-${mode}`)
    }

    const sections = await render({ stored: null })
    check('default: keeps every section and no people', sectionsIn(sections).length === 7 && !ids(sections).length)
    await shot('sections-light')

    for (const [tab, route] of [
        ['ROOT_WIKI', 'ROOT_WIKI'],
        ['ROOT_TASKS', 'ProjectDetailedView'],
    ]) {
        const m = await render({ stored: 'people', tab, route })
        check(`${route}: marks nobody`, ids(m).length === 5 && marked(m).length === 0, marked(m).join())
        if (route === 'ProjectDetailedView') await shot('people-project-settings')
    }

    for (const id of ['user-2', 'cto']) {
        await render({ stored: 'people', tab: 'ROOT_WIKI' })
        await page.locator(`[id="sidebar-user@${id}"]`).click()
        await page.mouse.move(900, 700)
        await page.waitForTimeout(150)
        const m = await page.evaluate(() => window.__measure())
        check(`a press on ${id} opens their tasks`, m.currentUserId === id && m.tab === 'ROOT_TASKS', m.tab)
        check(`a press on ${id} marks the row`, marked(m).join() === id, marked(m).join())
    }
    await shot('people-assistant-picked')

    const cut = await render({ stored: 'people', maxPeople: 2 })
    check('"Max users in sidebar" cuts the list off', ids(cut).length === 2)
    check('the project settings stay in reach then', cut.sidebarText.includes('Projekteinstellungen'))

    const all = await render({ stored: 'people', allProjects: true })
    check('All projects: only the settings', !ids(all).length && !sectionsIn(all).length)
    check('All projects: has the settings', all.sidebarText.split('\n').includes('Einstellungen'), all.sidebarText)
    await shot('people-all-projects')

    const collapsed = await render({ stored: 'people', expanded: false })
    check('collapsed: keeps the rows', ids(collapsed).join() === PEOPLE.join())
    await shot('people-collapsed', 56)

    for (const [language, row, people, areas] of [
        ['de', 'Seitenleiste zeigt', 'Team & Assistenten', 'Bereiche'],
        ['en', 'Sidebar shows', 'Team & assistants', 'Sections'],
        ['es', 'La barra lateral muestra', 'Equipo y asistentes', 'Secciones'],
    ]) {
        for (const [stored, label] of [
            ['people', people],
            [null, areas],
        ]) {
            const m = await render({ stored, language, withSettings: true })
            const lines = m.settingsText.split('\n').filter(line => line.trim())
            // The icon fonts' glyphs are lines of their own.
            const shown = lines.slice(lines.indexOf(row) + 1).find(line => /[a-z]/i.test(line))
            check(`Settings (${language}, ${stored}): shows "${label}"`, lines.includes(row) && shown === label, shown)
        }
    }
    await render({ stored: 'people', withSettings: true })
    await shot('settings', 1300)
    console.log(`(aborted ${blocked} requests to anything but the harness server)`)

    await browser.close()
    server.close()
    const failed = results.filter(result => !result.ok)
    console.log(`\n${results.length - failed.length}/${results.length} passed`)
    process.exit(failed.length ? 1 : 0)
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
