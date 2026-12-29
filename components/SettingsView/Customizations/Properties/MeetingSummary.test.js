import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text, TouchableOpacity } from 'react-native'

import MeetingSummary from './MeetingSummary'
import { setUserMeetingSummaryEnabled } from '../../../../utils/backends/Users/usersFirestore'

jest.mock('react-redux', () => ({
    useSelector: jest.fn(selector => selector({ smallScreenNavigation: false })),
}))
jest.mock('../../../Icon', () => 'Icon')
jest.mock('../../../../i18n/TranslationService', () => ({ translate: jest.fn(text => text) }))
jest.mock('../../../../utils/backends/Users/usersFirestore', () => ({ setUserMeetingSummaryEnabled: jest.fn() }))

describe('MeetingSummary', () => {
    test('shows the summary as on and switches it off', () => {
        const tree = renderer.create(<MeetingSummary userId="user-1" meetingSummaryEnabled={true} />).root
        const texts = tree.findAllByType(Text).map(node => node.props.children)
        expect(texts).toContain('Meeting summary enabled')
        act(() => tree.findByType(TouchableOpacity).props.onPress())
        expect(setUserMeetingSummaryEnabled).toHaveBeenCalledWith('user-1', false)
    })

    test('switches it back on', () => {
        const tree = renderer.create(<MeetingSummary userId="user-1" meetingSummaryEnabled={false} />).root
        expect(tree.findAllByType(Text).map(node => node.props.children)).toContain('Meeting summary disabled')
        act(() => tree.findByType(TouchableOpacity).props.onPress())
        expect(setUserMeetingSummaryEnabled).toHaveBeenCalledWith('user-1', true)
    })
})
