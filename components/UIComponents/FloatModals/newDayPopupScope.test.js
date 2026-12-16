import { getNewDayFullWindowLayout, isNewDayFullWindowLayout } from './newDayPopupScope'
import { POPOVER_MOBILE_WIDTH } from '../../styles/global'
import { MODAL_WIDTH_L, MODAL_WIDTH_WIDE_MAX } from '../../styles/modals'

describe('isNewDayFullWindowLayout (AT-3083)', () => {
    it.each([
        ['alldone', false],
        ['chat', true],
        ['split', true],
        [undefined, false],
    ])('layout %s -> whole window %s', (layout, expected) => {
        expect(isNewDayFullWindowLayout(layout)).toBe(expected)
    })
})

describe('getNewDayFullWindowLayout (AT-3083)', () => {
    it('uses 2/3 of the wide window capped at 960px, whatever the Alldone pane measures', () => {
        const layout = getNewDayFullWindowLayout({ windowWidth: 1440 })
        expect(layout.compact).toBe(false)
        expect(layout.cardStyle).toEqual({
            minWidth: MODAL_WIDTH_WIDE_MAX,
            maxWidth: MODAL_WIDTH_WIDE_MAX,
            width: MODAL_WIDTH_WIDE_MAX,
        })
        expect(layout.overlayPadding).toEqual({ paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 })

        const ultrawide = getNewDayFullWindowLayout({ windowWidth: 1920 })
        expect(ultrawide.cardStyle.width).toBe(MODAL_WIDTH_WIDE_MAX)
    })

    it('uses 2/3 of a middle-sized window and keeps the two-column desktop layout', () => {
        const layout = getNewDayFullWindowLayout({ windowWidth: 1000 })
        expect(layout.compact).toBe(false)
        expect(layout.cardStyle.width).toBe(Math.round((1000 * 2) / 3))

        const tablet = getNewDayFullWindowLayout({ windowWidth: 768 })
        expect(tablet.compact).toBe(false)
        expect(tablet.cardStyle.width).toBe(MODAL_WIDTH_L)
    })

    it('fills a phone window minus the gutter and clears the safe areas of the window', () => {
        const insets = { top: 47, right: 0, bottom: 34, left: 0 }
        const layout = getNewDayFullWindowLayout({ windowWidth: 390, insets })
        expect(layout.compact).toBe(true)
        expect(layout.cardStyle.width).toBe(390 - 32)
        expect(layout.overlayPadding).toEqual({ paddingTop: 47, paddingRight: 0, paddingBottom: 34, paddingLeft: 0 })
    })

    it('falls back to the mobile card while the window is not measurable yet', () => {
        expect(getNewDayFullWindowLayout({ windowWidth: 0 }).cardStyle.width).toBe(POPOVER_MOBILE_WIDTH)
        expect(getNewDayFullWindowLayout({}).cardStyle.width).toBe(POPOVER_MOBILE_WIDTH)
    })
})
