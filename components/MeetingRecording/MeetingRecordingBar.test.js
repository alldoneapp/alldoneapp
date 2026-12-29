/** @jest-environment jsdom */
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'

import { useActiveMeetingRecording } from '../../hooks/useMeetingRecorder'
import useWorkspaceViewport from '../../hooks/useWorkspaceViewport'
import URLTrigger from '../../URLSystem/URLTrigger'
import meetingRecorderService from '../../utils/meetingRecorderService'
import { setWorkspaceReveal } from '../../utils/workspaceReveal'
import MeetingRecordingBar from './MeetingRecordingBar'

let mockUser
jest.mock('react-redux', () => ({ useSelector: selector => selector({ loggedUser: mockUser }) }))
jest.mock('../../hooks/useMeetingRecorder', () => ({ useActiveMeetingRecording: jest.fn() }))
jest.mock('../../hooks/useWorkspaceViewport', () => ({ __esModule: true, default: jest.fn(() => ({ hidden: false })) }))
jest.mock('../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('../../URLSystem/URLTrigger', () => ({ __esModule: true, default: { processUrl: jest.fn() } }))
jest.mock('../../utils/NavigationService', () => ({ __esModule: true, default: {} }))
jest.mock('../../utils/LinkingHelper', () => ({
    getDvNoteTabLink: (projectId, noteId) => `/projects/${projectId}/notes/${noteId}/editor`,
}))
jest.mock('../../utils/meetingRecorderService', () => ({
    __esModule: true,
    default: { recover: jest.fn(async () => {}) },
}))

const recording = overrides => ({
    phase: 'recording',
    source: 'microphone',
    noteId: 'n',
    projectId: 'p',
    title: 'Weekly',
    elapsed: 65,
    pending: 0,
    error: '',
    captureError: '',
    editorOpen: false,
    getInputLevel: () => null,
    pause: jest.fn(),
    resume: jest.fn(),
    stop: jest.fn(),
    retry: jest.fn(),
    discard: jest.fn(),
    ...overrides,
})
const show = overrides => {
    const state = overrides === null ? null : recording(overrides)
    useActiveMeetingRecording.mockReturnValue(state)
    return { state, ...render(<MeetingRecordingBar />) }
}
const button = name => screen.getByRole('button', { name })

beforeEach(() => {
    jest.clearAllMocks()
    mockUser = { uid: 'u' }
    useWorkspaceViewport.mockReturnValue({ hidden: false })
})

test('shows nothing without a recording, and nothing over the open note, which has its own banner', () => {
    expect(show(null).container.textContent).toBe('')
    expect(show({ editorOpen: true }).container.textContent).toBe('')
})

test('shows up over the assistant even though the note is open behind it', () => {
    useWorkspaceViewport.mockReturnValue({ hidden: true })
    show({ editorOpen: true })
    expect(screen.getByTestId('meeting-recording-bar')).toBeTruthy()
})

test('leads to the note and brings its pane forward', () => {
    const reveal = jest.fn()
    const remove = setWorkspaceReveal(reveal)
    show()
    fireEvent.click(button('Open recorded note'))
    remove()
    expect(reveal).toHaveBeenCalledTimes(1)
    expect(URLTrigger.processUrl).toHaveBeenCalledWith({}, '/projects/p/notes/n/editor')
})

test('Pause and Stop while recording, Continue while paused', () => {
    const { state, unmount } = show()
    fireEvent.click(button('Pause'))
    fireEvent.click(button('Stop'))
    expect(state.pause).toHaveBeenCalledTimes(1)
    expect(state.stop).toHaveBeenCalledTimes(1)
    unmount()
    const paused = show({ phase: 'paused', interrupted: true })
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull()
    expect(paused.container.textContent).toContain('Meeting recording interrupted hint')
    fireEvent.click(button('Continue'))
    expect(paused.state.resume).toHaveBeenCalledTimes(1)
})

test('after the end it says why text is missing and can be closed until something else happens', () => {
    const { state, rerender } = show({ phase: 'idle', pending: 2, error: 'offline' })
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
    fireEvent.click(button('Retry'))
    expect(state.retry).toHaveBeenCalledTimes(1)
    fireEvent.click(button('Close'))
    expect(screen.queryByTestId('meeting-recording-bar')).toBeNull()
    useActiveMeetingRecording.mockReturnValue(recording({ phase: 'idle', pending: 2, error: 'resource-exhausted' }))
    rerender(<MeetingRecordingBar />)
    expect(screen.getByTestId('meeting-recording-bar')).toBeTruthy()
})

test('deleting the audio is offered only when its note is gone', () => {
    const { state } = show({ phase: 'idle', pending: 1, error: 'note-missing' })
    expect(screen.queryByText('Retry')).toBeNull()
    fireEvent.click(screen.getByText('Delete recorded audio'))
    expect(state.discard).toHaveBeenCalledTimes(1)
})

test('stored audio is picked up for a signed-in user only', () => {
    show(null)
    expect(meetingRecorderService.recover).toHaveBeenCalledWith('u')
    meetingRecorderService.recover.mockClear()
    mockUser = { uid: 'guest', isAnonymous: true }
    show(null)
    expect(meetingRecorderService.recover).not.toHaveBeenCalled()
})

test('the recording of the iPhone has no note yet and cannot be paused (AT-3399)', () => {
    const { state } = show({ noteId: undefined, pause: undefined })
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull()
    fireEvent.click(button('Open recorded note'))
    expect(URLTrigger.processUrl).not.toHaveBeenCalled()
    fireEvent.click(button('Stop'))
    expect(state.stop).toHaveBeenCalledTimes(1)
})
