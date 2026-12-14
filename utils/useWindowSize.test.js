/**
 * @jest-environment jsdom
 */
import React from 'react'
import renderer, { act } from 'react-test-renderer'

import useWindowSize, { ORIENTATION_SETTLE_MS } from './useWindowSize'
import { SAFE_AREA_CHANGE_EVENT, SAFE_AREA_GENERATION_GLOBAL } from './safeAreaInsets'

const setViewport = (width, height) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
}

const renders = []

function Probe() {
    const size = useWindowSize()
    renders.push(size)
    return null
}

describe('useWindowSize', () => {
    beforeEach(() => {
        renders.length = 0
    })

    // AT-2189: modals cap themselves with `maxHeight: windowSize[1] - GAP`.
    // With the old [0, 0] seed the first render resolved that to a negative
    // (therefore ignored) max-height, so the modal was laid out at its full
    // natural height — and react-tiny-popover measures exactly then.
    it('reports the real viewport on the very first render', () => {
        setViewport(390, 664)

        let tree
        act(() => {
            tree = renderer.create(<Probe />)
        })

        expect(renders[0]).toEqual([390, 664])
        expect(renders).toHaveLength(1)

        act(() => {
            tree.unmount()
        })
    })

    it('keeps tracking resizes', () => {
        setViewport(390, 664)

        let tree
        act(() => {
            tree = renderer.create(<Probe />)
        })

        act(() => {
            setViewport(800, 600)
            window.dispatchEvent(new Event('resize'))
        })

        expect(renders[renders.length - 1]).toEqual([800, 600])

        const renderCount = renders.length
        act(() => {
            window.dispatchEvent(new Event('resize'))
        })
        expect(renders).toHaveLength(renderCount)

        act(() => {
            tree.unmount()
        })
    })

    // A 180-degree turn (landscape-left to landscape-right, the iPhone Duo's outer
    // display) keeps the size but moves the safe-area insets to the other side.
    it('re-renders and drops the cached safe-area insets on an orientation change at the same size', () => {
        jest.useFakeTimers()
        try {
            setViewport(844, 390)

            let tree
            act(() => {
                tree = renderer.create(<Probe />)
            })
            const generation = window[SAFE_AREA_GENERATION_GLOBAL] || 0
            const renderCount = renders.length

            act(() => {
                window.dispatchEvent(new Event('orientationchange'))
            })
            expect(renders).toHaveLength(renderCount + 1)
            expect(renders[renders.length - 1]).toEqual([844, 390])
            expect(window[SAFE_AREA_GENERATION_GLOBAL]).toBeGreaterThan(generation)

            // WebKit may publish the new insets a moment later: one more pass.
            act(() => {
                jest.advanceTimersByTime(ORIENTATION_SETTLE_MS)
            })
            expect(renders).toHaveLength(renderCount + 2)

            act(() => {
                tree.unmount()
            })
            act(() => {
                window.dispatchEvent(new Event('orientationchange'))
                jest.advanceTimersByTime(ORIENTATION_SETTLE_MS)
            })
            expect(renders).toHaveLength(renderCount + 2)
        } finally {
            jest.useRealTimers()
        }
    })

    it('re-renders at the same size when the safe-area insets settle', () => {
        setViewport(466, 678)

        let tree
        act(() => {
            tree = renderer.create(<Probe />)
        })
        const before = renders.length

        act(() => {
            window.dispatchEvent(new Event(SAFE_AREA_CHANGE_EVENT))
        })

        expect(renders.length).toBe(before + 1)
        expect(renders[renders.length - 1]).toEqual([466, 678])

        act(() => {
            tree.unmount()
        })
    })
})
