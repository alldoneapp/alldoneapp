import moment from 'moment'

import { getIosMeetingRecorderPlugin } from './CapacitorShell'
import { subscribePageVisible } from './appResume'
import { resolveAutomaticHostProjectId } from './automaticProjectRouting'
import { isBrowserOffline } from './connectionState'
import { createSessionEnd, openMeetingQueue } from './meetingQueue'
import meetingRecorderService, { IDLE_RECORDING } from './meetingRecorderService'
import { translate } from '../i18n/TranslationService'
import { setIosMeetingRecording } from '../hooks/useIosMeetingRecording'
import store from '../redux/store'
import {
    getCalendarEventBounds,
    getCalendarEventExclusionReason,
} from '../functions/shared/meetingReview/calendarEventCounting'
import { isSoloWorkBlock } from './meetingTimeToday'

// AT-3399: meetings the iPhone recorded without the app (MeetingRecorder.swift), started from the Action
// button, the widget, Control Center or the Apple Watch. The phone only records. Its blocks go into the
// queue of the app's own recorder (AT-3398), which has them transcribed as one recording (`whole`) and writes
// the text into the note. Title and text look like those of the Mac menubar app of alldone.team.

const POLL_MS = 1000
const MINUTE_MS = 60 * 1000
// A recording of a few seconds still belongs to the meeting that is about to begin.
const MIN_WINDOW_MS = 10 * MINUTE_MS

/** The appointment a recording is of: the one whose time fits best, or `null`. */
export function findRecordedMeeting(tasks, { startedAt, endedAt }) {
    const from = startedAt
    const to = Math.max(endedAt, startedAt + MIN_WINDOW_MS)
    let best = null
    tasks.forEach(task => {
        if (getCalendarEventExclusionReason(task) || isSoloWorkBlock(task)) return
        const { startMs, endMs } = getCalendarEventBounds(task.calendarData)
        const overlap = Math.min(to, endMs) - Math.max(from, startMs)
        // Less than a third: the recording is of something else, such as a talk after the meeting.
        if (overlap < (to - from) / 3) return
        // Shared time by total time, so that a meeting beats the long block it lies in.
        const score = overlap / (Math.max(to, endMs) - Math.min(from, startMs))
        if (!best || score > best.score) best = { task, score }
    })
    return best?.task || null
}

const getTitle = (time, topic) => `${moment(time).format('HH:mm | DD.MM.YYYY')} | ${topic}`

// Required lazily: these pull in most of the app.
async function createNote(projectId, title, taskId) {
    const TasksHelper = require('../components/TaskListView/Utils/TasksHelper').default
    const { getDefaultAssistantInProjectById } = require('../components/AdminPanel/Assistants/assistantsHelper')
    const { getId } = require('./backends/firestore')
    const { uploadNewNote } = require('./backends/Notes/notesFirestore')
    const note = { ...TasksHelper.getNewDefaultNote(), id: getId(), title, extendedTitle: title }
    if (taskId) {
        note.parentObject = { type: 'tasks', id: taskId }
        note.linkedParentTasksIds = [taskId]
    }
    // Nobody sees this note come into being, so it is announced like the meeting notes of alldone.team.
    const creator = getDefaultAssistantInProjectById(projectId)
    await uploadNewNote(projectId, note, { announcement: { creator: creator?.uid ? creator : undefined } })
    return note.id
}

async function getAppointmentNote(recording) {
    const { fetchMeetingStatsTasks } = require('./meetingReview/meetingReviewBackend')
    const { startedAt, endedAt } = recording
    const { tasks } = await fetchMeetingStatsTasks(startedAt, Math.max(endedAt, startedAt + MIN_WINDOW_MS))
    const meeting = findRecordedMeeting(tasks || [], recording)
    if (!meeting) return null
    const TasksHelper = require('../components/TaskListView/Utils/TasksHelper').default
    const { getTaskData } = require('./backends/firestore')
    const { updateTaskData } = require('./backends/Tasks/tasksFirestore')
    const { projectId, id: taskId } = meeting
    const task = await getTaskData(projectId, taskId)
    if (!task) return null
    if (task.noteId) return { projectId, noteId: task.noteId, noteTitle: TasksHelper.getNoteTitleForTask(task) }
    // Linked as by the task's own "Transcribe" button (TranscribeTag.js).
    const topic = `${task.extendedName || task.name || ''}`.trim() || translate('Meeting recording')
    const noteTitle = getTitle(getCalendarEventBounds(meeting.calendarData).startMs, topic)
    const noteId = await createNote(projectId, noteTitle, taskId)
    await updateTaskData(projectId, taskId, { noteId })
    return { projectId, noteId, noteTitle }
}

// The title of a note that belongs to no appointment, until the summary knows the topic.
const getPlaceholderTitle = ({ startedAt }) => getTitle(startedAt, translate('Meeting recording'))

async function chooseNote(recording) {
    try {
        const note = await getAppointmentNote(recording)
        if (note) return note
    } catch (error) {
        if (isBrowserOffline()) throw error
        // The text matters more than its place: it goes into a note of its own.
        console.warn('Could not find the appointment of a recorded meeting', error)
    }
    const { loggedUser, loggedUserProjects } = store.getState()
    const projectId = resolveAutomaticHostProjectId({
        defaultProjectId: loggedUser.defaultProjectId,
        projects: loggedUserProjects,
    })
    if (!projectId) throw new Error('No project for the recorded meeting')
    const noteTitle = getPlaceholderTitle(recording)
    return { projectId, noteId: await createNote(projectId, noteTitle), noteTitle }
}

const toBlob = base64 => new Blob([Uint8Array.from(atob(base64), char => char.charCodeAt(0))], { type: 'audio/wav' })

async function importRecording(plugin, queue, userId, recording, isCurrent) {
    const { id, startedAt, blocks } = recording
    let { projectId, noteId, noteTitle } = recording
    if (!noteId) {
        ;({ projectId, noteId, noteTitle } = await chooseNote(recording))
        // Remembered on the phone, so that an interrupted import does not create a second note.
        await plugin.setNote({ id, projectId, noteId, noteTitle })
    }
    for (const sequence of blocks) {
        const { data } = await plugin.readBlock({ id, index: sequence })
        if (!isCurrent()) return
        await queue.enqueue({
            id: `${id}:${sequence}`,
            owner: `${userId}:${noteId}`,
            noteId,
            projectId,
            noteTitle,
            sessionId: id,
            sequence,
            createdAt: startedAt,
            blob: toBlob(data),
            whole: true,
        })
    }
    if (blocks.length) {
        const placeholderTitle = getPlaceholderTitle(recording)
        await queue.enqueue(
            createSessionEnd({
                owner: `${userId}:${noteId}`,
                noteId,
                projectId,
                noteTitle,
                sessionId: id,
                chunkCount: Math.max(...blocks) + 1,
                whole: true,
                createdAt: startedAt,
                ...(noteTitle === placeholderTitle ? { placeholderTitle } : {}),
            })
        )
    }
    // Every block is durable in the queue. Should this fail, the next import finds the same ids: the note
    // knows which of them it has.
    await plugin.removeRecording({ id })
}

/** Takes over recorded meetings until the returned function is called. Does nothing outside the iOS app. */
export default function watchIosMeetingRecordings(userId, plugin = getIosMeetingRecorderPlugin()) {
    if (!plugin || !userId) return undefined
    let stopped = false
    let timer = null
    let importing = false
    let importAgain = false

    const importAll = async () => {
        importAgain = true
        if (importing) return
        importing = true
        try {
            while (importAgain && !stopped && !isBrowserOffline()) {
                importAgain = false
                const { recordings } = await plugin.listRecordings({ userId })
                if (!recordings.length || stopped) continue
                const queue = await openMeetingQueue()
                try {
                    for (const recording of recordings) {
                        // One that cannot be taken over now must not hold back the others.
                        await importRecording(plugin, queue, userId, recording, () => !stopped).catch(error =>
                            console.warn('Could not take over a recorded meeting', error)
                        )
                    }
                } finally {
                    queue.close()
                }
                if (!stopped) await meetingRecorderService.recover(userId)
            }
        } catch (error) {
            console.warn('Could not read the recorded meetings', error)
        } finally {
            importing = false
        }
    }

    const refresh = async () => {
        clearTimeout(timer)
        try {
            const { phase, elapsedMs } = await plugin.getState()
            if (stopped) return
            setIosMeetingRecording(
                phase === 'idle'
                    ? IDLE_RECORDING
                    : {
                          ...IDLE_RECORDING,
                          phase,
                          interrupted: phase === 'paused',
                          elapsed: Math.floor(elapsedMs / 1000),
                          title: translate('Recording on this iPhone'),
                          stop,
                          resume,
                      }
            )
            clearTimeout(timer)
            if (phase === 'recording' && document.visibilityState === 'visible') timer = setTimeout(refresh, POLL_MS)
        } catch (error) {
            console.warn('Could not read the state of the iPhone recorder', error)
        }
    }
    const stop = () => plugin.stop().then(refresh)
    const resume = () => plugin.resume().then(refresh)
    const update = () => {
        refresh()
        importAll()
    }

    const listener = plugin.addListener('change', update)
    const stopWatchingPage = subscribePageVisible(update)
    window.addEventListener('online', importAll)
    update()
    return () => {
        stopped = true
        clearTimeout(timer)
        setIosMeetingRecording(IDLE_RECORDING)
        stopWatchingPage()
        window.removeEventListener('online', importAll)
        // Capacitor returns the handle directly or as a promise, depending on the bridge.
        Promise.resolve(listener)
            .then(handle => handle?.remove?.())
            .catch(() => {})
    }
}
