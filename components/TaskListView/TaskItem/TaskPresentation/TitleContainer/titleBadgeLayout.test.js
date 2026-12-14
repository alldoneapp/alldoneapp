import {
    TITLE_TEXT_MAX_HEIGHT,
    doesTitleTextOverflow,
    getOverflowBadgeLineHeight,
    getTitleLinePitch,
    getTitleMaxHeight,
    getTrailingBadgeSpacerWidth,
    isTitleTextMultiline,
    measureEndMarkerOffsetTop,
} from './titleBadgeLayout'

/**
 * AT-3206 — the rules that keep a task title from running underneath its trailing badges. The
 * browser decides the actual wrapping (see the module doc and browser-tests/at3206); what is pinned
 * here is what the row feeds it.
 */

describe('titleBadgeLayout', () => {
    it('one wrapped title line is the text line height plus the word margins', () => {
        expect(getTitleLinePitch(false)).toBe(30)
        expect(getTitleLinePitch(true)).toBe(28)
        // Three lines of the main title: the box the title has always had.
        expect(TITLE_TEXT_MAX_HEIGHT).toBe(3 * getTitleLinePitch(false))
    })

    describe('spacer width — the badges reserve exactly their rendered width', () => {
        it('uses the measured width of the badges (localized label, several badges, summary chip)', () => {
            expect(
                getTrailingBadgeSpacerWidth({
                    trailingTagsWidth: 251.4,
                    titleTextOverflows: false,
                    inMyDayAndNotSubtask: false,
                })
            ).toBe(252)
        })

        it('reserves nothing before the badges are measured', () => {
            expect(
                getTrailingBadgeSpacerWidth({
                    trailingTagsWidth: 0,
                    titleTextOverflows: false,
                    inMyDayAndNotSubtask: false,
                })
            ).toBe(0)
        })

        it('reserves nothing in the by-time layout, which has its own tags column', () => {
            expect(
                getTrailingBadgeSpacerWidth({
                    trailingTagsWidth: 200,
                    titleTextOverflows: false,
                    inMyDayAndNotSubtask: true,
                })
            ).toBe(0)
        })

        it('reserves nothing once the text overflows: the badges get their own line instead', () => {
            expect(
                getTrailingBadgeSpacerWidth({
                    trailingTagsWidth: 200,
                    titleTextOverflows: true,
                    inMyDayAndNotSubtask: false,
                })
            ).toBe(0)
            expect(
                getOverflowBadgeLineHeight({ titleTextOverflows: true, inMyDayAndNotSubtask: false, isSubtask: false })
            ).toBe(30)
            expect(
                getOverflowBadgeLineHeight({ titleTextOverflows: false, inMyDayAndNotSubtask: false, isSubtask: false })
            ).toBe(0)
        })
    })

    describe('line limit — badges never take lines away from the title', () => {
        it('keeps the three-line box without badges', () => {
            expect(getTitleMaxHeight({ spacerWidth: 0, isSubtask: false })).toBe(90)
        })

        it('grows the box by one badge line when the badges may drop below the title', () => {
            expect(getTitleMaxHeight({ spacerWidth: 120, isSubtask: false })).toBe(120)
            expect(getTitleMaxHeight({ spacerWidth: 120, isSubtask: true })).toBe(118)
        })

        it('treats the text as overflowing only when it ends below its three-line box', () => {
            // The end marker sits mid-line: line 1 ≈ 15, line 3 ≈ 75, line 4 ≈ 105.
            expect(doesTitleTextOverflow(15)).toBe(false)
            expect(doesTitleTextOverflow(75)).toBe(false)
            expect(doesTitleTextOverflow(105)).toBe(true)
            expect(doesTitleTextOverflow(null)).toBe(false)
        })
    })

    describe('multiline — measured on the text, not on the box that also holds the badges', () => {
        it('reads the end marker when it can', () => {
            // A one-line title whose badges dropped to a second line is still a one-line TITLE.
            // Counting the badge line flipped the badge summary on and off forever.
            expect(isTitleTextMultiline({ endMarkerOffsetTop: 15, boxHeight: 60, isSubtask: false })).toBe(false)
            expect(isTitleTextMultiline({ endMarkerOffsetTop: 45, boxHeight: 60, isSubtask: false })).toBe(true)
        })

        it('falls back to the box height without a DOM', () => {
            expect(isTitleTextMultiline({ endMarkerOffsetTop: null, boxHeight: 30, isSubtask: false })).toBe(false)
            expect(isTitleTextMultiline({ endMarkerOffsetTop: null, boxHeight: 60, isSubtask: false })).toBe(true)
        })
    })

    describe('measureEndMarkerOffsetTop', () => {
        afterEach(() => {
            document.body.innerHTML = ''
        })

        it('returns the marker offset inside the title row', () => {
            const row = document.createElement('div')
            const marker = document.createElement('div')
            marker.id = 'social_text_p_t_false'
            row.appendChild(marker)
            document.body.appendChild(row)
            row.getBoundingClientRect = () => ({ top: 100 })
            marker.getBoundingClientRect = () => ({ top: 175 })

            expect(measureEndMarkerOffsetTop('social_text_p_t_false')).toBe(75)
        })

        // iPhone Duo, 2026-12-14: a link chip filling the third line pushed the marker onto a fourth
        // line whose height came from the badge spacer, and the overflow decision flipped every frame.
        it('reads the last visible element before the marker, not a marker that wrapped alone', () => {
            const row = document.createElement('div')
            const word = document.createElement('div')
            const link = document.createElement('div')
            const marker = document.createElement('div')
            marker.id = 'social_text_p_t_false'
            row.append(word, link, marker)
            document.body.appendChild(row)
            row.getBoundingClientRect = () => ({ top: 100 })
            word.getBoundingClientRect = () => ({ top: 133, bottom: 157, width: 32, height: 24 })
            link.getBoundingClientRect = () => ({ top: 160, bottom: 190, width: 280, height: 30 })
            // With the spacer beside it (line 4 is 30px tall) and without it (0px): same answer.
            marker.getBoundingClientRect = () => ({ top: 205 })
            expect(measureEndMarkerOffsetTop('social_text_p_t_false')).toBe(75)
            marker.getBoundingClientRect = () => ({ top: 190 })
            expect(measureEndMarkerOffsetTop('social_text_p_t_false')).toBe(75)
            expect(doesTitleTextOverflow(measureEndMarkerOffsetTop('social_text_p_t_false'))).toBe(false)
        })

        it('skips zero-size elements such as the start marker', () => {
            const row = document.createElement('div')
            const chip = document.createElement('div')
            const start = document.createElement('div')
            const marker = document.createElement('div')
            marker.id = 'social_text_p_t_false'
            row.append(chip, start, marker)
            document.body.appendChild(row)
            row.getBoundingClientRect = () => ({ top: 0 })
            chip.getBoundingClientRect = () => ({ top: 3, bottom: 27, width: 50, height: 24 })
            start.getBoundingClientRect = () => ({ top: 15, bottom: 15, width: 0, height: 0 })
            marker.getBoundingClientRect = () => ({ top: 15 })
            expect(measureEndMarkerOffsetTop('social_text_p_t_false')).toBe(15)
        })

        it('returns null when the marker is not mounted', () => {
            expect(measureEndMarkerOffsetTop('missing')).toBeNull()
            expect(measureEndMarkerOffsetTop(undefined)).toBeNull()
        })
    })
})
