import React from 'react'
import { StyleSheet, TouchableOpacity } from 'react-native'
import { useSelector } from 'react-redux'

import { FLAT_LEADING_WIDTH, FLAT_RING_TRACK_COLOR, getFlatRingColor } from '../TaskListView/flatList'
import { getProjectPalette } from '../TaskListView/ProjectSection'
import { colors } from '../styles/global'
import { translate } from '../../i18n/TranslationService'

export const RING_SIZE = 22
/** In a heading, beside 14px text. */
export const SMALL_RING_SIZE = 16

/** 0..100, also for missing or out-of-range values. */
export const toRingPercent = value => Math.min(100, Math.max(0, Math.round(Number(value) || 0)))

/**
 * AT-3448: a goal's progress in the flat list: in the goals view in the column where tasks have their
 * checkbox, in the task list small in front of the goal's heading.
 * Starts at twelve o'clock; a finished goal is a filled circle with a check mark. A press opens the
 * progress picker, as the percentage box does elsewhere.
 */
export default function GoalProgressRing({ projectId, percent, openModal, disabled, small = false }) {
    const projectColor = useSelector(state => state.loggedUserProjectsMap?.[projectId]?.color)
    const ringColor = getFlatRingColor(getProjectPalette(projectColor))
    const value = toRingPercent(percent)
    const size = small ? SMALL_RING_SIZE : RING_SIZE
    const stroke = small ? 2.8 : 3.6
    const center = size / 2
    const radius = (size - stroke) / 2
    const circumference = 2 * Math.PI * radius

    return (
        <TouchableOpacity
            style={[localStyles.container, small && localStyles.small]}
            onPress={openModal}
            disabled={disabled}
            hitSlop={{ top: 10, bottom: 10, left: 12, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel={`${translate('Progress')}: ${value}%`}
            testID="goal-progress-ring"
        >
            <svg width={size} height={size} aria-hidden="true" style={{ display: 'block' }}>
                {value === 100 ? (
                    <>
                        <circle cx={center} cy={center} r={center} style={{ fill: ringColor }} />
                        <path
                            d="M6.5 11.3l3 3 6-6.3"
                            transform={`scale(${size / RING_SIZE})`}
                            style={{
                                fill: 'none',
                                stroke: colors.Surface,
                                strokeWidth: 2.2,
                                strokeLinecap: 'round',
                                strokeLinejoin: 'round',
                            }}
                        />
                    </>
                ) : (
                    <>
                        <circle
                            cx={center}
                            cy={center}
                            r={radius}
                            style={{ fill: 'none', stroke: FLAT_RING_TRACK_COLOR, strokeWidth: stroke }}
                        />
                        {value > 0 && (
                            <circle
                                cx={center}
                                cy={center}
                                r={radius}
                                strokeDasharray={`${(value / 100) * circumference} ${circumference}`}
                                transform={`rotate(-90 ${center} ${center})`}
                                style={{ fill: 'none', stroke: ringColor, strokeWidth: stroke }}
                            />
                        )}
                    </>
                )}
            </svg>
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    container: {
        width: FLAT_LEADING_WIDTH,
        height: FLAT_LEADING_WIDTH,
        alignItems: 'center',
        justifyContent: 'center',
    },
    small: {
        width: SMALL_RING_SIZE,
        height: SMALL_RING_SIZE,
    },
})
