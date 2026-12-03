import React, { useState } from 'react'
import { StyleSheet, Text } from 'react-native'

import MeetingReviewSheet from './MeetingReviewSheet'
import styles, { colors } from '../styles/global'
import { translate } from '../../i18n/TranslationService'
import { getTimeFormat } from '../UIComponents/FloatModals/DateFormatPickerModal'
import { useMeetingReviewSelector } from '../../utils/meetingReview/meetingReviewStore'
import {
    getSeriesCategory,
    getStoredReview,
    resolveTaskMeetingCategory,
} from '../../utils/meetingReview/meetingReviewSelectors'
import {
    MEETING_REVIEW_DECISION_ACTION,
    MEETING_REVIEW_DECISION_NONE,
    MEETING_REVIEW_DECISION_SKIP,
    applyMeetingReviewActionNow,
} from '../../utils/meetingReview/meetingReviewCompletionPopup'
import { openMeetingTimeStatistics } from '../../utils/meetingReview/openMeetingTimeStatistics'

/**
 * AT-3204 — the meeting rating as the calendar task's completion popup, rendered by CheckBoxWrapper
 * inside the same AppPopover as every other completion popup (anchored to the checkbox on desktop,
 * the standard BottomSheet on mobile).
 *
 * Same sheet, same actions as AT-3137; only the timing moved in front of the completion. Every way
 * out completes the task (decided with the user): `onDecide` receives what to store once the task is
 * done. "Attended after all" is the one action that keeps the popup open, so it is saved right away.
 */
export default function MeetingReviewCompletionPopup({ task, projectId, uid, onDecide }) {
    // Re-render when the stored data the sheet resolves from changes.
    const reviews = useMeetingReviewSelector(state => state.reviews)
    const seriesCategories = useMeetingReviewSelector(state => state.seriesCategories)
    const rules = useMeetingReviewSelector(state => state.rules)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')

    const state = { reviews, seriesCategories, rules }
    const reviewTask = { ...task, projectId: task.projectId || projectId }

    const handleAction = async (action, { scope = null, duration = null } = {}) => {
        if (saving) return
        if (action.type !== 'attended') {
            onDecide({ type: MEETING_REVIEW_DECISION_ACTION, action, scope, duration })
            return
        }
        setSaving(true)
        setError('')
        try {
            await applyMeetingReviewActionNow({ uid, task: reviewTask, action, scope, duration })
        } catch (actionError) {
            console.error('[meetingReview] could not save', actionError)
            setError(translate('Meeting review save failed'))
        } finally {
            setSaving(false)
        }
    }

    return (
        <>
            <MeetingReviewSheet
                task={reviewTask}
                review={getStoredReview(reviewTask, state)}
                resolved={resolveTaskMeetingCategory(reviewTask, state)}
                seriesCategory={getSeriesCategory(reviewTask, state)}
                isEdit={false}
                queueRemaining={0}
                saving={saving}
                timeFormat={getTimeFormat()}
                presentation={'popover'}
                onAction={handleAction}
                onLater={() => onDecide({ type: MEETING_REVIEW_DECISION_SKIP })}
                onOpenStatistics={() => {
                    onDecide({ type: MEETING_REVIEW_DECISION_NONE })
                    openMeetingTimeStatistics()
                }}
            />
            {!!error && (
                <Text style={localStyles.error} testID="meeting-review-error">
                    {error}
                </Text>
            )}
        </>
    )
}

const localStyles = StyleSheet.create({
    error: {
        ...styles.caption1,
        color: colors.UtilityRed200,
        backgroundColor: colors.Surface,
        padding: 8,
    },
})
