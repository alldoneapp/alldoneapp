/** @jest-environment jsdom */

import {
    SAFE_AREA_CHANGE_EVENT,
    SAFE_AREA_GENERATION_GLOBAL,
    SAFE_AREA_ORIENTATION_CHECKS_MS,
    SAFE_AREA_SETTLE_CHECKS_MS,
    checkSafeAreaInsetsChanged,
    watchSafeAreaSettling,
    getSafeAreaBottomInset,
    getSafeAreaInsets,
    invalidateSafeAreaInsets,
} from './safeAreaInsets'

describe('safeAreaInsets', () => {
    afterEach(() => jest.restoreAllMocks())

    it('resolves all four CSS env safe-area values', () => {
        const nativeGetComputedStyle = window.getComputedStyle.bind(window)
        jest.spyOn(window, 'getComputedStyle').mockImplementation(element => {
            if (element.hasAttribute('data-safe-area-inset-probe')) {
                return { paddingTop: '47px', paddingRight: '7px', paddingBottom: '34px', paddingLeft: '11px' }
            }
            return nativeGetComputedStyle(element)
        })

        expect(getSafeAreaInsets()).toEqual({ top: 47, right: 7, bottom: 34, left: 11 })
        expect(getSafeAreaBottomInset()).toBe(34)
        expect(document.querySelector('[data-safe-area-inset-probe]')).toBeNull()
    })

    it('falls back to zero for unsupported or non-pixel values', () => {
        jest.spyOn(window, 'getComputedStyle').mockReturnValue({
            paddingTop: '',
            paddingRight: 'auto',
            paddingBottom: '0px',
            paddingLeft: undefined,
        })

        expect(getSafeAreaInsets()).toEqual({ top: 0, right: 0, bottom: 0, left: 0 })
    })

    // Landscape-left to landscape-right (or the iPhone Duo's outer display) keeps
    // the size but moves the inset to the other side.
    it('keeps the measurement at the same size until an orientation change invalidates it', () => {
        let insets = { paddingTop: '0px', paddingRight: '0px', paddingBottom: '21px', paddingLeft: '59px' }
        jest.spyOn(window, 'getComputedStyle').mockImplementation(() => insets)
        invalidateSafeAreaInsets()

        expect(getSafeAreaInsets()).toEqual({ top: 0, right: 0, bottom: 21, left: 59 })

        insets = { paddingTop: '0px', paddingRight: '59px', paddingBottom: '21px', paddingLeft: '0px' }
        expect(getSafeAreaInsets()).toEqual({ top: 0, right: 0, bottom: 21, left: 59 })

        const generation = window[SAFE_AREA_GENERATION_GLOBAL]
        invalidateSafeAreaInsets()
        expect(window[SAFE_AREA_GENERATION_GLOBAL]).toBe(generation + 1)
        expect(getSafeAreaInsets()).toEqual({ top: 0, right: 59, bottom: 21, left: 0 })
    })

    // iPhone Duo cold start in the iOS shell: the first reading was 0, WebKit published the status-bar
    // column's 84px a moment later at the same size.
    describe('insets that settle after the first reading', () => {
        let insets
        beforeEach(() => {
            insets = { paddingTop: '0px', paddingRight: '0px', paddingBottom: '0px', paddingLeft: '0px' }
            jest.spyOn(window, 'getComputedStyle').mockImplementation(() => insets)
            invalidateSafeAreaInsets()
        })

        it('drops the cached reading and announces the change', () => {
            expect(getSafeAreaInsets().right).toBe(0)
            const onChange = jest.fn()
            window.addEventListener(SAFE_AREA_CHANGE_EVENT, onChange)

            insets = { ...insets, paddingRight: '84px', paddingBottom: '34px' }
            expect(checkSafeAreaInsetsChanged()).toBe(true)
            expect(onChange).toHaveBeenCalledTimes(1)
            expect(getSafeAreaInsets()).toEqual({ top: 0, right: 84, bottom: 34, left: 0 })

            expect(checkSafeAreaInsetsChanged()).toBe(false)
            expect(onChange).toHaveBeenCalledTimes(1)
            window.removeEventListener(SAFE_AREA_CHANGE_EVENT, onChange)
        })

        it('checks again for a few seconds after start and on load', () => {
            jest.useFakeTimers()
            try {
                getSafeAreaInsets()
                const onChange = jest.fn()
                window.addEventListener(SAFE_AREA_CHANGE_EVENT, onChange)
                const stop = watchSafeAreaSettling()

                insets = { ...insets, paddingRight: '84px' }
                jest.advanceTimersByTime(SAFE_AREA_SETTLE_CHECKS_MS[0])
                expect(onChange).toHaveBeenCalledTimes(1)
                getSafeAreaInsets()

                jest.advanceTimersByTime(SAFE_AREA_SETTLE_CHECKS_MS[SAFE_AREA_SETTLE_CHECKS_MS.length - 1])
                expect(onChange).toHaveBeenCalledTimes(1)

                insets = { ...insets, paddingRight: '0px', paddingLeft: '84px' }
                window.dispatchEvent(new Event('load'))
                expect(onChange).toHaveBeenCalledTimes(2)

                stop()
                window.removeEventListener(SAFE_AREA_CHANGE_EVENT, onChange)
            } finally {
                jest.useRealTimers()
            }
        })

        // AT-3322: a 180° turn keeps the size; WebKit can publish the swapped insets after
        // useWindowSize's 300ms second reading. The late value must still reach the layout.
        it('checks again after a turn and announces an inset WebKit published late', () => {
            jest.useFakeTimers()
            try {
                insets = { ...insets, paddingRight: '0px', paddingLeft: '106px' }
                getSafeAreaInsets()
                const stop = watchSafeAreaSettling()
                jest.advanceTimersByTime(SAFE_AREA_SETTLE_CHECKS_MS[SAFE_AREA_SETTLE_CHECKS_MS.length - 1])
                const onChange = jest.fn()
                window.addEventListener(SAFE_AREA_CHANGE_EVENT, onChange)

                window.dispatchEvent(new Event('orientationchange'))
                jest.advanceTimersByTime(400)
                insets = { ...insets, paddingRight: '106px', paddingLeft: '0px' }
                jest.advanceTimersByTime(SAFE_AREA_ORIENTATION_CHECKS_MS[0] - 400)
                expect(onChange).toHaveBeenCalledTimes(1)
                expect(getSafeAreaInsets()).toMatchObject({ right: 106, left: 0 })

                jest.advanceTimersByTime(SAFE_AREA_ORIENTATION_CHECKS_MS[1])
                expect(onChange).toHaveBeenCalledTimes(1)

                stop()
                window.dispatchEvent(new Event('orientationchange'))
                insets = { ...insets, paddingRight: '0px', paddingLeft: '106px' }
                jest.advanceTimersByTime(SAFE_AREA_ORIENTATION_CHECKS_MS[1])
                expect(onChange).toHaveBeenCalledTimes(1)
                window.removeEventListener(SAFE_AREA_CHANGE_EVENT, onChange)
            } finally {
                jest.useRealTimers()
            }
        })

        it('does nothing before anything was measured', () => {
            expect(checkSafeAreaInsetsChanged()).toBe(false)
        })
    })
})
