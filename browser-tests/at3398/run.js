/**
 * AT-3398 browser regression: a recording that goes on while the user leaves the note, with pause,
 * interruption, tab audio, the app-wide bar and recovery after a reload.
 *
 * The harness of AT-3218 (real note screen, recorder service, AudioWorklet, IndexedDB queue and Yjs;
 * generated sound; simulated callables) plus the real MeetingRecordingBar. Not an end-to-end test
 * against a deployed backend. The flows run side by side, each in its own browser context.
 *
 *   NODE_PATH=<playwright install>/node_modules node browser-tests/at3398/run.js [--screenshots <dir>] [--no-build] [--only <flow name>]
 */
const { chromium } = require('playwright')
const assert = require('assert/strict')
const fs = require('fs')
const path = require('path')
const { build, serve } = require('../at3218/build')

const argv = process.argv.slice(2)
const shotsDir = argv.includes('--screenshots') ? argv[argv.indexOf('--screenshots') + 1] : null
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true })

const BAR = '[data-testid="meeting-recording-bar"]'
const BANNER = '.meeting-microphone-status'
const count = (text, needle) => text.split(needle).length - 1
const storedText = page => page.evaluate(() => window.__storedText())
const noteText = page => page.evaluate(() => document.querySelector('.ql-editor').innerText)
const button = (page, name) => page.getByRole('button', { name, exact: true })
const showNote = (page, visible) => page.evaluate(value => window.__showNote(value), visible)
const shot = (page, name) => shotsDir && page.screenshot({ path: path.join(shotsDir, `${name}.png`) })
const queued = page =>
    page.evaluate(
        () =>
            new Promise(resolve => {
                const request = indexedDB.open('alldone-microphone-meetings', 1)
                request.onsuccess = () => {
                    const all = request.result.transaction('chunks').objectStore('chunks').count()
                    all.onsuccess = () => {
                        resolve(all.result)
                        request.result.close()
                    }
                }
            })
    )

async function open(browser, url, { query = '', width = 1280, height = 720 } = {}) {
    const context = await browser.newContext({ viewport: { width, height } })
    const page = await context.newPage()
    page.errors = []
    page.on('pageerror', error => page.errors.push(error.message))
    page.on('dialog', dialog => dialog.accept())
    await page.goto(url + query)
    await page.waitForSelector(query.includes('elsewhere') ? '[data-testid="elsewhere"]' : '.ql-editor')
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(800)
    return page
}
const record = async (page, name = 'Aufnehmen') => {
    await page.getByText('Agenda', { exact: true }).click()
    await page.keyboard.press('End')
    await button(page, name).click()
    await page.waitForFunction(
        selector => /läuft|aufgenommen/.test(document.querySelector(selector)?.innerText),
        BANNER
    )
}
const close = async page => {
    assert.deepEqual(page.errors, [])
    await page.context().close()
}

async function leaveAndReturn(browser, url) {
    const page = await open(browser, url)
    await record(page)
    await page.waitForTimeout(3000)
    assert.equal(await page.locator(BAR).count(), 0, 'the note shows its own banner only')
    await showNote(page, false)
    await page.waitForSelector(BAR)
    await shot(page, 'bar-desktop')
    await page.waitForFunction(() => window.__storedText().includes('Block 0.'), null, { timeout: 15000 })
    await showNote(page, true)
    await page.waitForSelector(BANNER)
    assert.equal(await page.locator(BAR).count(), 0)
    await page.waitForFunction(() => document.querySelector('.ql-editor').innerText.includes('Block 1.'), null, {
        timeout: 15000,
    })
    await showNote(page, false)
    await page.waitForSelector(BAR)
    await button(page, 'Stopp').click()
    await page.waitForSelector(BAR, { state: 'detached', timeout: 15000 })
    const text = await storedText(page)
    for (const block of [0, 1, 2]) assert.equal(count(text, `Block ${block}.`), 1, `block ${block} once: ${text}`)
    assert(/Agenda.*Block 0\..*Block 1\..*Block 2\./.test(text.split('\n').join(' ')), `in order: ${text}`)
    assert.equal(await queued(page), 0)
    await showNote(page, true)
    await page.waitForSelector('.ql-editor')
    await page.waitForFunction(() => document.querySelector('.ql-editor').innerText.includes('Block 2.'))
    assert.equal(count(await noteText(page), 'Transkript'), 3, 'no copies after opening the note again')
    await close(page)
    console.log('PASS leaving the note, coming back and stopping from the bar: every block once, in order')
}

async function pauseAndInterrupt(browser, url) {
    const page = await open(browser, url)
    await record(page)
    await page.waitForTimeout(2500)
    await button(page, 'Pausieren').click()
    await page.waitForFunction(() => window.__storedText().includes('Block 0.'), null, { timeout: 8000 })
    const paused = await page.locator('.meeting-microphone-status-title').innerText()
    assert.match(paused, /Pausiert/)
    await shot(page, 'note-paused')
    await page.waitForTimeout(3000)
    assert.equal(await page.locator('.meeting-microphone-status-title').innerText(), paused, 'the clock stands still')
    await button(page, 'Fortsetzen').click()
    await page.waitForFunction(selector => document.querySelector(selector).innerText.includes('läuft'), BANNER)
    await page.waitForTimeout(1500)
    await shot(page, 'note-recording')
    // The device goes away, as in a call: nobody presses anything.
    await page.evaluate(() =>
        window.__microphones
            .at(-1)
            .getTracks()
            .forEach(track => {
                track.stop()
                track.onended()
            })
    )
    await page.waitForFunction(selector => document.querySelector(selector).innerText.includes('Unterbrochen'), BANNER)
    await shot(page, 'note-interrupted')
    await page.waitForFunction(
        selector => /aufnahme läuft ·/.test(document.querySelector(selector).innerText),
        BANNER,
        {
            timeout: 8000,
        }
    )
    await page.waitForTimeout(1500)
    await button(page, 'Stopp').click()
    await page.waitForSelector(BANNER, { state: 'detached', timeout: 8000 })
    const text = await storedText(page)
    for (const block of [0, 1, 2]) assert.equal(count(text, `Block ${block}.`), 1, text)
    await close(page)
    console.log('PASS pause, continue, and an interruption that continues by itself')
}

async function tabAudio(browser, url) {
    const page = await open(browser, url)
    await page.evaluate(() => (window.__cancelShare = true))
    await button(page, 'Bildschirm-/Tab-Audio').click()
    await page.waitForTimeout(800)
    assert.equal(count(await noteText(page), 'Transkription'), 0, 'a cancelled share leaves no heading')
    await page.evaluate(() => {
        window.__cancelShare = false
        window.__service = 'offline'
    })
    await record(page, 'Bildschirm-/Tab-Audio')
    await shot(page, 'note-tab-audio')
    await page.waitForTimeout(12000)
    assert.equal(await queued(page), 1, 'offline: the block is kept instead of lost')
    await showNote(page, false)
    await page.waitForSelector(BAR)
    await page.evaluate(() => (window.__service = 'ok'))
    // "Stop sharing" in the browser.
    await page.evaluate(() => window.__shared.getVideoTracks()[0].onended())
    await page.waitForSelector(BAR, { state: 'detached', timeout: 60000 })
    const lines = (await storedText(page)).split('\n')
    const heading = lines.findIndex(line => /Transkription|Transcription/i.test(line) || /^\d.*\d /.test(line))
    assert(heading >= 0, lines.join('|'))
    const text = lines.join('\n')
    for (const block of [0, 1]) assert.equal(count(text, `Block ${block}.`), 1, text)
    assert.match(lines[heading + 1], /Block 0\..*Block 1\./, `below the heading: ${text}`)
    await showNote(page, true)
    await page.waitForSelector('.ql-editor h1')
    await page.getByText('Block 1.').waitFor()
    await shot(page, 'note-tab-transcript')
    assert.equal(await page.locator('.ql-editor h1', { hasText: 'Block' }).count(), 0, 'speech is no heading')
    assert.equal(await queued(page), 0)
    await close(page)
    console.log('PASS tab audio: no heading on cancel, kept while offline, ended by the browser, below its heading')
}

async function reloadElsewhere(browser, url) {
    const page = await open(browser, url)
    await page.evaluate(() => (window.__service = 'offline'))
    await record(page)
    await page.waitForTimeout(11000)
    await button(page, 'Stopp').click()
    await page.waitForTimeout(800)
    assert.equal(await queued(page), 2)
    await page.goto(`${url}?elsewhere`)
    await page.waitForFunction(() => window.__storedText().includes('Block 1.'), null, { timeout: 15000 })
    await page.waitForSelector(BAR, { state: 'detached', timeout: 8000 })
    assert.equal(count(await storedText(page), 'Transkript'), 2)
    assert.equal(await queued(page), 0)
    await close(page)
    console.log('PASS after a reload the stored audio reaches its note without opening it')
}

async function barOnPhone(browser, url) {
    const page = await open(browser, url, { width: 390, height: 760 })
    await record(page)
    await showNote(page, false)
    const bar = page.locator(BAR)
    await bar.waitFor()
    await shot(page, 'bar-phone')
    const inside = box => box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 760
    const before = await bar.boundingBox()
    assert(inside(before))
    await page.mouse.move(before.x + 14, before.y + 10)
    await page.mouse.down()
    await page.mouse.move(before.x + 60, before.y + 900, { steps: 8 })
    await page.mouse.up()
    const after = await bar.boundingBox()
    assert(after.y > before.y + 400 && inside(after), JSON.stringify({ before, after }))
    await button(page, 'Pausieren').click()
    await page.waitForFunction(selector => document.querySelector(selector).innerText.includes('Pausiert'), BAR)
    await shot(page, 'bar-phone-moved')
    await page.evaluate(() => window.__setDark(true))
    const [background, text] = await bar.evaluate(element => [
        getComputedStyle(element).backgroundColor,
        getComputedStyle(element.querySelector('[role="button"] [dir]')).color,
    ])
    const light = color =>
        color
            .match(/\d+/g)
            .slice(0, 3)
            .reduce((sum, value) => sum + Number(value), 0) / 3
    assert(light(background) < 80 && light(text) > 160, `dark mode: ${text} on ${background}`)
    await shot(page, 'bar-phone-dark')
    await button(page, 'Stopp').click()
    await bar.waitFor({ state: 'detached', timeout: 15000 })
    await close(page)
    console.log('PASS the bar on a phone: inside the screen, can be moved, pause and stop work')
}

async function main() {
    const outDir = argv.includes('--no-build')
        ? path.join(__dirname, '../at3218/.build/note')
        : build('note.entry.js', 'note')
    const { server, url } = await serve(outDir)
    const browser = await chromium.launch({
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
    })
    try {
        const flows = [leaveAndReturn, pauseAndInterrupt, tabAudio, reloadElsewhere, barOnPhone].filter(
            flow => !argv.includes('--only') || flow.name === argv[argv.indexOf('--only') + 1]
        )
        const results = await Promise.allSettled(flows.map(flow => flow(browser, url)))
        results.forEach((result, index) => {
            if (result.status === 'fulfilled') return
            console.error('FAIL', flows[index].name, result.reason)
            process.exitCode = 1
        })
    } finally {
        await browser.close()
        server.close()
    }
}

main().catch(error => {
    console.error(error)
    process.exitCode = 1
})
