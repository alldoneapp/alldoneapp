import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text, TouchableOpacity } from 'react-native'

import DailyBriefing from './DailyBriefing'
import { setUserDailyBriefingEnabled } from '../../../../utils/backends/Users/usersFirestore'

jest.mock('react-redux', () => ({
    useSelector: jest.fn(selector => selector({ smallScreenNavigation: false })),
}))
jest.mock('../../../Icon', () => 'Icon')
jest.mock('../../../../i18n/TranslationService', () => ({ translate: jest.fn(text => text) }))
jest.mock('../../../../utils/backends/Users/usersFirestore', () => ({ setUserDailyBriefingEnabled: jest.fn() }))

describe('DailyBriefing', () => {
    test('shows the briefing as on and switches it off', () => {
        const tree = renderer.create(<DailyBriefing userId="user-1" dailyBriefingEnabled={true} />).root
        const texts = tree.findAllByType(Text).map(node => node.props.children)
        expect(texts).toContain('Daily briefing enabled')
        act(() => tree.findByType(TouchableOpacity).props.onPress())
        expect(setUserDailyBriefingEnabled).toHaveBeenCalledWith('user-1', false)
    })

    test('switches it back on', () => {
        const tree = renderer.create(<DailyBriefing userId="user-1" dailyBriefingEnabled={false} />).root
        expect(tree.findAllByType(Text).map(node => node.props.children)).toContain('Daily briefing disabled')
        act(() => tree.findByType(TouchableOpacity).props.onPress())
        expect(setUserDailyBriefingEnabled).toHaveBeenCalledWith('user-1', true)
    })
})
