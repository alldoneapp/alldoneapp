/**
 * @jest-environment jsdom
 *
 * AT-2390 — the search popup's project scope.
 *
 * Three things are pinned here, and the first is the reported bug:
 *
 * 1. The Archived tab was ALWAYS EMPTY. `updateInactiveProjectsData`
 *    (redux/store.js) masks `loggedUser.archivedProjectIds` to `[]` whenever
 *    `areArchivedActive` is false — the default — and the popup bucketed its
 *    project list with `getArchivedProjects2`, which reads that masked set. So
 *    archived projects never entered the popup's `projects` list at all, and the
 *    picker's Archived tab (which filters that same list by the UNMASKED
 *    `realArchivedProjectIds`) had nothing to show. The store here is set up
 *    exactly like a real default account: real archived ids present, masked ones
 *    empty, archived mode off.
 *
 * 2. The scope offers exactly two groups, Active and Archived.
 *
 * 3. "All archived" is offered alongside the individual archived projects, and
 *    picking it searches every archived project.
 *
 * The all-projects scope covers active AND archived projects (AT-2524). The
 * "Without archived" chip starts off and narrows it to active ones (AT-3371).
 */
import React from 'react'
import { Animated, TouchableOpacity } from 'react-native'
import renderer, { act } from 'react-test-renderer'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { overrideStore, showGlobalSearchPopup } from '../../redux/actions'
import GlobalSearchModal from './GlobalSearchModal'
import SearchForm from './Form/SearchForm'
import Button from '../UIControls/Button'
import ResultLists from './ResultLists/ResultLists'
import { ARCHIVED_CHIP_LABEL, ScopeChip, ToggleChip } from './Filter/SearchFilterChips'
import SelectProjectModalInSearch from '../UIComponents/FloatModals/SelectProjectModal/SelectProjectModalInSearch'
import ProjectListModal from '../UIComponents/FloatModals/ProjectListModal/ProjectListModal'
import {
    ALL_ARCHIVED_PROJECTS_OPTION,
    ALL_PROJECTS_OPTION,
} from '../UIComponents/FloatModals/SelectProjectModal/projectPickerConstants'
import { translate } from '../../i18n/TranslationService'
import { getAllUserProjects } from '../../utils/backends/firestore'
import { warmTypesenseSearchCredentials } from '../../utils/typesenseSearch'
import { GLOBAL_SEARCH_ARTIFACTS_TAB, GLOBAL_SEARCH_WIKI_TAB } from './searchIndexes'

const searchCalls = []
const mockMultiSearchTypesense = jest.fn(async searches => {
    searches.forEach(({ collection, query, filterBy }) => {
        searchCalls.push({ indexName: collection, text: query, filters: filterBy })
    })
    return searches.map(() => ({ hits: [] }))
})

// Artifacts are searched in their own request (GlobalSearchModal: `separateRequest`). This suite
// is about the scope of the main request, so artifact-only and wiki-only requests (also separate)
// are recorded apart and do not count as a second search.
const artifactSearchCalls = []
const mockArtifactSearch = jest.fn(async searches => {
    searches.forEach(({ collection, query, filterBy }) =>
        artifactSearchCalls.push({ collection, text: query, filters: filterBy })
    )
    return searches.map(() => ({ hits: [] }))
})

jest.mock('../../utils/typesenseSearch', () => ({
    warmTypesenseSearchCredentials: jest.fn(async () => true),
    multiSearchTypesense: (...args) =>
        args[0].every(search => search.collection === 'dev_artifacts' || search.collection === 'dev_wiki')
            ? mockArtifactSearch(...args)
            : mockMultiSearchTypesense(...args),
}))

const ACTIVE_PROJECT = { id: 'project-active', name: 'Alldone Product', color: 'sky', sortIndexByUser: {} }
const OTHER_ACTIVE_PROJECT = { id: 'project-active-2', name: 'Juno', color: 'pink', sortIndexByUser: {} }
const ARCHIVED_PROJECT = { id: 'project-archived', name: 'Old Venture', color: 'grey', sortIndexByUser: {} }
const OTHER_ARCHIVED_PROJECT = { id: 'project-archived-2', name: 'Older Venture', color: 'grey', sortIndexByUser: {} }
const GUIDE_PROJECT = { id: 'project-guide', name: 'Getting started', color: 'sky', sortIndexByUser: {} }

const ALL_PROJECTS = [ACTIVE_PROJECT, OTHER_ACTIVE_PROJECT, ARCHIVED_PROJECT, OTHER_ARCHIVED_PROJECT, GUIDE_PROJECT]

jest.mock('../../utils/backends/firestore', () => {
    const actual = jest.requireActual('../../utils/backends/firestore')
    return {
        ...actual,
        getAllUserProjects: jest.fn(async () => [
            { id: 'project-active', name: 'Alldone Product', color: 'sky', sortIndexByUser: {} },
            { id: 'project-active-2', name: 'Juno', color: 'pink', sortIndexByUser: {} },
            { id: 'project-archived', name: 'Old Venture', color: 'grey', sortIndexByUser: {} },
            { id: 'project-archived-2', name: 'Older Venture', color: 'grey', sortIndexByUser: {} },
            { id: 'project-guide', name: 'Getting started', color: 'sky', sortIndexByUser: {} },
        ]),
        watchUserProjects: jest.fn(),
        unwatch: jest.fn(),
        runHttpsCallableFunction: jest.fn(async () => ({})),
        spentGold: jest.fn(async () => ({ success: false })),
    }
})

// A real default account: `areArchivedActive` is false, so the store has already
// emptied the masked `archivedProjectIds` and removed those ids from
// `projectIds`. Only the `real*` sets still know the truth. This IS the bug's
// precondition — with archived mode ON the tab happened to work.
const loggedUser = {
    uid: 'user-1',
    displayName: 'Karsten',
    photoURL: '',
    premium: { status: 'free' },
    realProjectIds: ['project-active', 'project-active-2', 'project-archived', 'project-archived-2', 'project-guide'],
    realArchivedProjectIds: ['project-archived', 'project-archived-2'],
    realGuideProjectIds: ['project-guide'],
    realTemplateProjectIds: [],
    projectIds: ['project-active', 'project-active-2', 'project-guide'],
    archivedProjectIds: [],
    guideProjectIds: ['project-guide'],
    templateProjectIds: [],
    quotaWarnings: {},
    workstreams: {},
    gold: 0,
    themeName: 'default',
    isAnonymous: false,
    sidebarExpanded: true,
}

describe('GlobalSearchModal — project scope groups (AT-2390)', () => {
    let component

    const mount = async (storeOverrides = {}) => {
        store.dispatch(
            overrideStore({
                ...store.getState(),
                loggedUser,
                loggedUserProjects: ALL_PROJECTS,
                areArchivedActive: false,
                searchText: '',
                smallScreenNavigation: false,
                ...storeOverrides,
            })
        )
        store.dispatch(showGlobalSearchPopup(false))
        await act(async () => {
            component = renderer.create(
                <Provider store={store}>
                    <GlobalSearchModal />
                </Provider>,
                {
                    createNodeMock: () => ({
                        focus: jest.fn(),
                        blur: jest.fn(),
                        isFocused: () => true,
                        measure: jest.fn(),
                    }),
                }
            )
        })
        await act(async () => {})
    }

    const openScopePicker = async () => {
        await act(async () => component.root.findByType(ScopeChip).props.onPress())
        return component.root.findByType(ProjectListModal)
    }

    const search = async term => {
        await act(async () => component.root.findByType(SearchForm).props.setLocalText(term))
        await act(async () => component.root.findByType(SearchForm).props.onPressButton())
    }

    // Mirrors ProjectListModal's own `commit()`: hand the chosen option up, then
    // close. Going through the picker's props rather than a state setter is what
    // makes this cover the sentinel wiring; the row-press path that produces the
    // sentinel is pinned separately in ProjectListModalLeadingOption.test.js.
    const chooseScope = async optionId => {
        const picker = await openScopePicker()
        await act(async () => {
            await picker.props.onSelectProject({ id: optionId })
            picker.props.closeModal()
        })
    }

    const archivedChip = () =>
        component.root.findAllByType(ToggleChip).find(chip => chip.props.testID === 'search-filter-archived')

    // Presses the chip the way the user does rather than reaching for a state
    // setter, so the assertions cover the wiring and not just the reducer.
    const setWithoutArchived = async value => {
        if (archivedChip().props.selected === value) return
        await act(async () => archivedChip().props.onPress())
    }

    const toggle = async testID => {
        const chip = component.root.findAllByType(ToggleChip).find(toggleChip => toggleChip.props.testID === testID)
        await act(async () => chip.props.onPress())
    }

    const searchedProjectIds = () => {
        const filters = searchCalls[0]?.filters || ''
        const match = filters.match(/projectId:=\[(.*?)\]/)
        return match
            ? match[1]
                  .split(',')
                  .map(value => value.replace(/`/g, ''))
                  .sort()
            : []
    }

    beforeEach(() => {
        // The shared RN mock predates Spinner's cleanup and omits stop().
        jest.spyOn(Animated, 'loop').mockImplementation(() => ({ start: jest.fn(), stop: jest.fn() }))
        searchCalls.length = 0
        artifactSearchCalls.length = 0
        mockMultiSearchTypesense.mockClear()
        mockArtifactSearch.mockClear()
        warmTypesenseSearchCredentials.mockClear()
        getAllUserProjects.mockResolvedValue(ALL_PROJECTS)
    })

    afterEach(() => {
        jest.restoreAllMocks()
        act(() => component.unmount())
    })

    const deferProjectRefresh = () => {
        let resolve
        let reject
        getAllUserProjects.mockReturnValueOnce(
            new Promise((res, rej) => {
                resolve = res
                reject = rej
            })
        )
        return {
            resolve: projects => act(async () => resolve(projects)),
            reject: error => act(async () => reject(error)),
        }
    }

    const searchButton = () => component.root.findByType(SearchForm).findByType(Button)

    it.each([false, true])(
        'accepts a search immediately while project refresh is pending (mobile: %s)',
        async mobile => {
            const refresh = deferProjectRefresh()
            await mount({ loggedUserProjects: [ACTIVE_PROJECT], searchText: 'roadmap', smallScreenNavigation: mobile })

            expect(searchButton().props.disabled).toBe(false)
            await act(async () => searchButton().props.onPress())
            expect(mockMultiSearchTypesense).toHaveBeenCalledTimes(1)
            expect(searchedProjectIds()).toEqual([ACTIVE_PROJECT.id])

            searchCalls.length = 0
            await refresh.resolve(ALL_PROJECTS)
            expect(mockMultiSearchTypesense).toHaveBeenCalledTimes(2)
            expect(searchedProjectIds()).toEqual([
                'project-active',
                'project-active-2',
                'project-archived',
                'project-archived-2',
            ])
        }
    )

    it('finishes the submitted query after refresh without searching a later unsubmitted draft', async () => {
        const refresh = deferProjectRefresh()
        await mount({ loggedUserProjects: [ACTIVE_PROJECT] })
        await search('roadmap')
        await act(async () => component.root.findByType(SearchForm).props.setLocalText('unfinished draft'))

        searchCalls.length = 0
        await refresh.resolve(ALL_PROJECTS)

        expect(searchCalls).toHaveLength(5)
        expect(searchCalls.every(call => call.text === 'roadmap')).toBe(true)
        expect(component.root.findByType(SearchForm).props.localText).toBe('unfinished draft')
    })

    it('queues the latest click or Enter on a cold open without issuing an unscoped search', async () => {
        const refresh = deferProjectRefresh()
        await mount({ loggedUserProjects: [], searchText: 'first query' })
        expect(searchButton().props.disabled).toBe(false)
        await act(async () => searchButton().props.onPress())
        await act(async () => component.root.findByType(SearchForm).props.setLocalText('latest query'))
        await act(async () => component.root.findByType(SearchForm).props.onSubmitEditing())

        expect(mockMultiSearchTypesense).not.toHaveBeenCalled()
        expect(Object.values(component.root.findByType(ResultLists).props.processing).every(Boolean)).toBe(true)

        await refresh.resolve(ALL_PROJECTS)
        expect(mockMultiSearchTypesense).toHaveBeenCalledTimes(1)
        expect(searchCalls.every(call => call.text === 'latest query')).toBe(true)
        expect(Object.values(component.root.findByType(ResultLists).props.processing).every(value => !value)).toBe(true)
    })

    it('finishes a queued search with no results when the loaded scope is genuinely empty', async () => {
        const refresh = deferProjectRefresh()
        await mount({ loggedUserProjects: [], searchText: 'roadmap' })
        await act(async () => searchButton().props.onPress())
        await refresh.resolve([])

        expect(mockMultiSearchTypesense).not.toHaveBeenCalled()
        expect(Object.values(component.root.findByType(ResultLists).props.processing).every(value => !value)).toBe(true)
    })

    it('does not search merely because the project refresh completes with text in the input', async () => {
        const refresh = deferProjectRefresh()
        await mount({ loggedUserProjects: [ACTIVE_PROJECT], searchText: 'unsubmitted query' })
        await refresh.resolve(ALL_PROJECTS)

        expect(mockMultiSearchTypesense).not.toHaveBeenCalled()
    })

    it('keeps early search usable when the background project refresh fails', async () => {
        const refresh = deferProjectRefresh()
        jest.spyOn(console, 'error').mockImplementation(() => {})
        await mount({ loggedUserProjects: [ACTIVE_PROJECT], searchText: 'roadmap' })
        await act(async () => searchButton().props.onPress())
        expect(mockMultiSearchTypesense).toHaveBeenCalledTimes(1)

        await refresh.reject(new Error('Temporary connection failure'))
        expect(searchedProjectIds()).toEqual([ACTIVE_PROJECT.id])
        expect(searchButton().props.disabled).toBe(false)
    })

    it('does not run a queued search after the popup closes', async () => {
        const refresh = deferProjectRefresh()
        await mount({ loggedUserProjects: [], searchText: 'roadmap' })
        await act(async () => searchButton().props.onPress())
        act(() => component.unmount())
        await refresh.resolve(ALL_PROJECTS)

        expect(mockMultiSearchTypesense).not.toHaveBeenCalled()
    })

    it('ignores an older search error once the refreshed scope has started a new request', async () => {
        const refresh = deferProjectRefresh()
        let rejectEarlySearch
        let resolveRefreshedSearch
        mockMultiSearchTypesense.mockImplementationOnce(
            () =>
                new Promise((resolve, reject) => {
                    rejectEarlySearch = reject
                })
        )
        mockMultiSearchTypesense.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    resolveRefreshedSearch = resolve
                })
        )
        await mount({ loggedUserProjects: [ACTIVE_PROJECT], searchText: 'roadmap' })
        await act(async () => searchButton().props.onPress())
        await refresh.resolve(ALL_PROJECTS)
        await act(async () => rejectEarlySearch(new Error('Superseded request failed')))

        // The artifacts and wiki tabs have their own requests, which have already answered; every
        // tab the pending main request owns must still be waiting for it.
        const {
            [GLOBAL_SEARCH_ARTIFACTS_TAB]: artifactsProcessing,
            [GLOBAL_SEARCH_WIKI_TAB]: wikiProcessing,
            ...mainProcessing
        } = component.root.findByType(ResultLists).props.processing
        expect(artifactsProcessing).toBe(false)
        expect(wikiProcessing).toBe(false)
        expect(Object.values(mainProcessing).every(Boolean)).toBe(true)
        expect(JSON.stringify(component.toJSON())).not.toContain('Search is temporarily unavailable')

        await act(async () => resolveRefreshedSearch(Array.from({ length: 5 }, () => ({ hits: [] }))))
        expect(Object.values(component.root.findByType(ResultLists).props.processing).every(value => !value)).toBe(true)
    })

    it('shows only the Active and Archived groups', async () => {
        await mount()
        const picker = await openScopePicker()

        expect(picker.props.tabs.map(tab => tab.name)).toEqual(['Active', 'Archived'])
    })

    it('warms the scoped Typesense credential as soon as the modal opens', async () => {
        await mount()

        expect(warmTypesenseSearchCredentials).toHaveBeenCalledTimes(1)
    })

    it('shows a search-unavailable notice instead of presenting a rejected request as no matches', async () => {
        const consoleLog = jest.spyOn(console, 'log').mockImplementation(() => {})
        mockMultiSearchTypesense.mockRejectedValueOnce(
            Object.assign(new Error('Typesense multi_search failed with status 400'), {
                code: 'search_unavailable',
            })
        )
        await mount()

        await search('roadmap')

        expect(JSON.stringify(component.toJSON())).toContain('Search is temporarily unavailable. Please try again.')
        consoleLog.mockRestore()
    })

    it('falls back to loaded projects without an unhandled rejection when the scope refresh is denied', async () => {
        const permissionError = Object.assign(new Error('Missing or insufficient permissions.'), {
            code: 'permission-denied',
        })
        const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
        getAllUserProjects.mockRejectedValueOnce(permissionError)

        await mount({ loggedUserProjects: [ACTIVE_PROJECT, OTHER_ACTIVE_PROJECT] })
        const picker = await openScopePicker()

        expect(picker.props.tabs.map(tab => tab.name)).toEqual(['Active', 'Archived'])
        expect(picker.props.tabs[0].projects.map(project => project.id).sort()).toEqual([
            'project-active',
            'project-active-2',
        ])
        expect(picker.props.tabs[1].projects).toEqual([])
        expect(consoleError).toHaveBeenCalledWith(
            '[GlobalSearch] Could not refresh the project scope, using loaded projects',
            permissionError
        )
    })

    it('lists the archived projects in the Archived group, with archived mode OFF', async () => {
        // The reported bug, end to end through the real picker.
        await mount()
        const picker = await openScopePicker()

        const archivedTab = picker.props.tabs.find(tab => tab.name === 'Archived')
        expect(archivedTab.projects.map(project => project.id).sort()).toEqual([
            'project-archived',
            'project-archived-2',
        ])
    })

    it('keeps archived projects out of the Active group', async () => {
        await mount()
        const picker = await openScopePicker()

        const activeTab = picker.props.tabs.find(tab => tab.name === 'Active')
        expect(activeTab.projects.map(project => project.id).sort()).toEqual(['project-active', 'project-active-2'])
    })

    it('offers "All archived" alongside the individual archived projects', async () => {
        await mount()
        const picker = await openScopePicker()

        const archivedTab = picker.props.tabs.find(tab => tab.name === 'Archived')
        expect(archivedTab.leadingOptionId).toBe(ALL_ARCHIVED_PROJECTS_OPTION)
        // Alongside, not instead of.
        expect(archivedTab.projects).toHaveLength(2)
    })

    it('hides the Archived group entirely for a user with no archived projects', async () => {
        await mount({
            loggedUser: { ...loggedUser, realArchivedProjectIds: [] },
        })
        const picker = await openScopePicker()

        expect(picker.props.tabs.map(tab => tab.name)).toEqual(['Active'])
    })

    it('searches every archived project when "All archived" is picked', async () => {
        await mount()
        await chooseScope(ALL_ARCHIVED_PROJECTS_OPTION)
        await search('venture')

        expect(searchCalls).toHaveLength(5)
        expect(searchedProjectIds()).toEqual(['project-archived', 'project-archived-2'])
        // Artifacts and wiki pages are searched in their own requests, over exactly the same scope.
        const separate = artifactSearchCalls.slice(-2)
        expect(separate.map(call => call.collection).sort()).toEqual(['dev_artifacts', 'dev_wiki'])
        separate.forEach(call => expect(call.filters).toBe(searchCalls[0].filters))
    })

    it('searches active AND archived projects by default (AT-2524)', async () => {
        // AT-2390 pinned the opposite here ("still searches only the active
        // projects by default"). AT-2524 reversed that on purpose, and AT-3371
        // kept it: only the chip was turned around. Guide projects are still
        // excluded — that half of the AT-2390 rule stands.
        await mount()
        await search('venture')

        expect(searchedProjectIds()).toEqual([
            'project-active',
            'project-active-2',
            'project-archived',
            'project-archived-2',
        ])
        expect(searchedProjectIds()).not.toContain(GUIDE_PROJECT.id)
    })

    it('searches only the active projects once "Without archived" is turned on', async () => {
        await mount()
        await setWithoutArchived(true)
        await search('venture')

        expect(searchedProjectIds()).toEqual(['project-active', 'project-active-2'])
    })

    it('searches one project when a specific one is picked', async () => {
        await mount()
        await chooseScope(ARCHIVED_PROJECT.id)
        await search('venture')

        expect(searchedProjectIds()).toEqual(['project-archived'])
    })

    it('labels the scope chip for each group scope', async () => {
        await mount()
        expect(component.root.findByType(ScopeChip).props.selectedProject.id).toBe(ALL_PROJECTS_OPTION)

        await chooseScope(ALL_ARCHIVED_PROJECTS_OPTION)

        expect(component.root.findByType(ScopeChip).props.selectedProject.id).toBe(ALL_ARCHIVED_PROJECTS_OPTION)
        // The label has to reach rendered output — the chip is the only place the
        // chosen scope is visible once the picker closes.
        expect(JSON.stringify(component.toJSON())).toContain(translate('All archived'))
    })

    it('opens the picker on the Archived tab when an archived scope is active', async () => {
        await mount()
        await chooseScope(ALL_ARCHIVED_PROJECTS_OPTION)

        const picker = await openScopePicker()
        expect(picker.props.tabs[picker.props.initialTabIndex].name).toBe('Archived')
    })

    it('never offers guide or template projects as a scope', async () => {
        await mount()
        const picker = await openScopePicker()

        const offeredIds = picker.props.tabs.flatMap(tab => tab.projects.map(project => project.id))
        expect(offeredIds).not.toContain(GUIDE_PROJECT.id)
        expect(component.root.findByType(SelectProjectModalInSearch).props.showGuideTab).toBe(false)
        expect(component.root.findByType(SelectProjectModalInSearch).props.showTemplateTab).toBe(false)
    })

    it('re-runs an existing search immediately when the scope changes', async () => {
        // The archived TOGGLE used to be the only scope control that re-ran the
        // query; changing the picked project left stale results on screen until
        // the user pressed Search again. With the toggle gone the picker is the
        // only way to reach archived results, so it has to re-run.
        await mount()
        await search('venture')
        // The default group scope is active + archived since AT-2524; picking
        // "All archived" narrows it to archived ONLY.
        expect(searchedProjectIds()).toEqual([
            'project-active',
            'project-active-2',
            'project-archived',
            'project-archived-2',
        ])

        searchCalls.length = 0
        await chooseScope(ALL_ARCHIVED_PROJECTS_OPTION)

        expect(searchCalls).toHaveLength(5)
        expect(searchedProjectIds()).toEqual(['project-archived', 'project-archived-2'])
    })

    it('does not fire a search when the scope changes with an empty term', async () => {
        await mount()
        await chooseScope(ALL_ARCHIVED_PROJECTS_OPTION)

        expect(searchCalls).toHaveLength(0)
    })

    it('offers "Without archived" beside the scope chip, off by default (AT-3371)', async () => {
        await mount()

        expect(archivedChip()).toBeTruthy()
        expect(archivedChip().props.label).toBe('Without archived')
        expect(archivedChip().props.selected).toBe(false)
        expect(archivedChip().findByType(TouchableOpacity).props['aria-checked']).toBe(false)
    })

    it('shows the archived chip in the popup itself, on desktop and on mobile', async () => {
        // "Directly" is the requirement, and it is the same discoverability
        // regression AT-2258 was reported for: the control must be readable
        // without opening the scope picker first. Finding the component by type
        // would still pass if the label were width-gated out of the tree, so
        // this asserts the translated LABEL reaches rendered output — and does
        // it in the mobile branch too, which is where the AT-2258 reports came
        // from (the popup takes a different width/sheet branch there).
        await mount()
        expect(component.root.findAllByType(SelectProjectModalInSearch)).toHaveLength(0)
        expect(JSON.stringify(component.toJSON())).toContain(translate(ARCHIVED_CHIP_LABEL))
        await act(async () => component.unmount())

        await mount({ smallScreenNavigation: true })
        expect(component.root.findAllByType(SelectProjectModalInSearch)).toHaveLength(0)
        expect(JSON.stringify(component.toJSON())).toContain(translate(ARCHIVED_CHIP_LABEL))
    })

    it('hides the archived chip while a specific project is the scope', async () => {
        // A picked project is searched whether it is archived or not, so the
        // chip could not mean anything there. Hidden, not merely inert.
        await mount()
        await chooseScope(ARCHIVED_PROJECT.id)

        expect(archivedChip()).toBeUndefined()
    })

    it('hides "Without archived" for the all-archived scope, which it would contradict', async () => {
        // An active "Without archived" beside results that are all archived
        // would be a false label. The choice itself is kept: it applies again,
        // visibly, as soon as the user returns to all projects.
        await mount()
        await setWithoutArchived(true)
        await chooseScope(ALL_ARCHIVED_PROJECTS_OPTION)
        expect(archivedChip()).toBeUndefined()

        await search('venture')
        expect(searchedProjectIds()).toEqual(['project-archived', 'project-archived-2'])

        searchCalls.length = 0
        await chooseScope(ALL_PROJECTS_OPTION)
        expect(archivedChip().props.selected).toBe(true)
        expect(searchedProjectIds()).toEqual(['project-active', 'project-active-2'])
    })

    it('searches a picked archived project even while "Without archived" is on', async () => {
        await mount()
        await setWithoutArchived(true)
        await chooseScope(ARCHIVED_PROJECT.id)
        await search('venture')

        expect(searchedProjectIds()).toEqual(['project-archived'])
    })

    it('hides the archived chip for a user with no archived projects', async () => {
        // Same `realArchivedProjectIds` gate the picker's Archived tab uses, so
        // the two cannot disagree about whether archived exists for this user.
        await mount({ loggedUser: { ...loggedUser, realArchivedProjectIds: [] } })

        expect(archivedChip()).toBeUndefined()
    })

    it('re-runs an existing search immediately when the archived chip is toggled, in both directions', async () => {
        await mount()
        await search('venture')
        expect(searchedProjectIds()).toHaveLength(4)

        searchCalls.length = 0
        artifactSearchCalls.length = 0
        await setWithoutArchived(true)

        expect(archivedChip().findByType(TouchableOpacity).props['aria-checked']).toBe(true)
        expect(searchCalls).toHaveLength(5)
        expect(searchedProjectIds()).toEqual(['project-active', 'project-active-2'])
        // Artifacts and wiki pages have their own requests and must narrow too.
        expect(artifactSearchCalls).toHaveLength(2)
        artifactSearchCalls.forEach(call => expect(call.filters).not.toContain('project-archived'))

        searchCalls.length = 0
        await setWithoutArchived(false)

        expect(archivedChip().findByType(TouchableOpacity).props['aria-checked']).toBe(false)
        expect(searchCalls).toHaveLength(5)
        expect(searchedProjectIds()).toEqual([
            'project-active',
            'project-active-2',
            'project-archived',
            'project-archived-2',
        ])
    })

    it('combines with the created-by-me and open-tasks filters without changing them', async () => {
        await mount()
        await search('venture')
        await toggle('search-filter-created-by-me')
        searchCalls.length = 0
        await toggle('search-filter-open-tasks')
        const included = searchCalls.map(call => call.filters)

        searchCalls.length = 0
        await setWithoutArchived(true)
        const excluded = searchCalls.map(call => call.filters)

        // Only the project list differs; every other condition is identical.
        const withoutProjects = filters => filters.replace(/projectId:=\[.*?\]/, 'projectId')
        expect(searchedProjectIds()).toEqual(['project-active', 'project-active-2'])
        expect(excluded.map(withoutProjects)).toEqual(included.map(withoutProjects))
        const tasksFilter = searchCalls.find(call => call.indexName === 'dev_tasks').filters
        expect(tasksFilter).toContain('user-1')
        expect(tasksFilter).toContain('done:=false')
    })

    it('opens back at the default after the popup was closed with the chip on', async () => {
        await mount()
        await setWithoutArchived(true)
        await act(async () => component.unmount())

        await mount()
        expect(archivedChip().props.selected).toBe(false)
    })

    it('does not fire a search when the archived chip is toggled with an empty term', async () => {
        await mount()
        await setWithoutArchived(true)

        expect(searchCalls).toHaveLength(0)
    })

    it('does not fire a search merely by opening', async () => {
        // The re-run effect must be seeded with the chip's default or every
        // open would fire a search.
        await mount()

        expect(searchCalls).toHaveLength(0)
    })

    it('leaves the created-by-me chip working', async () => {
        // Sanity check that reworking the filter row did not disturb its sibling.
        await mount()
        const chip = component.root
            .findAllByType(ToggleChip)
            .find(toggle => toggle.props.testID === 'search-filter-created-by-me')
        expect(chip.props.selected).toBe(false)
    })
})
