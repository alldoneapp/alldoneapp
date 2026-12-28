/**
 * AT-3384: Reload on the green update card of the iOS shell must not end on the crash page while
 * the app switches to the new version. See harness.entry.js for what is real.
 *
 *   nvm use 22 && (cd web-bundler && npm install)
 *   NODE_PATH=<dir with playwright>/node_modules node browser-tests/at3384/run.js [--webkit] [--skip-build] [--before]
 *
 * `--before` records what a build without the fix shows and asserts nothing.
 * Screenshots go to SCREENSHOTS, or .build-screens/ (gitignored).
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const playwright = require('playwright')

const root = path.resolve(__dirname, '../..')
const output = path.join(__dirname, '.build')
const engine = process.argv.includes('--webkit') ? 'webkit' : 'chromium'
const before = process.argv.includes('--before')
const screens = process.env.SCREENSHOTS || path.join(__dirname, '.build-screens')

const CRASH = 'Ups, looks like there was an error'
const PREPARING = 'Update wird vorbereitet'
// The card's button in German (`Reload`).
const RELOAD = 'Wiederholen'
// utils/InitialLoad/startupTaskReadiness.js: the startup listeners follow the first tasks after this.
const TASK_DATA_SETTLE_GRACE_MS = 2500

const html = `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>
  html, body, #root { margin: 0; height: 100%; }
  body { font-family: system-ui, sans-serif; }
  #root { display: flex; flex-direction: column; }
  * { flex-basis: auto !important; }
  .board { padding: 60px 20px; color: #091e42; }
  .board p { padding: 14px 12px; margin: 8px 0; border: 1px solid #dfe3ea; border-radius: 6px; }
</style><div id="root"></div><script src="/harness.js"></script>`

const build = () =>
    execFileSync(
        path.join(root, 'web-bundler/node_modules/.bin/webpack'),
        [
            '--config',
            path.join(root, 'browser-tests/webpack.harness.js'),
            '--mode',
            'development',
            '--env',
            `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${output}`,
        ],
        { cwd: path.join(root, 'web-bundler'), stdio: 'inherit' }
    )

const serve = () => {
    const server = http.createServer((req, res) => {
        const { pathname } = new URL(req.url, 'http://localhost')
        if (pathname === '/') {
            res.setHeader('Content-Type', 'text/html')
            return res.end(html)
        }
        const local = pathname.startsWith('/images/') ? path.join(root, 'web') : output
        const file = path.join(local, pathname)
        if (!file.startsWith(local + path.sep) || !fs.existsSync(file)) {
            res.writeHead(404)
            return res.end()
        }
        if (file.endsWith('.js')) res.setHeader('Content-Type', 'application/javascript')
        res.end(fs.readFileSync(file))
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

async function main() {
    if (!process.argv.includes('--skip-build')) build()
    fs.mkdirSync(screens, { recursive: true })
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}`
    const browser = await playwright[engine].launch()

    const open = async query => {
        const context = await browser.newContext({
            viewport: { width: 390, height: 844 },
            deviceScaleFactor: 2,
            hasTouch: true,
            locale: 'de-DE',
        })
        // Nothing may leave this machine: no Firebase project, no other service.
        await context.route('**/*', route =>
            route.request().url().startsWith(base) ? route.continue() : route.abort()
        )
        // Whether the crash page was EVER on screen, across the switch to the new version.
        await context.addInitScript(crash => {
            new MutationObserver(() => {
                if (document.body?.innerText.includes(crash)) sessionStorage.setItem('crashShown', '1')
            }).observe(document, { childList: true, subtree: true })
        }, CRASH)
        const page = await context.newPage()
        await page.goto(`${base}/${query}`)
        await page.getByText(RELOAD, { exact: true }).waitFor()
        return page
    }
    const shot = (page, name) => page.screenshot({ path: path.join(screens, `${engine}-${name}.png`) })
    const crashShown = page => page.evaluate(() => sessionStorage.getItem('crashShown') === '1')
    const journal = page =>
        page.evaluate(() =>
            JSON.parse(localStorage.getItem('alldone.newDayDiagnostics.v1') || '[]').filter(
                entry => entry.stage !== 'reload'
            )
        )
    const tapReload = page => page.getByText(RELOAD, { exact: true }).tap()
    const results = []
    const check = async (name, run) => {
        try {
            await run()
            results.push([name, true])
            console.log(`PASS ${name}`)
        } catch (error) {
            results.push([name, false])
            console.log(`FAIL ${name}\n${error.message}`)
        }
    }

    // The report: Reload about five seconds after a cold start, while startup listeners still mount.
    await check('startup listeners that mount during the switch', async () => {
        const page = await open('?busy=2500')
        await page.evaluate(() => window.publishTasks())
        await page.waitForTimeout(TASK_DATA_SETTLE_GRACE_MS - 700)
        await shot(page, '1-card')
        await tapReload(page)
        await page.waitForTimeout(1500)
        await shot(page, '2-during-switch')
        const during = await page.evaluate(() => document.body.innerText)
        await page.getByTestId('new-version').waitFor()
        await shot(page, '3-after-switch')
        console.log(`  crash page shown: ${await crashShown(page)}`)
        if (before) return
        assert.ok(during.includes(PREPARING), `not the update notice: ${during}`)
        assert.equal(await crashShown(page), false)
        const entries = await journal(page)
        assert.deepEqual(
            entries.map(entry => [entry.stage, entry.errorCode]),
            [['shell-update-teardown', 'failed-precondition']]
        )
    })

    await check('quiet app: the switch itself is unchanged', async () => {
        const page = await open('?busy=0')
        await tapReload(page)
        await page.getByTestId('new-version').waitFor()
        assert.equal(await crashShown(page), false)
    })

    await check('a real defect during the switch still shows the crash page and is recorded', async () => {
        const page = await open('?busy=2500')
        await tapReload(page)
        await page.waitForTimeout(300)
        await page.evaluate(() => window.breakApp())
        await page.getByText(CRASH).waitFor()
        await shot(page, '4-real-defect')
        await page.getByTestId('new-version').waitFor()
        if (before) return
        const entries = await journal(page)
        assert.equal(entries.length, 1)
        assert.equal(entries[0].stage, 'shell-update-crash')
        assert.match(entries[0].errorMessage, /undefined/)
    })

    await check('a real defect without an update shows the crash page', async () => {
        const page = await open('')
        await page.evaluate(() => window.breakApp())
        await page.getByText(CRASH).waitFor()
    })

    await browser.close()
    server.close()
    const failed = results.filter(([, ok]) => !ok).length
    console.log(`${engine}: ${results.length - failed}/${results.length} passed`)
    process.exitCode = failed ? 1 : 0
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
