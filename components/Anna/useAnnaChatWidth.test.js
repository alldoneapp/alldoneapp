import React, { useRef } from 'react'
import { act, render } from '@testing-library/react'

import useAnnaChatWidth from './useAnnaChatWidth'

const originalWidth = window.innerWidth
const originalHeight = window.innerHeight
let result
const Probe = () => {
    const layout = useRef(null)
    result = useAnnaChatWidth('u1', layout)
    return <main ref={layout} />
}
// The chat card's measured width; jsdom lays nothing out.
let layoutWidth
let layoutLeft
beforeEach(() => {
    layoutLeft = 0
    window.innerWidth = 1200
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
        return { width: this.tagName === 'MAIN' ? layoutWidth : 0, left: this.tagName === 'MAIN' ? layoutLeft : 0 }
    })
})
afterEach(() => {
    window.innerWidth = originalWidth
    window.innerHeight = originalHeight
    delete window.matchMedia
    jest.restoreAllMocks()
})

/**
 * AT-3121: Anna alone beside the "Anna on top" sidebar keeps Alldone's side margins, which narrow her
 * card by far more than the one card's 10px gutters. Both must still open where it did, so that room
 * counts as available.
 */
describe('useAnnaChatWidth with Anna alone beside the shell sidebar', () => {
    // A 1200px window: Both needs 750px of room (chat 340 + divider 14 + Alldone 360 + frame 36). The
    // chat card measures 700px with 40px side margins, 760px with the one card's 10px gutters.
    it('counts Alldone’s side margins as room for the chat beside Alldone', () => {
        layoutWidth = 700
        render(
            <div
                className="anna-shell anna-shell-owns-sidebar anna-chat-only"
                style={{ '--anna-shell-content-margin': '40px' }}
            >
                <Probe />
            </div>
        )
        expect(result.splitFits).toBe(true)
        expect(result.windowWidth).toBe(1200)
    })

    it('adds nothing in the other layouts', () => {
        layoutWidth = 700
        render(
            <div className="anna-shell anna-chat-only" style={{ '--anna-shell-content-margin': '40px' }}>
                <Probe />
            </div>
        )
        expect(result.splitFits).toBe(false)
    })
})

/**
 * 2026-12-11 (iPhone Duo P2): Alldone may take its phone layout beside the chat, so Both opens on the
 * inner display in landscape with the sidebar collapsed. The widths are the ones measured there.
 */
describe('useAnnaChatWidth on the iPhone Duo', () => {
    it('fits Both on the inner display in landscape beside the collapsed sidebar', () => {
        window.innerWidth = 951
        layoutWidth = 791
        render(<Probe />)
        expect(result.splitFits).toBe(true)
        // Alldone keeps at least a small phone's width (360px) inside its 28px frame.
        expect(result.maximum).toBe(791 - 14 - 360 - 28)
    })

    it('keeps one card in portrait and beside the expanded sidebar', () => {
        window.innerWidth = 669
        layoutWidth = 669 - 56 - 84
        render(<Probe />)
        expect(result.splitFits).toBe(false)
        window.innerWidth = 951
        layoutWidth = 791 - 207
        render(<Probe />)
        expect(result.splitFits).toBe(false)
    })

    it('still keeps one card in a 1000px desktop window beside the expanded sidebar', () => {
        window.innerWidth = 1000
        layoutWidth = 1000 - 263
        render(<Probe />)
        expect(result.splitFits).toBe(false)
    })
})

/**
 * 2026-12-11 (iPhone Duo P2): on the inner display Both splits at the fold (475.5px), so each card
 * keeps its own half. The layout's box is the one measured there: right of the 56px rail, up to the
 * 84px status-bar column.
 */
describe('useAnnaChatWidth at the iPhone Duo fold', () => {
    const unfold = ({ coarse = true } = {}) => {
        window.innerWidth = 951
        window.innerHeight = 669
        window.matchMedia = jest.fn(query => ({ matches: coarse && query === '(pointer: coarse)' }))
        layoutLeft = 56
        layoutWidth = 811
    }

    it('puts the middle of the divider on the fold', () => {
        unfold()
        render(<Probe />)
        expect(result.onFold).toBe(true)
        // The chat column ends half a divider (7px) before the fold.
        expect(result.width).toBe(475.5 - 56 - 7)
        expect(result.foldOffset).toBe(475.5 - 56)
    })

    it('keeps the saved width in a desktop window of the same size', () => {
        unfold({ coarse: false })
        render(<Probe />)
        expect(result.onFold).toBe(false)
        expect(result.foldOffset).toBeNull()
        expect(result.width).toBe(Math.min(420, result.maximum))
    })

    // Unfolding resizes the layout before WebKit publishes the window's new width.
    it('finds the fold once the window width settles after an unfold', () => {
        jest.useFakeTimers()
        try {
            unfold()
            window.innerWidth = 466
            render(<Probe />)
            expect(result.onFold).toBe(false)
            act(() => {
                window.dispatchEvent(new Event('resize'))
                window.innerWidth = 951
                jest.advanceTimersByTime(300)
            })
            expect(result.onFold).toBe(true)
        } finally {
            jest.useRealTimers()
        }
    })

    it('does not split at the fold where Both does not fit', () => {
        unfold()
        layoutLeft = 263
        layoutWidth = 951 - 263 - 84
        render(<Probe />)
        expect(result.splitFits).toBe(false)
        expect(result.onFold).toBe(false)
    })
})
