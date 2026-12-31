import React from 'react'
import { StyleSheet, TouchableOpacity } from 'react-native'
import { useSelector } from 'react-redux'

import { FLAT_LEADING_WIDTH, FLAT_RING_TRACK_COLOR, getFlatRingColor } from '../TaskListView/flatList'
import { getProjectPalette } from '../TaskListView/ProjectSection'
import { colors } from '../styles/global'
import { translate } from '../../i18n/TranslationService'

export const RING_SIZE = 22
const STROKE = 3.6
const CENTER = RING_SIZE / 2
const RADIUS = (RING_SIZE - STROKE) / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/** 0..100, also for missing or out-of-range values. */
export const toRingPercent = value => Math.min(100, Math.max(0, Math.round(Number(value) || 0)))

/**
 * AT-3448: a goal's progress in the flat list, in the column where tasks have their checkbox.
 * Starts at twelve o'clock; a finished goal is a filled circle with a check mark. A press opens the
 * progress picker, as the percentage box does elsewhere.
 */
export default function GoalProgressRing({ projectId, percent, openModal, disabled }) {
    const projectColor = useSelector(state => state.loggedUserProjectsMap?.[projectId]?.color)
    const ringColor = getFlatRingColor(getProjectPalette(projectColor))
    const value = toRingPercent(percent)

    return (
        <TouchableOpacity
            style={localStyles.container}
            onPress={openModal}
            disabled={disabled}
            hitSlop={{ top: 10, bottom: 10, left: 12, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel={`${translate('Progress')}: ${value}%`}
            testID="goal-progress-ring"
        >
            <svg width={RING_SIZE} height={RING_SIZE} aria-hidden="true" style={{ display: 'block' }}>
                {value === 100 ? (
                    <>
                        <circle cx={CENTER} cy={CENTER} r={CENTER} style={{ fill: ringColor }} />
                        <path
                            d="M6.5 11.3l3 3 6-6.3"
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
                            cx={CENTER}
                            cy={CENTER}
                            r={RADIUS}
                            style={{ fill: 'none', stroke: FLAT_RING_TRACK_COLOR, strokeWidth: STROKE }}
                        />
                        {value > 0 && (
                            <circle
                                cx={CENTER}
                                cy={CENTER}
                                r={RADIUS}
                                strokeDasharray={`${(value / 100) * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
                                transform={`rotate(-90 ${CENTER} ${CENTER})`}
                                style={{ fill: 'none', stroke: ringColor, strokeWidth: STROKE }}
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
})
