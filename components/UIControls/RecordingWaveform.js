import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Animated, Easing, StyleSheet, View } from 'react-native'

import { useReducedMotion } from '../UIComponents/Ghosts/ghostAnimation'

/**
 * The live "you are recording" waveform (AT-3251): a row of small bars that move with the
 * microphone level, plus a pulsing record dot. Used by the dictation mic chip (`RambleButton`) and
 * by the note recording banner (`MeetingMicrophoneStatus`).
 *
 * It has to stay TRUTHFUL, which is most of the design:
 *
 * - Hosts mount it only while a recorder is actually capturing — never while the microphone is
 *   still opening, never while a take is being stopped or transcribed.
 * - The bars move only with measured sound. Silence (and room noise under `NOISE_FLOOR`) leaves
 *   them flat; the small per-bar wobble is multiplied by the level, so it cannot animate on its own.
 * - `getInputLevel()` returns `null` (or nothing) when the level CANNOT be measured — no Web Audio,
 *   a suspended AudioContext on iOS, a capture that stopped delivering samples. The bars then rest
 *   flat and dimmed (`data-level-mode="unavailable"`): the pulsing dot and the timer still say
 *   "recording", but nothing pretends to hear the user.
 * - `prefers-reduced-motion` (and iOS "Reduce Motion", which WebKit reports through it) stops the
 *   animation frame and the pulse; the row stays as a still recording marker.
 *
 * The level is polled from an animation frame and written into `Animated.Value`s — never React
 * state — so a level read 60x a second costs no React renders in the host input (see
 * `getInputLevel` in `useRambleRecorder`).
 */

export const RECORDING_WAVEFORM_DEFAULT_BARS = 7
export const RECORDING_WAVEFORM_MIN_SCALE = 0.18

// Room noise on a phone mic sits around 0.002–0.01 of full scale; speech peaks land at 0.05–0.4.
// Subtracting a floor keeps a quiet room flat instead of making the bars twitch at nothing.
export const NOISE_FLOOR = 0.01
// sqrt lifts the quiet end of speech (where the reassurance matters) without pinning loud speech
// to the ceiling. Same curve as the hold overlay's meter, so both read the same.
const LEVEL_GAIN = 1.7
const ATTACK = 0.5
const RELEASE = 0.16
// The wobble makes neighbouring bars differ while the user speaks. It scales WITH the level, so at
// silence it is exactly zero.
const WOBBLE_DEPTH = 0.3
const WOBBLE_PERIOD_MS = 150

const DOT_PULSE_MS = 620

export const LEVEL_MODE_LIVE = 'live'
export const LEVEL_MODE_UNAVAILABLE = 'unavailable'
export const LEVEL_MODE_STATIC = 'static'

// Jest renders through jsdom, whose requestAnimationFrame never stops on its own and would hang
// fake-timer suites. The pure driver below is what the tests exercise instead.
const animationsAreDisabled = () => process.env.NODE_ENV === 'test'

const clamp01 = value => (value < 0 ? 0 : value > 1 ? 1 : value)

/** `null` = the level cannot be measured; otherwise a display level 0..1. */
export function normalizeInputLevel(raw) {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
    return clamp01(Math.sqrt(Math.max(0, raw - NOISE_FLOOR)) * LEVEL_GAIN)
}

/** A symmetric bell: the middle bar reacts fully, the outer ones less, like a voice waveform. */
export function buildBarWeights(barCount) {
    if (barCount <= 1) return [1]
    const middle = (barCount - 1) / 2
    return Array.from({ length: barCount }, (_, index) => {
        const distance = Math.abs(index - middle) / middle
        return Number((1 - 0.55 * distance * distance).toFixed(3))
    })
}

/**
 * Pure per-frame state of the bars. `step(rawLevel, timeMs)` returns the scaleY of every bar.
 * Fast attack, slow release: the bars jump onto a syllable and ease back down, which is what makes
 * them read as sound rather than flicker.
 */
export function createWaveformDriver({
    barCount = RECORDING_WAVEFORM_DEFAULT_BARS,
    minScale = RECORDING_WAVEFORM_MIN_SCALE,
} = {}) {
    const weights = buildBarWeights(barCount)
    const smoothed = weights.map(() => minScale)
    return {
        step(rawLevel, timeMs = 0) {
            const level = normalizeInputLevel(rawLevel) ?? 0
            for (let index = 0; index < smoothed.length; index += 1) {
                const wobble =
                    1 - WOBBLE_DEPTH / 2 + (WOBBLE_DEPTH / 2) * Math.sin(timeMs / WOBBLE_PERIOD_MS + index * 1.7)
                const target = minScale + level * weights[index] * wobble * (1 - minScale)
                const factor = target > smoothed[index] ? ATTACK : RELEASE
                smoothed[index] += (target - smoothed[index]) * factor
            }
            return smoothed.slice()
        },
        reset() {
            smoothed.fill(minScale)
        },
    }
}

const readLevel = getInputLevel => {
    if (typeof getInputLevel !== 'function') return null
    try {
        return getInputLevel()
    } catch (error) {
        return null
    }
}

/** The record dot: pulses while recording, solid under reduced motion. */
export function RecordingPulseDot({ tint, size = 8, style }) {
    const reducedMotion = useReducedMotion()
    const pulse = useRef(new Animated.Value(1)).current

    useEffect(() => {
        if (reducedMotion || animationsAreDisabled()) {
            pulse.setValue(1)
            return undefined
        }
        const animation = Animated.loop(
            Animated.sequence([
                Animated.timing(pulse, {
                    toValue: 0.35,
                    duration: DOT_PULSE_MS,
                    easing: Easing.inOut(Easing.ease),
                    useNativeDriver: false,
                }),
                Animated.timing(pulse, {
                    toValue: 1,
                    duration: DOT_PULSE_MS,
                    easing: Easing.inOut(Easing.ease),
                    useNativeDriver: false,
                }),
            ])
        )
        animation.start()
        return () => animation.stop()
    }, [reducedMotion, pulse])

    return (
        <Animated.View
            aria-hidden={true}
            testID={'recording-pulse-dot'}
            style={[
                { width: size, height: size, borderRadius: size / 2, backgroundColor: tint, opacity: pulse },
                style,
            ]}
        />
    )
}

/**
 * @param {{
 *   getInputLevel?: () => number | null,  // live level 0..1, null when it cannot be measured
 *   tint: string,
 *   barCount?: number,
 *   height?: number,
 *   barWidth?: number,
 *   barGap?: number,
 *   style?: any,
 *   testID?: string,
 * }} props
 */
export default function RecordingWaveform({
    getInputLevel,
    tint,
    barCount = RECORDING_WAVEFORM_DEFAULT_BARS,
    height = 14,
    barWidth = 2,
    barGap = 2,
    style,
    testID = 'recording-waveform',
}) {
    const reducedMotion = useReducedMotion()
    const bars = useMemo(
        () => Array.from({ length: barCount }, () => new Animated.Value(RECORDING_WAVEFORM_MIN_SCALE)),
        [barCount]
    )
    const [levelMode, setLevelMode] = useState(() =>
        normalizeInputLevel(readLevel(getInputLevel)) === null ? LEVEL_MODE_UNAVAILABLE : LEVEL_MODE_LIVE
    )
    const getInputLevelRef = useRef(getInputLevel)
    getInputLevelRef.current = getInputLevel

    useEffect(() => {
        const resting = () => bars.forEach(bar => bar.setValue(RECORDING_WAVEFORM_MIN_SCALE))
        if (reducedMotion) {
            resting()
            setLevelMode(LEVEL_MODE_STATIC)
            return undefined
        }
        const probe = normalizeInputLevel(readLevel(getInputLevelRef.current))
        setLevelMode(probe === null ? LEVEL_MODE_UNAVAILABLE : LEVEL_MODE_LIVE)
        if (animationsAreDisabled() || typeof requestAnimationFrame !== 'function') return resting

        const driver = createWaveformDriver({ barCount })
        let frame = null
        let lastMode = null
        const tick = time => {
            const raw = readLevel(getInputLevelRef.current)
            const mode = normalizeInputLevel(raw) === null ? LEVEL_MODE_UNAVAILABLE : LEVEL_MODE_LIVE
            // A mode flip is rare (iOS resuming its AudioContext a moment after the take started),
            // so it is the only thing here that goes through React.
            if (mode !== lastMode) {
                lastMode = mode
                setLevelMode(mode)
            }
            const scales = driver.step(mode === LEVEL_MODE_LIVE ? raw : 0, time)
            bars.forEach((bar, index) => bar.setValue(scales[index]))
            frame = requestAnimationFrame(tick)
        }
        frame = requestAnimationFrame(tick)
        return () => {
            if (frame != null) cancelAnimationFrame(frame)
            resting()
        }
    }, [reducedMotion, bars, barCount])

    return (
        <View
            aria-hidden={true}
            testID={testID}
            dataSet={{ levelMode }}
            style={[
                localStyles.row,
                { height },
                levelMode === LEVEL_MODE_UNAVAILABLE && localStyles.unavailable,
                style,
            ]}
        >
            {bars.map((bar, index) => (
                <Animated.View
                    key={index}
                    style={{
                        width: barWidth,
                        height,
                        borderRadius: barWidth,
                        marginLeft: index === 0 ? 0 : barGap,
                        backgroundColor: tint,
                        transform: [{ scaleY: bar }],
                    }}
                />
            ))}
        </View>
    )
}

const localStyles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    // No level to show: the flat bars stay as a quiet line rather than disappearing, so the chip does
    // not change width when iOS starts reporting the level a moment later.
    unavailable: {
        opacity: 0.45,
    },
})
