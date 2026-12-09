/**
 * @jest-environment jsdom
 *
 * AT-3251: the live recording waveform must be truthful — it moves only with measured sound, lies
 * flat in silence, says "cannot measure" instead of faking a level, and stands still under reduced
 * motion.
 */
import React from 'react'
import { render } from '@testing-library/react'

let mockReducedMotion = false
jest.mock('../UIComponents/Ghosts/ghostAnimation', () => ({ useReducedMotion: () => mockReducedMotion }))

const {
    default: RecordingWaveform,
    RecordingPulseDot,
    LEVEL_MODE_LIVE,
    LEVEL_MODE_STATIC,
    LEVEL_MODE_UNAVAILABLE,
    NOISE_FLOOR,
    RECORDING_WAVEFORM_MIN_SCALE,
    buildBarWeights,
    createWaveformDriver,
    normalizeInputLevel,
} = require('./RecordingWaveform')

afterEach(() => {
    mockReducedMotion = false
})

const runFrames = (driver, level, frames, startMs = 0) => {
    let scales
    for (let frame = 0; frame < frames; frame += 1) scales = driver.step(level, startMs + frame * 16)
    return scales
}

describe('normalizeInputLevel', () => {
    test('null means "cannot measure", never a level', () => {
        expect(normalizeInputLevel(null)).toBeNull()
        expect(normalizeInputLevel(undefined)).toBeNull()
        expect(normalizeInputLevel(Number.NaN)).toBeNull()
        expect(normalizeInputLevel('0.3')).toBeNull()
    })

    test('room noise under the floor is silence; speech rises; loud speech is clamped', () => {
        expect(normalizeInputLevel(0)).toBe(0)
        expect(normalizeInputLevel(NOISE_FLOOR)).toBe(0)
        const quietSpeech = normalizeInputLevel(0.05)
        const normalSpeech = normalizeInputLevel(0.2)
        expect(quietSpeech).toBeGreaterThan(0.2)
        expect(normalSpeech).toBeGreaterThan(quietSpeech)
        expect(normalizeInputLevel(5)).toBe(1)
    })
})

describe('buildBarWeights', () => {
    test('is a symmetric bell with the strongest bar in the middle', () => {
        const weights = buildBarWeights(7)
        expect(weights).toHaveLength(7)
        expect(weights[3]).toBe(1)
        expect(weights[0]).toBe(weights[6])
        expect(weights[1]).toBe(weights[5])
        expect(weights[0]).toBeLessThan(weights[1])
        expect(buildBarWeights(1)).toEqual([1])
    })
})

describe('createWaveformDriver', () => {
    test('silence keeps every bar flat at rest, however long it runs — nothing animates on its own', () => {
        const driver = createWaveformDriver({ barCount: 7 })
        const scales = runFrames(driver, 0, 600)
        scales.forEach(scale => expect(scale).toBeCloseTo(RECORDING_WAVEFORM_MIN_SCALE, 6))
        // Room noise is silence too.
        runFrames(driver, NOISE_FLOOR / 2, 120).forEach(scale =>
            expect(scale).toBeCloseTo(RECORDING_WAVEFORM_MIN_SCALE, 6)
        )
    })

    test('speech lifts the bars, the middle more than the edges, and they settle back afterwards', () => {
        const driver = createWaveformDriver({ barCount: 7 })
        const speaking = runFrames(driver, 0.3, 30)
        expect(Math.max(...speaking)).toBeGreaterThan(0.6)
        expect(speaking[3]).toBeGreaterThan(speaking[0])
        expect(speaking[3]).toBeGreaterThan(speaking[6])
        const afterwards = runFrames(driver, 0, 120, 30 * 16)
        afterwards.forEach(scale => expect(scale).toBeLessThan(RECORDING_WAVEFORM_MIN_SCALE + 0.01))
    })

    test('fast attack, slower release', () => {
        const rising = createWaveformDriver({ barCount: 1 })
        const firstUp = rising.step(0.3, 0)[0] - RECORDING_WAVEFORM_MIN_SCALE

        const falling = createWaveformDriver({ barCount: 1 })
        const peak = runFrames(falling, 0.3, 60)[0]
        const firstDown = peak - falling.step(0, 60 * 16)[0]

        expect(firstUp).toBeGreaterThan(firstDown)
    })

    test('reset returns every bar to rest', () => {
        const driver = createWaveformDriver({ barCount: 5 })
        runFrames(driver, 0.4, 20)
        driver.reset()
        driver.step(0, 0).forEach(scale => expect(scale).toBeCloseTo(RECORDING_WAVEFORM_MIN_SCALE, 6))
    })
})

describe('<RecordingWaveform />', () => {
    const waveform = container => container.querySelector('[data-testid="recording-waveform"]')

    test('draws the requested bars and hides them from screen readers', () => {
        const { container } = render(<RecordingWaveform getInputLevel={() => 0.2} tint="#E00000" barCount={9} />)
        const node = waveform(container)
        expect(node).not.toBeNull()
        expect(node.children).toHaveLength(9)
        expect(node.getAttribute('aria-hidden')).toBe('true')
    })

    test('a measurable level is "live", even when it is silence', () => {
        const { container } = render(<RecordingWaveform getInputLevel={() => 0} tint="#E00000" />)
        expect(waveform(container).getAttribute('data-level-mode')).toBe(LEVEL_MODE_LIVE)
    })

    test('no level source, or a null level, is "unavailable" — not a fake level', () => {
        const missing = render(<RecordingWaveform tint="#E00000" />)
        expect(waveform(missing.container).getAttribute('data-level-mode')).toBe(LEVEL_MODE_UNAVAILABLE)
        const unknown = render(<RecordingWaveform getInputLevel={() => null} tint="#E00000" />)
        expect(waveform(unknown.container).getAttribute('data-level-mode')).toBe(LEVEL_MODE_UNAVAILABLE)
        const throwing = render(
            <RecordingWaveform
                getInputLevel={() => {
                    throw new Error('closed')
                }}
                tint="#E00000"
            />
        )
        expect(waveform(throwing.container).getAttribute('data-level-mode')).toBe(LEVEL_MODE_UNAVAILABLE)
    })

    test('reduced motion keeps a still marker', () => {
        mockReducedMotion = true
        const { container } = render(<RecordingWaveform getInputLevel={() => 0.3} tint="#E00000" />)
        expect(waveform(container).getAttribute('data-level-mode')).toBe(LEVEL_MODE_STATIC)
    })

    test('the record dot renders and is decorative', () => {
        const { container } = render(<RecordingPulseDot tint="#E00000" size={8} />)
        const dot = container.querySelector('[data-testid="recording-pulse-dot"]')
        expect(dot).not.toBeNull()
        expect(dot.getAttribute('aria-hidden')).toBe('true')
    })
})
