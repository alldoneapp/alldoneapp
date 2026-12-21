import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text, TouchableOpacity } from 'react-native'

import DictationTranscription, { DICTATION_TRANSCRIPTION_OPTIONS } from './DictationTranscription'

let mockState
jest.mock('react-redux', () => ({
    useSelector: jest.fn(selector => selector(mockState)),
}))
jest.mock('../../../UIComponents/ModalShell/AppPopover', () => ({ content, children }) => (
    <>
        {children}
        {content}
    </>
))
jest.mock('../../../Icon', () => 'Icon')
jest.mock('../../../../i18n/TranslationService', () => ({
    translate: jest.fn((text, interpolations = {}) =>
        text === 'Gold per minute of dictation' ? `${interpolations.gold} Gold/min` : text
    ),
}))
jest.mock('../../../UIControls/Button', () => () => null)
const mockSetProvider = jest.fn()
jest.mock('../../../../utils/backends/Users/usersFirestore', () => ({
    setUserDictationTranscriptionProvider: (...args) => mockSetProvider(...args),
}))

const texts = root => root.findAllByType(Text).map(node => node.props.children)

describe('DictationTranscription', () => {
    beforeEach(() => {
        mockSetProvider.mockClear()
    })

    test('defaults to Deepgram and lists both engines with their Gold rates', () => {
        mockState = { smallScreen: false, loggedUser: {} }
        const root = renderer.create(<DictationTranscription userId="u1" />).root
        const values = texts(root)
        expect(values[1]).toBe('Deepgram Nova-3')
        expect(values).toContain('ElevenLabs Scribe v2 Realtime')
        expect(values).toContain('1.2 Gold/min')
        expect(values).toContain('1.8 Gold/min')
    })

    test('shows Scribe when selected and saves a new choice for the user', () => {
        mockState = { smallScreen: false, loggedUser: { dictationTranscriptionProvider: 'scribe' } }
        const root = renderer.create(<DictationTranscription userId="u1" />).root
        expect(texts(root)[1]).toBe('ElevenLabs Scribe v2 Realtime')

        act(() => {
            root.findAllByType(TouchableOpacity)[0].props.onPress()
        })
        expect(mockSetProvider).toHaveBeenCalledWith('u1', 'deepgram')
    })

    test('the shown rates match what the server charges', () => {
        const { SCRIBE_GOLD_PER_SECOND } = require('../../../../functions/Assistant/scribeRealtime')
        const rates = Object.fromEntries(DICTATION_TRANSCRIPTION_OPTIONS.map(o => [o.value, o.goldPerMinute]))
        expect(rates.scribe).toBeCloseTo(SCRIBE_GOLD_PER_SECOND * 60)
        // processRamble.js TRANSCRIPTION_GOLD_PER_SECOND = 0.02
        expect(rates.deepgram).toBeCloseTo(0.02 * 60)
    })
})
