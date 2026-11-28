import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, Easing } from 'react-native'

import { useReducedMotion } from '../../UIComponents/Ghosts/ghostAnimation'
import {
    POSTPONE_COLLAPSE_MS,
    POSTPONE_EXIT_TOTAL_MS,
    POSTPONE_REDUCED_FADE_MS,
    POSTPONE_SLIDE_FADE_MS,
    POSTPONE_TRANSLATE_X,
    targetLeavesToday,
} from '../TaskItem/TaskPresentation/taskPostponeMotion'

/**
 * The postpone exit shared by a goal section (AT-2541, `goalPostponeMotion.js`) and, since AT-3188,
 * a whole project card in All Projects (`projectPostponeMotion.js`): slide + fade, collapse, then
 * leave layout while persistence continues. Extracted unchanged from the goal hook so both rows
 * look the same; a cancelled run restores the section.
 */

const animationsAreDisabled = () => process.env.NODE_ENV === 'test'

export const NO_POSTPONE_MOTION = { settled: () => Promise.resolve(), cancel: () => {} }

/**
 * Runs `write` after the registered section exit has finished. A target that stays today, or no
 * registered section, writes straight away. A rejected write restores the section and rethrows.
 */
export const runWithPostponeMotion = async (begin, targetDate, write) => {
    const run = targetLeavesToday(targetDate) && typeof begin === 'function' ? begin() : NO_POSTPONE_MOTION
    try {
        await run.settled()
        run.releaseSpace?.()
        return await write()
    } catch (error) {
        run.cancel()
        throw error
    }
}

export default function useSectionPostponeExitMotion(enabled = false) {
    const reducedMotion = useReducedMotion()
    const [exiting, setExiting] = useState(false)
    const [spaceReleased, setSpaceReleased] = useState(false)

    const translateX = useRef(new Animated.Value(0)).current
    const opacity = useRef(new Animated.Value(1)).current
    const scaleY = useRef(new Animated.Value(1)).current
    const animationRef = useRef(null)
    const exitingRef = useRef(false)
    const mountedRef = useRef(true)

    const reset = useCallback(() => {
        animationRef.current?.stop()
        animationRef.current = null
        translateX.setValue(0)
        opacity.setValue(1)
        scaleY.setValue(1)
        exitingRef.current = false
        if (mountedRef.current) {
            setExiting(false)
            setSpaceReleased(false)
        }
    }, [opacity, scaleY, translateX])

    const begin = useCallback(() => {
        if (!enabled || exitingRef.current || animationsAreDisabled()) {
            return NO_POSTPONE_MOTION
        }

        exitingRef.current = true
        setExiting(true)
        translateX.setValue(0)
        opacity.setValue(1)
        scaleY.setValue(1)

        let animation
        let holdMs
        if (reducedMotion) {
            animation = Animated.timing(opacity, {
                toValue: 0,
                duration: POSTPONE_REDUCED_FADE_MS,
                easing: Easing.out(Easing.quad),
                useNativeDriver: false,
            })
            holdMs = POSTPONE_REDUCED_FADE_MS
        } else {
            animation = Animated.sequence([
                Animated.parallel([
                    Animated.timing(translateX, {
                        toValue: POSTPONE_TRANSLATE_X,
                        duration: POSTPONE_SLIDE_FADE_MS,
                        easing: Easing.in(Easing.cubic),
                        useNativeDriver: false,
                    }),
                    Animated.timing(opacity, {
                        toValue: 0,
                        duration: POSTPONE_SLIDE_FADE_MS,
                        easing: Easing.in(Easing.quad),
                        useNativeDriver: false,
                    }),
                ]),
                // Keep the slot stable during the motion, then release it once before writing.
                Animated.timing(scaleY, {
                    toValue: 0,
                    duration: POSTPONE_COLLAPSE_MS,
                    easing: Easing.inOut(Easing.cubic),
                    useNativeDriver: false,
                }),
            ])
            holdMs = POSTPONE_EXIT_TOTAL_MS
        }

        animationRef.current = animation
        animation.start()
        const startedAt = Date.now()
        let cancelled = false

        return {
            started: true,
            settled: () => {
                const remaining = holdMs - (Date.now() - startedAt)
                return remaining > 0 ? new Promise(resolve => setTimeout(resolve, remaining)) : Promise.resolve()
            },
            releaseSpace: () => {
                if (mountedRef.current) setSpaceReleased(true)
            },
            cancel: () => {
                if (cancelled) return
                cancelled = true
                reset()
            },
        }
    }, [enabled, opacity, reducedMotion, reset, scaleY, translateX])

    useEffect(
        () => () => {
            mountedRef.current = false
            animationRef.current?.stop()
            animationRef.current = null
        },
        []
    )

    const sectionStyle = useMemo(() => {
        if (!exiting) return undefined
        // Removing the whole wrapper also removes its padding, margins and any min-height floor.
        // Only this mounted section is hidden; another day can show the postponed item normally.
        if (spaceReleased) return { display: 'none' }
        const style = { opacity, pointerEvents: 'none' }
        if (!reducedMotion) {
            style.transform = [{ translateX }, { scaleY }]
        }
        return style
    }, [exiting, opacity, reducedMotion, scaleY, spaceReleased, translateX])

    return { begin, reset, sectionStyle, exiting, spaceReleased }
}
