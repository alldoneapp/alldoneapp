/**
 * The meeting recorder of the whole app (AT-3398).
 *
 * A recording belongs to a user and a note, not to the open editor: leaving the note does not end it.
 * There is one controller per note with a recording, queued audio or an open editor, and at most one
 * recording at a time. React reads it through `useMeetingRecorder` (the note's toolbar) and
 * `useActiveMeetingRecording` (the bar shown everywhere else).
 *
 * Audio is written to IndexedDB first (meetingQueue.js), then transcribed and put into the note: by the
 * note's editor while one is open and ready, otherwise into the stored note (meetingHeadlessNote.js).
 *
 * Web Locks keep the tabs of one browser apart, all named after `userId:noteId`:
 * - `meeting-recording`: held while recording, so a note is recorded in one tab only. Another tab does
 *   not write to a note without its editor while this is held.
 * - `meeting-queue`: one tab at a time empties the queue.
 * - `meeting-editor`: shared by the ready editors of the note. Writing without an editor needs it
 *   exclusively, so an open editor always does it itself.
 */
import v4 from 'uuid/v4'

import { subscribePageVisible } from './appResume'
import { runHttpsCallableFunction } from './backends/firestore'
import { dayReloadCoordinator } from './dayReloadCoordinator'
import { meetingBlobBase64 } from './meetingAudio'
import { createMeetingCapture } from './meetingCapture'
import { createHeadlessNoteWriter } from './meetingHeadlessNote'
import { createSessionEnd, drainMeetingQueue, openMeetingQueue } from './meetingQueue'
import { buildMeetingTranscript } from './meetingTranscript'

export const IDLE_RECORDING = Object.freeze({
    phase: 'idle',
    source: 'microphone',
    pending: 0,
    error: '',
    captureError: '',
    elapsed: 0,
    device: '',
    signal: false,
    // Paused by a call or a lost device instead of by the user.
    interrupted: false,
    // Tab audio is recorded, the own voice is not.
    microphoneLost: false,
})

// 16kHz PCM needs ~116 MB/hour; leave room for notes and browser overhead.
const REQUIRED_STORAGE_BYTES = 150 * 1024 * 1024
const RETRY_DELAY_MS = 2000
const MAX_RETRY_DELAY_MS = 60000
// iOS hands the microphone back a moment after a call ended.
export const AUTO_RESUME_DELAYS_MS = [1500, 3000, 6000, 12000, 30000]
const FATAL_CODES = ['resource-exhausted', 'permission-denied', 'unauthenticated', 'note-missing']

// The server's own limit (transcribeRecording.js). An answer that got lost is there for the next request.
const RECORDING_TIMEOUT_MS = 900000

/** The text of a recording that is complete. The server says which blocks it does not have yet. */
async function transcribeRecording({ sessionId, projectId, noteId, createdAt }, blocks, isActive) {
    const request = () =>
        runHttpsCallableFunction(
            'transcribeMeetingRecording',
            { sessionId, projectId, noteId, blocks: blocks.map(({ sequence }) => sequence) },
            { timeout: RECORDING_TIMEOUT_MS }
        )
    let result = await request()
    if (result.missing) {
        const missing = new Set(result.missing)
        for (const { sequence, blob } of blocks) {
            if (!missing.has(sequence)) continue
            if (!isActive()) throw new Error('note-pending')
            await runHttpsCallableFunction('storeMeetingAudio', {
                sessionId,
                chunkIndex: sequence,
                audioChunk: await meetingBlobBase64(blob),
            })
        }
        result = await request()
    }
    if (result.missing) throw new Error('retry')
    return buildMeetingTranscript({ ...result, startedAt: createdAt, locale: navigator.language })
}

// The summary comes on top of the text: give up on it rather than show a finished recording as unfinished.
const MAX_SUMMARY_ATTEMPTS = 5
const SUMMARY_PENDING = 'meeting-summary'
const PERMANENT_SUMMARY_CODES = ['invalid-argument', 'not-found', 'permission-denied', 'unauthenticated']

/** Asks for the summary of a recording whose text is in the note. The server knows the user's setting. */
async function requestSummary(queue, end) {
    const { projectId, noteId, sessionId, sequence, createdAt, placeholderTitle, attempts = 0 } = end
    try {
        await runHttpsCallableFunction('summarizeMeeting', {
            projectId,
            noteId,
            sessionId,
            chunkCount: sequence,
            startedAt: createdAt,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            language: navigator.language,
            ...(placeholderTitle ? { placeholderTitle } : {}),
        })
    } catch (error) {
        const code = String(error?.code || '').replace('functions/', '')
        const tryAgain = Object.assign(new Error(SUMMARY_PENDING), { cause: error })
        if (code === 'offline') throw tryAgain
        if (PERMANENT_SUMMARY_CODES.includes(code) || attempts + 1 >= MAX_SUMMARY_ATTEMPTS) {
            console.warn('Could not request the summary of a meeting', error)
            return
        }
        await queue.put({ ...end, attempts: attempts + 1 })
        throw tryAgain
    }
}

// A phone refuses the microphone to a page in the background. A computer does not, and there the meeting
// is usually in another window while this page is hidden.
const mustWaitForPage = () =>
    typeof document !== 'undefined' && document.visibilityState === 'hidden' && navigator.maxTouchPoints > 1

export function createMeetingRecorderService() {
    const controllers = new Map()
    const listeners = new Set()
    let active = null

    // The one recording to show outside its note: the running one, else audio still on its way.
    const findActive = () => {
        const all = [...controllers.values()]
        const shown =
            all.find(controller => controller.isRecording()) ||
            all.find(controller => !controller.hasEditor() && controller.isWaiting()) ||
            all.find(controller => controller.isWaiting())
        return shown ? shown.describe() : null
    }
    const emit = () => {
        const next = findActive()
        const same = active && next && Object.keys(next).every(key => next[key] === active[key])
        if (!same) active = next
        listeners.forEach(listener => listener())
    }

    const createController = ({ userId, noteId, projectId, title }) => {
        const owner = `${userId}:${noteId}`
        let state = IDLE_RECORDING
        let disposed = false
        let editor = null
        let queue, opening, capture, session, releaseRecordingLock, timer, retryTimer, stopping
        let editorLock = null
        let busy = false
        let pumpAgain = false
        let attempt = 0
        let generation = 0
        let writeChain = Promise.resolve()
        let recordedMs = 0
        let segmentStart = 0
        let resumeTimer
        let resumeAttempt = 0
        let releaseInterruptionWatch = null
        let releaseDayReload = null
        const unsaved = new Map()
        const headless = projectId ? createHeadlessNoteWriter({ projectId, noteId }) : null

        const update = patch => {
            if (disposed) return
            if (Object.keys(patch).every(key => state[key] === patch[key])) return
            state = { ...state, ...patch }
            emit()
        }
        const setPhase = (phase, patch) => {
            if (phase === 'idle' || phase === 'unavailable') {
                releaseDayReload?.()
                releaseDayReload = null
            } else if (!releaseDayReload) {
                // The daily reload would end the recording.
                releaseDayReload = dayReloadCoordinator.hold()
            }
            update({ phase, ...patch })
        }

        const startClock = () => {
            segmentStart = Date.now()
            clearInterval(timer)
            timer = setInterval(
                () => update({ elapsed: Math.floor((recordedMs + Date.now() - segmentStart) / 1000) }),
                1000
            )
        }
        const stopClock = () => {
            clearInterval(timer)
            if (segmentStart) recordedMs += Date.now() - segmentStart
            segmentStart = 0
        }
        const forgetInterruption = () => {
            clearTimeout(resumeTimer)
            releaseInterruptionWatch?.()
            releaseInterruptionWatch = null
        }

        const getMode = () => {
            if (editor) return editor.ready && editor.writable ? 'editor' : 'blocked'
            return headless ? 'headless' : 'blocked'
        }

        const endSession = async () => {
            if (!session?.sequence || !projectId) return
            const { id: sessionId, sequence: chunkCount, createdAt } = session
            await queue
                .enqueue(createSessionEnd({ owner, noteId, projectId, sessionId, chunkCount, createdAt }))
                .catch(error => console.warn('Could not note the end of a recording', error))
        }

        // One at a time: a second call must not report the end while the last audio is still written.
        const stop = () => {
            if (!controller.isRecording()) return Promise.resolve()
            stopping ||= (async () => {
                generation++
                forgetInterruption()
                stopClock()
                setPhase('stopping')
                const ending = capture
                capture = null
                await ending?.stop()
                await writeChain
                await endSession()
                releaseRecordingLock?.()
                releaseRecordingLock = null
                stopping = null
                setPhase('idle', { interrupted: false, microphoneLost: false, signal: false })
                if (!editor) pump()
            })()
            return stopping
        }

        // Shared, so several tabs can have the note open.
        const holdEditorLock = () => {
            const held = {}
            editorLock = held
            navigator.locks.request(`meeting-editor:${owner}`, { mode: 'shared' }, () =>
                held.released
                    ? undefined
                    : new Promise(resolve => {
                          held.release = resolve
                      })
            )
        }
        const releaseEditorLock = () => {
            if (!editorLock) return
            editorLock.released = true
            editorLock.release?.()
            editorLock = null
        }

        const showPending = async () => {
            const pending = await queue.count(owner).catch(() => null)
            if (pending !== null) update({ pending })
        }
        const drain = mode =>
            navigator.locks.request(`meeting-queue:${owner}`, { ifAvailable: true }, async lock => {
                if (!lock) return false
                const isActive = () => !disposed && getMode() === mode
                let progressed = false
                try {
                    await drainMeetingQueue({
                        queue,
                        owner,
                        isActive,
                        transcribe: async chunk => {
                            const result = await runHttpsCallableFunction('transcribeMeetingAudio', {
                                audioChunk: await meetingBlobBase64(chunk.blob),
                                sessionId: chunk.sessionId,
                                chunkIndex: chunk.sequence,
                                projectId,
                                noteId,
                            })
                            return result.text
                        },
                        transcribeRecording: (end, blocks) => transcribeRecording(end, blocks, isActive),
                        persist: async chunk => {
                            if (!isActive()) return false
                            const persisted =
                                mode === 'editor'
                                    ? await editor.persist(chunk)
                                    : await headless.persist(chunk, isActive)
                            progressed ||= persisted === true
                            return persisted
                        },
                        finishSession: end => requestSummary(queue, end),
                        // Counted, not taken from the pass: audio may have arrived since it began, and at 0 the
                        // display of a finished recording goes away.
                        onPending: showPending,
                    })
                } catch (error) {
                    // The note was opened or closed in the middle: whoever has it now goes on.
                    if (!isActive()) return false
                    error.progressed = progressed
                    throw error
                }
                return true
            })

        const drainWithoutEditor = () =>
            navigator.locks.request(`meeting-editor:${owner}`, { ifAvailable: true }, editorLock => {
                if (!editorLock) return false
                if (releaseRecordingLock) return drain('headless')
                return navigator.locks.request(`meeting-recording:${owner}`, { ifAvailable: true }, async lock => {
                    if (!lock) return false
                    try {
                        return await drain('headless')
                    } finally {
                        // Without the recording this tab is not the only one that may write next time.
                        headless.forget()
                    }
                })
            })

        const pump = async () => {
            if (busy) pumpAgain = true
            if (disposed || !queue || busy) return
            busy = true
            pumpAgain = false
            clearTimeout(retryTimer)
            try {
                await writeChain
                for (const chunk of [...unsaved.values()]) {
                    await queue.enqueue(chunk)
                    unsaved.delete(chunk.id)
                }
                const mode = getMode()
                const done =
                    mode === 'editor' ? await drain(mode) : mode === 'headless' ? await drainWithoutEditor() : false
                // Not this tab's turn is no failure, but no reason to ask every two seconds either.
                attempt = done || editor || controller.isRecording() ? 0 : attempt + 1
                update({ error: '' })
            } catch (error) {
                if (error?.message === SUMMARY_PENDING) {
                    // The text is complete, so there is nothing to report. Only the request is repeated.
                    update({ error: '' })
                    attempt++
                    return
                }
                // Keep the real cause visible in the console: the banner only shows a category.
                console.warn('Meeting transcription queue will retry', error, error?.cause || '')
                const cause = error?.message === 'note-insert' && error.cause?.code ? error.cause : error
                const code = unsaved.size
                    ? 'storage'
                    : String(cause.code || cause.message || 'retry').replace('functions/', '')
                update({ error: code })
                if (unsaved.size || FATAL_CODES.includes(code)) stop()
                // A pass that still put chunks into the note is not a failing service: retry at the
                // base delay instead of backing off further with every chunk of a long recording.
                attempt = error.progressed ? 0 : attempt + 1
            } finally {
                busy = false
                if (!disposed && !(await disposeIfDone())) {
                    clearTimeout(retryTimer)
                    // Audio that arrived during this pass does not wait for the next round.
                    retryTimer = setTimeout(
                        pump,
                        pumpAgain && !state.error
                            ? 0
                            : Math.min(MAX_RETRY_DELAY_MS, RETRY_DELAY_MS * 2 ** Math.min(attempt, 5))
                    )
                }
            }
        }

        const dispose = () => {
            if (disposed) return
            disposed = true
            clearTimeout(retryTimer)
            forgetInterruption()
            releaseEditorLock()
            headless?.forget()
            releaseDayReload?.()
            if (controllers.get(owner) === controller) controllers.delete(owner)
            emit()
            writeChain.then(() => queue?.close())
        }
        // Nobody looks at the note, nothing records and nothing waits.
        const disposeIfDone = async () => {
            const unused = () => !editor && state.phase === 'idle' && !unsaved.size
            if (!unused()) return false
            const empty = queue ? await queue.isEmpty(owner).catch(() => false) : true
            if (!empty || !unused()) return false
            dispose()
            return true
        }

        const open = () => {
            opening = openMeetingQueue()
                .then(value => {
                    if (disposed) return value.close()
                    queue = value
                    if (state.phase === 'unavailable') setPhase('idle')
                    update({ captureError: '' })
                    pump()
                })
                .catch(() => {
                    opening = null
                    setPhase('unavailable', { captureError: 'storage' })
                })
            return opening
        }
        const ensureOpen = () => opening || open()

        const onChunk = blob => {
            const chunk = {
                id: `${session.id}:${session.sequence}`,
                owner,
                // Lets the audio reach the note without its editor, also after a reload.
                noteId,
                projectId,
                ...(title ? { noteTitle: title } : {}),
                sessionId: session.id,
                sequence: session.sequence++,
                createdAt: session.createdAt,
                blob,
                ...(session.insertionTarget ? { insertionTarget: session.insertionTarget } : {}),
            }
            unsaved.set(chunk.id, chunk)
            writeChain = writeChain.then(async () => {
                try {
                    await queue.enqueue(chunk)
                    unsaved.delete(chunk.id)
                    update({ pending: await queue.count(owner) })
                } catch (_) {
                    update({ error: 'storage' })
                    stop()
                }
            })
            writeChain.then(pump)
            if (unsaved.size > 3) {
                update({ error: 'storage' })
                stop()
            }
        }

        const start = async (source = 'microphone') => {
            if (state.phase !== 'idle' || getMode() !== 'editor') return
            if ([...controllers.values()].some(other => other !== controller && other.isRecording())) return
            const token = ++generation
            const current = () => !disposed && generation === token
            recordedMs = 0
            setPhase('starting', { ...IDLE_RECORDING, phase: 'starting', source, pending: state.pending })
            try {
                // Capture before awaiting storage, locks or a microphone permission prompt.
                const insertionTarget = editor.getInsertionTarget?.()
                await ensureOpen()
                if (!current()) return
                if (!queue || unsaved.size) throw new Error('storage')
                const estimate = await navigator.storage?.estimate?.()
                if (estimate?.quota && estimate.quota - estimate.usage < REQUIRED_STORAGE_BYTES)
                    throw new Error('storage')
                navigator.storage?.persist?.().catch(() => {})
                await navigator.locks.request(`meeting-recording:${owner}`, { ifAvailable: true }, async lock => {
                    if (!current()) return
                    if (!lock) throw new Error('another-tab')
                    session = { id: v4(), createdAt: Date.now(), sequence: 0, insertionTarget }
                    const started = createMeetingCapture({
                        source,
                        onChunk,
                        onError: captureError => update({ captureError }),
                        onLevel: signal => update({ signal }),
                        onMicrophoneLost: microphoneLost => update({ microphoneLost }),
                        onInterrupted: () => {
                            if (state.phase !== 'recording') return
                            stopClock()
                            setPhase('paused', { interrupted: true, signal: false })
                            resumeAttempt = 0
                            watchInterruption()
                        },
                        // Also when the user ends the shared tab in the browser itself.
                        onStopped: () => {
                            if (capture === started) stop()
                        },
                    })
                    capture = started
                    // Own the lock throughout acquisition, capture and final flush.
                    const finished = new Promise(resolve => {
                        releaseRecordingLock = resolve
                    })
                    const device = await started.start()
                    if (device !== false && current()) {
                        // Now that something is shared, the note gets its heading. The text goes below.
                        if (source === 'screen') {
                            const target = editor?.onScreenStarted?.()
                            if (target) session.insertionTarget = target
                        }
                        setPhase('recording', { device })
                        startClock()
                    }
                    await finished
                })
            } catch (error) {
                if (generation === token) setPhase('idle', { captureError: error.message || 'capture-interrupted' })
            }
        }

        const pause = async () => {
            if (state.phase === 'paused') {
                // Interrupted, and the user wants it to stay quiet.
                forgetInterruption()
                return update({ interrupted: false })
            }
            if (state.phase !== 'recording') return
            stopClock()
            setPhase('paused', { interrupted: false, signal: false })
            await capture?.pause()
        }
        const resume = async ({ automatic = false } = {}) => {
            if (state.phase !== 'paused' || !capture) return
            const token = generation
            const wasInterrupted = state.interrupted
            forgetInterruption()
            setPhase('resuming')
            const device = await capture.resume()
            if (disposed || generation !== token || state.phase !== 'resuming') return
            if (device === false) {
                setPhase('paused', { interrupted: true })
                if (!automatic) resumeAttempt = 0
                return watchInterruption()
            }
            if (wasInterrupted) resumeAttempt = 0
            setPhase('recording', { interrupted: false, device })
            startClock()
        }
        // After an interruption: try again a few times, and whenever there is a new reason to.
        const watchInterruption = () => {
            forgetInterruption()
            const schedule = () => {
                clearTimeout(resumeTimer)
                if (mustWaitForPage() || resumeAttempt >= AUTO_RESUME_DELAYS_MS.length) return
                resumeTimer = setTimeout(() => {
                    if (!mustWaitForPage()) resume({ automatic: true })
                }, AUTO_RESUME_DELAYS_MS[resumeAttempt++])
            }
            const again = () => {
                resumeAttempt = 0
                schedule()
            }
            const unsubscribeVisible = subscribePageVisible(again)
            const devices = navigator.mediaDevices
            devices?.addEventListener?.('devicechange', again)
            releaseInterruptionWatch = () => {
                unsubscribeVisible()
                devices?.removeEventListener?.('devicechange', again)
            }
            schedule()
        }

        const setEditor = next => {
            if (disposed) return
            editor = next
            if (next?.title) title = next.title
            const ready = getMode() === 'editor'
            if (ready && !editorLock) {
                // What was put into the stored note meanwhile, before this editor inserts anything.
                headless?.getUpdates().forEach(content => next.applyUpdate?.(content))
                headless?.clearUpdates()
                headless?.forget()
                holdEditorLock()
                attempt = 0
                ensureOpen().then(pump)
            } else if (!ready) releaseEditorLock()
            // Losing the right to write ends the recording; loading or closing the note does not.
            if (next && !next.writable) stop()
            emit()
            if (!next) {
                attempt = 0
                disposeIfDone().then(done => done || pump())
            }
        }

        // For audio whose note no longer exists.
        const discard = async () => {
            if (controller.isRecording() || !queue) return
            for (const chunk of await queue.list(owner)) await queue.remove(chunk.id)
            update({ pending: 0, error: '' })
            await disposeIfDone()
        }

        const controller = {
            get state() {
                return state
            },
            isRecording: () => !['idle', 'unavailable'].includes(state.phase),
            hasUnsavedAudio: () => controller.isRecording() || unsaved.size > 0,
            isWaiting: () => state.pending > 0 || !!state.error,
            hasEditor: token => !!editor && (!token || editor.token === token),
            describe: () => ({ ...state, userId, noteId, projectId, title, editorOpen: !!editor }),
            userId,
            owner,
            getLevel: () => (state.phase === 'recording' ? (capture?.getLevel?.() ?? null) : null),
            getDisplayTrack: () => capture?.getDisplayTrack?.() || null,
            start,
            pause,
            resume,
            stop,
            retry: () => {
                attempt = 0
                return queue ? pump() : ensureOpen()
            },
            discard,
            recover: ensureOpen,
            pump,
            setEditor,
            dispose,
        }
        return controller
    }

    const getController = note => {
        const owner = `${note.userId}:${note.noteId}`
        if (!controllers.has(owner)) controllers.set(owner, createController(note))
        return controllers.get(owner)
    }

    const stopAll = () => Promise.all([...controllers.values()].map(controller => controller.stop()))

    if (typeof window !== 'undefined') {
        window.addEventListener('beforeunload', event => {
            if (![...controllers.values()].some(controller => controller.hasUnsavedAudio())) return
            event.preventDefault()
            event.returnValue = ''
        })
        window.addEventListener('pagehide', stopAll)
        window.addEventListener('online', () => controllers.forEach(controller => controller.pump()))
    }

    return {
        subscribe: listener => {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
        getState: owner => controllers.get(owner)?.state || IDLE_RECORDING,
        /** What the app-wide bar shows, or `null`. Stable until something in it changes. */
        getActive: () => active,
        /** Whether this note is being recorded in this tab (also paused). */
        isRecordingNote: (userId, noteId) => !!controllers.get(`${userId}:${noteId}`)?.isRecording(),
        /** Only one recording runs at a time. */
        isRecordingElsewhere: owner =>
            [...controllers.values()].some(controller => controller.owner !== owner && controller.isRecording()),
        getInputLevel: owner => controllers.get(owner)?.getLevel() ?? null,
        getDisplayTrack: owner => controllers.get(owner)?.getDisplayTrack() || null,
        start: (owner, source) => controllers.get(owner)?.start(source),
        pause: owner => controllers.get(owner)?.pause(),
        resume: owner => controllers.get(owner)?.resume(),
        stop: owner => controllers.get(owner)?.stop(),
        retry: owner => controllers.get(owner)?.retry(),
        discard: owner => controllers.get(owner)?.discard(),
        /**
         * An editor shows the note. `set` reports `{ ready, writable }` and the callbacks as they change.
         * `writable: false` ends a running recording, `ready: false` (loading) only lets its text wait.
         */
        attachEditor: (note, initial) => {
            const token = {}
            const controller = getController(note)
            controller.setEditor({ ...initial, token })
            let attached = true
            return {
                set: next => attached && controller.setEditor({ ...next, token }),
                detach: () => {
                    attached = false
                    if (controller.hasEditor(token)) controller.setEditor(null)
                },
            }
        },
        /** After a start of the app: put audio into its notes that an earlier visit left behind. */
        recover: async userId => {
            if (!userId || typeof indexedDB === 'undefined' || !navigator.locks?.request) return
            controllers.forEach(controller => {
                if (controller.userId === userId) return
                controller.stop().then(controller.dispose)
            })
            const queue = await openMeetingQueue()
            const notes = await queue.listNotes(userId).finally(queue.close)
            notes.forEach(({ noteId, projectId, noteTitle }) => {
                // Audio from before AT-3398 does not know its project and waits for its note to be opened.
                if (noteId && projectId) getController({ userId, noteId, projectId, title: noteTitle }).recover()
            })
        },
        /** Before signing out: end the recording and keep its audio for the next sign-in. */
        shutdown: async () => {
            await stopAll()
            controllers.forEach(controller => controller.dispose())
        },
    }
}

const meetingRecorderService = createMeetingRecorderService()
export default meetingRecorderService
