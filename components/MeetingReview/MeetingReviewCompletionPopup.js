import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text } from 'react-native'

import MeetingReviewSheet from './MeetingReviewSheet'
import styles, { colors } from '../styles/global'
import { getTimeFormat } from '../UIComponents/FloatModals/DateFormatPickerModal'
import { useMeetingReviewSelector } from '../../utils/meetingReview/meetingReviewStore'
import {
    getSeriesCategory,
    getStoredReview,
    resolveTaskMeetingCategory,
} from '../../utils/meetingReview/meetingReviewSelectors'
import {
    MEETING_ANSWER_STAGE_COMPLETE,
    applyMeetingReviewActionNow,
    getMeetingAnswerErrorText,
    isMeetingAnswerAction,
} from '../../utils/meetingReview/meetingReviewCompletionPopup'
import { openMeetingTimeStatistics } from '../../utils/meetingReview/openMeetingTimeStatistics'

/**
 * AT-3204 — the meeting rating as the calendar task's completion popup, rendered by CheckBoxWrapper
 * inside the same AppPopover as every other completion popup (anchored to the checkbox on desktop,
 * the standard BottomSheet on mobile).
 *
 * AT-3216 — an answer is required. One of the four answers goes to `onAnswer`, which saves it and
 * only then completes the task (see saveMeetingAnswerThenComplete); while it saves the buttons are
 * disabled, and a failed save stays here with the error so the user can try again. "Later", × and
 * Esc call `onClose` (the task stays open); a category or duration chosen before "Later" is still
 * saved. The statistics link closes too.
 */
export default function MeetingReviewCompletionPopup({ task, projectId, uid, onAnswer, onClose, onSavingChange }) {
    // Re-render when the stored data the sheet resolves from changes.
    const reviews = useMeetingReviewSelector(state => state.reviews)
    const seriesCategories = useMeetingReviewSelector(state => state.seriesCategories)
    const rules = useMeetingReviewSelector(state => state.rules)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')
    const mountedRef = useRef(true)
    useEffect(() => () => (mountedRef.current = false), [])

    const state = { reviews, seriesCategories, rules }
    const reviewTask = { ...task, projectId: task.projectId || projectId }

    const setSavingState = value => {
        if (mountedRef.current) setSaving(value)
        if (onSavingChange) onSavingChange(value)
    }

    const handleAction = async (action, { scope = null, duration = null, close = false } = {}) => {
        if (saving) return
        setSavingState(true)
        setError('')
        try {
            if (isMeetingAnswerAction(action)) {
                await onAnswer(action, { scope, duration })
            } else {
                // "Later" with a category or duration picked, or "attended after all": saved, no completion.
                await applyMeetingReviewActionNow({ uid, task: reviewTask, action, scope, duration })
                if (close) onClose()
            }
        } catch (actionError) {
            console.error('[meetingReview] could not save', actionError)
            // After a failed completion the popup is already closed and a toast says so.
            if (mountedRef.current && actionError?.meetingAnswerStage !== MEETING_ANSWER_STAGE_COMPLETE) {
                setError(getMeetingAnswerErrorText(actionError))
            }
        } finally {
            setSavingState(false)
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
                requireAnswer
                onAction={handleAction}
                onLater={onClose}
                onOpenStatistics={() => {
                    onClose()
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
