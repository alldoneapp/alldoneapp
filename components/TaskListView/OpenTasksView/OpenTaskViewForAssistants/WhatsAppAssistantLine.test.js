/**
 * @jest-environment jsdom
 */
import React from 'react'
import { Text, TouchableOpacity } from 'react-native'
import renderer, { act } from 'react-test-renderer'

jest.mock('react-redux', () => ({
    useSelector: selector => selector({ loggedUser: { uid: 'u1', phone: '+491234' }, smallScreen: false }),
}))
jest.mock('../../../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('../../../../utils/backends/Users/usersFirestore', () => ({ setUserPhone: jest.fn() }))
jest.mock('../../../Icon', () => () => null)
jest.mock('../../../UIComponents/ModalShell/AppPopover', () => ({ children, content, isOpen }) => (
    <>
        {children}
        {isOpen && content}
    </>
))
jest.mock('../../../UIComponents/FloatModals/ChangePhoneModal', () => () => null)
jest.mock('../../../UIComponents/FloatModals/PhoneCallPinModal', () => () => null)
jest.mock('../../../UIComponents/AssistantVoiceCallButton', () => () => null)

import AssistantVoiceCallButton from '../../../UIComponents/AssistantVoiceCallButton'
import PhoneCallPinModal from '../../../UIComponents/FloatModals/PhoneCallPinModal'
import WhatsAppAssistantLine from './WhatsAppAssistantLine'

it('shows the phone number with the place of the PIN, and sets the PIN up from there', () => {
    let tree
    act(() => {
        tree = renderer.create(<WhatsAppAssistantLine assistant={{ uid: 'a1' }} projectId="p1" />)
    })
    expect(tree.root.findByType(AssistantVoiceCallButton).props.title).toBe('Call Anna: +49 304 173 5050,PIN')
    expect(tree.root.findAllByType(PhoneCallPinModal)).toHaveLength(0)

    const pinRow = tree.root
        .findAllByType(TouchableOpacity)
        .find(row => row.findAllByType(Text).some(text => text.props.children === 'Phone call PIN hint link'))
    act(() => pinRow.props.onPress())
    expect(tree.root.findByType(PhoneCallPinModal).props.phone).toBe('+491234')
})
