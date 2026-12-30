/**
 * AT-3427 browser test: the words of a running dictation appear grey in the input while the user
 * speaks, without becoming part of it.
 *
 * The preview is a CSS pseudo-element, so only a real layout engine can tell whether it starts where
 * the draft ends, whether an empty field shows it instead of the placeholder, whether the field grows
 * with it, and whether the finished text lands in the same place.
 *
 *   PLAYWRIGHT_HOME=<dir with node_modules/playwright> node browser-tests/at3427/run.js [--skip-build]
 *
 * Screenshots: browser-tests/at3427/.build/shots
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const root = path.resolve(__dirname, '../..')
const output = path.join(__dirname, '.build')
const shots = path.join(__dirname, '.build-shots')

const html = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3427</title>
<style>@font-face{font-family:alldone;src:url('/icons.ttf')}
@font-face{font-family:Roboto-Regular;src:url('/regular.ttf')}
*{flex-basis:auto !important;box-sizing:border-box}
body{margin:16px;font-family:Roboto-Regular;background:var(--ad-Surface,#fff)}</style>
</head><body><div id="root"></div><script src="/harness.js"></script></body></html>`

function build() {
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
        { cwd: root, stdio: 'inherit' }
    )
}

function serve() {
    const fonts = { '/icons.ttf': 'alldone.ttf', '/regular.ttf': 'Roboto-Regular.ttf' }
    const server = http.createServer((req, res) => {
        const url = req.url.split('?')[0]
        if (fonts[url]) {
            res.setHeader('Content-Type', 'font/ttf')
            res.end(fs.readFileSync(path.join(root, 'assets/fonts', fonts[url])))
        } else if (url === '/harness.js') {
            res.setHeader('Content-Type', 'application/javascript')
            res.end(fs.readFileSync(path.join(output, 'harness.js')))
        } else {
            res.setHeader('Content-Type', 'text/html')
            res.end(html)
        }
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

const LONG = 'das hier ist ein deutlich längerer Satz den ich gerade spreche und der über mehrere Zeilen läuft'

const read = page =>
    page.evaluate(() => {
        const editor = window.__editor.root
        const after = getComputedStyle(editor, '::after')
        const before = getComputedStyle(editor, '::before')
        return {
            text: window.__editor.getText(),
            height: Math.round(editor.getBoundingClientRect().height),
            undo: window.__editor.history.stack.undo.length,
            preview: after.content,
            previewColor: after.color,
            placeholderShown: before.content.includes('Type to add') && before.display !== 'none',
        }
    })

const speak = async (page, text) => {
    await page.evaluate(value => window.__speak(value), text)
    await page.waitForTimeout(80)
}

async function run() {
    if (!process.argv.includes('--skip-build')) build()
    fs.mkdirSync(shots, { recursive: true })
    const server = await serve()
    const base = `http://127.0.0.1:${server.address().port}/`
    const { chromium } = requirePlaywright()
    const browser = await chromium.launch()
    const failures = []
    const report = {}
    const check = (name, fn) => {
        try {
            fn()
        } catch (error) {
            failures.push(`${name}: ${error.message.split('\n').slice(0, 6).join(' ')}`)
        }
    }

    const open = async query => {
        const page = await browser.newPage({ viewport: { width: 390, height: 700 }, deviceScaleFactor: 2 })
        page.setDefaultTimeout(8000)
        page.errors = []
        page.on('pageerror', error => page.errors.push(String(error)))
        await page.goto(`${base}?${query}`)
        await page.waitForFunction(() => window.__editor)
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(300)
        return page
    }
    const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`) })
    const micWhileRecording = page => page.locator('[aria-label="Stop dictation"]').first()
    const mic = page => page.locator('[aria-label="Dictate"]').first()

    const inputCases = async (host, theme) => {
        {
            const name = `${host}-${theme}`
            // --- Empty field -----------------------------------------------------------------
            let page = await open(`host=${host}&theme=${theme}`)
            const idle = await read(page)
            await mic(page).click()
            await page.waitForTimeout(150)
            await speak(page, 'Milch kaufen')
            const short = await read(page)
            await shot(page, `${name}-1-empty-short`)
            await speak(page, LONG)
            const long = await read(page)
            await shot(page, `${name}-2-empty-long`)
            const pill = await micWhileRecording(page).boundingBox()
            // Nothing of the words may be hidden behind the recording pill of the 34px inputs (the
            // assistant composers draw their mic below the text, not in the field as here).
            const newestWordsClear =
                host !== 'single' ||
                (await page.evaluate(() => {
                    let node = window.__editor.root
                    const frame = document.getElementById('frame')
                    while (node && node !== frame.parentElement) {
                        if (node.scrollLeft > 0) return node.scrollLeft + node.clientWidth >= node.scrollWidth - 1
                        node = node.parentElement
                    }
                    return false
                }))
            check(name, () => {
                assert.ok(pill && pill.width > 60, 'no recording pill')
                assert.ok(newestWordsClear, 'the newest words are not scrolled into view')
                assert.equal(idle.placeholderShown, true, 'placeholder missing while idle')
                assert.equal(short.placeholderShown, false, 'placeholder under the preview')
                assert.match(short.preview, /Milch kaufen/)
                assert.equal(short.text, '\n', 'the preview became content')
                assert.equal(short.undo, idle.undo, 'the preview is in the undo history')
                assert.equal(short.height, idle.height, 'one line of preview changes the height')
                if (host !== 'single') assert.ok(long.height > idle.height, 'the field did not grow')
            })
            // Stop: the raw words stay until the cleaned text takes their place.
            await micWhileRecording(page).click()
            await page.waitForTimeout(100)
            const cleaning = await read(page)
            await page.waitForFunction(() => window.__finishCleanup)
            await page.evaluate(text => window.__finishCleanup(text), LONG)
            await page.waitForTimeout(200)
            const done = await read(page)
            await shot(page, `${name}-3-inserted`)
            check(name, () => {
                assert.match(cleaning.preview, /längerer Satz/, 'words vanished before the cleaned text')
                assert.equal(done.preview, 'none', 'preview left behind')
                assert.match(done.text, /längerer Satz/)
                if (host !== 'single') assert.equal(done.height, long.height, 'the text jumps on insertion')
                assert.deepEqual(page.errors, [])
            })
            await page.close()

            // --- After an existing draft --------------------------------------------------------
            page = await open(`host=${host}&theme=${theme}`)
            await page.evaluate(() => window.__editor.insertText(0, 'Heute noch:', 'user'))
            await page.waitForTimeout(100)
            const draft = await read(page)
            await mic(page).click()
            await page.waitForTimeout(150)
            await speak(page, 'Milch')
            const appended = await read(page)
            await shot(page, `${name}-4-draft`)
            check(name, () => {
                assert.equal(appended.text, draft.text, 'draft changed')
                assert.equal(appended.height, draft.height, 'preview does not continue the draft line')
            })
            await page.keyboard.press('Escape')
            await page.waitForTimeout(100)
            const discarded = await read(page)
            check(name, () => {
                assert.equal(discarded.preview, 'none', 'Escape leaves the preview')
                assert.equal(discarded.text, draft.text)
                assert.deepEqual(page.errors, [])
            })
            report[name] = {
                idle: idle.height,
                short: short.height,
                long: long.height,
                done: done.height,
                color: short.previewColor,
            }
            await page.close()
        }
    }

    await Promise.all(
        ['task', 'single', 'anna', 'assistant'].flatMap(host => ['light', 'dark'].map(theme => inputCases(host, theme)))
    )

    // --- Press and hold: the words are in the overlay, not under the finger ----------------------
    {
        const page = await open('host=task')
        const box = await mic(page).boundingBox()
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await page.mouse.down()
        await page.waitForTimeout(700)
        await speak(page, `${LONG} und noch viel weiter bis die Karte voll ist und nur das Ende zu sehen bleibt`)
        const held = await read(page)
        const overlay = await page.evaluate(() => {
            const rect = id => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect().toJSON()
            return { card: rect('ramble-hold-card'), live: rect('ramble-hold-live-text') }
        })
        await shot(page, 'hold')
        check('hold', () => {
            assert.equal(held.preview, 'none', 'preview in the field during a hold')
            assert.ok(overlay.live, 'no live text in the overlay')
            assert.ok(overlay.live.height <= 60, `live text is ${overlay.live.height}px high`)
            assert.ok(overlay.card.bottom <= box.y + box.height / 2 - 96, 'card reaches into the ring')
        })
        report.hold = overlay
        await page.mouse.up()
        await page.waitForTimeout(100)
        const released = await read(page)
        check('hold', () => {
            assert.match(released.preview, /längerer Satz/, 'words missing in the field after release')
            assert.deepEqual(page.errors, [])
        })
        await page.close()
    }

    await browser.close()
    server.close()
    console.log(JSON.stringify(report, null, 1))
    if (failures.length) {
        console.error(`\n${failures.length} FAILED\n- ${failures.join('\n- ')}`)
        process.exit(1)
    }
    console.log('AT-3427: all checks passed')
}

run().catch(error => {
    console.error(error)
    process.exit(1)
})
