/**
 * AT-3281 browser-level check — "Anna on top" is the only navigation.
 *
 * Builds the REAL logged-in sidebar and the REAL Settings → Customizations screen with the app's own
 * webpack pipeline and checks in Chromium, for every stored value an account can have:
 * - a missing, invalid, retired ('simple', 'advanced') or current ('sectionsTop') value all give the
 *   "Anna on top" sidebar (Anna button on top, no lower Settings item);
 * - the anonymous viewer of a shared link keeps the simple sidebar (no Anna button);
 * - Settings shows no "Sidebar navigation" row any more (de and en).
 * Every request that is not to the harness's own server is aborted, so nothing can reach Firebase.
 * Screenshots go to the given directory (default `.build/`).
 *
 * Requirements (not part of CI's Jest jobs): see browser-tests/README.md.
 * Usage:
 *   node browser-tests/at3281/run.js [screenshotDir]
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

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>AT-3281 Anna on top only</title>
<style>
* { flex-basis: auto !important; }
@font-face{font-family:'Roboto-Regular';src:url(/fonts/Roboto-Regular.ttf)}
@font-face{font-family:'Roboto-Medium';src:url(/fonts/Roboto-Medium.ttf)}
@font-face{font-family:'Roboto-Bold';src:url(/fonts/Roboto-Bold.ttf)}
@font-face{font-family:'alldone';src:url(/fonts/alldone.ttf)}
html,body,#root{margin:0;padding:0;box-sizing:border-box}
</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

const CASES = [
    { name: 'never-picked', stored: undefined, anna: true },
    { name: 'stored-advanced', stored: 'advanced', anna: true },
    { name: 'stored-simple', stored: 'simple', anna: true },
    { name: 'stored-sectionsTop', stored: 'sectionsTop', anna: true },
    { name: 'stored-invalid', stored: 'bogus', anna: true },
    { name: 'shared-link-anonymous', stored: undefined, anonymous: true, anna: false, withSettings: false },
]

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
    const { chromium } = require('playwright')
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const page = await browser.newPage({ viewport: { width: 1300, height: 800 }, deviceScaleFactor: 1 })
    let blocked = 0
    await page.route('**/*', route => {
        if (route.request().url().startsWith(origin)) return route.continue()
        blocked++
        return route.abort()
    })
    page.on('pageerror', error => console.log('PAGE ERROR:', error.message))
    await page.goto(`${origin}/`)
    await page.waitForFunction('window.__ready === true')
    fs.mkdirSync(SHOT_DIR, { recursive: true })

    for (const testCase of CASES) {
        for (const language of ['de', 'en']) {
            const m = await page.evaluate(
                ({ stored, anonymous, withSettings, language }) =>
                    window.__render({ stored, anonymous, withSettings: withSettings !== false, language }),
                { ...testCase, language }
            )
            const label = `${testCase.name} (${language}, stored ${JSON.stringify(m.storedMode)})`
            check(`${label}: Anna button ${testCase.anna ? 'shown' : 'not shown'}`, m.annaButton === testCase.anna)
            // "Anna on top" ends a project's sections with its settings; the simple sidebar has no such row.
            const projectSettings = /Projekteinstellungen|Project Settings/i.test(m.sidebarText)
            check(
                `${label}: project settings row ${testCase.anna ? 'shown' : 'not shown'}`,
                projectSettings === testCase.anna
            )
            if (testCase.withSettings !== false) {
                const forbidden = [
                    'Navigation in der Seitenleiste',
                    'Sidebar navigation',
                    'Einfache Navigation',
                    'Erweiterte Navigation',
                    'Simple navigation',
                    'Advanced navigation',
                ]
                const found = forbidden.filter(word => m.settingsText.includes(word))
                check(
                    `${label}: Settings has no navigation row`,
                    m.settingsText.length > 200 && found.length === 0,
                    found.join(', ')
                )
            }
            if (language === 'de') {
                // The sidebar and the top of Settings, where the navigation row used to be.
                await page.screenshot({
                    path: path.join(SHOT_DIR, `${testCase.name}.png`),
                    clip: { x: 0, y: 0, width: testCase.withSettings === false ? 263 : 1300, height: 640 },
                })
            }
        }
    }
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
