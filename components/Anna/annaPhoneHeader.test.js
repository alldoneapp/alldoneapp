const fs = require('fs')
const path = require('path')

// The task pill in the top bars (AnnaTopStrip, TopBarMobile). jsdom does no layout, so this pins the
// rules; AnnaShell.test.js pins the markup.
const css = fs.readFileSync(path.join(__dirname, 'anna.css'), 'utf8')
const escape = selector => selector.replace(/[.>:()+]/g, match => `\\${match}`).replace(/\s+/g, '\\s+')
const rule = (selector, source = css) =>
    source.match(new RegExp(`(?:^|\\n)\\s*${escape(selector)}\\s*\\{([^}]*)\\}`))?.[1] ?? null

describe('the task pill in the top bars', () => {
    it('shrinks with the side it stands in, and never the count', () => {
        const side = rule('.anna-strip-tasks,\n.anna-phone-tasks')
        expect(side).toMatch(/min-width:\s*0;/)
        expect(side).toMatch(/container:\s*anna-tasks \/ inline-size;/)
        expect(rule('.anna-focus')).toMatch(/max-width:\s*100%;/)
        expect(rule('.anna-focus-pill')).toMatch(/max-width:\s*100%;/)
        expect(rule('.anna-shell .anna-focus-pill .anna-focus-task')).toMatch(/flex:\s*0 1 auto;/)
        expect(rule('.anna-tasks-today-count')).toMatch(/flex:\s*none;/)
        expect(rule('.anna-focus-task,\n.anna-focus-empty-inbox')).toMatch(/max-width:\s*100%;/)
    })

    it('looks the same in every bar: a white pill with a blue border, light and dark through the tokens', () => {
        expect(rule('.anna-focus-pill')).toMatch(/background:\s*var\(--ad-Surface, #ffffff\);/)
        expect(rule('.anna-focus-pill')).toMatch(/border:\s*1px solid color-mix\(in srgb, var\(--anna-accent\) 28%/)
        // As high as the Home button in the middle (HomeButton, TopBarMobile).
        expect(rule('.anna-focus-pill')).toMatch(/height:\s*32px;/)
        // No bar has a look of its own for it.
        expect(css).not.toMatch(/\.anna-(strip|phone)-tasks \.anna-focus/)
    })

    it('reduces the focus task’s project to its dot early, and drops the icon only in a phone’s bar', () => {
        const start = css.indexOf('@container anna-tasks (max-width: 360px) {')
        expect(start).toBeGreaterThan(-1)
        const narrow = css.slice(start, css.indexOf('\n}\n', start))
        // More specific than the project's own rule, which follows later for some states.
        const project = rule('.anna-shell .anna-focus .anna-focus-pill .anna-focus-task-project', narrow)
        expect(project).toMatch(/background:\s*transparent;/)
        expect(narrow).toMatch(/\.anna-focus-task-project-name\s*\{\s*display:\s*none;/)
        expect(narrow).not.toMatch(/\.anna-focus-task > div/)
        const phoneStart = css.indexOf('@container anna-tasks (max-width: 260px) {')
        expect(phoneStart).toBeGreaterThan(start)
        const phone = css.slice(phoneStart, css.indexOf('\n}\n', phoneStart))
        expect(phone).toMatch(/\.anna-focus-task > div:has\([^{]*\{\s*display:\s*none;/)
        // Elsewhere a share of the bar's side, so a long project name leaves the task its room.
        expect(rule('.anna-focus-task-project')).toMatch(/max-width:\s*min\(160px, 33cqi\);/)
    })
})

// AT-3374: a single class loses to the shell's `button { font: inherit }`, which left the text at the
// browser's 16px. The type therefore sits on longer selectors.
describe('the type of the task pill (AT-3374)', () => {
    it('is 13px medium in every state, on selectors that beat the shell reset', () => {
        const selectors = ['.anna-shell .anna-focus-pill .anna-focus-task', '.anna-shell .anna-focus-empty-inbox']
        selectors.forEach(selector => {
            expect(rule(selector)).toMatch(/font-size:\s*13px;/)
            expect(rule(selector)).toMatch(/font-weight:\s*500;/)
            expect(rule(selector)).toMatch(/line-height:\s*18px;/)
        })
    })
})
