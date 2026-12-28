/**
 * @jest-environment jsdom
 */

// AT-3236: the object chats and the task comment popup draw their messages as the same chat
// bubbles as Assistant Mode (AT-3233). This pins the shared helper and that its geometry stays in
// step with `.anna-message` in anna.css, which styles the Assistant Mode DOM.

import fs from 'fs'
import path from 'path'

import {
    CHAT_BUBBLE_MAX_WIDTH,
    CHAT_BUBBLE_RADIUS,
    CHAT_BUBBLE_SENDER_CORNER_RADIUS,
    getChatBubbleStyle,
    isChatBubbleWorking,
    isOwnChatMessage,
} from './chatMessageBubble'
import { isAnnaMessageWorking } from '../../../Anna/annaMessageBubble'
import { ANNA_THEME_VARIABLES } from '../../../Anna/annaThemeVariables'

const annaCss = fs.readFileSync(path.join(__dirname, '../../../Anna/anna.css'), 'utf8')
const cssRule = selector => {
    const match = annaCss.match(new RegExp(`(?:^|\\n)${selector.replace(/[.-]/g, '\\$&')} \\{([^}]*)\\}`))
    return match ? match[1] : ''
}

describe('chat message bubbles (AT-3236)', () => {
    it('uses the same maximum width, radius and sender corner as Assistant Mode', () => {
        expect(annaCss).toContain(`--anna-bubble-max: ${CHAT_BUBBLE_MAX_WIDTH};`)
        const message = cssRule('.anna-message')
        expect(message).toContain(`border-radius: ${CHAT_BUBBLE_RADIUS}px;`)
        expect(message).toContain('max-width: var(--anna-bubble-max);')
        expect(cssRule('.anna-message-assistant')).toContain(
            `border-top-left-radius: ${CHAT_BUBBLE_SENDER_CORNER_RADIUS}px;`
        )
        expect(cssRule('.anna-message-user')).toContain(
            `border-top-right-radius: ${CHAT_BUBBLE_SENDER_CORNER_RADIUS}px;`
        )
    })

    it('decides a working (card instead of text) message exactly like Assistant Mode', () => {
        expect(isChatBubbleWorking).toBe(isAnnaMessageWorking)
    })

    it('treats only your own, non-assistant messages as own', () => {
        expect(isOwnChatMessage({ creatorId: 'me' }, 'me')).toBe(true)
        expect(isOwnChatMessage({ creatorId: 'me', fromAssistant: true }, 'me')).toBe(false)
        expect(isOwnChatMessage({ creatorId: 'other' }, 'me')).toBe(false)
        expect(isOwnChatMessage({ creatorId: undefined }, undefined)).toBe(false)
        expect(isOwnChatMessage(null, 'me')).toBe(false)
    })

    it('puts your own bubble on the right with the corner on its top right', () => {
        const style = getChatBubbleStyle({ own: true })
        expect(style).toEqual(
            expect.objectContaining({
                alignSelf: 'flex-end',
                maxWidth: CHAT_BUBBLE_MAX_WIDTH,
                borderTopRightRadius: CHAT_BUBBLE_SENDER_CORNER_RADIUS,
                borderTopLeftRadius: CHAT_BUBBLE_RADIUS,
                borderWidth: 1,
            })
        )
        expect(style.width).toBeUndefined()
    })

    it('puts everyone else on the left with the corner on its top left, in a different fill', () => {
        const other = getChatBubbleStyle({ own: false })
        const own = getChatBubbleStyle({ own: true })
        expect(other).toEqual(
            expect.objectContaining({
                alignSelf: 'flex-start',
                borderTopLeftRadius: CHAT_BUBBLE_SENDER_CORNER_RADIUS,
                borderTopRightRadius: CHAT_BUBBLE_RADIUS,
            })
        )
        expect(other.backgroundColor).toBeTruthy()
        expect(other.backgroundColor).not.toBe(own.backgroundColor)
    })

    it('uses the same page colours as Assistant Mode', () => {
        expect(getChatBubbleStyle({ own: false }).backgroundColor).toBe(ANNA_THEME_VARIABLES['--anna-answer'])
        expect(getChatBubbleStyle({ own: false }).borderColor).toBe(ANNA_THEME_VARIABLES['--anna-answer-border'])
        expect(getChatBubbleStyle({ own: true }).backgroundColor).toBe(ANNA_THEME_VARIABLES['--anna-own'])
    })

    it('uses theme tokens on the page and navy tones in the always-dark popup', () => {
        const page = getChatBubbleStyle({ own: false })
        const popup = getChatBubbleStyle({ own: false, palette: 'popup' })
        const popupOwn = getChatBubbleStyle({ own: true, palette: 'popup' })
        // Page colours flip with light/dark mode through CSS custom properties.
        expect(page.backgroundColor).toMatch(/^var\(--ad-/)
        expect(popup.backgroundColor).not.toBe(page.backgroundColor)
        expect(popupOwn.backgroundColor).not.toBe(popup.backgroundColor)
        expect(popup.paddingHorizontal).toBeLessThan(page.paddingHorizontal)
    })

    it('gives a working assistant message the full bubble width and no bubble of its own', () => {
        const style = getChatBubbleStyle({ own: false, working: true })
        expect(style).toEqual({
            alignSelf: 'flex-start',
            width: CHAT_BUBBLE_MAX_WIDTH,
            maxWidth: CHAT_BUBBLE_MAX_WIDTH,
            minWidth: 0,
        })
    })

    it('leaves a message that is being edited at the full row width', () => {
        expect(getChatBubbleStyle({ own: true, editing: true })).toEqual({ alignSelf: 'stretch' })
    })
})
