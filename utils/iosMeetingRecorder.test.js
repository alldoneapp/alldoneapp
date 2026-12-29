/** @jest-environment jsdom */
import watchIosMeetingRecordings, { findRecordedMeeting } from './iosMeetingRecorder'
import { setIosMeetingRecording } from '../hooks/useIosMeetingRecording'
import { getTaskData } from './backends/firestore'
import { uploadNewNote } from './backends/Notes/notesFirestore'
import { updateTaskData } from './backends/Tasks/tasksFirestore'
import { isBrowserOffline } from './connectionState'
import { openMeetingQueue } from './meetingQueue'
import meetingRecorderService from './meetingRecorderService'
import { fetchMeetingStatsTasks } from './meetingReview/meetingReviewBackend'

jest.mock('./backends/firestore', () => ({ getId: () => 'new-note', getTaskData: jest.fn() }))
jest.mock('./backends/Notes/notesFirestore', () => ({ uploadNewNote: jest.fn() }))
const mockAssistant = { uid: 'anna' }
jest.mock('../components/AdminPanel/Assistants/assistantsHelper', () => ({
    getDefaultAssistantInProjectById: () => mockAssistant,
}))
jest.mock('./backends/Tasks/tasksFirestore', () => ({ updateTaskData: jest.fn() }))
jest.mock('./meetingReview/meetingReviewBackend', () => ({ fetchMeetingStatsTasks: jest.fn() }))
jest.mock('../components/TaskListView/Utils/TasksHelper', () => ({
    __esModule: true,
    default: { getNewDefaultNote: () => ({ linkedParentTasksIds: [] }), getNoteTitleForTask: task => `T ${task.name}` },
}))
jest.mock('./connectionState', () => ({ isBrowserOffline: jest.fn(() => false) }))
jest.mock('./meetingQueue', () => ({ ...jest.requireActual('./meetingQueue'), openMeetingQueue: jest.fn() }))
jest.mock('./meetingRecorderService', () => ({
    __esModule: true,
    default: { recover: jest.fn(async () => {}) },
    IDLE_RECORDING: { phase: 'idle' },
}))
jest.mock('../hooks/useIosMeetingRecording', () => ({ setIosMeetingRecording: jest.fn() }))
jest.mock('../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('../redux/store', () => ({
    __esModule: true,
    default: { getState: () => ({ loggedUser: { defaultProjectId: 'home' }, loggedUserProjects: [{ id: 'home' }] }) },
}))
jest.mock('./appResume', () => ({ subscribePageVisible: () => () => {} }))

const at = time => Date.parse(`2026-12-29T${time}:00Z`)
const event = (id, from, to, more) => ({
    id,
    projectId: 'p',
    name: id,
    calendarData: { start: { dateTime: 'x' }, startMs: at(from), endMs: at(to), ...more },
})
const recorded = (from, to) => ({ startedAt: at(from), endedAt: at(to) })
const flush = async () => {
    for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0))
}

describe('findRecordedMeeting', () => {
    const find = (tasks, from, to) => findRecordedMeeting(tasks, recorded(from, to))?.id

    it('takes the meeting that is about to begin or that runs over', () => {
        expect(find([event('a', '10:00', '11:00')], '09:56', '10:58')).toBe('a')
        expect(find([event('a', '10:00', '10:30')], '10:01', '11:05')).toBe('a')
        // Ended after a minute.
        expect(find([event('a', '10:00', '11:00')], '09:57', '09:58')).toBe('a')
    })

    it('takes the next of two meetings when the recording is of it', () => {
        const tasks = [event('a', '09:00', '10:00'), event('b', '10:00', '11:00')]
        expect(find(tasks, '09:55', '10:50')).toBe('b')
    })

    it('prefers a meeting to the long block around it', () => {
        expect(find([event('block', '08:00', '18:00'), event('a', '10:00', '10:30')], '10:00', '10:33')).toBe('a')
    })

    it('leaves out what is no meeting', () => {
        const tasks = [
            event('solo', '10:00', '11:00', { soloEvent: true, workBlock: true }),
            event('declined', '10:00', '11:00', { selfResponseStatus: 'declined' }),
            event('day', '00:00', '23:59', { isAllDay: true }),
            event('earlier', '09:00', '10:05'),
        ]
        expect(find(tasks, '10:00', '11:00')).toBeUndefined()
    })
})

describe('taking over recorded meetings', () => {
    let rows, queue, stop, change
    const recording = more => ({
        id: 'r1',
        ...recorded('10:00', '10:30'),
        blocks: [0, 1],
        projectId: '',
        noteId: '',
        noteTitle: '',
        ...more,
    })
    const createPlugin = (recordings, state = { phase: 'idle', elapsedMs: 0 }) => ({
        getState: jest.fn(async () => state),
        listRecordings: jest.fn(async () => ({ recordings: [...recordings] })),
        readBlock: jest.fn(async ({ index }) => ({ data: btoa(`wav${index}`) })),
        setNote: jest.fn(async () => {}),
        removeRecording: jest.fn(async ({ id }) => {
            recordings.splice(
                recordings.findIndex(item => item.id === id),
                1
            )
        }),
        stop: jest.fn(async () => {}),
        resume: jest.fn(async () => {}),
        addListener: jest.fn((name, listener) => {
            change = listener
            return Promise.resolve({ remove: jest.fn() })
        }),
    })
    const run = async plugin => {
        stop = watchIosMeetingRecordings('u', plugin)
        await flush()
    }

    beforeEach(() => {
        jest.clearAllMocks()
        rows = new Map()
        queue = { enqueue: jest.fn(async chunk => void rows.set(chunk.id, chunk)), close: jest.fn() }
        openMeetingQueue.mockResolvedValue(queue)
        isBrowserOffline.mockReturnValue(false)
        fetchMeetingStatsTasks.mockResolvedValue({ tasks: [event('weekly', '10:00', '10:30')] })
        getTaskData.mockResolvedValue({ id: 'weekly', name: 'weekly', noteId: 'its-note' })
        jest.spyOn(console, 'warn').mockImplementation(() => {})
    })
    afterEach(() => {
        stop?.()
        console.warn.mockRestore()
    })

    it('puts the audio into the queue for the note of the appointment', async () => {
        const plugin = createPlugin([recording()])
        await run(plugin)
        expect(uploadNewNote).not.toHaveBeenCalled()
        expect([...rows.keys()]).toEqual(['r1:0', 'r1:1', 'r1:end'])
        // Asks for the summary once both blocks are in the note, which keeps the appointment's title.
        expect(rows.get('r1:end')).toMatchObject({ owner: 'u:its-note', sequence: 2, end: true, whole: true })
        expect(rows.get('r1:end').placeholderTitle).toBeUndefined()
        expect(rows.get('r1:1')).toMatchObject({
            owner: 'u:its-note',
            projectId: 'p',
            noteId: 'its-note',
            noteTitle: 'T weekly',
            sessionId: 'r1',
            sequence: 1,
            createdAt: at('10:00'),
            whole: true,
        })
        expect(rows.get('r1:1').blob.type).toBe('audio/wav')
        expect(rows.get('r1:1').blob.size).toBe(4)
        expect(plugin.removeRecording).toHaveBeenCalledWith({ id: 'r1' })
        expect(meetingRecorderService.recover).toHaveBeenCalledWith('u')
        expect(queue.close).toHaveBeenCalled()
    })

    it('creates the note of the appointment when it has none', async () => {
        getTaskData.mockResolvedValue({ id: 'weekly', name: 'weekly' })
        await run(createPlugin([recording()]))
        expect(uploadNewNote).toHaveBeenCalledWith(
            'p',
            expect.objectContaining({
                id: 'new-note',
                title: expect.stringMatching(/^\d\d:00 \| 29\.12\.2026 \| weekly$/),
                parentObject: { type: 'tasks', id: 'weekly' },
            }),
            { announcement: { creator: mockAssistant } }
        )
        expect(updateTaskData).toHaveBeenCalledWith('p', 'weekly', { noteId: 'new-note' })
        expect(rows.get('r1:0').owner).toBe('u:new-note')
    })

    it.each([
        ['there is no appointment', () => fetchMeetingStatsTasks.mockResolvedValue({ tasks: [] })],
        ['the calendar cannot be read', () => fetchMeetingStatsTasks.mockRejectedValue(new Error('internal'))],
    ])('uses a note of its own in the default project when %s', async (_, arrange) => {
        arrange()
        await run(createPlugin([recording()]))
        expect(uploadNewNote).toHaveBeenCalledWith(
            'home',
            expect.not.objectContaining({ parentObject: expect.anything() }),
            { announcement: { creator: mockAssistant } }
        )
        expect(updateTaskData).not.toHaveBeenCalled()
        expect(rows.get('r1:0').projectId).toBe('home')
        // As the summary writes it, which then replaces the last part with the topic.
        expect(uploadNewNote.mock.calls[0][1].title).toMatch(/^\d\d:00 \| 29\.12\.2026 \| Meeting recording$/)
        expect(rows.get('r1:end').placeholderTitle).toBe(uploadNewNote.mock.calls[0][1].title)
    })

    it('keeps the audio on the phone until every block is stored, and its note for the next try', async () => {
        const plugin = createPlugin([recording()])
        queue.enqueue.mockRejectedValueOnce(new Error('quota'))
        await run(plugin)
        expect(plugin.removeRecording).not.toHaveBeenCalled()
        expect(plugin.setNote).toHaveBeenCalledWith({
            id: 'r1',
            projectId: 'p',
            noteId: 'its-note',
            noteTitle: 'T weekly',
        })
    })

    it('does not choose a note again, and one bad recording does not hold back the next', async () => {
        const recordings = [
            recording({ id: 'bad' }),
            recording({ id: 'r2', projectId: 'p2', noteId: 'n2', noteTitle: 'Known' }),
        ]
        const plugin = createPlugin(recordings)
        plugin.readBlock.mockImplementation(async ({ id }) => {
            if (id === 'bad') throw new Error('gone')
            return { data: btoa('wav') }
        })
        await run(plugin)
        expect(fetchMeetingStatsTasks).toHaveBeenCalledTimes(1)
        expect([...rows.keys()]).toEqual(['r2:0', 'r2:1', 'r2:end'])
        expect(rows.get('r2:0').owner).toBe('u:n2')
    })

    it('waits for the connection', async () => {
        isBrowserOffline.mockReturnValue(true)
        const plugin = createPlugin([recording()])
        await run(plugin)
        expect(plugin.listRecordings).not.toHaveBeenCalled()
        isBrowserOffline.mockReturnValue(false)
        window.dispatchEvent(new Event('online'))
        await flush()
        expect([...rows.keys()]).toEqual(['r1:0', 'r1:1', 'r1:end'])
    })

    it('shows the running recording and picks it up at its end', async () => {
        const recordings = []
        const state = { phase: 'recording', elapsedMs: 65400 }
        const plugin = createPlugin(recordings, state)
        await run(plugin)
        const shown = setIosMeetingRecording.mock.calls.at(-1)[0]
        expect(shown).toMatchObject({ phase: 'recording', elapsed: 65, title: 'Recording on this iPhone' })
        shown.stop()
        expect(plugin.stop).toHaveBeenCalled()
        state.phase = 'idle'
        recordings.push(recording())
        change()
        await flush()
        expect(setIosMeetingRecording).toHaveBeenLastCalledWith({ phase: 'idle' })
        expect([...rows.keys()]).toEqual(['r1:0', 'r1:1', 'r1:end'])
    })

    it('does nothing outside the iOS app', () => {
        expect(watchIosMeetingRecordings('u', null)).toBeUndefined()
    })
})
