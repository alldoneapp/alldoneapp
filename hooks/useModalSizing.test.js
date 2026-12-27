import React from 'react'
import renderer, { act } from 'react-test-renderer'

import useModalSizing, { isSheetPresentation } from './useModalSizing'
import {
    MODAL_EDGE_GAP,
    MODAL_SHEET_BREAKPOINT,
    MODAL_WIDTH_L,
    MODAL_WIDTH_M,
    MODAL_WIDTH_S,
    MODAL_WIDTH_WIDE_MAX,
} from '../components/styles/modals'
import { setWorkspaceViewport } from '../utils/workspaceViewport'

let latest

function Probe(props) {
    latest = useModalSizing(props)
    return null
}

const renderProbe = props => {
    let tree
    act(() => {
        tree = renderer.create(<Probe {...props} />)
    })
    return tree
}

const setWindowSize = (width, height) => {
    window.innerWidth = width
    window.innerHeight = height
    act(() => {
        window.dispatchEvent(new Event('resize'))
    })
}

describe('useModalSizing', () => {
    const originalInnerWidth = window.innerWidth
    const originalInnerHeight = window.innerHeight

    afterEach(() => {
        window.innerWidth = originalInnerWidth
        window.innerHeight = originalInnerHeight
        delete window.visualViewport
        jest.restoreAllMocks()
        latest = undefined
    })

    const mockSafeAreaInsets = ({ top, right, bottom, left }) => {
        const nativeGetComputedStyle = window.getComputedStyle.bind(window)
        jest.spyOn(window, 'getComputedStyle').mockImplementation(element => {
            if (element.hasAttribute('data-safe-area-inset-probe')) {
                return {
                    paddingTop: `${top}px`,
                    paddingRight: `${right}px`,
                    paddingBottom: `${bottom}px`,
                    paddingLeft: `${left}px`,
                }
            }
            return nativeGetComputedStyle(element)
        })
    }

    it('uses the width scale on desktop and is not a sheet', () => {
        window.innerWidth = 1024
        window.innerHeight = 768
        const tree = renderProbe()
        expect(latest.isSheet).toBe(false)
        expect(latest.width).toBe(MODAL_WIDTH_M)
        expect(latest.maxHeight).toBe(768 - MODAL_EDGE_GAP * 2)
        tree.unmount()
    })

    it('honors the requested size on desktop', () => {
        window.innerWidth = 1024
        window.innerHeight = 768
        const tree = renderProbe({ size: 'S' })
        expect(latest.width).toBe(MODAL_WIDTH_S)
        tree.unmount()
    })

    it('goes full width below the sheet breakpoint', () => {
        window.innerWidth = MODAL_SHEET_BREAKPOINT - 140
        window.innerHeight = 700
        const tree = renderProbe()
        expect(latest.isSheet).toBe(true)
        expect(latest.width).toBe(MODAL_SHEET_BREAKPOINT - 140 - MODAL_EDGE_GAP * 2)
        tree.unmount()
    })

    it('clamps a large size to the window on narrow desktops', () => {
        window.innerWidth = 700
        window.innerHeight = 700
        const tree = renderProbe({ size: 'XL' })
        expect(latest.isSheet).toBe(false)
        expect(latest.width).toBe(700 - MODAL_EDGE_GAP * 2)
        tree.unmount()
    })

    it('subtracts iOS safe areas from popup width and height', () => {
        window.innerWidth = 500
        window.innerHeight = 800
        mockSafeAreaInsets({ top: 47, right: 7, bottom: 34, left: 11 })

        const tree = renderProbe()

        expect(latest.safeAreaInsets).toEqual({ top: 47, right: 7, bottom: 34, left: 11 })
        expect(latest.width).toBe(500 - 11 - 7 - MODAL_EDGE_GAP * 2)
        expect(latest.maxHeight).toBe(800 - 47 - 34 - MODAL_EDGE_GAP * 2)
        tree.unmount()
    })

    it('drops the bottom safe area under a keyboard that shrank the layout itself (iOS 27.3)', async () => {
        window.innerWidth = 466
        window.innerHeight = 306
        mockSafeAreaInsets({ top: 0, right: 84, bottom: 34, left: 0 })
        document.documentElement.classList.add('app-keyboard-visible')
        try {
            const tree = renderProbe()
            expect(latest.keyboardInset).toBe(0)
            expect(latest.keyboardVisible).toBe(true)
            expect(latest.safeAreaInsets).toEqual({ top: 0, right: 84, bottom: 0, left: 0 })
            expect(latest.maxHeight).toBe(306 - MODAL_EDGE_GAP * 2)

            // Keyboard closed: the home indicator is back.
            await act(async () => {
                document.documentElement.classList.remove('app-keyboard-visible')
            })
            expect(latest.safeAreaInsets.bottom).toBe(34)
            tree.unmount()
        } finally {
            document.documentElement.classList.remove('app-keyboard-visible')
        }
    })

    it('reacts to window resize', () => {
        window.innerWidth = 1024
        window.innerHeight = 768
        const tree = renderProbe()
        expect(latest.isSheet).toBe(false)
        setWindowSize(500, 700)
        expect(latest.isSheet).toBe(true)
        expect(latest.width).toBe(500 - MODAL_EDGE_GAP * 2)
        expect(latest.maxHeight).toBe(700 - MODAL_EDGE_GAP * 2)
        tree.unmount()
    })

    it('subtracts the visual-viewport keyboard inset from maxHeight and follows its changes', () => {
        const listeners = {}
        window.innerWidth = 390
        window.innerHeight = 800
        window.visualViewport = {
            height: 400,
            offsetTop: 0,
            addEventListener: (type, cb) => {
                listeners[type] = cb
            },
            removeEventListener: () => {},
        }
        const tree = renderProbe()
        // inset = 800 - (400 + 0) = 400 >= the open threshold
        expect(latest.keyboardInset).toBe(400)
        expect(latest.maxHeight).toBe(800 - 400 - MODAL_EDGE_GAP * 2)

        window.visualViewport.height = 800
        act(() => {
            listeners.resize()
        })
        expect(latest.keyboardInset).toBe(0)
        expect(latest.maxHeight).toBe(800 - MODAL_EDGE_GAP * 2)
        tree.unmount()
    })

    it('treats a small inset (collapsing URL bar) as no keyboard', () => {
        window.innerWidth = 390
        window.innerHeight = 800
        window.visualViewport = {
            height: 750,
            offsetTop: 0,
            addEventListener: () => {},
            removeEventListener: () => {},
        }
        const tree = renderProbe()
        expect(latest.keyboardInset).toBe(0)
        expect(latest.maxHeight).toBe(800 - MODAL_EDGE_GAP * 2)
        tree.unmount()
    })

    it('sizes WIDE modals to 2/3 of the viewport on tablet/desktop, floored at L and capped at 960px', () => {
        window.innerHeight = 900

        // Phone: full available width minus edge gaps
        window.innerWidth = 390
        const phoneTree = renderProbe({ size: 'WIDE' })
        expect(latest.isSheet).toBe(true)
        expect(latest.width).toBe(390 - MODAL_EDGE_GAP * 2)
        phoneTree.unmount()

        // Narrow desktop right above sheet breakpoint: clamped to available width (no cliff)
        window.innerWidth = 640
        const narrowTree = renderProbe({ size: 'WIDE' })
        expect(latest.isSheet).toBe(false)
        expect(latest.width).toBe(640 - MODAL_EDGE_GAP * 2)
        narrowTree.unmount()

        // Tablet where 2/3 < L: floored at MODAL_WIDTH_L
        window.innerWidth = 768
        const tabletTree = renderProbe({ size: 'WIDE' })
        expect(latest.width).toBe(MODAL_WIDTH_L)
        tabletTree.unmount()

        // Mid/large desktop: exact 2/3 of viewport width
        window.innerWidth = 1024
        const desktopTree = renderProbe({ size: 'WIDE' })
        expect(latest.width).toBe(Math.round((1024 * 2) / 3))
        setWindowSize(1280, 900)
        expect(latest.width).toBe(Math.round((1280 * 2) / 3))
        setWindowSize(1440, 900)
        expect(latest.width).toBe(MODAL_WIDTH_WIDE_MAX)

        // Ultrawide: capped at MODAL_WIDTH_WIDE_MAX (960px)
        setWindowSize(1920, 1080)
        expect(latest.width).toBe(MODAL_WIDTH_WIDE_MAX)
        desktopTree.unmount()
    })
})

// Popups take the sheet on a phone-width window, and on compact touch displays: the
// iPhone Duo's inner display (951x669) kept a desktop popover there, which the keyboard cut off at
// both ends (2026-12-14).
describe('isSheetPresentation', () => {
    const originalMatchMedia = window.matchMedia
    const originalInnerHeight = window.innerHeight

    const setScreen = ({ touch, height }) => {
        window.matchMedia = query => ({ matches: touch && query === '(pointer: coarse)' })
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
    }

    afterEach(() => {
        if (originalMatchMedia) window.matchMedia = originalMatchMedia
        else delete window.matchMedia
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalInnerHeight })
    })

    it('takes the sheet below the width breakpoint on any device', () => {
        setScreen({ touch: false, height: 900 })
        expect(isSheetPresentation(600)).toBe(true)
    })

    it('takes the sheet on the iPhone Duo inner display and on a landscape phone', () => {
        setScreen({ touch: true, height: 669 })
        expect(isSheetPresentation(951)).toBe(true)
        setScreen({ touch: true, height: 430 })
        expect(isSheetPresentation(932)).toBe(true)
    })

    it('keeps the unfolded Duo in a sheet in portrait before and during typing', () => {
        setScreen({ touch: true, height: 951 })
        expect(isSheetPresentation(669)).toBe(true)
        setScreen({ touch: true, height: 585 })
        expect(isSheetPresentation(669)).toBe(true)
    })

    it('keeps a mouse window and iPad mini in portrait on the popover path', () => {
        setScreen({ touch: false, height: 951 })
        expect(isSheetPresentation(669)).toBe(false)
        setScreen({ touch: true, height: 1133 })
        expect(isSheetPresentation(744)).toBe(false)
    })

    it('keeps the popover on an iPad in landscape', () => {
        setScreen({ touch: true, height: 744 })
        expect(isSheetPresentation(1133)).toBe(false)
    })

    it('keeps the popover in a short window with a mouse', () => {
        setScreen({ touch: false, height: 600 })
        expect(isSheetPresentation(1200)).toBe(false)
    })

    // AT-3368: global search over the assistant, whose Alldone pane is hidden or a part of the window.
    it('measures the window instead of the Alldone pane when windowScoped', () => {
        setWindowSize(1440, 900)
        act(() => setWorkspaceViewport({ top: 60, left: 860, width: 560, height: 820 }))
        try {
            renderProbe({ size: 'WIDE' })
            expect(latest).toMatchObject({ isSheet: true, windowWidth: 560, portalInsets: { left: 860 } })

            renderProbe({ size: 'WIDE', windowScoped: true })
            expect(latest).toMatchObject({
                isSheet: false,
                windowWidth: 1440,
                windowHeight: 900,
                width: MODAL_WIDTH_WIDE_MAX,
                portalInsets: { top: 0, left: 0, right: 0, bottom: 0 },
            })
        } finally {
            act(() => setWorkspaceViewport(null))
        }
    })
})
