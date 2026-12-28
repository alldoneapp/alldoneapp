/**
 * AT-3218 browser regression: note microphone recording and the toolbar under its banner.
 *
 * Real Chromium, real note screen (NoteEditorContainer -> NotesEditorView -> EditorToolbar with
 * MeetingMicrophoneStatus, NoteQuill, useMeetingRecorder, AudioWorklet capture, IndexedDB queue,
 * Yjs/y-quill), GENERATED audio (440Hz tone instead of a microphone). Faked: the Backend/Firestore
 * layer (fakeBackend.js: simulated transcribeMeetingAudio callable and note upload) and the
 * collaboration websocket. No Firebase, Deepgram, Gold, account or private recording is involved.
 * This is NOT an end-to-end test against a deployed backend.
 *
 *   nvm use && (cd web-bundler && npm install)
 *   npm install --prefix /tmp/pw playwright && /tmp/pw/node_modules/.bin/playwright install chromium
 *   cp -R -f replacement_node_modules/* node_modules/
 *   NODE_PATH=/tmp/pw/node_modules node browser-tests/at3218/run.js [--screenshots <dir>] [--no-build]
 *
 * Exit code 0 = pass. With --screenshots the review images are written to <dir>.
 */
const { chromium } = require('playwright')
const assert = require('assert/strict')
const fs = require('fs')
const path = require('path')
const { build, serve } = require('./build')

const argv = process.argv.slice(2)
const shotsDir = argv.includes('--screenshots') ? argv[argv.indexOf('--screenshots') + 1] : null
const outDir = argv.includes('--no-build') ? path.join(__dirname, '.build', 'note') : build('note.entry.js', 'note')
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true })

const LAYOUTS = [
    { name: 'desktop', label: 'Normal (Desktop 1440px)', vw: 1440, vh: 760 },
    { name: 'fullscreen', label: 'Vollbild (Desktop 1440px)', vw: 1440, vh: 760, fullscreen: true },
    { name: 'tablet', label: 'Schmales Fenster (900px)', vw: 900, vh: 760 },
    { name: 'both-760', label: 'Beides: Notiz 760px neben dem Chat', vw: 1440, vh: 760, pane: 760 },
    { name: 'both-520', label: 'Beides: Notiz 520px neben dem Chat', vw: 1440, vh: 760, pane: 520 },
    { name: 'both-440', label: 'Beides: Notiz 440px neben dem Chat', vw: 1440, vh: 760, pane: 440 },
    { name: 'phone-390', label: 'Handy 390px', vw: 390, vh: 760 },
    { name: 'phone-320', label: 'Handy 320px', vw: 320, vh: 640 },
]

const shots = []
const shot = async (page, file, caption, height = 430) => {
    if (!shotsDir) return
    const { width } = page.viewportSize()
    await page.screenshot({ path: path.join(shotsDir, file), clip: { x: 0, y: 0, width, height } })
    shots.push({ file, caption })
}

const open = async (browser, url, layout, query = '?long') => {
    const page = await browser.newPage({ viewport: { width: layout.vw, height: layout.vh } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
        if (message.text().includes('Meeting transcription queue will retry')) errors.push(message.text())
    })
    page.errors = errors
    await page.goto(url + query)
    await page.waitForSelector('.ql-editor')
    if (layout.pane) await page.evaluate(width => window.__setPaneWidth(width), layout.pane)
    if (layout.fullscreen) await page.evaluate(() => window.__setFullscreen(true))
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(800)
    return page
}

// Every toolbar control must be inside the note pane and above the editor, i.e. not clipped by
// the edge or painted over by the note text. Recording controls must be on the bar itself.
const toolbarGeometry = page =>
    page.evaluate(() => {
        const pane = document.querySelector('[data-testid=alldone-pane]').getBoundingClientRect()
        const editor = document.querySelector('.ql-container').getBoundingClientRect()
        const bar = document.querySelector('#toolbar').getBoundingClientRect()
        const controls = [...document.querySelectorAll('#toolbar button, #toolbar .ql-picker-label')]
            .filter(element => element.getClientRects().length && !element.closest('.ql-hide, .ql-custom-popup'))
            .map(element => {
                const rect = element.getBoundingClientRect()
                return {
                    name: element.getAttribute('aria-label') || element.className || element.textContent,
                    left: rect.left,
                    right: rect.right,
                    top: rect.top,
                    bottom: rect.bottom,
                }
            })
        const record = [...document.querySelectorAll('#toolbar button')].filter(element =>
            ['Aufnehmen', 'Mikrofonaufnahme stoppen', 'Bildschirm-/Tab-Audio'].includes(
                element.getAttribute('aria-label')
            )
        )
        return {
            pane: { left: pane.left, right: pane.right },
            editorTop: editor.top,
            barBottom: bar.bottom,
            controls,
            recordVisible: record.map(element => {
                const rect = element.getBoundingClientRect()
                const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
                return !!hit && element.contains(hit)
            }),
        }
    })

const assertToolbarVisible = (geometry, context) => {
    assert(geometry.barBottom <= geometry.editorTop + 0.5, `${context}: toolbar overlaps the editor`)
    for (const control of geometry.controls) {
        assert(
            control.right <= geometry.pane.right + 0.5 && control.left >= geometry.pane.left - 0.5,
            `${context}: ${control.name} is outside the note pane`
        )
        assert(control.bottom <= geometry.editorTop + 0.5, `${context}: ${control.name} is under the editor`)
    }
    assert(geometry.recordVisible.length >= 2, `${context}: recording controls missing`)
    assert(geometry.recordVisible.every(Boolean), `${context}: a recording control is covered or not hit-testable`)
}

const status = page =>
    page.evaluate(() => document.querySelector('.meeting-microphone-status')?.innerText.replace(/\s+/g, ' ') || '')
const noteText = page => page.evaluate(() => document.querySelector('.ql-editor').innerText)
const queued = page =>
    page.evaluate(
        () =>
            new Promise(resolve => {
                const request = indexedDB.open('alldone-microphone-meetings', 1)
                request.onsuccess = () => {
                    const db = request.result
                    const all = db.transaction('chunks').objectStore('chunks').getAll()
                    all.onsuccess = () => {
                        resolve(all.result.map(row => ({ id: row.id, text: row.text, hasAudio: !!row.blob })))
                        db.close()
                    }
                }
            })
    )
const calls = page => page.evaluate(() => (window.__calls || []).filter(call => call.name === 'transcribeMeetingAudio'))
const placeCaretAtEndOfAgenda = async page => {
    await page.getByText('Agenda', { exact: true }).click()
    await page.keyboard.press('End')
}
const record = async (page, seconds) => {
    await page.getByRole('button', { name: 'Aufnehmen', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.meeting-microphone-status')?.innerText.includes('läuft'))
    await page.waitForTimeout(seconds * 1000)
}
const stop = page => page.getByRole('button', { name: 'Mikrofonaufnahme stoppen', exact: true }).click()
const count = (text, needle) => text.split(needle).length - 1

async function layoutMatrix(browser, url) {
    for (const layout of LAYOUTS) {
        const page = await open(browser, url, layout)
        assertToolbarVisible(await toolbarGeometry(page), `${layout.name} without banner`)
        await shot(page, `layout-${layout.name}-plain.png`, `${layout.label}, ohne Banner`, 260)
        await page.getByRole('button', { name: 'Aufnehmen', exact: true }).click()
        await page.waitForFunction(() => document.querySelector('.meeting-microphone-status'))
        await page.waitForTimeout(1200)
        assertToolbarVisible(await toolbarGeometry(page), `${layout.name} with banner`)
        await shot(page, `layout-${layout.name}-banner.png`, `${layout.label}, mit Aufnahme-Banner`, 360)
        assert.deepEqual(page.errors, [], `${layout.name}: ${page.errors.join(' | ')}`)
        await page.close()
    }
    console.log(
        'PASS layout matrix: toolbar and recording controls visible with and without banner in',
        LAYOUTS.length,
        'layouts'
    )
}

async function recordStopTranscript(browser, url) {
    const page = await open(browser, url, LAYOUTS[0])
    await placeCaretAtEndOfAgenda(page)
    await record(page, 12)
    await shot(
        page,
        'flow-1-recording.png',
        'Aufnahme läuft: Stopp im Banner und in der Toolbar sichtbar; erster 10-s-Block ist schon im Text'
    )
    await stop(page)
    await page.waitForFunction(() => !document.querySelector('.meeting-microphone-status'), null, { timeout: 8000 })
    // Second, short recording like the reported one (7 seconds).
    await record(page, 7)
    await stop(page)
    await page.waitForFunction(() => !document.querySelector('.meeting-microphone-status'), null, { timeout: 8000 })
    const text = await noteText(page)
    const transcriptCalls = await calls(page)
    assert.equal(transcriptCalls.length, 3, 'one provider call per chunk (10s + 2s + 7s)')
    for (const call of transcriptCalls) assert.equal(count(text, `Block ${call.chunkIndex}.`) >= 1, true)
    assert.equal(count(text, 'Transkript'), 3, 'each transcript exactly once')
    assert.match(text, /Agenda Transkript/, 'inserted at the caret where the recording started')
    assert.deepEqual(await queued(page), [], 'nothing left in the local queue')
    assert.equal(await status(page), '', 'no pending banner after stop')
    assert.deepEqual(page.errors, [])
    await shot(
        page,
        'flow-2-done.png',
        'Nach Stopp (12 s + 7 s): kein Banner mehr, beide Aufnahmen stehen genau einmal an der Cursorposition'
    )
    await page.close()
    console.log('PASS record -> stop -> transcript in note (2 recordings, 3 chunks, no duplicates, no banner)')
}

async function failureAndRetries(browser, url) {
    const page = await open(browser, url, LAYOUTS[0])
    await placeCaretAtEndOfAgenda(page)
    await page.evaluate(() => (window.__service = 'unavailable'))
    await record(page, 7)
    await stop(page)
    await page.waitForFunction(() =>
        document.querySelector('.meeting-microphone-status')?.innerText.includes('Transkriptionsdienst')
    )
    let rows = await queued(page)
    assert.equal(rows.length, 1, 'audio retained locally')
    assert.equal(rows[0].hasAudio, true)
    assert.match(await status(page), /Erneut versuchen/)
    await shot(
        page,
        'failure-1-service-down.png',
        'Transkriptionsdienst simuliert ausgefallen: Audio bleibt lokal (IndexedDB), Retry angeboten'
    )
    // Manual retry while the service is still down: still retained, no text.
    await page.getByRole('button', { name: 'Erneut versuchen' }).click()
    await page.waitForTimeout(600)
    assert.equal((await queued(page)).length, 1)
    assert.equal(count(await noteText(page), 'Transkript'), 0)
    // Service back: the AUTOMATIC retry inserts it (no click).
    await page.evaluate(() => (window.__service = 'ok'))
    await page.waitForFunction(() => !document.querySelector('.meeting-microphone-status'), null, { timeout: 20000 })
    assert.equal(count(await noteText(page), 'Transkript'), 1)
    assert.deepEqual(await queued(page), [])
    // Upload of the note fails: transcript and audio stay queued, the MANUAL retry finishes it.
    await page.evaluate(() => (window.__upload = 'fail'))
    await record(page, 3)
    await stop(page)
    await page.waitForFunction(() =>
        document.querySelector('.meeting-microphone-status')?.innerText.includes('Speichern der Notiz')
    )
    rows = await queued(page)
    assert.equal(rows.length, 1)
    assert.equal(typeof rows[0].text, 'string', 'transcript stored with the audio')
    await shot(
        page,
        'failure-2-note-save.png',
        'Speichern der Notiz simuliert fehlgeschlagen: Text und Audio bleiben lokal, Retry angeboten'
    )
    await page.evaluate(() => (window.__upload = 'ok'))
    const before = (await calls(page)).length
    await page.getByRole('button', { name: 'Erneut versuchen' }).click()
    await page.waitForFunction(() => !document.querySelector('.meeting-microphone-status'), null, { timeout: 8000 })
    assert.equal((await calls(page)).length, before, 'retry did not transcribe again')
    assert.equal(count(await noteText(page), 'Transkript'), 2, 'no duplicate after retries')
    assert.deepEqual(await queued(page), [])
    await shot(
        page,
        'failure-3-recovered.png',
        'Nach automatischem und manuellem Retry: beide Transkripte genau einmal, Queue leer'
    )
    await page.close()
    console.log(
        'PASS service failure -> manual retry (still down) -> automatic retry; note save failure -> manual retry; no duplicates'
    )
}

async function reloadRecovery(browser, url) {
    const page = await open(browser, url, LAYOUTS[0])
    await placeCaretAtEndOfAgenda(page)
    await page.evaluate(() => (window.__service = 'offline'))
    await record(page, 4)
    await stop(page)
    await page.waitForFunction(() =>
        document.querySelector('.meeting-microphone-status')?.innerText.includes('offline')
    )
    assert.equal((await queued(page)).length, 1)
    await page.reload()
    await page.waitForSelector('.ql-editor')
    await page.waitForFunction(() => !document.querySelector('.meeting-microphone-status'), null, { timeout: 15000 })
    assert.equal(count(await noteText(page), 'Transkript'), 1, 'recovered once after reopening the note')
    assert.deepEqual(await queued(page), [])
    await page.close()
    console.log('PASS offline recording survives a reload and is inserted once when the note reopens')
}

async function main() {
    const { server, url } = await serve(outDir)
    const browser = await chromium.launch({
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
    })
    try {
        await layoutMatrix(browser, url)
        await recordStopTranscript(browser, url)
        await failureAndRetries(browser, url)
        await reloadRecovery(browser, url)
        if (shotsDir) fs.writeFileSync(path.join(shotsDir, 'shots.json'), JSON.stringify(shots, null, 2))
    } finally {
        await browser.close()
        server.close()
    }
}

main().catch(error => {
    console.error(error)
    process.exitCode = 1
})
