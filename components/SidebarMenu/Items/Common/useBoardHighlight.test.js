import useBoardHighlight from './useBoardHighlight'

let mockState
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState) }))

const marked = (sidebarNavigationMode, route, selectedSidebarTab, userId = 'me') => {
    mockState = { currentUser: { uid: 'me' }, loggedUser: { sidebarNavigationMode }, route, selectedSidebarTab }
    return useBoardHighlight(userId)
}

describe('the marked person in the sidebar', () => {
    it.each([
        ['ROOT_TASKS', 'ROOT_TASKS', true],
        ['ROOT_GOALS', 'ROOT_GOALS', true],
        ['TaskDetailedView', 'ROOT_NOTES', true],
        ['ROOT_NOTES', 'ROOT_NOTES', false],
        ['ROOT_WIKI', 'ROOT_WIKI', false],
        ['ProjectDetailedView', 'ROOT_TASKS', false],
        ['SettingsView', 'ROOT_TASKS', false],
    ])('in the people variant on %s (tab %s): %s', (route, tab, expected) => {
        expect(marked('people', route, tab)).toBe(expected)
    })

    it('is never somebody else', () => {
        expect(marked('people', 'ROOT_TASKS', 'ROOT_TASKS', 'derek')).toBe(false)
        expect(marked('sharedLinkSimple', 'ROOT_TASKS', 'ROOT_TASKS', 'derek')).toBe(false)
    })

    it('stays marked in every section of the simple sidebar', () => {
        expect(marked('sharedLinkSimple', 'ROOT_WIKI', 'ROOT_WIKI')).toBe(true)
    })
})
