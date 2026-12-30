import React from 'react'
import renderer, { act } from 'react-test-renderer'
import useMeetingRecorder, { useActiveMeetingRecording } from './useMeetingRecorder'
import meetingRecorderService, { IDLE_RECORDING } from '../utils/meetingRecorderService'
import { setIosMeetingRecording } from './useIosMeetingRecording'
import { openMeetingQueue } from '../utils/meetingQueue'
import { createMeetingCapture } from '../utils/meetingCapture'
import { runHttpsCallableFunction } from '../utils/backends/firestore'

jest.mock('../utils/meetingCapture', () => ({ createMeetingCapture: jest.fn() }))
jest.mock('../utils/meetingAudio', () => ({ meetingBlobBase64: async () => 'base64-wav' }))
jest.mock('../utils/meetingQueue', () => ({
    ...jest.requireActual('../utils/meetingQueue'),
    openMeetingQueue: jest.fn(),
}))
jest.mock('../utils/backends/firestore', () => ({ runHttpsCallableFunction: jest.fn() }))
jest.mock('../utils/meetingHeadlessNote', () => ({ createHeadlessNoteWriter: () => global.mockHeadless }))
let mockVisible
jest.mock('../utils/appResume', () => ({
    subscribePageVisible: callback => {
        mockVisible = callback
        return () => {
            mockVisible = null
        }
    },
}))
const mockReleaseReload = jest.fn()
const mockHoldReload = jest.fn(() => mockReleaseReload)
jest.mock('../utils/dayReloadCoordinator', () => ({
    dayReloadCoordinator: { hold: () => mockHoldReload() },
}))

let current, view, options, rows, persist, held, queue, getInsertionTarget
const flush = async () => {
    for (let i = 0; i < 80; i++) await Promise.resolve()
}
const offline = () => Object.assign(new Error('offline'), { code: 'offline' })
let bar, applyUpdate, onScreenStarted
const Editor = ({ ready = true, writable = true, noteId = 'n' }) => {
    current = useMeetingRecorder({
        userId: 'u',
        noteId,
        projectId: 'p',
        title: `Note ${noteId}`,
        ready,
        writable,
        persist,
        getInsertionTarget,
        applyUpdate,
        onScreenStarted,
    })
    return null
}
const Bar = () => {
    bar = useActiveMeetingRecording()
    return null
}
// `open={false}`: the user is somewhere else in the app.
const Harness = ({ open = true, ...props }) => (
    <>
        <Bar />
        {open && <Editor key={props.noteId} {...props} />}
    </>
)
const show = props =>
    act(async () => {
        view.update(<Harness {...props} />)
        await flush()
    })
// What waits in the queue without the entry that marks the end of a recording.
const audio = () => [...rows.values()].filter(row => !row.end)
const recordingLock = () => held.has('meeting-recording:u:n')
beforeEach(() => {
    jest.useFakeTimers()
    jest.clearAllMocks()
    options = null
    getInsertionTarget = undefined
    applyUpdate = jest.fn()
    onScreenStarted = jest.fn()
    global.mockHeadless = {
        persist: jest.fn(async () => true),
        getUpdates: jest.fn(() => []),
        clearUpdates: jest.fn(),
        forget: jest.fn(),
    }
    rows = new Map()
    held = new Set()
    Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: {
            request: async (name, { mode }, callback) => {
                if (mode === 'shared' && held.has(name)) return callback({ name })
                if (held.has(name)) return callback(null)
                held.add(name)
                try {
                    return await callback({ name })
                } finally {
                    held.delete(name)
                }
            },
        },
    })
    Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: { estimate: async () => ({ quota: 1e9, usage: 0 }), persist: async () => true },
    })
    const clone = value => ({ ...value })
    queue = {
        list: jest.fn(async owner => [...rows.values()].filter(row => row.owner === owner).map(clone)),
        enqueue: jest.fn(async chunk => {
            if (!rows.has(chunk.id)) rows.set(chunk.id, clone(chunk))
        }),
        count: jest.fn(async owner => audio().filter(row => row.owner === owner).length),
        isEmpty: jest.fn(async owner => ![...rows.values()].some(row => row.owner === owner)),
        listNotes: jest.fn(async userId => [...rows.values()].filter(row => row.owner.startsWith(`${userId}:`))),
        put: jest.fn(async chunk => rows.set(chunk.id, clone(chunk))),
        remove: jest.fn(async id => rows.delete(id)),
        close: jest.fn(),
    }
    openMeetingQueue.mockResolvedValue(queue)
    createMeetingCapture.mockImplementation(callbacks => {
        options = callbacks
        let stopped = false
        return {
            start: async () => 'Test mic',
            pause: jest.fn(async () => callbacks.onChunk(new Blob(['before pause']))),
            resume: jest.fn(async () => 'Test mic'),
            getLevel: () => 0.25,
            stop: jest.fn(async () => {
                if (stopped) return
                stopped = true
                callbacks.onChunk(new Blob(['final']))
                callbacks.onStopped()
            }),
        }
    })
    runHttpsCallableFunction.mockResolvedValue({ text: 'transcript' })
    persist = jest.fn(async () => true)
})
afterEach(async () => {
    await act(async () => {
        view?.unmount()
        await meetingRecorderService.shutdown()
        await flush()
    })
    jest.useRealTimers()
    delete navigator.locks
    delete navigator.storage
})
const mount = async props =>
    act(async () => {
        view = renderer.create(<Harness {...props} />)
        await flush()
    })
const start = async () =>
    act(async () => {
        current.start()
        await flush()
    })

test('captures one insertion target before microphone acquisition and stores it with every queued chunk', async () => {
    let currentTarget = { tname: 'quill', item: { client: 123, clock: 5 }, assoc: 0 }
    getInsertionTarget = jest.fn(() => currentTarget)
    let permit
    createMeetingCapture.mockImplementation(callbacks => {
        options = callbacks
        return {
            start: () =>
                new Promise(resolve => {
                    permit = resolve
                }),
            stop: async () => callbacks.onStopped(),
        }
    })
    await mount()
    await start()
    expect(getInsertionTarget).toHaveBeenCalledTimes(1)
    const startingTarget = currentTarget
    currentTarget = { tname: 'quill', item: { client: 123, clock: 99 }, assoc: 0 }
    await act(async () => {
        permit('Test mic')
        await flush()
        runHttpsCallableFunction.mockRejectedValue(offline())
        options.onChunk(new Blob(['first']))
        options.onChunk(new Blob(['second']))
        await flush()
    })
    expect([...rows.values()].map(chunk => chunk.insertionTarget)).toEqual([startingTarget, startingTarget])
    expect(getInsertionTarget).toHaveBeenCalledTimes(1)
    runHttpsCallableFunction.mockResolvedValue({ text: 'recovered' })
    await act(async () => {
        await current.retry()
        await flush()
    })
    expect(persist.mock.calls.map(([chunk]) => chunk.insertionTarget)).toEqual([startingTarget, startingTarget])
})

test('offline capture continues buffering; retry drains in order; stop persists final chunk and releases lock', async () => {
    await mount()
    await start()
    expect(current.phase).toBe('recording')
    runHttpsCallableFunction.mockRejectedValue(offline())
    await act(async () => {
        options.onChunk(new Blob(['first']))
        await flush()
    })
    expect(current.phase).toBe('recording')
    expect(rows.size).toBe(1)
    runHttpsCallableFunction.mockResolvedValue({ text: 'recovered' })
    await act(async () => {
        await current.retry()
        await flush()
        await current.stop()
        await flush()
    })
    expect(current.phase).toBe('idle')
    expect(rows.size).toBe(0)
    expect(persist.mock.calls.map(([chunk]) => chunk.sequence)).toEqual([0, 1])
    expect(recordingLock()).toBe(false)
})

test('reopening a note recovers stored chunks without requesting microphone access', async () => {
    const insertionTarget = { tname: 'quill', item: { client: 123, clock: 5 }, assoc: 0 }
    getInsertionTarget = jest.fn()
    rows.set('old:0', {
        id: 'old:0',
        owner: 'u:n',
        sessionId: 'old',
        sequence: 0,
        createdAt: 1,
        blob: new Blob(['stored']),
        insertionTarget,
    })
    rows.set('other:0', { id: 'other:0', owner: 'other-user:n', sequence: 0, createdAt: 1 })
    await mount()
    expect(createMeetingCapture).not.toHaveBeenCalled()
    expect(persist).toHaveBeenCalledTimes(1)
    expect(persist).toHaveBeenCalledWith(expect.objectContaining({ insertionTarget }))
    expect(getInsertionTarget).not.toHaveBeenCalled()
    expect(rows.size).toBe(1)
    expect(rows.has('other:0')).toBe(true)
})

test('failed local write stops capture; retry saves retained audio before upload', async () => {
    await mount()
    await start()
    queue.enqueue.mockRejectedValueOnce(new Error('quota'))
    await act(async () => {
        options.onChunk(new Blob(['first']))
        await flush()
    })
    expect(current.phase).toBe('idle')
    // The failed first write is retried along with the final chunk, never uploaded from memory.
    await act(async () => {
        await current.retry()
        await flush()
    })
    expect(rows.size).toBe(0)
    expect(persist.mock.calls.map(([chunk]) => chunk.sequence)).toEqual([0, 1])
})

test('Gold exhaustion stops mic while retaining audio; retry after funding does not restart mic', async () => {
    await mount()
    await start()
    runHttpsCallableFunction.mockRejectedValue(Object.assign(new Error('Gold'), { code: 'resource-exhausted' }))
    await act(async () => {
        options.onChunk(new Blob(['first']))
        await flush()
    })
    expect(current.phase).toBe('idle')
    expect(audio()).toHaveLength(2)
    runHttpsCallableFunction.mockResolvedValue({ text: 'recovered' })
    await act(async () => {
        await current.retry()
        await flush()
    })
    expect(rows.size).toBe(0)
    expect(createMeetingCapture).toHaveBeenCalledTimes(1)
})

test('stop during pending permissions cannot activate the mic afterwards', async () => {
    let permit
    createMeetingCapture.mockImplementation(callbacks => ({
        start: () =>
            new Promise(resolve => {
                permit = resolve
            }),
        stop: async () => callbacks.onStopped(),
    }))
    await mount()
    await start()
    expect(current.phase).toBe('starting')
    await act(async () => {
        await current.stop()
        permit('Late mic')
        await flush()
    })
    expect(current.phase).toBe('idle')
    expect(recordingLock()).toBe(false)
})

test('read-only/unavailable editor cannot recover or start microphone', async () => {
    await mount({ writable: false })
    await start()
    expect(openMeetingQueue).not.toHaveBeenCalled()
    expect(createMeetingCapture).not.toHaveBeenCalled()
})

test('losing edit rights stops capture and clears the old recording display', async () => {
    await mount()
    await start()
    expect(current.phase).toBe('recording')
    await act(async () => {
        view.update(<Harness writable={false} />)
        await flush()
    })
    expect(current.phase).toBe('idle')
    expect(current.device).toBe('')
    expect(recordingLock()).toBe(false)
})

test('rapid double start during permission acquisition opens only one capture', async () => {
    let permit
    createMeetingCapture.mockImplementation(callbacks => ({
        start: () =>
            new Promise(resolve => {
                permit = resolve
            }),
        stop: async () => callbacks.onStopped(),
    }))
    await mount()
    await act(async () => {
        current.start()
        current.start()
        await flush()
    })
    expect(current.phase).toBe('starting')
    expect(createMeetingCapture).toHaveBeenCalledTimes(1)
    await act(async () => {
        permit('Test mic')
        await flush()
        await current.stop()
        await current.stop()
        await flush()
    })
    expect(current.phase).toBe('idle')
    expect(recordingLock()).toBe(false)
})

test('elapsed duration exceeds five minutes and one hour without an automatic stop', async () => {
    await mount()
    await start()
    await act(async () => {
        jest.advanceTimersByTime(3601000)
        await flush()
    })
    expect(current.phase).toBe('recording')
    expect(current.elapsed).toBe(3601)
    await act(async () => {
        await current.stop()
        await flush()
    })
    expect(persist).toHaveBeenCalledTimes(1)
    expect(current.phase).toBe('idle')
})

test('online event recovers an offline backlog in order without restarting the mic', async () => {
    await mount()
    await start()
    runHttpsCallableFunction.mockRejectedValue(offline())
    await act(async () => {
        options.onChunk(new Blob(['first']))
        options.onChunk(new Blob(['second']))
        await flush()
        await current.stop()
        await flush()
    })
    expect(current.error).toBe('offline')
    expect(current.pending).toBe(3)
    runHttpsCallableFunction.mockResolvedValue({ text: 'online' })
    await act(async () => {
        window.dispatchEvent(new Event('online'))
        await flush()
    })
    expect(persist.mock.calls.map(([chunk]) => chunk.sequence)).toEqual([0, 1, 2])
    expect(current.pending).toBe(0)
    expect(current.error).toBe('')
    expect(current.phase).toBe('idle')
    expect(createMeetingCapture).toHaveBeenCalledTimes(1)
})

test('getInputLevel reads the running capture only while recording (AT-3251)', async () => {
    await mount()
    expect(current.getInputLevel()).toBeNull()
    await start()
    expect(current.phase).toBe('recording')
    expect(current.getInputLevel()).toBe(0.25)
    await act(async () => {
        await current.stop()
        await flush()
    })
    expect(current.phase).toBe('idle')
    // After stop the waveform must not keep reading a capture that no longer records.
    expect(current.getInputLevel()).toBeNull()
})

// AT-3218: the transcript existed, but putting it into the note threw (a TypeError in the editor's
// change handler). The banner then claimed "transmission or transcription pending".
test('an insertion exception is reported as note-insert, keeps audio and transcript, and the automatic retry inserts once without transcribing again', async () => {
    rows.set('s:0', { id: 's:0', owner: 'u:n', sessionId: 's', sequence: 0, createdAt: 1, blob: new Blob(['a']) })
    persist.mockRejectedValueOnce(new TypeError("Cannot destructure property 'mention' of 'ops[i].insert'"))
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    await mount()
    expect(current.error).toBe('note-insert')
    expect(current.pending).toBe(1)
    expect(rows.get('s:0').text).toBe('transcript')
    expect(rows.get('s:0').blob).toBeDefined()
    await act(async () => {
        jest.advanceTimersByTime(4000)
        await flush()
    })
    expect(current.error).toBe('')
    expect(current.pending).toBe(0)
    expect(rows.size).toBe(0)
    expect(runHttpsCallableFunction).toHaveBeenCalledTimes(1)
    expect(persist).toHaveBeenCalledTimes(2)
    warn.mockRestore()
})

test('a transcription outage is retried automatically and by the Retry action; each chunk is transcribed and inserted once', async () => {
    rows.set('s:0', { id: 's:0', owner: 'u:n', sessionId: 's', sequence: 0, createdAt: 1, blob: new Blob(['a']) })
    rows.set('s:1', { id: 's:1', owner: 'u:n', sessionId: 's', sequence: 1, createdAt: 1, blob: new Blob(['b']) })
    const unavailable = Object.assign(new Error('unavailable'), { code: 'functions/unavailable' })
    runHttpsCallableFunction.mockRejectedValue(unavailable)
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    await mount()
    expect(current.error).toBe('unavailable')
    expect(current.pending).toBe(2)
    // Still down at the first automatic retry: nothing lost, nothing inserted.
    await act(async () => {
        jest.advanceTimersByTime(4000)
        await flush()
    })
    expect(rows.size).toBe(2)
    expect(persist).not.toHaveBeenCalled()
    // Service back: the next automatic retry drains chunk 0; the Retry action takes the rest.
    runHttpsCallableFunction.mockImplementation(async (_name, { chunkIndex }) => {
        if (chunkIndex === 1 && !runHttpsCallableFunction.failedOnce) {
            runHttpsCallableFunction.failedOnce = true
            throw unavailable
        }
        return { text: `text-${chunkIndex}` }
    })
    await act(async () => {
        jest.advanceTimersByTime(8000)
        await flush()
    })
    expect(persist.mock.calls.map(([chunk]) => chunk.text)).toEqual(['text-0'])
    await act(async () => {
        await current.retry()
        await flush()
    })
    expect(persist.mock.calls.map(([chunk]) => chunk.text)).toEqual(['text-0', 'text-1'])
    expect(rows.size).toBe(0)
    expect(current.error).toBe('')
    warn.mockRestore()
})

test('a pass that inserted chunks retries at the base delay instead of backing off further', async () => {
    for (const sequence of [0, 1, 2])
        rows.set(`s:${sequence}`, { id: `s:${sequence}`, owner: 'u:n', sessionId: 's', sequence, createdAt: 1 })
    // Every pass inserts one chunk and then fails on the next one.
    let calls = 0
    persist.mockImplementation(async () => {
        calls++
        if (calls === 2 || calls === 4) throw new Error('note-pending')
        return true
    })
    await mount()
    expect(rows.size).toBe(2)
    await act(async () => {
        jest.advanceTimersByTime(2000)
        await flush()
    })
    expect(rows.size).toBe(1)
    await act(async () => {
        jest.advanceTimersByTime(2000)
        await flush()
    })
    expect(rows.size).toBe(0)
    expect(current.error).toBe('')
})

describe('app-wide recording (AT-3398)', () => {
    const chunkOf = (blob = 'x') =>
        act(async () => {
            options.onChunk(new Blob([blob]))
            await flush()
        })
    const wait = ms =>
        act(async () => {
            await jest.advanceTimersByTimeAsync(ms)
            await flush()
        })

    test('leaving the note keeps recording; its text goes to the stored note, and back to the editor on return', async () => {
        await mount()
        await start()
        await show({ open: false })
        expect(bar).toMatchObject({
            phase: 'recording',
            noteId: 'n',
            projectId: 'p',
            title: 'Note n',
            editorOpen: false,
        })
        expect(recordingLock()).toBe(true)
        await chunkOf()
        await wait(2000)
        expect(global.mockHeadless.persist).toHaveBeenCalledTimes(1)
        expect(persist).not.toHaveBeenCalled()
        expect(rows.size).toBe(0)

        const inserted = new Uint8Array([1])
        global.mockHeadless.getUpdates.mockReturnValue([inserted])
        await show({ open: true })
        expect(current.phase).toBe('recording')
        // Before it inserts anything itself, the editor gets what was inserted without it.
        expect(applyUpdate).toHaveBeenCalledWith(inserted)
        await chunkOf()
        expect(persist).toHaveBeenCalledTimes(1)
        expect(createMeetingCapture).toHaveBeenCalledTimes(1)
    })

    test('a note that is still loading neither ends the recording nor loses its text', async () => {
        await mount()
        await start()
        await show({ ready: false })
        await chunkOf()
        expect(current.phase).toBe('recording')
        expect(current.error).toBe('')
        expect(persist).not.toHaveBeenCalled()
        expect(global.mockHeadless.persist).not.toHaveBeenCalled()
        await show({ ready: true })
        expect(persist).toHaveBeenCalledTimes(1)
    })

    test('stopped from elsewhere, the bar stays until the last text is in the note', async () => {
        await mount()
        await start()
        await show({ open: false })
        global.mockHeadless.persist.mockResolvedValue(false)
        await act(async () => {
            await bar.stop()
            await flush()
        })
        expect(bar).toMatchObject({ phase: 'idle', pending: 1 })
        global.mockHeadless.persist.mockResolvedValue(true)
        await wait(60000)
        expect(bar).toBeNull()
        expect(rows.size).toBe(0)
        expect(queue.close).toHaveBeenCalled()
    })

    test('audio that arrives while a block is on its way is still counted, and is not kept waiting', async () => {
        await mount()
        await start()
        await show({ open: false })
        let finish
        global.mockHeadless.persist.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)))
        await chunkOf()
        await wait(2000)
        await chunkOf()
        await act(async () => {
            bar.stop()
            await flush()
        })
        global.mockHeadless.persist.mockResolvedValue(false)
        await act(async () => {
            finish(true)
            await flush()
        })
        // The second block and what stopping handed over.
        expect(bar).toMatchObject({ phase: 'idle', pending: 2 })
        global.mockHeadless.persist.mockResolvedValue(true)
        await wait(60000)
        expect(bar).toBeNull()
    })

    test('a second note cannot be recorded at the same time', async () => {
        await mount()
        await start()
        await show({ noteId: 'other' })
        expect(current.phase).toBe('idle')
        expect(current.otherRecording).toBe(true)
        await start()
        expect(createMeetingCapture).toHaveBeenCalledTimes(1)
        expect(bar).toMatchObject({ noteId: 'n', phase: 'recording' })
    })

    test('without the editor nothing is written while another tab has the note open', async () => {
        await mount()
        await start()
        await show({ open: false })
        held.add('meeting-editor:u:n')
        await chunkOf()
        await wait(2000)
        expect(global.mockHeadless.persist).not.toHaveBeenCalled()
        expect(bar.error).toBe('')
        held.delete('meeting-editor:u:n')
        await wait(2000)
        expect(global.mockHeadless.persist).toHaveBeenCalledTimes(1)
    })

    test('pause hands over the audio so far and does not count as recorded time', async () => {
        await mount()
        await start()
        await wait(5000)
        await act(async () => {
            await current.pause()
            await flush()
        })
        expect(current).toMatchObject({ phase: 'paused', interrupted: false, elapsed: 5 })
        expect(persist).toHaveBeenCalledTimes(1)
        await wait(600000)
        expect(current).toMatchObject({ phase: 'paused', elapsed: 5 })
        await act(async () => {
            await current.resume()
            await flush()
        })
        await wait(3000)
        expect(current).toMatchObject({ phase: 'recording', elapsed: 8 })
        await chunkOf()
        const [first, second] = persist.mock.calls.map(([chunk]) => chunk)
        expect(second.sessionId).toBe(first.sessionId)
        expect(second.sequence).toBe(first.sequence + 1)
    })

    test('an interruption resumes by itself, with growing pauses, until the microphone is back', async () => {
        await mount()
        await start()
        const capture = createMeetingCapture.mock.results[0].value
        capture.resume.mockResolvedValue(false)
        await act(async () => {
            options.onInterrupted()
            await flush()
        })
        expect(current).toMatchObject({ phase: 'paused', interrupted: true })
        await wait(1500)
        expect(capture.resume).toHaveBeenCalledTimes(1)
        expect(current).toMatchObject({ phase: 'paused', interrupted: true })
        await wait(60 * 60000)
        expect(capture.resume).toHaveBeenCalledTimes(5)
        // The user comes back to the app after the call.
        capture.resume.mockResolvedValue('Test mic')
        act(() => mockVisible())
        await wait(1500)
        expect(current).toMatchObject({ phase: 'recording', interrupted: false })
        expect(recordingLock()).toBe(true)
    })

    test('Pause during an interruption means it: nothing opens the microphone again', async () => {
        await mount()
        await start()
        const capture = createMeetingCapture.mock.results[0].value
        await act(async () => {
            options.onInterrupted()
            await current.pause()
            await flush()
        })
        await wait(60000)
        expect(capture.resume).not.toHaveBeenCalled()
        expect(current).toMatchObject({ phase: 'paused', interrupted: false })
    })

    test('tab audio uses the same queue; its text goes below the heading written once sharing began', async () => {
        const below = { tname: 'quill', item: { client: 1, clock: 40 }, assoc: 0 }
        onScreenStarted = jest.fn(() => below)
        await mount()
        await act(async () => {
            current.start('screen')
            await flush()
        })
        expect(createMeetingCapture.mock.calls[0][0].source).toBe('screen')
        expect(current).toMatchObject({ phase: 'recording', source: 'screen' })
        runHttpsCallableFunction.mockRejectedValue(offline())
        await chunkOf()
        expect(current.phase).toBe('recording')
        expect([...rows.values()][0]).toMatchObject({
            insertionTarget: below,
            sequence: 0,
            noteId: 'n',
            projectId: 'p',
        })
    })

    test('a cancelled share leaves no heading; ending it in the browser ends the recording', async () => {
        await mount()
        const cancelled = callbacks => ({
            start: async () => {
                callbacks.onError('permission-denied')
                callbacks.onStopped()
                return false
            },
            stop: async () => {},
        })
        createMeetingCapture.mockImplementationOnce(cancelled)
        await act(async () => {
            current.start('screen')
            await flush()
        })
        expect(onScreenStarted).not.toHaveBeenCalled()
        expect(current).toMatchObject({ phase: 'idle', captureError: 'permission-denied' })
        expect(recordingLock()).toBe(false)
        await act(async () => {
            current.start('screen')
            await flush()
        })
        expect(current).toMatchObject({ phase: 'recording', captureError: '' })
        await act(async () => {
            options.onStopped()
            await flush()
        })
        expect(current.phase).toBe('idle')
        expect(recordingLock()).toBe(false)
    })

    test('the daily reload waits for the end of the recording', async () => {
        await mount()
        expect(mockHoldReload).not.toHaveBeenCalled()
        await start()
        expect(mockHoldReload).toHaveBeenCalledTimes(1)
        await act(async () => {
            await current.pause()
            await flush()
        })
        expect(mockReleaseReload).not.toHaveBeenCalled()
        await act(async () => {
            await current.stop()
            await flush()
        })
        expect(mockReleaseReload).toHaveBeenCalledTimes(1)
    })

    test('audio left by an earlier visit reaches its note without opening it; old audio without a project waits', async () => {
        const stored = { sessionId: 's', sequence: 0, createdAt: 1, blob: new Blob(['a']) }
        rows.set('s:0', { ...stored, id: 's:0', owner: 'u:left', noteId: 'left', projectId: 'p' })
        rows.set('o:0', { ...stored, id: 'o:0', owner: 'u:old', sessionId: 'o' })
        // jsdom has none; the queue itself is mocked.
        window.indexedDB = {}
        await act(async () => {
            view = renderer.create(<Harness open={false} />)
            await meetingRecorderService.recover('u')
            await flush()
            await flush()
        })
        expect(global.mockHeadless.persist).toHaveBeenCalledTimes(1)
        delete window.indexedDB
        expect([...rows.keys()]).toEqual(['o:0'])
        expect(createMeetingCapture).not.toHaveBeenCalled()
        expect(bar).toBeNull()
    })

    test('a finished iPhone recording hands in the blocks the server lacks and becomes one text', async () => {
        const row = { owner: 'u:left', noteId: 'left', projectId: 'p', sessionId: 's', whole: true }
        for (const sequence of [0, 1]) {
            rows.set(`s:${sequence}`, { ...row, id: `s:${sequence}`, sequence, createdAt: 1, blob: new Blob(['a']) })
        }
        rows.set('s:end', { ...row, id: 's:end', end: true, sequence: 2, createdAt: 1 })
        const recording = { segments: [{ speaker: 1, start: 3, text: 'Moin.' }], language: 'de', durationSeconds: 90 }
        const calls = []
        runHttpsCallableFunction.mockImplementation(async (name, data) => {
            calls.push([name, data.chunkIndex ?? data.blocks])
            if (name !== 'transcribeMeetingRecording') return {}
            return calls.length === 1 ? { missing: [1] } : recording
        })
        window.indexedDB = {}
        await act(async () => {
            view = renderer.create(<Harness open={false} />)
            await meetingRecorderService.recover('u')
            for (let i = 0; i < 10; i++) await flush()
        })
        delete window.indexedDB
        expect(calls.slice(0, 3)).toEqual([
            ['transcribeMeetingRecording', [0, 1]],
            ['storeMeetingAudio', 1],
            ['transcribeMeetingRecording', [0, 1]],
        ])
        expect(global.mockHeadless.persist).toHaveBeenCalledTimes(1)
        const chunk = global.mockHeadless.persist.mock.calls[0].find(value => value?.text)
        expect(chunk.text).toBe('Moin.')
        expect(chunk.delta.map(({ insert }) => insert).join('')).toContain('Speaker 1 [0:03]\nMoin.')
        expect([...rows.keys()].filter(id => id !== 's:end')).toEqual([])
    })

    test('a finished iPhone recording also gets into its note while that is open', async () => {
        const row = { owner: 'u:n', noteId: 'n', projectId: 'p', sessionId: 's', whole: true, createdAt: 1 }
        rows.set('s:0', { ...row, id: 's:0', sequence: 0, blob: new Blob(['a']) })
        rows.set('s:end', { ...row, id: 's:end', end: true, sequence: 1 })
        const recording = { segments: [{ speaker: 1, start: 0, text: 'Moin.' }], language: 'de', durationSeconds: 9 }
        runHttpsCallableFunction.mockImplementation(async name =>
            name === 'transcribeMeetingRecording' ? recording : {}
        )
        // As in NotesEditorView: text of another user or note is refused.
        persist = jest.fn(async chunk => chunk.owner === 'u:n')
        await mount()
        expect(persist.mock.calls.map(([chunk]) => chunk.text)).toEqual(['Moin.'])
        expect(current.error).toBe('')
        expect(current.pending).toBe(0)
        expect(rows.size).toBe(0)
    })

    test('while the iPhone records a meeting, the bar shows that and no note can start another one', async () => {
        await mount()
        expect(current.otherRecording).toBe(false)
        const stop = jest.fn()
        await act(async () => setIosMeetingRecording({ ...IDLE_RECORDING, phase: 'recording', elapsed: 5, stop }))
        expect(bar).toMatchObject({ phase: 'recording', elapsed: 5, stop })
        expect(current.otherRecording).toBe(true)
        await act(async () => setIosMeetingRecording(IDLE_RECORDING))
        expect(bar).toBeNull()
        expect(current.otherRecording).toBe(false)
    })

    test('signing out ends the recording and keeps its audio', async () => {
        await mount()
        await start()
        runHttpsCallableFunction.mockRejectedValue(offline())
        await act(async () => {
            await meetingRecorderService.shutdown()
            await flush()
        })
        expect(audio()).toHaveLength(1)
        expect(recordingLock()).toBe(false)
        expect(bar).toBeNull()
    })
})

describe('the summary of a finished recording', () => {
    const summaries = () => runHttpsCallableFunction.mock.calls.filter(([name]) => name === 'summarizeMeeting')
    const answer = summarize =>
        runHttpsCallableFunction.mockImplementation(async name =>
            name === 'summarizeMeeting' ? summarize() : { text: 'transcript' }
        )
    const wait = ms =>
        act(async () => {
            for (let passed = 0; passed < ms; passed += 1000) {
                jest.advanceTimersByTime(1000)
                await flush()
            }
        })
    const record = async () => {
        await mount()
        await start()
        await act(async () => {
            options.onChunk(new Blob(['first']))
            await flush()
        })
    }
    const stop = () =>
        act(async () => {
            await current.stop()
            await flush()
        })

    test('is asked for once, after the last text is in the note', async () => {
        const inNote = []
        persist.mockImplementation(async chunk => !!inNote.push(chunk.sequence))
        let before
        answer(() => {
            before = [...inNote]
            return { started: true }
        })
        await record()
        expect(summaries()).toHaveLength(0)
        await stop()
        await wait(5000)
        expect(before).toEqual([0, 1])
        expect(summaries()).toHaveLength(1)
        expect(summaries()[0][1]).toMatchObject({ projectId: 'p', noteId: 'n', chunkCount: 2 })
        expect(rows.size).toBe(0)
    })

    test('waits for the connection without showing the finished recording as unfinished', async () => {
        let online = false
        answer(() => {
            if (!online) throw offline()
            return { started: true }
        })
        await record()
        await stop()
        await wait(200000)
        expect(rows.size).toBe(1)
        expect(current).toMatchObject({ phase: 'idle', pending: 0, error: '' })
        online = true
        await wait(65000)
        expect(rows.size).toBe(0)
    })

    test('is given up after some failures, and at once when it is refused', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        const fail = code => () => {
            throw Object.assign(new Error(code), { code: `functions/${code}` })
        }
        answer(fail('internal'))
        await record()
        await stop()
        await wait(120000)
        expect(summaries()).toHaveLength(5)
        expect(rows.size).toBe(0)
        runHttpsCallableFunction.mockClear()
        answer(fail('permission-denied'))
        await start()
        await stop()
        await wait(5000)
        expect(summaries()).toHaveLength(1)
        expect(rows.size).toBe(0)
        console.warn.mockRestore()
    })
})
