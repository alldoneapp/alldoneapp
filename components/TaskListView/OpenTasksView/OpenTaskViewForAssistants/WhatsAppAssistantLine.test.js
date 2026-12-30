/**
 * @jest-environment jsdom
 */
import React from 'react'
import { Text, TouchableOpacity } from 'react-native'
import renderer, { act } from 'react-test-renderer'

const mockUser = { uid: 'u1', phone: '+491234' }
jest.mock('react-redux', () => ({ useSelector: selector => selector({ loggedUser: mockUser, smallScreen: false }) }))
jest.mock('../../../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('../../../../utils/backends/Users/usersFirestore', () => ({ setUserPhone: jest.fn() }))
jest.mock('../../../../utils/backends/firestore', () => ({ runHttpsCallableFunction: jest.fn() }))
jest.mock('../../../../utils/HelperFunctions', () => ({ copyTextToClipboard: jest.fn() }))
jest.mock('../../../Icon', () => () => null)
jest.mock('../../../UIComponents/ModalShell/AppPopover', () => ({ children, content, isOpen }) => (
    <>
        {children}
        {isOpen && content}
    </>
))
jest.mock('../../../UIComponents/FloatModals/ChangePhoneModal', () => () => null)
jest.mock('../../../UIComponents/AssistantVoiceCallButton', () => () => null)

import AssistantVoiceCallButton from '../../../UIComponents/AssistantVoiceCallButton'
import ChangePhoneModal from '../../../UIComponents/FloatModals/ChangePhoneModal'
import { runHttpsCallableFunction } from '../../../../utils/backends/firestore'
import { copyTextToClipboard } from '../../../../utils/HelperFunctions'
import WhatsAppAssistantLine from './WhatsAppAssistantLine'

const render = async () => {
    let tree
    await act(async () => {
        tree = renderer.create(<WhatsAppAssistantLine assistant={{ uid: 'a1' }} projectId="p1" />)
    })
    const row = label =>
        tree.root
            .findAllByType(TouchableOpacity)
            .find(item => item.findAllByType(Text).some(text => text.props.children === label))
    return { tree, row, press: label => act(async () => row(label).props.onPress()) }
}

it('shows the complete number with the PIN and copies it', async () => {
    runHttpsCallableFunction.mockResolvedValue({ status: 'active', phoneNumber: '+493041735050', pin: '12345678' })
    const { tree, row, press } = await render()
    expect(tree.root.findByType(AssistantVoiceCallButton).props.title).toBe('Call Anna: +49 304 173 5050,12345678')
    await press('Copy number')
    expect(copyTextToClipboard).toHaveBeenCalledWith('+493041735050,12345678')
    expect(row('Copied')).toBeTruthy()
})

it('asks for the own phone number when it is missing', async () => {
    mockUser.phone = ''
    const { tree, press } = await render()
    expect(tree.root.findByType(AssistantVoiceCallButton).props.title).toBe('Call Anna: +49 304 173 5050')
    await press('Edit phone')
    expect(tree.root.findAllByType(ChangePhoneModal)).toHaveLength(1)
})
