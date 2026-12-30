/**
 * @jest-environment jsdom
 *
 * AT-3427: the words Scribe hears are handed to the host while the user speaks, stay up while the
 * take is cleaned up, and are gone before the finished text is inserted.
 */
import React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import RambleButton from './RambleButton'

let mockRecorder
let mockOptions
jest.mock('../../hooks/useRambleRecorder', () => ({
    __esModule: true,
    default: options => {
        mockOptions = options
        return { ...mockRecorder, elapsedSeconds: 0, start: jest.fn(), stop: jest.fn(() => true), cancel: jest.fn() }
    },
}))
jest.mock('../../hooks/useEscapeKey', () => jest.fn())
jest.mock('../Icon', () => () => null)
jest.mock('../../i18n/TranslationService', () => ({ translate: jest.fn(key => key) }))
jest.mock('../../utils/backends/Rambler/ramblerBackend', () => ({ processRamble: jest.fn() }))
jest.mock('../../redux/store', () => ({ getState: () => ({ loggedUser: {} }), dispatch: jest.fn() }))
jest.mock('../../redux/actions', () => ({ setShowLimitedFeatureModal: jest.fn() }))
jest.mock('../../utils/ramblerWarmup', () => ({ warmRambleBackend: jest.fn() }))

const { processRamble } = require('../../utils/backends/Rambler/ramblerBackend')

let root
let container
let events

const render = recorder => {
    mockRecorder = { isRecording: false, isFinishing: false, ...recorder }
    act(() => {
        root.render(
            <RambleButton
                projectId="p1"
                testID="mic"
                onTextReady={text => events.push(['insert', text])}
                onLiveTextChange={text => events.push(['preview', text])}
            />
        )
    })
}

beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true
    events = []
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
})

test('previews live words, keeps them while finishing, and clears them before the insertion', async () => {
    render()
    expect(events).toEqual([])

    render({ isRecording: true })
    act(() => mockOptions.onLiveText('milch'))
    act(() => mockOptions.onLiveText('milch kaufen'))
    expect(events).toEqual([
        ['preview', 'milch'],
        ['preview', 'milch kaufen'],
    ])

    // The microphone is closed, the last words are on their way: still shown, and still busy.
    render({ isFinishing: true })
    expect(events).toHaveLength(2)
    expect(container.querySelector('[role="progressbar"]')).toBeTruthy()

    processRamble.mockResolvedValueOnce({ text: 'Milch kaufen.' })
    await act(async () => {
        mockRecorder = { isRecording: false, isFinishing: false }
        await mockOptions.onComplete({ audioBase64: 'data:,', mimeType: 'audio/webm', durationSeconds: 2 })
    })
    expect(events.slice(2, 4)).toEqual([
        ['preview', ''],
        ['insert', 'Milch kaufen.'],
    ])
    expect(events.slice(4).every(([, text]) => text === '')).toBe(true)
})

test('a discarded take takes its words away', () => {
    render({ isRecording: true })
    act(() => mockOptions.onLiveText('vergiss es'))
    render()
    expect(events[events.length - 1]).toEqual(['preview', ''])
})

test('a mic that is torn down mid-take leaves no words behind', () => {
    render({ isRecording: true })
    act(() => mockOptions.onLiveText('halb'))
    act(() => root.render(null))
    expect(events[events.length - 1]).toEqual(['preview', ''])
})
