import { translate } from '../../i18n/TranslationService'
import {
    MEETING_ATTENDANCE_NOT_ATTENDED,
    MEETING_CATEGORY_LABEL_KEYS,
    MEETING_REVIEW_STATUS_RATED,
    MEETING_UNRATED_SYMBOL,
    MEETING_USEFULNESS_EMOJI,
    normalizeMeetingCategory,
    isMeetingDidNotHappen,
    isMeetingUsefulness,
} from '../../functions/shared/meetingReview/meetingReviewConstants'

/**
 * AT-3137 — the chip text (concept 5.1):
 *   [Status & Stakeholder · 👎]    rated, category confirmed
 *   [Status & Stakeholder? · ○]    unrated, category only a suggestion
 *   [Category? · ○]            category open
 *   [not attended]
 *   [didn't happen]                AT-3216, an outcome of its own (not a rating)
 */
export const getMeetingReviewChipState = (review, resolved) => {
    if (isMeetingDidNotHappen(review)) return { notAttended: true, didNotHappen: true }
    if (review?.attendance === MEETING_ATTENDANCE_NOT_ATTENDED) return { notAttended: true }
    const rated = review?.reviewStatus === MEETING_REVIEW_STATUS_RATED && isMeetingUsefulness(review?.usefulness)
    const category = normalizeMeetingCategory(resolved?.category)
    return {
        notAttended: false,
        category,
        categoryConfirmed: !!resolved?.confirmed && !!category,
        usefulness: rated ? review.usefulness : null,
    }
}

export const getMeetingReviewChipText = (review, resolved) => {
    const chip = getMeetingReviewChipState(review, resolved)
    if (chip.didNotHappen) return translate('Meeting did not happen short')
    if (chip.notAttended) return translate('Meeting not attended short')
    const categoryText = chip.category
        ? `${translate(MEETING_CATEGORY_LABEL_KEYS[chip.category])}${chip.categoryConfirmed ? '' : '?'}`
        : translate('Meeting category open short')
    const usefulnessText = chip.usefulness ? MEETING_USEFULNESS_EMOJI[chip.usefulness] : MEETING_UNRATED_SYMBOL
    return `${categoryText} · ${usefulnessText}`
}
