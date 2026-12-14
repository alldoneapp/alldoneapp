/**
 * AT-3206 — how a task row's title shares its space with the TRAILING badges (recurrence, task ID,
 * counters, description, routing badge… everything `TaskTagsContainer` draws at the row's
 * bottom-right).
 *
 * THE DEFECT. The trailing badges are absolutely positioned over the row's bottom-right corner,
 * and the title used to run the full row width underneath them. A title only wrapped once it was
 * wider than the WHOLE row, so a medium title ("Check Linear and check QA Staging") stayed on one
 * line and its tail — including links — sat hidden and unclickable behind "Jeden Arbeitstag
 * (Mo-Fr)" and "JO-3735", with a fake "..." painted over the cut. Longer titles wrapped by luck.
 *
 * THE FIX. The title's `flexWrap` row (`SocialText` → `Content`) ends with an invisible spacer
 * exactly as wide as the badges as they are actually rendered (measured with `onLayout`, so the
 * localized label, the number of badges, the summary chip and the window width all count). The
 * browser's own line breaking then makes the one-line/wrapped decision:
 *   - title + badges fit on one line → one line, unchanged;
 *   - they do not → the title wraps at a word, and the badges sit beside its last line;
 *   - the last line has no room left for them → the spacer, and with it the badges, moves to a line
 *     of its own below the title.
 * Because the spacer occupies the badges' exact place in the flow, no title word or link can ever
 * be laid out under a badge.
 *
 * LINE LIMIT. The title text keeps its existing three-line box (`TITLE_TEXT_MAX_HEIGHT`); the badges
 * never take lines away from it, so the box grows by one badge line when the spacer drops below. A
 * title whose own text needs more than three lines is cut at three as before ("overflow"): the
 * spacer is then dropped and the badges get a line of their own under the title instead, so they
 * still cover nothing. The full title stays one click away in the task's detail view.
 */
import styles from '../../../../styles/global'

/** Height of the title's text box: three wrapped lines (lineHeight + the 3px/3px word margins). */
export const TITLE_TEXT_MAX_HEIGHT = 90

/** Vertical margins `WordsList` puts on every wrapped word (`wrappedText`: 3 + 3). */
const WRAPPED_WORD_VERTICAL_MARGINS = 6

/** Height of one wrapped title line, which is also the line the badges need when they drop below. */
export const getTitleLinePitch = isSubtask =>
    (isSubtask ? styles.body2.lineHeight : styles.body1.lineHeight) + WRAPPED_WORD_VERTICAL_MARGINS

/**
 * Whether the title TEXT needs more than its three-line box. `endMarkerOffsetTop` is the end-of-text
 * marker's top relative to the title's flex row. The marker is zero-size and vertically centred in
 * its line, so it sits half a line into the line it is on: beyond the box means the text was cut.
 * The marker comes BEFORE the spacer, so this does not depend on where the badges went, which is
 * what keeps the decision from feeding back into itself.
 */
export const doesTitleTextOverflow = endMarkerOffsetTop =>
    Number.isFinite(endMarkerOffsetTop) && endMarkerOffsetTop > TITLE_TEXT_MAX_HEIGHT

/**
 * Whether the title TEXT wraps (the marker sits below the first line). Read from the marker rather
 * than from the box height on purpose: the box also holds the badge line, and the badges' summary
 * decision (`doTrailingTagsCrowdTaskTitle`) depends on this flag — letting the badges' own line
 * count here made a short recurring title flip between full badges and the summary chip forever.
 * Falls back to the box height when the marker cannot be read (native, tests).
 */
export const isTitleTextMultiline = ({ endMarkerOffsetTop, boxHeight, isSubtask }) => {
    const pitch = getTitleLinePitch(isSubtask)
    if (Number.isFinite(endMarkerOffsetTop)) return endMarkerOffsetTop > pitch
    return boxHeight > pitch
}

/**
 * Width of the spacer that reserves the badges' place at the end of the title, or 0 for none.
 *
 * None in the by-time (My Day) layout, which draws its tags in a separate column, and none once the
 * text overflows (the badges then get their own line, see `getOverflowBadgeLineHeight`).
 */
export const getTrailingBadgeSpacerWidth = ({ trailingTagsWidth, titleTextOverflows, inMyDayAndNotSubtask }) => {
    if (inMyDayAndNotSubtask || titleTextOverflows) return 0
    return trailingTagsWidth > 0 ? Math.ceil(trailingTagsWidth) : 0
}

/**
 * Max height of the title's text box: the three text lines, plus the badge line the spacer may
 * have moved to below them.
 */
export const getTitleMaxHeight = ({ spacerWidth, isSubtask }) =>
    TITLE_TEXT_MAX_HEIGHT + (spacerWidth > 0 ? getTitleLinePitch(isSubtask) : 0)

/** Extra room under an overflowing title, so its badges sit on a line of their own. */
export const getOverflowBadgeLineHeight = ({ titleTextOverflows, inMyDayAndNotSubtask, isSubtask }) =>
    titleTextOverflows && !inMyDayAndNotSubtask ? getTitleLinePitch(isSubtask) : 0

/**
 * Where the title TEXT ends, as an offset inside the title's flex row: the vertical centre of the
 * last visible element before the end-of-text marker (a word, a link chip…), which is where the
 * marker sits whenever it shares that element's line. Web-only; returns null when either node is
 * missing (native, tests, not mounted yet), which callers treat as "fits".
 *
 * Not the marker itself (2026-12-14, iPhone Duo outer display, "the badges are wiggling"): a link
 * chip that fills its line pushes the zero-width marker onto a line of its own, and that line's
 * height comes from the badge spacer beside it: 30px with the spacer (marker at 105 → "overflows",
 * so the spacer goes and "..." appears) and 0px without it (marker at 90 → "fits", so the spacer
 * comes back). That flipped every frame. The last visible element does not move with the spacer,
 * which comes after the marker.
 */
export const measureEndMarkerOffsetTop = elementId => {
    if (typeof document === 'undefined' || !elementId) return null
    const marker = document.getElementById(elementId)
    const row = marker?.parentElement
    if (!marker?.getBoundingClientRect || !row?.getBoundingClientRect) return null
    const rowTop = row.getBoundingClientRect().top
    for (let node = marker.previousElementSibling; node; node = node.previousElementSibling) {
        const rect = node.getBoundingClientRect?.()
        if (rect && rect.width > 0 && rect.height > 0) return (rect.top + rect.bottom) / 2 - rowTop
    }
    return marker.getBoundingClientRect().top - rowTop
}
