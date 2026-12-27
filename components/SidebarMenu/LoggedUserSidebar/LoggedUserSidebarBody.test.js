import React from 'react'
import renderer, { act } from 'react-test-renderer'

let mockState
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState) }))
jest.mock(
    '../../UIControls/CustomScrollView',
    () =>
        ({ children }) =>
            children
)
jest.mock('../../../Themes/Themes', () => ({ getTheme: () => ({ scroll: {} }) }))
jest.mock('../Themes/index', () => ({ Themes: {} }))
jest.mock('../SectionsTop/SidebarAnnaButton', () => () => 'anna')
jest.mock('../AllProjects/AllProjects', () => () => 'all projects')
jest.mock('../../AddNewProject/AddProject', () => () => 'add project')
jest.mock('../ActiveProjectsList', () => () => 'projects')
jest.mock('../GuideProjects', () => () => 'guides')
jest.mock('../SharedProjectsList', () => () => 'shared')
jest.mock('../FooterArea', () => () => 'footer')
jest.mock('../ArchivedProjects', () => () => 'archived')
jest.mock('../TemplateProjects', () => () => 'templates')
jest.mock('../SettingsItem', () => () => 'settings')
jest.mock('../AdminItem', () => () => 'admin')

import LoggedUserSidebarBody from './LoggedUserSidebarBody'

const items = mode => {
    mockState = {
        loggedUser: { uid: 'u1', sidebarNavigationMode: mode, realTemplateProjectIds: [], themeName: 'modern' },
        administratorUser: { uid: 'admin' },
    }
    let tree
    act(() => {
        tree = renderer.create(<LoggedUserSidebarBody navigation={{}} expanded scrollView={{ current: null }} />)
    })
    return [].concat(tree.toJSON())
}

// AT-3121: the "Sections on top" sidebar has the general settings as the last row under All projects
// (AllProjectsSettings), so it leaves out the Settings item further down. AT-3356: it starts with the
// assistant's button, the way from the app into assistant mode.
describe('the logged-in sidebar', () => {
    it('starts with the assistant button, then All projects, and leaves out the lower Settings item', () => {
        const shown = items('sectionsTop')
        expect(shown.slice(0, 2)).toEqual(['anna', 'all projects'])
        expect(shown).not.toContain('settings')
    })

    it('keeps the Settings item in the simple sidebar of shared links', () => {
        const shown = items('sharedLinkSimple')
        expect(shown).toContain('settings')
        expect(shown).not.toContain('anna')
    })

    // AT-3281: "Sections on top" is the only navigation; a retired pick still stored changes nothing.
    it.each(['simple', 'advanced', undefined])('gives an account with a stored %p mode Sections on top', mode => {
        const shown = items(mode)
        expect(shown.slice(0, 2)).toEqual(['anna', 'all projects'])
        expect(shown).not.toContain('settings')
    })
})
