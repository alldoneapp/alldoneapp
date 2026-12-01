import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text, TextInput } from 'react-native'

import SentEmailFollowUpSetting from './SentEmailFollowUpSetting'

let mockLoggedUser = {}
const mockUpdate = jest.fn()

jest.mock('react-redux', () => ({
    useSelector: jest.fn(selector => selector({ loggedUser: mockLoggedUser })),
}))
jest.mock('../../../../../i18n/TranslationService', () => ({
    translate: jest.fn((text, params) => (params ? `${text} ${JSON.stringify(params)}` : text)),
}))
jest.mock('../../../../../utils/Gmail/emailFollowUp', () => {
    const actual = jest.requireActual('../../../../../utils/Gmail/emailFollowUp')
    return { ...actual, updateEmailFollowUpDelay: (...args) => mockUpdate(...args) }
})

const sharedStyles = { section: {}, inputLabel: {}, input: {}, helperText: {}, errorText: {}, successText: {} }

const render = () => {
    let tree
    act(() => {
        tree = renderer.create(<SentEmailFollowUpSetting disabled={false} sharedStyles={sharedStyles} />)
    })
    return tree
}
const texts = tree => tree.root.findAllByType(Text).map(node => [].concat(node.props.children).join(''))

describe('AT-3193 SentEmailFollowUpSetting', () => {
    beforeEach(() => {
        mockLoggedUser = {}
        mockUpdate.mockReset()
    })

    test('shows the default of 3 business days', () => {
        const tree = render()
        expect(tree.root.findByType(TextInput).props.value).toBe('3')
        expect(texts(tree)).toContain('business days')
    })

    test('shows the stored delay', () => {
        mockLoggedUser = { emailFollowUpSettings: { delayBusinessDays: 6 } }
        expect(render().root.findByType(TextInput).props.value).toBe('6')
    })

    test('rejects an out-of-range value without saving', async () => {
        const tree = render()
        const input = tree.root.findByType(TextInput)
        act(() => input.props.onChangeText('25'))
        await act(async () => tree.root.findByType(TextInput).props.onBlur())
        expect(mockUpdate).not.toHaveBeenCalled()
        expect(texts(tree).some(text => text.startsWith('EmailFollowUpDelayInvalid'))).toBe(true)
    })

    test('saves a valid value through the server and reports re-planned emails', async () => {
        mockUpdate.mockResolvedValue({ delayBusinessDays: 5, recomputed: 2 })
        const tree = render()
        act(() => tree.root.findByType(TextInput).props.onChangeText('5'))
        await act(async () => tree.root.findByType(TextInput).props.onSubmitEditing())
        expect(mockUpdate).toHaveBeenCalledWith(5)
        expect(texts(tree)).toContain('EmailFollowUpDelaySaved {"count":2}')
    })

    test('a failed save shows an error and restores the stored value', async () => {
        mockUpdate.mockRejectedValue(Object.assign(new Error('x'), { code: 'offline' }))
        const tree = render()
        act(() => tree.root.findByType(TextInput).props.onChangeText('5'))
        await act(async () => tree.root.findByType(TextInput).props.onBlur())
        expect(texts(tree)).toContain('EmailFollowUpDelayOffline')
        expect(tree.root.findByType(TextInput).props.value).toBe('3')
    })
})
