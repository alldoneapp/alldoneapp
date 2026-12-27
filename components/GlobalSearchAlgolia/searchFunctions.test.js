/**
 * @jest-environment jsdom
 */

// AT-3368: where a result opens. The router, the store and the inactive-project page load are doubles.
const mockState = { showGlobalSearchPopup: true }
const mockDispatch = jest.fn()
jest.mock('../../redux/store', () => ({
    __esModule: true,
    default: { getState: () => mockState, dispatch: (...args) => mockDispatch(...args) },
}))
jest.mock('../../redux/actions', () => ({
    hideFloatPopup: () => 'hideFloat',
    hideGlobalSearchPopup: () => 'hideSearch',
    setGlobalSearchResults: () => 'clearResults',
}))
jest.mock('../../URLSystem/URLTrigger', () => ({ __esModule: true, default: { directProcessUrl: jest.fn() } }))
jest.mock('../../utils/NavigationService', () => ({ __esModule: true, default: {} }))
jest.mock('../../utils/LinkingHelper', () => ({
    getDvNoteTabLink: (projectId, id, type) => `/projects/${projectId}/${type}/${id}/note`,
}))
jest.mock('../../utils/TabNavigationConstants', () => ({}))
jest.mock('../Feeds/CommentsTextInput/textInputHelper', () => ({}))
jest.mock('../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: { navigateToInactiveProject: jest.fn() },
}))

import { goToInactiveProjectResult, goToObjectDetailView, goToObjectNoteView } from './searchFunctions'
import { registerAnnaSearchResults } from '../Anna/annaSearchResultBridge'
import URLTrigger from '../../URLSystem/URLTrigger'
import ProjectHelper from '../SettingsView/ProjectsSettings/ProjectHelper'

const CLOSE_SEARCH = ['hideFloat', 'clearResults', 'hideSearch']

describe('opening a search result', () => {
    let unregister = () => {}
    const open = jest.fn()
    const assistantMode = () => {
        unregister = registerAnnaSearchResults({ open, reloadUrl: path => `${path}?assistant=1` })
    }

    beforeEach(() => {
        jest.clearAllMocks()
        mockState.showGlobalSearchPopup = true
    })
    afterEach(() => unregister())

    it('goes through the router in the app, as before', () => {
        goToObjectDetailView('p1', 't1', 'tasks', 'task')
        goToObjectNoteView('p1', { type: 'topics', id: 'c1' })
        goToInactiveProjectResult('archived', '/projects/p2/tasks/t2/properties')

        expect(URLTrigger.directProcessUrl.mock.calls.map(call => call[1])).toEqual([
            '/projects/p1/tasks/t1/properties',
            '/projects/p1/chats/c1/note',
        ])
        expect(mockDispatch.mock.calls).toEqual([[CLOSE_SEARCH], [CLOSE_SEARCH]])
        expect(ProjectHelper.navigateToInactiveProject).toHaveBeenCalledWith(
            'archived',
            '/projects/p2/tasks/t2/properties'
        )
    })

    it('hands the result to the assistant in assistant mode and closes the dialog', () => {
        assistantMode()
        goToObjectDetailView('p1', 'pricing', 'wiki', 'wiki')
        goToObjectNoteView('p1', { type: 'tasks', id: 't1' })
        goToInactiveProjectResult('archived', '/projects/p2/tasks/t2/properties')

        expect(open.mock.calls).toEqual([['/projects/p1/wiki/pricing'], ['/projects/p1/tasks/t1/note']])
        expect(mockDispatch.mock.calls).toEqual([[CLOSE_SEARCH], [CLOSE_SEARCH]])
        expect(URLTrigger.directProcessUrl).not.toHaveBeenCalled()
        expect(ProjectHelper.navigateToInactiveProject).toHaveBeenCalledWith(
            'archived',
            '/projects/p2/tasks/t2/properties?assistant=1'
        )
    })

    it('leaves other callers (a note’s revision history) with the router in assistant mode too', () => {
        assistantMode()
        mockState.showGlobalSearchPopup = false
        goToObjectDetailView('p1', 'n1', 'notes', 'note')
        expect(open).not.toHaveBeenCalled()
        expect(URLTrigger.directProcessUrl.mock.calls[0][1]).toBe('/projects/p1/notes/n1/editor')
    })
})
