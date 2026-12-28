const fs = require('fs')
const path = require('path')

import { CONTENT_MARGIN, CONTENT_MARGIN_TABLET } from '../styles/global'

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
            /\.anna-zoom-active \.anna-composer\s*\{[^}]*padding-bottom:\s*min\(12px,\s*max\(8px,\s*env\(safe-area-inset-bottom,\s*0px\)\)\);/
        )
    })

    it('uses symmetric airy outer margins and a wider 1040px column in desktop assistant-only mode', () => {
        expect(css).toMatch(
            /\.anna-shell\.anna-one-card\.anna-chat-only\s*\{[^}]*--anna-chat-only-margin:\s*max\(clamp\(24px,\s*3\.5%,\s*56px\),\s*calc\(\(100% - 1280px\) \/ 2\)\);/
        )
        expect(css).toMatch(
            /\.anna-chat-only \.anna-messages\s*\{[^}]*padding:\s*24px max\(36px,\s*calc\(\(100% - 1040px\) \/ 2\)\) 28px;/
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
        expect(inCard('\\.anna-composer-field')).toMatch(/border-width:\s*1px 0 0;/)
        expect(inCard('\\.anna-composer-field')).toMatch(/border-radius:\s*20px 20px 13px 13px;/)
        // The card clips, so the focus ring has to be inside the field.
        expect(inCard('\\.anna-composer-field:focus-within')).toMatch(/box-shadow:\s*inset /)
    })
})
