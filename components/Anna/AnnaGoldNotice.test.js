import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import AnnaGoldNotice from './AnnaGoldNotice'
import AnnaWorkspaceNavigationContext from './AnnaWorkspaceNavigationContext'
import NavigationService from '../../utils/NavigationService'
import { DV_TAB_SETTINGS_PREMIUM } from '../../utils/TabNavigationConstants'

const mockDispatch = jest.fn()
jest.mock('react-redux', () => ({ useDispatch: () => mockDispatch }))
jest.mock('../../utils/NavigationService', () => ({ __esModule: true, default: { navigate: jest.fn() } }))
jest.mock('../../i18n/TranslationService', () => ({
    translate: (text, values = {}) => text.replace(/%{(\w+)}/g, (_, key) => values[key] ?? ''),
}))

let root, container
beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    jest.clearAllMocks()
})
afterEach(() => {
    act(() => root.unmount())
    container.remove()
})

const render = element => act(() => root.render(element))
const cta = () => container.querySelector('button.anna-gold-notice-cta')

describe('AnnaGoldNotice (AT-3211)', () => {
    it('says what is missing with the assistant name and offers Premium as a real button', () => {
        render(<AnnaGoldNotice assistantName="Anna" />)
        expect(container.querySelector('[role="alert"]').textContent).toBe(
            "You're out of Gold for now. Get more with Premium or a one-time Gold pack to keep talking with Anna."
        )
        // The button is outside the alert, so the announcement is the sentence alone.
        expect(container.querySelector('[role="alert"] button')).toBeNull()
        expect(cta().getAttribute('type')).toBe('button')
        expect(cta().textContent).toContain('View Premium')
        // The coin is decoration only.
        expect(container.querySelector('.anna-gold-notice-coin').getAttribute('aria-hidden')).toBe('true')
    })

    it('opens Settings > Premium, the route the run-out-of-gold modal and the Premium pill use', () => {
        render(<AnnaGoldNotice assistantName="Anna" />)
        act(() => cta().click())
        expect(NavigationService.navigate).toHaveBeenCalledWith('SettingsView')
        expect(mockDispatch).toHaveBeenCalledWith({
            type: 'Navigate to settigns',
            options: { selectedNavItem: DV_TAB_SETTINGS_PREMIUM },
        })
        expect(DV_TAB_SETTINGS_PREMIUM).toBe('SETTINGS_PREMIUM')
    })

    it('shows Alldone beside the chat first, like a sidebar pick, so the chat stays open', () => {
        const order = []
        const showAlldone = jest.fn(() => order.push('showAlldone'))
        NavigationService.navigate.mockImplementation(() => order.push('navigate'))
        mockDispatch.mockImplementation(() => order.push('dispatch'))
        render(
            <AnnaWorkspaceNavigationContext.Provider value={showAlldone}>
                <AnnaGoldNotice assistantName="Anna" />
            </AnnaWorkspaceNavigationContext.Provider>
        )
        act(() => cta().click())
        expect(showAlldone).toHaveBeenCalledTimes(1)
        expect(order).toEqual(['showAlldone', 'navigate', 'dispatch'])
    })

    it('does not submit the composer form it sits in', () => {
        const onSubmit = jest.fn(event => event.preventDefault())
        render(
            <form onSubmit={onSubmit}>
                <AnnaGoldNotice assistantName="Anna" />
            </form>
        )
        act(() => cta().click())
        expect(onSubmit).not.toHaveBeenCalled()
    })
})
