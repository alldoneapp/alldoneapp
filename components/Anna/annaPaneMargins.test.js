const fs = require('fs')
const path = require('path')

import { CONTENT_MARGIN, CONTENT_MARGIN_TABLET } from '../styles/global'
import { ANNA_THEME_VARIABLES } from './annaThemeVariables'

// AT-3121: Alldone beside the chat with the "Anna on top" sidebar uses its pane's full width. The main
// views take their side margins from CSS variables with the old numbers as fallback, and only that
// pane sets them. jsdom does no cascade, so this pins the rules; AnnaShell.test.js pins the markup.
const css = fs.readFileSync(path.join(__dirname, 'anna.css'), 'utf8')
const rule = selector =>
    css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? null

describe('the main views’ side margins', () => {
    it('keep 104px and 56px wherever nothing sets them', () => {
        expect(CONTENT_MARGIN).toBe('var(--ad-content-margin, 104px)')
        expect(CONTENT_MARGIN_TABLET).toBe('var(--ad-content-margin-tablet, 56px)')
    })

    it('shrink to 16px only in the pane beside the chat without its own sidebar', () => {
        const pane = rule('.anna-shell.anna-workspace-no-sidebar .anna-workspace-content')
        expect(pane).toMatch(/--ad-content-margin:\s*16px;/)
        expect(pane).toMatch(/--ad-content-margin-tablet:\s*16px;/)
        expect(css.match(/--ad-content-margin:/g)).toHaveLength(1)
    })

    it('gives the screen’s X its own bar above the screen', () => {
        expect(rule('.anna-stage-bar')).toMatch(/flex:\s*none;/)
        expect(rule('.anna-stage-close')).not.toMatch(/position:\s*absolute/)
    })

    it('caps the framed chat card composer bottom padding at 12px instead of stacking full safe-area-inset-bottom on top of the card margin', () => {
        expect(css).toMatch(
            /\.anna-zoom-active \.anna-composer\s*\{[^}]*padding-bottom:\s*min\(12px,\s*max\(8px,\s*var\(--anna-safe-bottom\)\)\);/
        )
    })

    it('uses symmetric airy outer margins and a wider 1040px column in desktop assistant-only mode', () => {
        expect(css).toMatch(
            /\.anna-shell\.anna-one-card\.anna-chat-only\s*\{[^}]*--anna-chat-only-margin:\s*max\(clamp\(24px,\s*3\.5%,\s*56px\),\s*calc\(\(100% - 1280px\) \/ 2\)\);/
        )
        expect(css).toMatch(
            /\.anna-chat-only \.anna-messages\s*\{[^}]*padding:\s*24px max\(36px,\s*calc\(\(100% - 1040px\) \/ 2\)\) 36px;/
        )
        expect(css).toMatch(/\.anna-chat-only \.anna-composer\s*\{[^}]*max-width:\s*1040px;/)
    })

    it('makes the composer in assistant-only mode as wide as the top bar: full width at the end of the card, round on top', () => {
        const inCard = selector =>
            css.match(
                new RegExp(`\\n    \\.anna-shell\\.anna-one-card\\.anna-chat-only ${selector}\\s*\\{([^}]*)\\}`)
            )?.[1] ?? null
        // The strip and the card share one side margin, so a full-width composer ends at the strip's edges.
        expect(inCard('> \\.anna-strip')).toMatch(/margin-left:\s*var\(--anna-chat-only-margin\);/)
        expect(inCard('> \\.anna-layout')).toMatch(/margin:\s*20px var\(--anna-chat-only-margin\) 16px;/)
        expect(inCard('\\.anna-composer')).toMatch(/width:\s*100%;\s*max-width:\s*none;/)
        expect(inCard('\\.anna-composer-field')).toMatch(/border-width:\s*0;/)
        expect(inCard('\\.anna-composer-field')).toMatch(/border-radius:\s*20px 20px 13px 13px;/)
        // The card clips, so the focus ring has to be inside the field.
        expect(inCard('\\.anna-composer-field:focus-within')).toMatch(/box-shadow:\s*inset /)
    })

    it('dissolves the messages at the composer as at the top, with no gap between the two', () => {
        const rule = selector => css.match(new RegExp(`\\n${selector} \\{([^}]*)\\}`))?.[1] ?? ''
        const stops = text => text.match(/linear-gradient\(\s*to \w+,([\s\S]*?)\n    \);/)[1]
        const top = rule('\\.anna-conversation::before')
        const bottom = rule('\\.anna-messages-fade::before')
        expect(stops(bottom)).toBe(stops(top))
        for (const height of [top, bottom]) expect(height).toMatch(/height: 32px;/)
        expect(rule('\\.anna-messages-fade')).toMatch(/height: 0;/)
        expect(rule('\\.anna-composer')).toMatch(/padding: 0 0 max\(8px/)
    })

    it('AT-3389: with the software keyboard up, the log ends closer to the composer and the fade shrinks with it', () => {
        const scope = '.app-keyboard-visible .anna-conversation >'
        const compact = css.replace(/\s+/g, ' ')
        // The last card's own 8px margin comes on top of the padding, so it ends where the fade starts.
        expect(rule('.anna-activity-notice')).toMatch(/margin: 8px 0;/)
        expect(compact).toContain(`${scope} .anna-messages { padding-bottom: 8px; }`)
        expect(compact).toContain(`${scope} .anna-messages-fade::before { height: 16px; }`)
        // AT-3397: "Unread only" would cover the last card in that room, so it waits for the keyboard to close.
        // `.anna-shell` in the selector: it has to win over the pill's own `display`.
        expect(compact).toContain(
            '.app-keyboard-visible .anna-shell .anna-chat-pills > .anna-unread-pill { display: none; }'
        )
    })

    it('AT-3397: gives the home indicator no room while the software keyboard covers it', () => {
        expect(rule('.anna-shell')).toMatch(/--anna-safe-bottom: env\(safe-area-inset-bottom, 0px\);/)
        expect(rule('.app-keyboard-visible .anna-shell')).toMatch(/--anna-safe-bottom: 0px;/)
        expect(rule('.anna-composer')).toMatch(/padding: 0 0 max\(8px, var\(--anna-safe-bottom\)\);/)
        // Every other rule reads the variable; one that read env() itself would keep the gap.
        expect(css.match(/env\(safe-area-inset-bottom/g)).toHaveLength(1)
    })

    it('AT-3397: on phones the text starts 8px below the top of the composer, for a call in it too', () => {
        expect(rule('.anna-composer')).toMatch(/--anna-composer-top: 14px;/)
        expect(css).toMatch(/\n    \.anna-composer \{\s*margin: 0 14px;[^}]*--anna-composer-top: 8px;/)
        for (const box of ['.anna-composer-field', '.anna-call-audio'])
            expect(rule(box)).toMatch(/padding: var\(--anna-composer-top\) 12px 10px;/)
    })

    it("gives the composer the top bar's grey and shadow, without a line, and marks the focus with the strong blue ring only", () => {
        const rule = selector => css.match(new RegExp(`\\n\\.anna-composer-field${selector} \\{([^}]*)\\}`))?.[1] ?? ''
        expect(css).toMatch(/\.anna-strip \{[^}]*background: var\(--ad-GraySidebar, #f5f5f5\);/)
        expect(ANNA_THEME_VARIABLES['--anna-composer-surface']).toBe('var(--ad-GraySidebar)')
        expect(rule('')).toMatch(/--anna-surface: var\(--anna-composer-surface\);/)
        expect(rule('')).toMatch(/background: var\(--anna-surface\);/)
        const shadow = css.match(/\.anna-chat-only > \.anna-strip \{[^}]*(box-shadow: [^;]*;)/)[1]
        expect(shadow).toMatch(/0 0 6px/)
        expect(rule('')).toContain(shadow)
        expect(rule('')).toMatch(/border: 1px solid transparent;/)
        expect(rule(':focus-within')).toMatch(/border-color: var\(--anna-composer-ring\);/)
        expect(rule(':focus-within')).not.toMatch(/background/)
        expect(css).toMatch(/box-shadow: inset 0 0 0 2px var\(--anna-composer-ring\);/)
    })
})
