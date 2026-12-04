/**
 * AT-3216 harness fake of the private meeting review backend: an in-memory store seeded from
 * `window.__seedReviews`, writes recorded in `window.__calls`.
 */

// No imports: this file is swapped in for `./meetingReviewBackend` after resolution, so relative
// imports would resolve from utils/meetingReview/. Same encoding as the real toMeetingDocId.
const toMeetingDocId = value =>
    String(value || '')
        .replace(/%/g, '%25')
        .replace(/\//g, '%2F')

const record = (name, args) => {
    window.__calls = window.__calls || []
    window.__calls.push({ name, args })
}

export const getMeetingReviewDocId = taskId => toMeetingDocId(taskId)
export const watchMeetingReviewsInRange = (uid, fromMs, toMs, onChange) => {
    setTimeout(() => onChange({ ...(window.__seedReviews || {}) }))
    return () => {}
}
export const watchMeetingReview = () => () => {}
export const watchMeetingSeriesCategories = (uid, onChange) => {
    setTimeout(() => onChange({}))
    return () => {}
}
export const watchMeetingCategoryRules = (uid, onChange) => {
    setTimeout(() => onChange([]))
    return () => {}
}
// AT-3216: `window.__failSaves = n` makes the next n review saves fail (save-failure path).
export const saveMeetingReview = async (uid, taskId, update) => {
    if (window.__failSaves > 0) {
        window.__failSaves -= 1
        record('saveMeetingReviewFailed', { uid, taskId, update })
        throw new Error('permission-denied (harness)')
    }
    record('saveMeetingReview', { uid, taskId, update })
}
export const restoreMeetingReview = async (uid, taskId, previous) =>
    record('restoreMeetingReview', { uid, taskId, previous })
export const saveMeetingSeriesCategory = async (uid, seriesId, category) =>
    record('saveMeetingSeriesCategory', { uid, seriesId, category })
export const restoreMeetingSeriesCategory = async () => record('restoreMeetingSeriesCategory', {})
export const getMeetingCategoryRuleDocId = pattern => toMeetingDocId(pattern)
export const saveMeetingCategoryRule = async (uid, rule) => record('saveMeetingCategoryRule', { uid, rule })
export const deleteMeetingCategoryRule = async (uid, pattern) => record('deleteMeetingCategoryRule', { uid, pattern })
export const fetchMeetingReviewsInRange = async () => ({})
export const fetchMeetingStatsTasks = async () => ({ tasks: [] })
export const fetchWorkingHoursSettings = async () => null
