// AT-3211: the Gold notice above Anna's composer, in real Chromium with the real AnnaConversation,
// AnnaGoldNotice, Icon font and anna.css. No Firebase: the backend leaves are fakes (setup.js).
//
//   (cd web-bundler && npm install)        # once
//   PLAYWRIGHT_HOME=/path/with/playwright node browser-tests/at3211/run.js [--skip-build]
//
// Screenshots go to browser-tests/at3211/.build/ (gitignored). Exit code 0 = pass.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { createRequire } = require('node:module')
const { execFileSync } = require('node:child_process')

const root = path.resolve(__dirname, '../..')
const output = path.join(__dirname, '.build')
const PREMIUM = 'dispatch:{"type":"Navigate to settigns","options":{"selectedNavItem":"SETTINGS_PREMIUM"}}'
const VIEWPORTS = [
    { name: 'desktop', width: 760, height: 440 },
    { name: 'phone', width: 360, height: 560 },
]
const NOTICE = {
    de: 'Dein Gold ist gerade aufgebraucht. Hol dir mehr mit Premium oder einem einmaligen Gold-Paket, um weiter mit Anna zu sprechen.',
    en: "You're out of Gold for now. Get more with Premium or a one-time Gold pack to keep talking with Anna.",
    es: 'Te has quedado sin Gold por ahora. Consigue más con Premium o con un paquete único de Gold para seguir hablando con Anna.',
}
const CTA = { de: 'Premium ansehen', en: 'View Premium', es: 'Ver Premium' }

async function main() {
    if (!process.argv.includes('--skip-build'))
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
                `harnessSetup=${path.join(__dirname, 'setup.js')}`,
                '--env',
                `harnessOut=${output}`,
            ],
            { cwd: root, stdio: 'inherit' }
        )
    const server = http.createServer((req, res) => {
        const file = path.join(output, path.normalize(decodeURIComponent(req.url.split('?')[0])))
        if (file.startsWith(output + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
            if (file.endsWith('.js')) res.setHeader('Content-Type', 'application/javascript')
            if (file.endsWith('.ttf')) res.setHeader('Content-Type', 'font/ttf')
            res.end(fs.readFileSync(file))
        } else {
            res.setHeader('Content-Type', 'text/html')
            res.end(
                '<!doctype html><meta charset="utf-8"><div id="root"></div><script defer src="/harness.js"></script>'
            )
        }
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${server.address().port}`
    const browserRequire = createRequire(path.join(process.env.PLAYWRIGHT_HOME || root, 'package.json'))
    const browser = await browserRequire('playwright').chromium.launch({ args: ['--no-sandbox'] })
    const shots = []
    try {
        const open = async (viewport, query) => {
            const page = await browser.newPage({ viewport })
            page.setDefaultTimeout(15000)
            const errors = []
            page.on('pageerror', error => errors.push(error.message))
            await page.goto(`${origin}/?${query}`)
            await page.waitForFunction(() => window.harnessReady && document.querySelector('.anna-composer'))
            await page.evaluate(() => document.fonts.ready)
            return { page, errors }
        }
        const sendText = async (page, text) => {
            await page.locator('.anna-composer textarea').fill(text)
            await page.locator('.anna-composer button.anna-send').click()
        }

        for (const lang of ['de', 'en', 'es'])
            for (const mode of ['light', 'dark'])
                for (const viewport of VIEWPORTS) {
                    // English and Spanish once each (desktop light), German in every combination.
                    if (lang !== 'de' && (mode !== 'light' || viewport.name !== 'desktop')) continue
                    const label = `${lang}-${mode}-${viewport.name}`
                    const { page, errors } = await open(viewport, `lang=${lang}&mode=${mode}&gold=0`)

                    // Not there before a refusal.
                    assert.equal(await page.locator('.anna-gold-notice').count(), 0, `${label}: no notice up front`)
                    await sendText(page, 'Hallo Anna')
                    const notice = page.locator('.anna-composer .anna-gold-notice')
                    await notice.waitFor()
                    assert.equal(await notice.getByRole('alert').textContent(), NOTICE[lang], `${label}: copy`)
                    const cta = notice.getByRole('button', { name: CTA[lang] })
                    assert.ok(await cta.isVisible(), `${label}: CTA visible`)
                    // Gating unchanged: nothing went out, the draft stays.
                    assert.deepEqual(await page.evaluate(() => window.__calls), [], `${label}: nothing sent`)
                    assert.equal(await page.locator('.anna-composer textarea').inputValue(), 'Hallo Anna')

                    // Layout: inside the viewport, nothing overflows, CTA is a comfortable target.
                    const m = await page.evaluate(() => {
                        // color-mix() computes to `color(srgb r g b)` with 0..1 channels.
                        const parse = c => {
                            const v = c
                                .match(/[\d.]+/g)
                                .slice(0, 3)
                                .map(Number)
                            return c.startsWith('color(') ? v.map(x => x * 255) : v
                        }
                        const lum = ([r, g, b]) => {
                            const f = v => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
                            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
                        }
                        const contrast = (a, b) => {
                            const [x, y] = [lum(parse(a)), lum(parse(b))].sort((p, q) => q - p)
                            return (x + 0.05) / (y + 0.05)
                        }
                        const box = document.querySelector('.anna-gold-notice')
                        const text = box.querySelector('.anna-gold-notice-text')
                        const cta = box.querySelector('.anna-gold-notice-cta')
                        const b = box.getBoundingClientRect()
                        const c = cta.getBoundingClientRect()
                        const t = text.getBoundingClientRect()
                        return {
                            box: { left: b.left, right: b.right },
                            cta: { left: c.left, right: c.right, top: c.top, height: c.height, width: c.width },
                            textBottom: t.bottom,
                            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                            textContrast: contrast(getComputedStyle(text).color, getComputedStyle(box).backgroundColor),
                            ctaContrast: contrast(getComputedStyle(cta).color, getComputedStyle(cta).backgroundColor),
                            ctaBackground: getComputedStyle(cta).backgroundColor,
                            ctaFont: getComputedStyle(cta).fontSize,
                            crown: document.fonts.check('16px alldone'),
                        }
                    })
                    assert.ok(m.overflow <= 0, `${label}: no horizontal overflow (${m.overflow})`)
                    assert.ok(m.box.left >= 0 && m.box.right <= viewport.width, `${label}: notice inside the window`)
                    assert.ok(m.cta.left >= m.box.left && m.cta.right <= m.box.right, `${label}: CTA inside the notice`)
                    assert.ok(m.cta.height >= 36, `${label}: CTA at least 36px high (${m.cta.height})`)
                    assert.ok(m.textContrast >= 4.5, `${label}: text contrast ${m.textContrast.toFixed(2)}`)
                    assert.ok(m.ctaContrast >= 4.5, `${label}: CTA contrast ${m.ctaContrast.toFixed(2)}`)
                    assert.ok(m.ctaFont === '13px', `${label}: CTA font ${m.ctaFont}`)
                    assert.ok(m.crown, `${label}: crown glyph rendered in the icon font`)
                    if (viewport.name === 'phone') {
                        // Below 420px the CTA takes its own full-width row under the sentence.
                        assert.ok(m.cta.top >= m.textBottom, `${label}: CTA below the sentence`)
                        assert.ok(m.cta.width >= m.box.right - m.box.left - 24, `${label}: CTA full width`)
                    }

                    const file = `${label}.png`
                    await page.screenshot({ path: path.join(output, file) })
                    // The focus ring, by keyboard.
                    await cta.focus()
                    await page.keyboard.press('Shift+Tab')
                    await page.keyboard.press('Tab')
                    let focusFile = null
                    if (lang === 'de' && viewport.name === 'desktop') {
                        focusFile = `${label}-focus.png`
                        await page.screenshot({ path: path.join(output, focusFile) })
                    }
                    // Keyboard activation opens Settings > Premium beside the chat; nothing is sent.
                    await page.keyboard.press('Enter')
                    assert.deepEqual(
                        await page.evaluate(() => window.__calls),
                        ['showAlldone', 'navigate:SettingsView', PREMIUM],
                        `${label}: CTA destination`
                    )
                    assert.equal(await page.locator('.anna-composer textarea').inputValue(), 'Hallo Anna')

                    // Gold arrives: the notice goes, and the same draft can be sent.
                    await page.evaluate(() => {
                        window.__calls.length = 0
                        window.__setGold(250)
                    })
                    await notice.waitFor({ state: 'detached' })
                    await page.locator('.anna-composer button.anna-send').click()
                    assert.deepEqual(await page.evaluate(() => window.__calls), ['submit:Hallo Anna'])

                    assert.deepEqual(errors, [], `${label}: page errors`)
                    shots.push({ label, file, focusFile, metrics: m })
                    console.log(
                        `PASS ${label}: copy, CTA → Settings > Premium, gate kept, layout ok (text ${m.textContrast.toFixed(
                            1
                        )}:1, CTA ${m.ctaContrast.toFixed(1)}:1, CTA ${Math.round(m.cta.width)}×${Math.round(m.cta.height)})`
                    )
                    await page.close()
                }

        // With Gold, a message goes straight out and no notice ever appears.
        for (const mode of ['light', 'dark']) {
            const { page, errors } = await open(VIEWPORTS[0], `lang=de&mode=${mode}&gold=100`)
            await sendText(page, 'Hallo Anna')
            assert.deepEqual(await page.evaluate(() => window.__calls), ['submit:Hallo Anna'])
            assert.equal(await page.locator('.anna-gold-notice').count(), 0)
            assert.equal(await page.getByText('Premium ansehen').count(), 0)
            assert.deepEqual(errors, [])
            console.log(`PASS de-${mode}-with-gold: sent, no notice`)
            await page.close()
        }
        fs.writeFileSync(path.join(output, 'shots.json'), JSON.stringify(shots, null, 2))
    } finally {
        await browser.close()
        server.close()
    }
}

main().catch(error => {
    console.error(error)
    process.exitCode = 1
})
