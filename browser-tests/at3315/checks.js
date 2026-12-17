/* eslint-disable no-await-in-loop */
const fs = require('fs')
const path = require('path')
const h = require('./run')

const { check, tid, BUTTON, render, lineState, shoot } = h

// Known harness noise, also filtered by at3311: the harness has no Firebase auth to sign out of,
// and the vendored react-tiny-popover still calls findDOMNode.
const NOISE = [/onComplete is not a function/, /findDOMNode is deprecated/]

const words = state => state.text
const buttonFits = state =>
    state.button.right <= state.line.right + 0.5 &&
    state.button.left >= state.titleBox.right &&
    state.overflowing.length === 0 &&
    state.pageOverflow <= 0

async function waitForModal(page, open = true) {
    if (open) await page.waitForSelector(tid('daily-plan-modal'), { timeout: 3000 })
    else await page.waitForSelector(tid('daily-plan-modal'), { state: 'detached', timeout: 3000 })
}
const modalOpen = page => page.evaluate(() => !!document.querySelector('[data-testid="daily-plan-modal"]'))
const summaryOpen = page => page.evaluate(() => !!document.querySelector('[data-testid="daily-plan-summary"]'))
const textOf = (page, id) => page.locator(tid(id)).first().innerText()

async function focusButton(page) {
    await page.evaluate(() => document.activeElement && document.activeElement.blur())
    for (let i = 0; i < 12; i++) {
        await page.keyboard.press('Tab')
        const id = await page.evaluate(
            () => document.activeElement && document.activeElement.getAttribute('data-testid')
        )
        if (['daily-plan-open', 'daily-plan-pill'].includes(id)) return id
    }
    return null
}

async function desktop(browser, base, problems) {
    const page = await h.newPage(browser, base, { width: 1280, height: 760 }, problems)

    // --- No plan: one button, a click anywhere opens the dialog, nothing is written.
    await render(page, { language: 'de', plan: 'none', scenario: 'ready' })
    let s = await lineState(page)
    check('desktop, no plan: "1h 30m frei · Tag planen"', words(s) === '1h 30m frei · Tag planen', words(s))
    check(
        'one button: role=button, opens a dialog',
        s.role === 'button' && s.haspopup === 'dialog',
        `${s.role}/${s.haspopup}`
    )
    check(
        'accessible name starts with the visible words and says what a click does',
        s.label.startsWith('1h 30m frei · Tag planen. Öffnet „Tag planen“') && s.label.includes('Nichts ändert sich'),
        s.label.slice(0, 90)
    )
    check(
        'tooltip keeps the time details incl. meetings (not shown in the header)',
        /Meetings heute über alle Projekte: 2h 30m/.test(s.title) && !/Meeting/.test(words(s)),
        s.title.slice(0, 60)
    )
    check('blue outline like the former "Tag planen" button', s.border === 'rgb(0, 127, 255)', s.border)
    await shoot(page, 'desktop-no-plan', 'Desktop, kein Plan: eine Klickfläche „☀ 1h 30m frei · Tag planen“.')

    // Click on the time part (left edge) — "click anywhere".
    await page.mouse.click(s.button.left + 14, s.button.top + s.button.height / 2)
    await waitForModal(page)
    check('click on the time part opens the planning dialog', await modalOpen(page))
    check('nothing is applied before Apply', (await page.evaluate(() => window.__applyCalls.length)) === 0)
    check(
        'dialog: big figure labelled "frei am ganzen Tag" (whole-day budget)',
        (await textOf(page, 'daily-plan-free-all-day-label')) === 'frei am ganzen Tag'
    )
    const note = await textOf(page, 'daily-plan-header-note')
    check(
        'dialog: says the header shows the time still free from now',
        /Restzeit ab jetzt: 1h 30m frei \(14:05–18:00\)/.test(note),
        note
    )
    check(
        'dialog: meeting time stays in the calculation line',
        /Meetings 2h 30m/.test(await textOf(page, 'daily-plan-equation'))
    )
    check(
        'dialog: "Zeitstatistik" link',
        (await textOf(page, 'daily-plan-time-statistics')).startsWith('Zeitstatistik')
    )
    await shoot(
        page,
        'dialog-during-day',
        'Planungsdialog: „6h 30m frei am ganzen Tag“ (Budget) vs. Hinweis auf die Restzeit in der Kopfzeile; Rechenzeile mit Meetings und Link „Zeitstatistik →“.',
        { clip: 'page', group: 'Dialog' }
    )
    await page.keyboard.press('Escape')
    await page.waitForTimeout(200)
    if (await modalOpen(page)) await page.click(tid('daily-plan-close'))
    await waitForModal(page, false)
    check(
        'dialog closes again (Escape or ×) with nothing written',
        (await page.evaluate(() => window.__applyCalls.length)) === 0
    )

    // --- Plan status loading: never "Tag planen" first.
    await page.evaluate(() => {
        window.__seen = []
        window.__render({ language: 'de', plan: 'delayed', scenario: 'ready' })
        const sel =
            '[data-testid="daily-plan-open"], [data-testid="daily-plan-pill"], [data-testid="daily-plan-status-loading"]'
        const record = () => {
            const node = document.querySelector(sel)
            if (node)
                window.__seen.push(
                    node.innerText
                        .replace(/[\uE000-\uF8FF]/g, '')
                        .replace(/\s+/g, ' ')
                        .trim()
                )
        }
        new MutationObserver(record).observe(document.body, { subtree: true, childList: true, characterData: true })
        record()
    })
    await page.waitForTimeout(250)
    s = await lineState(page)
    check(
        'plan status loading: "1h 30m frei · …", busy, no "Tag planen"',
        words(s) === '1h 30m frei · …' && s.testId === 'daily-plan-status-loading',
        words(s)
    )
    await shoot(
        page,
        'desktop-plan-status-loading',
        'Planstatus lädt: „…“ statt „Tag planen“ – kein kurzes Aufblitzen.'
    )
    await page.waitForTimeout(900)
    const seen = await page.evaluate(() => [...new Set(window.__seen)])
    check(
        'no "Tag planen" flash before the active plan appears',
        !seen.some(text => /Tag planen/.test(text)) && /Plan 2\/5 offen/.test(seen[seen.length - 1]),
        seen.join(' → ')
    )

    // --- Active plan: "Plan 2/5 offen ▾" opens the existing menu with all its actions.
    await render(page, { language: 'de', plan: 'active', scenario: 'ready' })
    s = await lineState(page)
    check(
        'active plan: "1h 30m frei · Plan 2/5 offen ▾"',
        words(s) === '1h 30m frei · Plan 2/5 offen' && s.arrowDown,
        words(s)
    )
    check('active plan: tinted background as state signal', s.background !== 'rgba(0, 0, 0, 0)', s.background)
    await shoot(
        page,
        'desktop-plan-active',
        'Aktiver Plan: „☀ 1h 30m frei · Plan 2/5 offen ▾“ (echte Zählung, getönt).'
    )
    await page.click(BUTTON)
    await page.waitForSelector(tid('daily-plan-summary'))
    const actions = await page.evaluate(() =>
        [
            'daily-plan-toggle-filter',
            'daily-plan-undo',
            'daily-plan-replan',
            'daily-plan-summary-time-statistics',
        ].filter(id => document.querySelector(`[data-testid="${id}"]`))
    )
    check(
        'plan menu keeps "Nur Plan/Alle", "Rückgängig", "Neu planen" + adds "Zeitstatistik"',
        actions.length === 4,
        actions.join(', ')
    )
    check('aria-expanded follows the menu', (await lineState(page)).expanded === 'true')
    check('no dialog opened by the plan button', !(await modalOpen(page)))
    await shoot(
        page,
        'desktop-plan-popover',
        'Klick mit aktivem Plan: bestehendes Plan-Popover, alle Aktionen erhalten, plus Link „Zeitstatistik →“.',
        { clip: 'page', group: 'Dialog' }
    )
    await page.keyboard.press('Escape')
    await page.waitForSelector(tid('daily-plan-summary'), { state: 'detached', timeout: 1500 }).catch(() => null)
    check('Escape closes the plan menu', !(await summaryOpen(page)))

    // --- Keyboard: Tab to the button, Enter / Space.
    await render(page, { language: 'de', plan: 'none', scenario: 'ready' })
    let focused = await focusButton(page)
    check('keyboard: Tab reaches the button', focused === 'daily-plan-open', focused)
    await shoot(page, 'desktop-keyboard-focus', 'Tastatur: Button per Tab fokussiert (Fokusrahmen sichtbar).')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(300)
    check('keyboard: Enter opens the planning dialog', await modalOpen(page))
    await page.click(tid('daily-plan-close'))
    await waitForModal(page, false)
    await render(page, { language: 'de', plan: 'active', scenario: 'ready' })
    focused = await focusButton(page)
    await page.keyboard.press(' ')
    await page.waitForTimeout(300)
    check('keyboard: Space opens the plan menu', focused === 'daily-plan-pill' && (await summaryOpen(page)))
    await page.keyboard.press('Escape')

    // --- After work: neutral, still clickable, dialog explains the whole-day budget.
    await render(page, { language: 'de', plan: 'none', scenario: 'after' })
    s = await lineState(page)
    check(
        'after work: "Feierabend · Tag planen", grey outline',
        words(s) === 'Feierabend · Tag planen' && s.border !== 'rgb(0, 127, 255)',
        `${words(s)} / ${s.border}`
    )
    await shoot(
        page,
        'desktop-after-work',
        'Nach Feierabend: neutral grau „☾ Feierabend · Tag planen“ – weiter klickbar.'
    )
    await page.click(BUTTON)
    await waitForModal(page)
    const afterNote = await textOf(page, 'daily-plan-header-note')
    check(
        'after work: click opens the dialog; it says the plan uses the whole day',
        /Feierabend/.test(afterNote) && /ganzen Tages/.test(afterNote),
        afterNote
    )
    await shoot(
        page,
        'dialog-after-work',
        'Dialog nach Feierabend: Kopfzeile zeigt „Feierabend“, geplant wird trotzdem mit dem Arbeitsbudget des ganzen Tages.',
        { clip: 'page', group: 'Dialog' }
    )
    await page.click(tid('daily-plan-close'))
    await waitForModal(page, false)
    await render(page, { language: 'de', plan: 'active', scenario: 'after' })
    s = await lineState(page)
    check(
        'after work + plan: "Feierabend · Plan 2/5 offen ▾"',
        words(s) === 'Feierabend · Plan 2/5 offen' && s.arrowDown,
        words(s)
    )
    await shoot(page, 'desktop-after-work-plan', 'Feierabend mit aktivem Plan: „☾ Feierabend · Plan 2/5 offen ▾“.')

    // --- Calendar states and 0h.
    const STATES = [
        ['zero', '0h frei · Tag planen', '0h: Meetings füllen den Rest – „0h frei“, nicht „Feierabend“.'],
        ['calLoading', '… · Tag planen', 'Kalender lädt: „…“ gedimmt, keine Zahl.'],
        ['syncing', '1h 30m frei · Tag planen', 'Sync läuft: Zahl gedimmt (Hinweis im Tooltip).'],
        ['failed', '1h 30m frei · Tag planen', 'Sync fehlgeschlagen: oranges Warnsymbol neben der Zahl.'],
        ['unavailable', 'Kalender nicht verfügbar · Tag planen', 'Kalenderdaten nicht lesbar: Warnung statt Zahl.'],
        ['nocal', 'Tag planen', 'Kein Kalender verbunden: nur „☀ Tag planen“ (Verbinden im Dialog).'],
        ['settingsLoading', '… · Tag planen', 'Arbeitszeit lädt noch: „…“.'],
    ]
    for (const [scenario, expected, caption] of STATES) {
        await render(page, { language: 'de', plan: 'none', scenario })
        s = await lineState(page)
        check(`state ${scenario}: "${expected}"`, words(s) === expected, words(s))
        await shoot(page, `desktop-state-${scenario}`, caption, { group: 'Zustände' })
    }
    await render(page, { language: 'de', plan: 'none', scenario: 'failed' })
    check('sync failed: warning icon visible', await page.isVisible(tid('meeting-time-failed')))
    await render(page, { language: 'de', plan: 'none', scenario: 'nocal' })
    await page.click(BUTTON)
    await waitForModal(page)
    check(
        'no calendar: click opens the dialog with the connect banner',
        await page.isVisible(tid('daily-plan-connect-calendar-banner'))
    )
    await page.click(tid('daily-plan-close'))
    await waitForModal(page, false)

    // --- Languages (full form).
    for (const [language, none, active] of [
        ['en', '1h 30m free · Plan my day', '1h 30m free · Plan 2/5 left'],
        ['es', '1h 30m libre · Planificar mi día', '1h 30m libre · Plan 2/5 pendientes'],
    ]) {
        await render(page, { language, plan: 'none', scenario: 'ready' })
        check(`${language}: "${none}"`, words(await lineState(page)) === none, words(await lineState(page)))
        await render(page, { language, plan: 'active', scenario: 'ready' })
        check(`${language}: "${active}"`, words(await lineState(page)) === active, words(await lineState(page)))
        await shoot(page, `desktop-${language}-plan-active`, `${language.toUpperCase()}: „${active} ▾“.`, {
            group: 'Sprachen',
        })
        await render(page, { language, plan: 'none', scenario: 'after' })
        await shoot(
            page,
            `desktop-${language}-after`,
            `${language.toUpperCase()} nach Feierabend: „${words(await lineState(page))}“.`,
            { group: 'Sprachen' }
        )
    }

    // --- Narrow desktop line (Both mode beside the chat): one-row line.
    for (const [lineWidth, expected] of [
        [540, '1h 30m frei · Plan 2/5 offen'],
        [420, '1h 30m · 2/5'],
    ]) {
        await render(page, { language: 'de', plan: 'active', scenario: 'ready', lineWidth })
        s = await lineState(page)
        check(
            `narrow desktop line ${lineWidth}px: "${expected}", fits beside the title`,
            words(s) === expected && buttonFits(s) && !s.titleTruncated,
            words(s)
        )
        await shoot(
            page,
            `narrow-line-${lineWidth}`,
            `Schmale Zeile ${lineWidth}px (z. B. Both-Modus): „${expected} ▾“.`,
            { group: 'Schmal' }
        )
    }

    // --- Dark mode.
    await render(page, { language: 'de', plan: 'active', scenario: 'ready', mode: 'dark' })
    await shoot(page, 'dark-plan-active', 'Dark Mode: aktiver Plan.', { group: 'Sprachen' })
    await render(page, { language: 'de', plan: 'none', scenario: 'after', mode: 'dark' })
    await shoot(page, 'dark-after-work', 'Dark Mode: Feierabend.', { group: 'Sprachen' })
    await page.context().close()
}

async function phones(browser, base, problems) {
    const PHONES = [
        [430, '1h 30m · Planen', '1h 30m · 2/5', 'Feierabend · Planen', 'compact'],
        [390, '1h 30m · Planen', '1h 30m · 2/5', 'Feierabend', 'compact'],
        [360, '1h 30m', '1h 30m', 'Feierabend', 'minimal'],
        [320, '1h 30m', '1h 30m', 'Feierabend', 'minimal'],
    ]
    for (const [width, none, active, after, form] of PHONES) {
        const page = await h.newPage(browser, base, { width, height: 760 }, problems, {
            hasTouch: true,
            isMobile: true,
        })
        for (const [plan, scenario, expected] of [
            ['none', 'ready', none],
            ['active', 'ready', active],
            ['none', 'after', after],
        ]) {
            await render(page, { language: 'de', plan, scenario })
            const s = await lineState(page)
            const signal = expected.includes('·') || s.arrowRight || s.arrowDown
            check(
                `${width}px ${plan}/${scenario}: "${expected}" (${form}), visible action signal, fits, ≥32px high`,
                words(s) === expected && signal && buttonFits(s) && s.button.height >= 32,
                `${words(s)} | arrow ${s.arrowRight ? '›' : s.arrowDown ? '▾' : '-'} | h ${s.button.height} | title ${s.titleTruncated ? 'truncated' : 'ok'}`
            )
            await shoot(
                page,
                `phone-${width}-${plan}-${scenario}`,
                `${width}px, ${plan === 'active' ? 'aktiver Plan' : scenario === 'after' ? 'nach Feierabend' : 'kein Plan'}: „${words(s)}${s.arrowRight ? ' ›' : s.arrowDown ? ' ▾' : ''}“.`,
                { group: 'Schmal' }
            )
        }
        // Touch: a tap opens the dialog (sheet on phones) or the plan menu.
        await render(page, { language: 'de', plan: 'none', scenario: 'ready' })
        await page.tap(BUTTON)
        await page.waitForTimeout(400)
        check(`${width}px: tap opens the planning dialog`, await modalOpen(page))
        if (width === 390)
            await shoot(page, 'phone-390-dialog', '390px: Tippen öffnet den Planungsdialog als Sheet.', {
                clip: 'page',
                group: 'Dialog',
            })
        await render(page, { language: 'de', plan: 'active', scenario: 'ready' })
        await page.tap(BUTTON)
        await page.waitForTimeout(400)
        check(`${width}px: tap with a plan opens the plan menu`, await summaryOpen(page))
        if (width === 360)
            await shoot(page, 'phone-360-plan-menu', '360px: Tippen mit aktivem Plan öffnet das Plan-Menü (Sheet).', {
                clip: 'page',
                group: 'Dialog',
            })
        if (width === 390) {
            for (const language of ['en', 'es']) {
                await render(page, { language, plan: 'active', scenario: 'ready' })
                const s = await lineState(page)
                check(`390px ${language}: compact "${words(s)}" fits`, buttonFits(s), words(s))
                await shoot(page, `phone-390-${language}`, `390px ${language.toUpperCase()}: „${words(s)} ▾“.`, {
                    group: 'Sprachen',
                })
            }
        }
        await page.context().close()
    }
}

function writeArtifact() {
    if (!h.SHOT_DIR) return
    const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const groups = ['Header', 'Zustände', 'Schmal', 'Sprachen', 'Dialog']
    const titles = {
        Header: 'Kopfzeile „Alle Projekte“ (Desktop)',
        Zustände: 'Kalenderzustände und 0h',
        Schmal: 'Schmale Breiten und Handy',
        Sprachen: 'Sprachen und Dark Mode',
        Dialog: 'Dialog, Plan-Popover und Touch',
    }
    const passed = h.results.filter(result => result.ok).length
    const mr = process.env.MR_URL
    const html = `<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AT-3315 Review – Restzeit und „Tag planen“ als ein Button</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;margin:0;background:#f5f7fa;color:#1f2937}
main{max-width:1100px;margin:0 auto;padding:24px}
h1{font-size:22px;margin:0 0 6px} h2{font-size:17px;margin:32px 0 12px;border-bottom:1px solid #d6dde5;padding-bottom:6px}
p.lead{color:#4e5d78;margin:0 0 12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(480px,1fr));gap:16px}
.grid.wide{grid-template-columns:1fr}
figure{margin:0;background:#fff;border:1px solid #e1e6ec;border-radius:10px;padding:10px}
figure img{max-width:100%;display:block;border-radius:6px;border:1px solid #eef1f4}
figcaption{font-size:13px;color:#4e5d78;margin-top:6px}
table{border-collapse:collapse;font-size:13px;background:#fff;width:100%}
td{border-bottom:1px solid #eef1f4;padding:4px 8px;vertical-align:top} td.ok{color:#2b8a3e;width:40px} td.fail{color:#c92a2a;width:40px}
.mr{display:inline-block;background:#007fff;color:#fff;padding:6px 12px;border-radius:14px;text-decoration:none;font-size:14px}
details{margin-top:8px}
</style></head><body><main>
<h1>AT-3315 – Variante A: Restzeit und „Tag planen“ als ein Button</h1>
<p class="lead">Echte Komponenten (AllProjectsLine, Plan-Button, Planungsdialog, Plan-Popover) in Chromium, synthetische Daten, Netz blockiert. ${passed}/${h.results.length} Browser-Checks bestanden.</p>
${mr ? `<p><a class="mr" href="${esc(mr)}">Merge Request öffnen</a></p>` : ''}
${groups
    .map(group => {
        const list = h.shots.filter(shot => shot.group === group)
        if (!list.length) return ''
        const wide = group === 'Dialog'
        return `<h2>${esc(titles[group])}</h2><div class="grid${wide ? ' wide' : ''}">${list
            .map(
                shot =>
                    `<figure><img src="${esc(shot.file)}" alt="${esc(shot.caption)}" loading="lazy"><figcaption>${esc(shot.caption)}</figcaption></figure>`
            )
            .join('')}</div>`
    })
    .join('\n')}
<h2>Browser-Checks (browser-tests/at3315)</h2>
<details open><summary>${passed}/${h.results.length} bestanden</summary><table>${h.results
        .map(
            result =>
                `<tr><td class="${result.ok ? 'ok' : 'fail'}">${result.ok ? '✓' : '✗'}</td><td>${esc(result.name)}${result.detail ? `<br><small>${esc(result.detail)}</small>` : ''}</td></tr>`
        )
        .join('')}</table></details>
</main></body></html>`
    fs.writeFileSync(path.join(h.SHOT_DIR, 'index.html'), html)
}

async function main() {
    if (!process.argv.includes('--skip-build')) h.build()
    if (h.SHOT_DIR) fs.mkdirSync(h.SHOT_DIR, { recursive: true })
    const server = await h.serve()
    const base = `http://127.0.0.1:${server.address().port}/`
    const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
    const browser = await chromium.launch({ args: ['--no-sandbox'] })
    const problems = { network: [], console: [] }
    try {
        await desktop(browser, base, problems)
        await phones(browser, base, problems)
    } finally {
        await browser.close()
        server.close()
    }
    check('no request left 127.0.0.1', problems.network.length === 0, problems.network.slice(0, 3).join(', '))
    const errors = problems.console.filter(message => !NOISE.some(pattern => pattern.test(message)))
    check('no unexpected console errors', errors.length === 0, errors.slice(0, 3).join(' | ').slice(0, 300))
    writeArtifact()
    const failed = h.results.filter(result => !result.ok)
    console.log(`\n${h.results.length - failed.length}/${h.results.length} checks passed`)
    if (failed.length) process.exit(1)
}

module.exports = { main }
