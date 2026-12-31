import React, { useEffect, useState } from 'react'
import { Animated, Easing, StyleSheet, View } from 'react-native'

import { colors } from '../../../../styles/global'
import { useReducedMotion } from '../../../../UIComponents/Ghosts/ghostAnimation'
import { flatListStyles } from '../../../flatList'

export const STEP_AI = 'ai'
export const STEP_AI_RUNNING = 'ai-running'
export const STEP_WAITING = 'waiting'

const SIGNS = {
    [STEP_AI]: 'M8 6.6v8.8l7-4.4z',
    [STEP_AI_RUNNING]: 'M11 5.6a5.4 5.4 0 1 1-5.4 5.4',
    [STEP_WAITING]: 'M11 6.4V11l3 1.9',
}

const Sign = ({ step }) => (
    <svg width={22} height={22} viewBox="0 0 22 22" aria-hidden="true" style={{ display: 'block' }}>
        <path
            d={SIGNS[step]}
            style={{
                fill: 'none',
                stroke: colors.Text03,
                strokeWidth: 1.5,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
            }}
        />
    </svg>
)

const TurningSign = () => {
    const reducedMotion = useReducedMotion()
    const [turn] = useState(() => new Animated.Value(0))

    useEffect(() => {
        if (reducedMotion) return undefined
        const animation = Animated.loop(
            Animated.timing(turn, { toValue: 1, duration: 1400, easing: Easing.linear, useNativeDriver: false })
        )
        animation.start()
        return () => animation.stop?.()
    }, [turn, reducedMotion])

    const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
    return (
        <Animated.View style={{ transform: [{ rotate }] }}>
            <Sign step={STEP_AI_RUNNING} />
        </Animated.View>
    )
}

/**
 * AT-3448: the checkbox of a task in the flat list whose press does not simply complete it: the next
 * step is an AI's, an AI is at work, or the task waits for someone else. The box is the one every
 * task has, in the same grey; only the small sign inside differs, so it never draws more attention
 * than the task itself. What it means stands in words in the row's info line.
 */
export default function FlatStepBox({ step }) {
    return (
        <View style={[flatListStyles.checkBox, localStyles.box]} testID={`flat-step-box-${step}`}>
            {/* The box's border takes room inside it; the sign is drawn for the whole 22px. */}
            <View style={localStyles.sign}>{step === STEP_AI_RUNNING ? <TurningSign /> : <Sign step={step} />}</View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    box: {
        backgroundColor: colors.Surface,
    },
    sign: {
        position: 'absolute',
        top: -1.5,
        left: -1.5,
    },
})
