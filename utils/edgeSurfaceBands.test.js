/** @jest-environment jsdom */

import { isOpaqueColor, sameEdgeBands, sampleEdgeBands } from './edgeSurfaceBands'

// jsdom has no layout and no hit testing, so the page is described as boxes in
// paint order (topmost first) and elementsFromPoint/getComputedStyle answer from
// that description.
const installPage = boxes => {
    const entries = boxes.map(box => {
        const element = document.createElement('div')
        if (box.insetPaint) element.dataset.insetPaint = box.insetPaint
        element.getBoundingClientRect = () => ({
            top: box.top,
            bottom: box.bottom,
            left: box.left,
            right: box.right,
            width: box.right - box.left,
            height: box.bottom - box.top,
        })
        return { element, box }
    })
    const colors = new Map(entries.map(({ element, box }) => [element, box.color]))
    document.elementsFromPoint = jest.fn((x, y) => [
        ...entries
            .filter(({ box }) => x >= box.left && x < box.right && y >= box.top && y < box.bottom)
            .map(({ element }) => element),
        document.body,
        document.documentElement,
    ])
    const nativeGetComputedStyle = window.getComputedStyle.bind(window)
    jest.spyOn(window, 'getComputedStyle').mockImplementation(element =>
        colors.has(element) ? { backgroundColor: colors.get(element) } : nativeGetComputedStyle(element)
    )
}

// The iPhone Duo's outer display in the shell: 466pt wide with the status-bar
// column (84pt) down the right edge, so the app content ends at x = 382.
const DUO_OUTER = { viewportWidth: 466, viewportHeight: 678 }
const WHITE = 'rgb(255, 255, 255)'
const TOP_BAR = 'rgb(241, 243, 244)'
const NAVY = 'rgb(9, 21, 64)'

describe('edgeSurfaceBands', () => {
    afterEach(() => {
        jest.restoreAllMocks()
        delete document.elementsFromPoint
    })

    it('leaves a list that carries its own colours alone, but not what lies over it', () => {
        installPage([
            { top: 500, bottom: 678, left: 0, right: 382, color: NAVY },
            { top: 100, bottom: 150, left: 0, right: 382, color: TOP_BAR },
            { top: 0, bottom: 678, left: 0, right: 466, color: 'transparent' },
            { top: 0, bottom: 678, left: 0, right: 382, color: WHITE },
        ])
        const [row, list] = document.elementsFromPoint(381, 120)
        list.appendChild(row)

        expect(sampleEdgeBands({ side: 'right', inset: 84, ...DUO_OUTER, liveScrollers: new Set([list]) })).toEqual([
            { top: 0, height: 500, color: null },
            { top: 500, height: 178, color: NAVY },
        ])
    })

    it('continues the top bar and the content pane beside the right edge, split where the bar ends', () => {
        installPage([
            { top: 0, bottom: 56, left: 0, right: 382, color: TOP_BAR },
            { top: 0, bottom: 678, left: 0, right: 382, color: WHITE },
        ])

        expect(sampleEdgeBands({ side: 'right', inset: 84, ...DUO_OUTER })).toEqual([
            { top: 0, height: 56, color: TOP_BAR },
            { top: 56, height: 622, color: WHITE },
        ])
    })

    it('looks through a bottom sheet that leaves the column to its own buttons', () => {
        installPage([
            { top: 380, bottom: 678, left: 0, right: 382, color: NAVY, insetPaint: 'skip' },
            { top: 0, bottom: 678, left: 0, right: 382, color: WHITE },
        ])

        expect(sampleEdgeBands({ side: 'right', inset: 84, ...DUO_OUTER })).toEqual([
            { top: 0, height: 678, color: WHITE },
        ])
    })

    it('looks through surfaces that do not reach the edge and through translucent overlays', () => {
        installPage([
            { top: 0, bottom: 678, left: 0, right: 466, color: 'rgba(0, 0, 0, 0.5)' },
            { top: 200, bottom: 240, left: 16, right: 366, color: 'rgb(255, 240, 160)' },
            { top: 0, bottom: 678, left: 0, right: 382, color: WHITE },
        ])

        expect(sampleEdgeBands({ side: 'right', inset: 84, ...DUO_OUTER })).toEqual([
            { top: 0, height: 678, color: WHITE },
        ])
    })

    it('follows an opaque sheet that reaches the edge, from where it starts', () => {
        installPage([
            { top: 400, bottom: 678, left: 0, right: 466, color: NAVY },
            { top: 0, bottom: 678, left: 0, right: 382, color: WHITE },
        ])

        expect(sampleEdgeBands({ side: 'right', inset: 84, ...DUO_OUTER })).toEqual([
            { top: 0, height: 400, color: WHITE },
            { top: 400, height: 278, color: NAVY },
        ])
    })

    it('reads the sidebar beside the left edge and starts below the top inset', () => {
        installPage([
            { top: 0, bottom: 390, left: 59, right: 115, color: NAVY },
            { top: 0, bottom: 390, left: 59, right: 785, color: WHITE },
        ])

        expect(sampleEdgeBands({ side: 'left', inset: 59, viewportWidth: 844, viewportHeight: 390, top: 20 })).toEqual([
            { top: 20, height: 370, color: NAVY },
        ])
    })

    it('marks stretches with no app surface, where the body already shows, as unpainted', () => {
        installPage([{ top: 0, bottom: 300, left: 0, right: 382, color: WHITE }])

        expect(sampleEdgeBands({ side: 'right', inset: 84, ...DUO_OUTER })).toEqual([
            { top: 0, height: 300, color: WHITE },
            { top: 300, height: 378, color: null },
        ])
    })

    it('ignores hairlines that happen to reach the edge', () => {
        installPage([
            { top: 100, bottom: 101, left: 0, right: 382, color: NAVY },
            { top: 0, bottom: 678, left: 0, right: 382, color: WHITE },
        ])

        expect(sampleEdgeBands({ side: 'right', inset: 84, ...DUO_OUTER })).toEqual([
            { top: 0, height: 678, color: WHITE },
        ])
    })

    it('looks through content that only pokes across the edge, such as an overflowing chip', () => {
        // The project chip on Anna's empty-chat card overflowed to x = 370..415 on the
        // Duo's outer display; it must not become a grey band in the status-bar column.
        installPage([
            { top: 525, bottom: 549, left: 370, right: 415, color: 'rgb(250, 251, 251)' },
            { top: 0, bottom: 678, left: 0, right: 382, color: WHITE },
        ])

        expect(sampleEdgeBands({ side: 'right', inset: 84, ...DUO_OUTER })).toEqual([
            { top: 0, height: 678, color: WHITE },
        ])
    })

    it('returns null without an inset, without hit testing, or with nothing opaque at the edge', () => {
        installPage([{ top: 0, bottom: 678, left: 0, right: 382, color: 'transparent' }])
        expect(sampleEdgeBands({ side: 'right', inset: 0, ...DUO_OUTER })).toBeNull()
        expect(sampleEdgeBands({ side: 'right', inset: 84, ...DUO_OUTER })).toBeNull()

        delete document.elementsFromPoint
        expect(sampleEdgeBands({ side: 'right', inset: 84, ...DUO_OUTER })).toBeNull()
    })

    it('recognises opaque colours in the forms browsers compute', () => {
        expect(isOpaqueColor('rgb(16, 20, 27)')).toBe(true)
        expect(isOpaqueColor('rgba(16, 20, 27, 1)')).toBe(true)
        expect(isOpaqueColor('color(srgb 0.1 0.1 0.1)')).toBe(true)
        expect(isOpaqueColor('rgba(0, 0, 0, 0)')).toBe(false)
        expect(isOpaqueColor('rgba(0, 0, 0, 0.5)')).toBe(false)
        expect(isOpaqueColor('color(srgb 0.1 0.1 0.1 / 0.4)')).toBe(false)
        expect(isOpaqueColor('transparent')).toBe(false)
        expect(isOpaqueColor('')).toBe(false)
    })

    it('compares band lists by value', () => {
        expect(
            sameEdgeBands(
                { left: null, right: [{ top: 0, height: 1, color: WHITE }] },
                {
                    left: null,
                    right: [{ top: 0, height: 1, color: WHITE }],
                }
            )
        ).toBe(true)
        expect(sameEdgeBands({ left: null, right: null }, { left: null, right: [] })).toBe(false)
    })
})
