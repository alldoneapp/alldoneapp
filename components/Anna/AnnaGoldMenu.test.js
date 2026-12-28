import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import AnnaGoldMenu from './AnnaGoldMenu'
import { keepsChat } from './annaKeepsChat'
import NavigationService from '../../utils/NavigationService'

const mockDispatch = jest.fn()
let mockUser
jest.mock('react-redux', () => ({
    useDispatch: () => mockDispatch,
    useSelector: selector => selector({ loggedUser: mockUser }),
}))
jest.mock('../TopBar/GoldArea', () => ({ onPress, expanded }) => (
    <button type="button" data-testid="gold" aria-expanded={expanded} onClick={onPress} />
))
// The entries navigate on their own; what they opened is noted before the chat is left.
let mockSteps
jest.mock('../TopBar/TasksStatisticsArea', () => () => (
    <button type="button" data-testid="done" onClick={() => mockSteps.push('done')} />
))
jest.mock('../TopBar/QuotaBar/QuotaBar', () => () => <button type="button" data-testid="quota" />)
jest.mock('../TopBar/PremiumBar/PremiumBar', () => () => <button type="button" data-testid="premium" />)
jest.mock('../Premium/PremiumHelper', () => ({ PLAN_STATUS_PREMIUM: 'premium' }))
jest.mock('../UIComponents/ModalShell/AppPopover', () => ({ children, content, isOpen }) => (
    <>
        {children}
        {isOpen && content}
    </>
))
jest.mock('../../redux/actions', () => ({
    hideFloatPopup: () => 'hide popup',
    showFloatPopup: () => 'show popup',
    navigateToSettings: options => ({ settings: options.selectedNavItem }),
}))
jest.mock('../../utils/NavigationService', () => ({ __esModule: true, default: { navigate: jest.fn() } }))
jest.mock('../../i18n/TranslationService', () => ({ translate: text => text }))

let container
let root
const find = testId => container.querySelector(`[data-testid="${testId}"]`)
const click = node => act(() => node.dispatchEvent(new MouseEvent('click', { bubbles: true })))
const render = props => act(() => root.render(<AnnaGoldMenu {...props} />))

beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true
    jest.clearAllMocks()
    mockSteps = []
    mockUser = { isAnonymous: false, premium: { status: '' } }
    container = document.body.appendChild(document.createElement('div'))
    root = createRoot(container)
})
afterEach(() => {
    act(() => root.unmount())
    container.remove()
    delete global.IS_REACT_ACT_ENVIRONMENT
})

it('opens and closes over the chat, which stays, and blocks the app’s shortcuts meanwhile', () => {
    const onLeaveChat = jest.fn()
    render({ onLeaveChat })
    expect(find('anna-gold-menu')).toBeNull()
    click(find('gold'))
    expect(find('gold').getAttribute('aria-expanded')).toBe('true')
    expect(mockDispatch).toHaveBeenLastCalledWith('show popup')
    // The strip's capture handler leaves the gold and its portalled menu alone.
    expect(keepsChat({ target: find('gold') })).toBe(true)
    expect(keepsChat({ target: find('done') })).toBe(true)
    click(find('gold'))
    expect(find('anna-gold-menu')).toBeNull()
    expect(mockDispatch).toHaveBeenLastCalledWith('hide popup')
    expect(onLeaveChat).not.toHaveBeenCalled()
})

it('shows the free quota, or Premium', () => {
    render()
    click(find('gold'))
    expect(find('quota')).toBeTruthy()
    expect(find('premium')).toBeNull()
    mockUser = { ...mockUser, premium: { status: 'premium' } }
    render()
    expect(find('quota')).toBeNull()
    expect(find('premium')).toBeTruthy()
})

it('lets an entry act first, and then leaves the chat', () => {
    render({ onLeaveChat: () => mockSteps.push('leave') })
    click(find('gold'))
    click(find('done'))
    expect(mockSteps).toEqual(['done', 'leave'])
    expect(find('anna-gold-menu')).toBeNull()
})

it('opens the profile settings, also where Alldone beside the chat shows them', () => {
    render()
    click(find('gold'))
    click(container.querySelector('.anna-gold-menu-profile'))
    expect(mockDispatch).toHaveBeenCalledWith({ settings: expect.any(String) })
    expect(NavigationService.navigate).toHaveBeenCalledWith('SettingsView')
    expect(find('anna-gold-menu')).toBeNull()
})

it('shows nothing to an anonymous visitor', () => {
    mockUser = { isAnonymous: true, premium: { status: '' } }
    render()
    expect(container.innerHTML).toBe('')
})
