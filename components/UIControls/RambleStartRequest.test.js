/**
 * @jest-environment jsdom
 *
 * PT-5866: a take started from outside the page (the iOS widget's microphone). Nobody pressed this button for
 * it, so it is sent when it is stopped, and it can be thrown away.
 */
import React from 'react'
import { TouchableOpacity } from 'react-native'
import renderer, { act } from 'react-test-renderer'

let mockRecorderOptions
let mockRecording = false
const mockStart = jest.fn()
const mockCancel = jest.fn()

jest.mock('../../hooks/useRambleRecorder', () => ({
    __esModule: true,
    default: jest.fn(options => {
        mockRecorderOptions = options
        return {
            isRecording: mockRecording,
            elapsedSeconds: 0,
            start: mockStart,
            stop: jest.fn(() => true),
            cancel: mockCancel,
            getInputLevel: () => 0,
        }
    }),
}))
jest.mock('../../hooks/useEscapeKey', () => jest.fn())
jest.mock('../Icon', () => 'Icon')
jest.mock('../../i18n/TranslationService', () => ({ translate: jest.fn(key => key) }))
jest.mock('../../utils/backends/Rambler/ramblerBackend', () => ({ processRamble: jest.fn() }))
jest.mock('../../redux/store', () => ({ getState: () => ({ loggedUser: {} }), dispatch: jest.fn() }))
jest.mock('../../redux/actions', () => ({ setShowLimitedFeatureModal: jest.fn() }))
jest.mock('../UIComponents/Ghosts/ghostAnimation', () => ({ useReducedMotion: () => false }))

const { processRamble } = require('../../utils/backends/Rambler/ramblerBackend')
const RambleButton = require('./RambleButton').default

const props = {
    projectId: 'p1',
    testID: 'mic',
    onTextReady: jest.fn(),
    onSubmit: jest.fn(),
    onStartRequestHandled: jest.fn(),
}
let tree
const show = extra =>
    act(() => {
        const element = <RambleButton {...props} {...extra} />
        if (tree) tree.update(element)
        else tree = renderer.create(element)
    })
const discardButton = () => tree.root.findAllByType(TouchableOpacity).find(node => node.props.testID === 'mic-discard')
const complete = () => {
    processRamble.mockResolvedValueOnce({ text: 'hello' })
    return act(() => mockRecorderOptions.onComplete({ audioBase64: 'x', mimeType: 'audio/mp4', durationSeconds: 3 }))
}

beforeEach(() => {
    jest.clearAllMocks()
    mockRecording = false
    tree = null
})

it('starts once per request and is sent when it ends', async () => {
    const startRequest = { id: 1, submit: true }
    show({ startRequest })
    show({ startRequest: { ...startRequest } })
    expect(mockStart).toHaveBeenCalledTimes(1)
    expect(props.onStartRequestHandled).toHaveBeenCalledWith(1)
    await complete()
    expect(props.onTextReady).toHaveBeenCalledWith('hello')
    expect(props.onSubmit).toHaveBeenCalledTimes(1)
})

it('only inserts the text when the request does not submit', async () => {
    show({ startRequest: { id: 2, submit: false } })
    await complete()
    expect(props.onTextReady).toHaveBeenCalledWith('hello')
    expect(props.onSubmit).not.toHaveBeenCalled()
})

it('can be thrown away while it records', () => {
    show({ startRequest: { id: 3, submit: true } })
    expect(discardButton()).toBeUndefined()
    mockRecording = true
    show()
    act(() => discardButton().props.onPress())
    expect(mockCancel).toHaveBeenCalledTimes(1)
    expect(discardButton()).toBeUndefined()
})

it('offers no such button for an ordinary take', () => {
    mockRecording = true
    show()
    expect(discardButton()).toBeUndefined()
})
