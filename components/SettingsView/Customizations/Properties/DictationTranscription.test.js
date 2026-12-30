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
        expect(values).toContain('ElevenLabs Scribe v3 Live')
        expect(values).toContain('1.2 Gold/min')
        expect(values).toContain('1.8 Gold/min')
    })

    test('shows Scribe when selected and saves a new choice for the user', () => {
        mockState = { smallScreen: false, loggedUser: { dictationTranscriptionProvider: 'scribe' } }
        const root = renderer.create(<DictationTranscription userId="u1" />).root
        expect(texts(root)[1]).toBe('ElevenLabs Scribe v3 Live')

        act(() => {
            root.findAllByType(TouchableOpacity)[0].props.onPress()
        })
        expect(mockSetProvider).toHaveBeenCalledWith('u1', 'deepgram')
    })

    // Read from the source text, not required: the web test job has no functions/node_modules, so
    // requiring a functions module (it loads firebase-admin) fails there although it passes locally.
    const serverRate = (file, name) => {
        const fs = require('fs')
        const path = require('path')
        const source = fs.readFileSync(path.join(__dirname, '../../../../functions/Assistant', file), 'utf8')
        const match = source.match(new RegExp(`const ${name} = ([0-9.]+)`))
        expect(match).not.toBeNull()
        return Number(match[1])
    }

    test('the shown rates match what the server charges', () => {
        const rates = Object.fromEntries(DICTATION_TRANSCRIPTION_OPTIONS.map(o => [o.value, o.goldPerMinute]))
        expect(rates.scribe).toBeCloseTo(serverRate('scribeRealtime.js', 'SCRIBE_GOLD_PER_SECOND') * 60)
        expect(rates.deepgram).toBeCloseTo(serverRate('processRamble.js', 'TRANSCRIPTION_GOLD_PER_SECOND') * 60)
    })
})
