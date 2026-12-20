// AT-3326: the New Day popup opens only after a server-confirmed day status, in App, Assistant
// and Both modes. Node 22; Playwright and Chromium may come through NODE_PATH and
// PLAYWRIGHT_BROWSERS_PATH. Synthetic account, no login, no production requests.
//   NODE_PATH=/path/to/playwright/node_modules node browser-tests/at3326/run.js [--skip-build]
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright')
const root = path.resolve(__dirname, '../..')
const output = path.join(__dirname, '.build')
const screens = path.join(__dirname, '.build-screens')

const LAYOUTS = ['alldone', 'chat', 'split']

async function main() {
    if (!process.argv.includes('--skip-build')) {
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
                '--env',
                `harnessSetup=${path.join(__dirname, 'setup.js')}`,
            ],
            { cwd: root, stdio: 'inherit', env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=1536' } }
        )
    }
    fs.mkdirSync(screens, { recursive: true })
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost')
        if (url.pathname === '/') {
            res.setHeader('Content-Type', 'text/html')
            return res.end(
                '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script src="/harness.js"></script>'
            )
        }
        const file = path.resolve(output, '.' + url.pathname)
        if (!file.startsWith(output + path.sep) || !fs.existsSync(file)) {
            res.writeHead(404)
            return res.end()
        }
        res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : 'font/ttf')
        res.end(fs.readFileSync(file))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}/`
    let browser
    const results = []
    try {
        browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
        const open = async (query, width = 1440) => {
            const page = await browser.newPage({ viewport: { width, height: 900 } })
            page.setDefaultTimeout(10000)
            page.errors = []
            page.on('pageerror', error => page.errors.push(error.message))
            // Records whether the popup was EVER in the DOM, so a short flash cannot slip through.
            await page.addInitScript(() => {
                window.popupEverShown = false
                new MutationObserver(() => {
                    if (document.querySelector('[data-testid="newDayPopup"]')) window.popupEverShown = true
                }).observe(document, { childList: true, subtree: true })
            })
            await page.goto(base + query)
            await page.waitForFunction(() => document.getElementById('root').childElementCount > 0)
            return page
        }
        const reads = page => page.evaluate(() => window.serverReads.length)
        const waitForReads = (page, count) =>
            page.waitForFunction(expected => window.serverReads.length === expected, count)
        const settle = page => page.waitForTimeout(400)
        const popupCount = page => page.getByTestId('newDayPopup').count()
        const shot = async (page, name) => {
            await page.screenshot({ path: path.join(screens, `${name}.png`) })
        }
        const done = async (page, name) => {
            assert.deepEqual(page.errors, [], `${name}: runtime errors`)
            results.push(name)
            console.log(`PASS ${name}`)
            await page.close()
        }

        for (const layout of LAYOUTS) {
            // 1. Cold start, stale cache: the day was already started on another computer.
            let page = await open(`?layout=${layout}`)
            await waitForReads(page, 1)
            await settle(page)
            assert.equal(await popupCount(page), 0)
            await shot(page, `${layout}-1-stale-cache-pending`)
            await page.evaluate(() => window.answerServer('today'))
            await settle(page)
            assert.equal(await popupCount(page), 0)
            assert.equal(await page.evaluate(() => window.popupEverShown), false, 'popup flashed')
            assert.equal(await page.evaluate(() => window.serverWrites || 0), 0)
            await shot(page, `${layout}-2-started-elsewhere`)
            await done(page, `${layout}: stale cache + started elsewhere -> never shown`)

            // 2. Regular start of a new day.
            page = await open(`?layout=${layout}`)
            await waitForReads(page, 1)
            await settle(page)
            assert.equal(await popupCount(page), 0)
            await page.evaluate(() => window.answerServer('yesterday'))
            const start = page.getByTestId('startNewDayButton')
            await start.waitFor({ state: 'visible' })
            assert.equal(await popupCount(page), 1)
            if (layout !== 'alldone') {
                const overlay = await page.getByTestId('newDayPopup').boundingBox()
                assert(overlay.x <= 1 && overlay.y <= 1 && overlay.width >= 1439)
            }
            await shot(page, `${layout}-3-confirmed-popup`)
            await start.click()
            await start.waitFor({ state: 'detached' })
            assert.equal(await page.evaluate(() => window.serverWrites || 0), 1)
            await done(page, `${layout}: server confirms new day -> popup, Start new day closes it`)

            // 3. Offline at launch, then reconnect.
            page = await open(`?layout=${layout}&offline=1`)
            await settle(page)
            assert.equal(await reads(page), 0)
            assert.equal(await popupCount(page), 0)
            assert.doesNotMatch(await page.locator('body').innerText(), /offline|connection/i)
            await shot(page, `${layout}-4-offline`)
            await page.evaluate(() => window.setConnection(true))
            await waitForReads(page, 1)
            await settle(page)
            assert.equal(await popupCount(page), 0)
            await page.evaluate(() => window.answerServer('yesterday'))
            await page.getByTestId('startNewDayButton').waitFor({ state: 'visible' })
            await shot(page, `${layout}-5-reconnected-popup`)
            await done(page, `${layout}: offline -> none, reconnect -> checked again -> popup`)

            // 4. Failed server read.
            page = await open(`?layout=${layout}`)
            await waitForReads(page, 1)
            await page.evaluate(() => window.answerServer('error'))
            await settle(page)
            assert.equal(await popupCount(page), 0)
            assert.equal(await page.evaluate(() => window.popupEverShown), false)
            assert.doesNotMatch(await page.locator('body').innerText(), /error|failed|could not/i)
            await shot(page, `${layout}-6-read-failed`)
            await done(page, `${layout}: failed read -> none, no message`)
        }
        fs.writeFileSync(path.join(screens, 'results.json'), JSON.stringify(results, null, 2))
        console.log(`PASS all ${results.length} scenarios`)
    } finally {
        await browser?.close()
        await new Promise(resolve => server.close(resolve))
    }
}
main().catch(error => {
    console.error(error)
    process.exitCode = 1
})
