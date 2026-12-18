jest.mock('react-native', () => ({
    Platform: { OS: 'ios' },
    StatusBar: { currentHeight: 24 },
    StyleSheet: { create: styles => styles },
}))
jest.mock('../styles/global', () => ({
    colors: { Text01: '#04142F', UtilityBlue200: '#0000FF' },
    hexColorToRGBa: (hexColor, alpha) => {
        const [r, g, b] = hexColor
            .replace('#', '')
            .match(/.{2}/g)
            .map(channel => parseInt(channel, 16))
        return `rgba(${r},${g},${b},${alpha})`
    },
}))

import { resolveColor, themed } from '../../Themes/colorMode'
import undoActionBarStyles, { getUndoOverlayPosition } from './undoActionBarStyles'
import {
    FLOATING_ACTION_SIZE,
    FLOATING_ACTION_STACK_GAP,
    FLOATING_ACTION_VIEWPORT_GAP,
} from '../UIComponents/floatingActionLayout'

describe('UndoActionBar layout', () => {
    it('aligns the banner with the task action at the bottom left', () => {
        const position = getUndoOverlayPosition()
        expect(position.left).toBe(FLOATING_ACTION_VIEWPORT_GAP)
        expect(position.bottom).toBe(FLOATING_ACTION_VIEWPORT_GAP)
        expect(position.right).toBe(FLOATING_ACTION_VIEWPORT_GAP + FLOATING_ACTION_SIZE + FLOATING_ACTION_STACK_GAP)
        expect(undoActionBarStyles.overlay.alignItems).toBe('flex-start')
        expect(undoActionBarStyles.container.marginBottom).toBeUndefined()
    })

    // <body> already pads the side insets; only the home indicator is added here,
    // exactly as for the task action beside it.
    it('keeps the banner in the safe area and leaves room for the task action in a narrow viewport', () => {
        const position = getUndoOverlayPosition({ left: 47, right: 12, bottom: 34 })
        expect(position).toEqual({
            left: FLOATING_ACTION_VIEWPORT_GAP,
            right: FLOATING_ACTION_VIEWPORT_GAP + FLOATING_ACTION_SIZE + FLOATING_ACTION_STACK_GAP,
            bottom: FLOATING_ACTION_VIEWPORT_GAP + 34,
        })
        expect(undoActionBarStyles.container.width).toBe('100%')
        expect(undoActionBarStyles.container.maxWidth).toBe(560)
    })

    // iPhone Duo, 2026-12-11: the task action sits in the status-bar column, so the bar takes its room.
    it('runs to the right gap when the task action sits in the right inset column', () => {
        expect(getUndoOverlayPosition({ right: 84, bottom: 20 })).toEqual({
            left: FLOATING_ACTION_VIEWPORT_GAP,
            right: FLOATING_ACTION_VIEWPORT_GAP,
            bottom: FLOATING_ACTION_VIEWPORT_GAP + 20,
        })
    })

    // AT-3322 follow-up: turned 180°, the closed Duo's "+" sits in the left inset column instead.
    it('runs to the right gap when the task action sits in the left inset column', () => {
        expect(getUndoOverlayPosition({ left: 84, right: 0, bottom: 20 })).toEqual({
            left: FLOATING_ACTION_VIEWPORT_GAP,
            right: FLOATING_ACTION_VIEWPORT_GAP,
            bottom: FLOATING_ACTION_VIEWPORT_GAP + 20,
        })
    })

    it('makes only the banner background 20% transparent', () => {
        expect(undoActionBarStyles.container.backgroundColor).toBe(themed.Snackbar)
        expect(resolveColor(undoActionBarStyles.container.backgroundColor, 'light')).toBe('rgba(4, 20, 47, 0.8)')
        expect(undoActionBarStyles.container.opacity).toBeUndefined()
    })

    it('stays a dark bar under its white text in dark mode', () => {
        // Text01 is near-white in dark mode; deriving the bar from it made it light grey.
        const hex = resolveColor(undoActionBarStyles.container.backgroundColor, 'dark')
        const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
        expect(Math.max(r, g, b)).toBeLessThan(100)
        expect(resolveColor(undoActionBarStyles.container.backgroundColor, 'dark')).not.toBe(
            resolveColor(themed.Surface, 'dark')
        )
        expect(undoActionBarStyles.message.color).toBe('#FFFFFF')
        // Same raised card as the popups, so the two read as one family.
        expect(resolveColor(undoActionBarStyles.container.backgroundColor, 'dark')).toBe(
            resolveColor(themed.Popup, 'dark')
        )
    })

    describe('the auto-hide countdown line (AT-2503)', () => {
        it('drains from the right edge leftwards rather than shrinking towards its own middle', () => {
            // Without this the line collapses symmetrically, which reads as a UI element being
            // removed rather than as time running out.
            expect(undoActionBarStyles.countdown.transformOrigin).toBe('left center')
        })

        it('sits on the bottom edge of the banner, spanning its full width', () => {
            expect(undoActionBarStyles.countdown.position).toBe('absolute')
            expect(undoActionBarStyles.countdown.bottom).toBe(0)
            expect(undoActionBarStyles.countdown.left).toBe(0)
            expect(undoActionBarStyles.countdown.right).toBe(0)
            expect(undoActionBarStyles.countdown.height).toBeLessThanOrEqual(3)
        })

        it('is a bare fill with no track behind it', () => {
            // A grey rail would announce a UI control in what is otherwise a sentence and a button,
            // and it would still be sitting there once the bar had emptied. Same call as AT-2404.
            const trackStyles = Object.keys(undoActionBarStyles).filter(name => /track|rail/i.test(name))
            expect(trackStyles).toEqual([])
        })

        it('is clipped to the banner corners without costing the banner its shadow', () => {
            expect(undoActionBarStyles.container.overflow).toBe('hidden')
            // `overflow` clips descendants; an element's own box-shadow is painted outside its
            // border box and is unaffected.
            expect(undoActionBarStyles.container.boxShadow).toBeDefined()
        })
    })

    describe('a long task name never hides the action (AT-2626)', () => {
        it('lets the message shrink below its longest unbreakable word', () => {
            // Without minWidth: 0 a flex item cannot shrink below its min-content width, so a
            // long link pushed the Undo button past the card's clipped edge.
            expect(undoActionBarStyles.message.flex).toBe(1)
            expect(undoActionBarStyles.message.minWidth).toBe(0)
            expect(undoActionBarStyles.message.overflowWrap).toBe('anywhere')
        })

        it('never shrinks the action', () => {
            expect(undoActionBarStyles.actionSlot.flexShrink).toBe(0)
        })
    })
})
