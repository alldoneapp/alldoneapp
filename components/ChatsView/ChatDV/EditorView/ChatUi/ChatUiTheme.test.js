import React from 'react'
import fs from 'fs'
import path from 'path'
import { render, screen } from '@testing-library/react'

import { colors } from '../../../../styles/global'
import {
    DARK_PALETTE,
    LIGHT_PALETTE,
    PAGE_PALETTE_SCOPE_ATTRIBUTE,
    contrastRatio,
    resolveColor,
} from '../../../../../Themes/colorMode'
import { CHAT_UI_ACCENT, CHAT_UI_DANGER, CHAT_UI_FILL } from './chatUiColors'
import ChatUiCard from './ChatUiCard'

jest.mock('../../../../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('./loadChatUiChart', () => ({ loadChatUiChart: () => Promise.resolve({ default: () => null }) }))

const CATALOG = 'https://alldone.app/a2ui/catalogs/chat/v1'
const eventCard = {
    version: 1,
    catalogId: CATALOG,
    createdAt: 1,
    surface: {
        version: '1.0',
        createSurface: {
            surfaceId: 'card_1',
            catalogId: CATALOG,
            components: [
                { id: 'root', component: 'Card', child: 'col' },
                { id: 'col', component: 'Column', children: ['title', 'place', 'open'] },
                { id: 'title', component: 'Text', text: 'Konzert', variant: 'title' },
                { id: 'place', component: 'Text', text: 'Musterstadt', variant: 'caption' },
                { id: 'open', component: 'Link', label: 'Öffnen', url: 'https://example.com/event' },
            ],
        },
    },
}

// AT-3350: the comment popup keeps the light palette for its content in dark mode, so a card in it
// stayed white. The card is drawn for the page and has to say so wherever it is rendered.
describe('chat cards follow the colour mode', () => {
    it('brings the page palette back inside a popup', () => {
        render(
            <div data-ad-popup="true">
                <ChatUiCard ui={eventCard} projectId="p1" objectType="tasks" objectId="t1" commentId="c1" />
            </div>
        )
        const card = screen.getByTestId('chat-ui-card')
        const scope = card.closest(`[${PAGE_PALETTE_SCOPE_ATTRIBUTE}],[data-ad-popup]`)
        expect(scope).toBe(screen.getByTestId('chat-ui-surface'))
        expect(scope.getAttribute(PAGE_PALETTE_SCOPE_ATTRIBUTE)).toBe('true')
    })

    it('keeps the light accents and reads on the dark surfaces', () => {
        expect(resolveColor(CHAT_UI_ACCENT, 'light')).toBe(colors.Primary100)
        expect(resolveColor(CHAT_UI_FILL, 'light')).toBe(colors.Primary100)
        expect(resolveColor(CHAT_UI_DANGER, 'light')).toBe(colors.UtilityRed200)
        for (const surface of [DARK_PALETTE.Surface, DARK_PALETTE.SurfaceRaised]) {
            for (const text of [CHAT_UI_ACCENT, CHAT_UI_DANGER, colors.Text01, colors.Text02, colors.Text03])
                expect(contrastRatio(resolveColor(text, 'dark'), surface)).toBeGreaterThanOrEqual(4.5)
        }
        expect(contrastRatio('#FFFFFF', resolveColor(CHAT_UI_FILL, 'dark'))).toBeGreaterThanOrEqual(4.5)
    })

    // The app hides every outline, so without this rule a focused control on a card shows nothing.
    it('draws a keyboard focus ring that stands out in both modes', () => {
        render(<ChatUiCard ui={eventCard} projectId="p1" objectType="tasks" objectId="t1" commentId="c1" />)
        expect(screen.getByTestId('chat-ui-link').matches('[data-ad-chat-ui] *')).toBe(true)
        const css = fs.readFileSync(path.join(__dirname, 'chatUi.css'), 'utf8')
        expect(css).toMatch(/\[data-ad-chat-ui\] :focus-visible \{\s+outline: 2px solid [^;]*var\(--ad-AccentText/)
        for (const palette of [LIGHT_PALETTE, DARK_PALETTE])
            expect(contrastRatio(palette.AccentText, palette.SurfaceRaised)).toBeGreaterThanOrEqual(3)
    })
})
