import {
    createMeetingCapture,
    MEETING_LEVEL_STALE_MS,
    meetingPcmPeak,
    MICROPHONE_REATTACH_DELAY_MS,
} from './meetingCapture'
import { acquireDictationStream } from '../hooks/rambleMicCapture'
import { keepScreenAwake } from './screenWakeLock'

jest.mock('../hooks/rambleMicCapture', () => ({
    acquireDictationStream: jest.fn(),
    rememberLastUsedInputDevice: jest.fn(),
}))
jest.mock('./screenWakeLock', () => ({ keepScreenAwake: jest.fn() }))

let node, context, track, monitor, release
const originalContext = window.AudioContext
const originalNode = window.AudioWorkletNode
const originalCreate = URL.createObjectURL
const originalRevoke = URL.revokeObjectURL
beforeEach(() => {
    jest.clearAllMocks()
    track = { stop: jest.fn(), readyState: 'live' }
    monitor = { close: jest.fn() }
    release = jest.fn()
    keepScreenAwake.mockReturnValue(release)
    acquireDictationStream.mockResolvedValue({
        stream: { getTracks: () => [track], getAudioTracks: () => [track] },
        monitor,
        deviceLabel: 'Test mic',
    })
    URL.createObjectURL = jest.fn(() => 'blob:worklet')
    URL.revokeObjectURL = jest.fn()
    window.AudioContext = class {
        constructor() {
            context = this
            this.state = 'running'
            this.audioWorklet = { addModule: jest.fn(async () => {}) }
            this.resume = jest.fn(async () => {})
            this.close = jest.fn(async () => {
                this.state = 'closed'
            })
        }
        createMediaStreamSource() {
            return { connect() {}, disconnect() {} }
        }
    }
    window.AudioWorkletNode = class {
        constructor() {
            node = this
            this.port = {
                postMessage: () => {
                    this.port.onmessage({ data: { stopped: true } })
                },
            }
            this.disconnect = jest.fn()
        }
        connect() {}
    }
})
afterEach(() => {
    window.AudioContext = originalContext
    window.AudioWorkletNode = originalNode
    URL.createObjectURL = originalCreate
    URL.revokeObjectURL = originalRevoke
})
const options = () => ({
    onChunk: jest.fn(),
    onError: jest.fn(),
    onStopped: jest.fn(),
    onInterrupted: jest.fn(),
    onMicrophoneLost: jest.fn(),
})
const frames = count => node.port.onmessage({ data: { pcm: new Int16Array(count) } })

test('partial final WAV is delivered before resources close; repeated stop is idempotent', async () => {
    const callbacks = options()
    callbacks.onChunk.mockImplementation(() => expect(track.stop).not.toHaveBeenCalled())
    const capture = createMeetingCapture(callbacks)
    await capture.start()
    frames(1600)
    await Promise.all([capture.stop(), capture.stop()])
    expect(callbacks.onChunk).toHaveBeenCalledTimes(1)
    expect(callbacks.onChunk.mock.calls[0][0].size).toBe(3244)
    expect(callbacks.onError).not.toHaveBeenCalled()
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(context.close).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledTimes(1)
    expect(callbacks.onStopped).toHaveBeenCalledTimes(1)
})

test('capture continues beyond five minutes and one hour until explicit stop, retaining the final short block', async () => {
    const callbacks = options()
    const capture = createMeetingCapture(callbacks)
    await capture.start()
    const pcm = new Int16Array(160000)
    for (let i = 0; i < 361; i++) node.port.onmessage({ data: { pcm } })
    frames(1600)
    expect(callbacks.onChunk).toHaveBeenCalledTimes(361)
    expect(callbacks.onStopped).not.toHaveBeenCalled()
    expect(track.stop).not.toHaveBeenCalled()
    expect(release).not.toHaveBeenCalled()
    await capture.stop()
    expect(callbacks.onChunk).toHaveBeenCalledTimes(362)
    expect(callbacks.onChunk.mock.calls[361][0].size).toBe(3244)
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledTimes(1)
})

test('late microphone permission after stop releases the acquired stream without starting worklet', async () => {
    const stream = { getTracks: () => [track] }
    let permit
    acquireDictationStream.mockImplementationOnce(
        () =>
            new Promise(resolve => {
                permit = resolve
            })
    )
    const callbacks = options()
    const capture = createMeetingCapture(callbacks)
    const starting = capture.start()
    while (!permit) await Promise.resolve()
    await capture.stop()
    permit({ stream, monitor })
    expect(await starting).toBe(false)
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(monitor.close).toHaveBeenCalledTimes(1)
    expect(context.audioWorklet.addModule).not.toHaveBeenCalled()
})

test('track loss is an interruption: it retains the partial block, frees the device and can be resumed', async () => {
    const callbacks = options()
    const capture = createMeetingCapture(callbacks)
    await capture.start()
    frames(800)
    track.onended()
    expect(callbacks.onInterrupted).toHaveBeenCalledTimes(1)
    expect(await capture.resume()).toBe('Test mic')
    expect(callbacks.onChunk.mock.calls[0][0].size).toBe(1644)
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(callbacks.onError).not.toHaveBeenCalled()
    expect(callbacks.onStopped).not.toHaveBeenCalled()
    frames(1600)
    await capture.stop()
    expect(callbacks.onChunk.mock.calls[1][0].size).toBe(3244)
    expect(callbacks.onStopped).toHaveBeenCalledTimes(1)
})

test('a phone call mutes the microphone: interrupted once, also when it was muted from the start', async () => {
    jest.useFakeTimers()
    try {
        const callbacks = options()
        const capture = createMeetingCapture(callbacks)
        await capture.start()
        track.onmute()
        track.onended()
        expect(callbacks.onInterrupted).toHaveBeenCalledTimes(1)
        track.muted = true
        await capture.resume()
        jest.advanceTimersByTime(1000)
        expect(callbacks.onInterrupted).toHaveBeenCalledTimes(1)
        jest.advanceTimersByTime(1000)
        expect(callbacks.onInterrupted).toHaveBeenCalledTimes(2)
        await capture.stop()
    } finally {
        jest.useRealTimers()
    }
})

test('pause closes the microphone and the wake lock; a refused resume leaves the recording resumable', async () => {
    const callbacks = options()
    const capture = createMeetingCapture(callbacks)
    await capture.start()
    frames(1600)
    await capture.pause()
    expect(callbacks.onChunk).toHaveBeenCalledTimes(1)
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledTimes(1)
    expect(context.close).toHaveBeenCalledTimes(1)
    expect(capture.getLevel()).toBeNull()
    acquireDictationStream.mockRejectedValueOnce(Object.assign(new Error('busy'), { name: 'NotReadableError' }))
    expect(await capture.resume()).toBe(false)
    expect(await capture.resume()).toBe('Test mic')
    expect(callbacks.onInterrupted).not.toHaveBeenCalled()
    await capture.stop()
})

describe('tab audio (AT-3398)', () => {
    const originalDevices = navigator.mediaDevices
    const originalStream = window.MediaStream
    const makeTrack = kind => ({ kind, enabled: true, readyState: 'live', label: kind, stop: jest.fn() })
    const streamOf = (...tracks) => ({
        getTracks: () => tracks,
        getAudioTracks: () => tracks.filter(({ kind }) => kind === 'audio'),
        getVideoTracks: () => tracks.filter(({ kind }) => kind === 'video'),
    })
    let sound, picture, voices
    beforeEach(() => {
        sound = makeTrack('audio')
        picture = makeTrack('video')
        voices = []
        window.MediaStream = class {}
        Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: {
                getDisplayMedia: jest.fn(async () => streamOf(sound, picture)),
                getUserMedia: jest.fn(async () => {
                    const voice = makeTrack('audio')
                    voices.push(voice)
                    return streamOf(voice)
                }),
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            },
        })
    })
    afterEach(() => {
        window.MediaStream = originalStream
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originalDevices })
    })

    test('pause frees the microphone and mutes the shared tab without giving it up', async () => {
        const callbacks = options()
        const capture = createMeetingCapture({ source: 'screen', ...callbacks })
        expect(await capture.start()).toBe('audio')
        expect(capture.getDisplayTrack()).toBe(picture)
        frames(1600)
        await capture.pause()
        expect(callbacks.onChunk).toHaveBeenCalledTimes(1)
        expect(voices[0].stop).toHaveBeenCalled()
        expect(sound.stop).not.toHaveBeenCalled()
        expect(sound.enabled).toBe(false)
        await capture.resume()
        expect(sound.enabled).toBe(true)
        expect(navigator.mediaDevices.getDisplayMedia).toHaveBeenCalledTimes(1)
        expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(2)
        await capture.stop()
        expect(sound.stop).toHaveBeenCalled()
        expect(picture.stop).toHaveBeenCalled()
        expect(voices[1].stop).toHaveBeenCalled()
    })

    test('"Stop sharing" in the browser ends the recording with its last audio', async () => {
        const callbacks = options()
        const capture = createMeetingCapture({ source: 'screen', ...callbacks })
        await capture.start()
        frames(1600)
        picture.onended()
        await capture.stop()
        expect(callbacks.onChunk).toHaveBeenCalledTimes(1)
        expect(callbacks.onStopped).toHaveBeenCalledTimes(1)
        expect(callbacks.onError).not.toHaveBeenCalled()
    })

    test('a lost microphone does not end the tab recording; it is reported and connected again', async () => {
        jest.useFakeTimers()
        try {
            const callbacks = options()
            const capture = createMeetingCapture({ source: 'screen', ...callbacks })
            await capture.start()
            voices[0].onended()
            expect(callbacks.onMicrophoneLost).toHaveBeenLastCalledWith(true)
            expect(callbacks.onInterrupted).not.toHaveBeenCalled()
            await jest.advanceTimersByTimeAsync(MICROPHONE_REATTACH_DELAY_MS)
            expect(voices).toHaveLength(2)
            expect(callbacks.onMicrophoneLost).toHaveBeenLastCalledWith(false)
            await capture.stop()
        } finally {
            jest.useRealTimers()
        }
    })

    test('sharing without sound is refused and gives everything back', async () => {
        navigator.mediaDevices.getDisplayMedia.mockResolvedValue(streamOf(picture))
        const callbacks = options()
        expect(await createMeetingCapture({ source: 'screen', ...callbacks }).start()).toBe(false)
        expect(callbacks.onError).toHaveBeenCalledWith('no-shared-audio')
        expect(picture.stop).toHaveBeenCalled()
        expect(voices[0].stop).toHaveBeenCalled()
        expect(callbacks.onStopped).toHaveBeenCalledTimes(1)
    })

    test('a cancelled picker closes the microphone that was opened beside it', async () => {
        navigator.mediaDevices.getDisplayMedia.mockRejectedValue(
            Object.assign(new Error('cancelled'), { name: 'NotAllowedError' })
        )
        const callbacks = options()
        expect(await createMeetingCapture({ source: 'screen', ...callbacks }).start()).toBe(false)
        expect(callbacks.onError).toHaveBeenCalledWith('permission-denied')
        expect(voices[0].stop).toHaveBeenCalled()
    })
})

describe('live level for the recording waveform (AT-3251)', () => {
    test('getLevel is null until PCM arrives, follows each 100ms window, and is null after stop', async () => {
        const capture = createMeetingCapture(options())
        expect(capture.getLevel()).toBeNull()
        await capture.start()
        expect(capture.getLevel()).toBeNull()

        node.port.onmessage({ data: { pcm: new Int16Array([0, 16384, -8192]) } })
        expect(capture.getLevel()).toBeCloseTo(0.5)
        // The level falls again when the speaker pauses — a peak-hold would keep the bars up.
        node.port.onmessage({ data: { pcm: new Int16Array([0, 328, -100]) } })
        expect(capture.getLevel()).toBeCloseTo(0.01, 2)

        await capture.stop()
        expect(capture.getLevel()).toBeNull()
    })

    test('a level the worklet stopped refreshing is reported as unknown, not as the last value', async () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(1000)
        try {
            const capture = createMeetingCapture(options())
            await capture.start()
            node.port.onmessage({ data: { pcm: new Int16Array([32767]) } })
            expect(capture.getLevel()).toBeCloseTo(1)
            now.mockReturnValue(1000 + MEETING_LEVEL_STALE_MS + 1)
            expect(capture.getLevel()).toBeNull()
            await capture.stop()
        } finally {
            now.mockRestore()
        }
    })

    test('meetingPcmPeak reads 16-bit PCM as 0..1', () => {
        expect(meetingPcmPeak(new Int16Array([]))).toBe(0)
        expect(meetingPcmPeak(new Int16Array([-32768]))).toBe(1)
        expect(meetingPcmPeak(new Int16Array([100, -3277]))).toBeCloseTo(0.1, 3)
    })
})
