/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { useSelector } from 'react-redux'

import RootViewFeedsGlobalProject, {
    UPDATES_NEW_FEEDS_WAVE_INTERVAL_MS,
    UPDATES_NEW_FEEDS_WAVE_SIZE,
    UPDATES_PROJECT_GHOST_MIN_VISIBLE_MS,
} from './RootViewFeedsGlobalProject'
import useRateLimitedProjectReveal from '../../hooks/useRateLimitedProjectReveal'

const mockDispatch = jest.fn()
jest.mock('react-redux', () => ({ useDispatch: () => mockDispatch, useSelector: jest.fn() }))
jest.mock('../../hooks/useRateLimitedProjectReveal', () => jest.fn())
jest.mock('../../hooks/useNearViewportMount', () =>
    jest.fn(() => ({ placeholderRef: { current: null }, isNearViewport: true }))
)
jest.mock('./GlobalProject', () => 'GlobalProject')
jest.mock('./HeaderGlobalProject', () => 'HeaderGlobalProject')
jest.mock('./FeedsListSkeleton', () => 'FeedsListSkeleton')
jest.mock('../HashtagFilters/HashtagFiltersView', () => 'HashtagFiltersView')
jest.mock('../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: {
        getGlobalFeedProjects: (projects, user) => projects.filter(project => project.userIds?.includes(user.uid)),
    },
    ALL_PROJECTS_INDEX: { id: 'all' },
    checkIfSelectedProject: () => false,
}))
jest.mock('../SettingsView/ProjectsSettings/ProjectsSettings', () => ({
    PROJECT_TYPE_ACTIVE: 'active',
    PROJECT_TYPE_GUIDE: 'guide',
}))
jest.mock('../../URLSystem/URLSystem', () => ({ push: jest.fn() }))
jest.mock('./Utils/HelperFunctions', () => ({ getURLConstantByFollowedState: () => 'updates' }))
jest.mock('../../redux/actions', () => ({
    setNavigationRoute: route => ({ type: 'route', route }),
    setReloadGlobalFeeds: value => ({ type: 'reload', value }),
    updateFeedActiveTab: value => ({ type: 'tab', value }),
}))
jest.mock('./Utils/FeedsHelper', () => ({
    HISTORICAL_MODE: 'historical',
    LOADING_MODE: 'loading',
    NEW_FEEDS_MODE: 'new',
}))
jest.mock('./Utils/FeedsConstants', () => ({ FOLLOWED_TAB: 0, ALL_TAB: 1 }))

const PROJECTS = [
    { userIds: ['user-1'], id: 'project-1', index: 0, name: 'Alpha', lastActionDate: 2 },
    { userIds: ['user-1'], id: 'project-2', index: 1, name: 'Beta', lastActionDate: 1 },
]
const STATE = {
    followedFeedsAmount: 0,
    allFeedsAmount: 0,
    feedActiveTab: 0,
    isMiddleScreen: false,
    smallScreenNavigation: false,
    loggedUserProjects: PROJECTS,
    selectedProjectIndex: -1,
    loggedUser: { uid: 'user-1', guideProjectIds: [] },
    processedInitialURL: true,
    needReloadGlobalFeeds: false,
    loadedNewFeeds: true,
    followedFeedsData: {},
    allFeedsData: {},
}

describe('RootViewFeedsGlobalProject project admission', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        useSelector.mockImplementation(selector => selector(STATE))
        useRateLimitedProjectReveal.mockImplementation(({ projectIds }) => ({
            revealedProjectIds: projectIds,
            primaryProjectId: projectIds[0] || null,
        }))
    })

    it('tracks only the primary Updates project during initial admission and uses viewport-gated historical reveal', () => {
        let tree
        act(() => {
            tree = renderer.create(<RootViewFeedsGlobalProject />)
        })

        const projects = tree.root.findAllByType('GlobalProject')
        expect(projects.map(node => node.props.projectId)).toEqual(['project-1', 'project-2'])
        expect(projects.map(node => node.props.trackInitialLoad)).toEqual([true, false])
        expect(projects.every(node => typeof node.props.onInitialSnapshot === 'function')).toBe(true)
        expect(useRateLimitedProjectReveal).toHaveBeenCalledWith(
            expect.objectContaining({
                projectIds: ['project-1', 'project-2'],
                requireNearViewport: true,
                minIntervalMs: UPDATES_PROJECT_GHOST_MIN_VISIBLE_MS,
            })
        )
        act(() => tree.unmount())
    })

    it('claims the Updates route on mount, which the top bar bell reads (AT-2979)', () => {
        let tree
        act(() => {
            tree = renderer.create(<RootViewFeedsGlobalProject />)
        })
        expect(mockDispatch).toHaveBeenCalledWith({ type: 'route', route: 'ROOT_UPDATES' })
        act(() => tree.unmount())
    })

    it('mounts only unread projects immediately in NEW_FEEDS_MODE and keeps them mounted after counters clear', () => {
        const manyProjects = Array.from({ length: 20 }, (_, index) => ({
            userIds: ['user-1'],
            id: `project-${index + 1}`,
            index,
            name: `Project ${index + 1}`,
            lastActionDate: 100 - index,
        }))
        let state = {
            ...STATE,
            loggedUserProjects: manyProjects,
            followedFeedsAmount: 3,
            followedFeedsData: {
                'project-12': [{ id: 'f-1' }],
                'project-19': [{ id: 'f-2' }, { id: 'f-3' }],
            },
        }
        useSelector.mockImplementation(selector => selector(state))

        let tree
        act(() => {
            tree = renderer.create(<RootViewFeedsGlobalProject />)
        })

        // Only the 2 unread projects mount immediately (no crawling through 18 empty projects).
        expect(tree.root.findAllByType('GlobalProject').map(node => node.props.projectId)).toEqual([
            'project-12',
            'project-19',
        ])
        expect(useRateLimitedProjectReveal).toHaveBeenLastCalledWith(
            expect.objectContaining({ projectIds: [], requireNearViewport: false })
        )

        // Clearing project-12's unread counter (after resetAllNewFeeds) must not unmount it.
        state = {
            ...state,
            followedFeedsAmount: 2,
            followedFeedsData: {
                'project-12': [],
                'project-19': [{ id: 'f-2' }, { id: 'f-3' }],
            },
        }
        act(() => tree.update(<RootViewFeedsGlobalProject />))
        expect(tree.root.findAllByType('GlobalProject').map(node => node.props.projectId)).toEqual([
            'project-12',
            'project-19',
        ])

        // A newly arriving unread feed in another project mounts it right away.
        state = {
            ...state,
            followedFeedsAmount: 3,
            followedFeedsData: {
                ...state.followedFeedsData,
                'project-3': [{ id: 'f-4' }],
            },
        }
        act(() => tree.update(<RootViewFeedsGlobalProject />))
        expect(tree.root.findAllByType('GlobalProject').map(node => node.props.projectId)).toEqual([
            'project-3',
            'project-12',
            'project-19',
        ])

        act(() => tree.unmount())
    })

    it('admits large unread bursts in quick waves instead of one giant synchronous mount', () => {
        jest.useFakeTimers()
        try {
            const totalUnread = UPDATES_NEW_FEEDS_WAVE_SIZE + 3
            const manyProjects = Array.from({ length: totalUnread }, (_, index) => ({
                userIds: ['user-1'],
                id: `project-${index + 1}`,
                index,
                name: `Project ${index + 1}`,
                lastActionDate: 100 - index,
            }))
            const followedFeedsData = Object.fromEntries(manyProjects.map(p => [p.id, [{ id: `f-${p.id}` }]]))
            const state = {
                ...STATE,
                loggedUserProjects: manyProjects,
                followedFeedsAmount: totalUnread,
                followedFeedsData,
            }
            useSelector.mockImplementation(selector => selector(state))

            let tree
            act(() => {
                tree = renderer.create(<RootViewFeedsGlobalProject />)
            })
            expect(tree.root.findAllByType('GlobalProject')).toHaveLength(UPDATES_NEW_FEEDS_WAVE_SIZE)

            act(() => {
                jest.advanceTimersByTime(UPDATES_NEW_FEEDS_WAVE_INTERVAL_MS)
            })
            expect(tree.root.findAllByType('GlobalProject')).toHaveLength(totalUnread)

            act(() => tree.unmount())
        } finally {
            jest.useRealTimers()
        }
    })
})

it('excludes projects without membership from the global feed and removes a revoked project', () => {
    let state = {
        ...STATE,
        loggedUserProjects: [...PROJECTS, { id: 'forbidden', userIds: ['someone-else'], lastActionDate: 10 }],
    }
    useSelector.mockImplementation(selector => selector(state))
    useRateLimitedProjectReveal.mockImplementation(({ projectIds }) => ({
        revealedProjectIds: projectIds,
        primaryProjectId: projectIds[0] || null,
    }))
    let tree
    act(() => {
        tree = renderer.create(<RootViewFeedsGlobalProject />)
    })
    expect(tree.root.findAllByType('GlobalProject').map(node => node.props.projectId)).toEqual([
        'project-1',
        'project-2',
    ])
    state = { ...state, loggedUserProjects: [PROJECTS[0], { ...PROJECTS[1], userIds: ['someone-else'] }] }
    act(() => tree.update(<RootViewFeedsGlobalProject />))
    expect(tree.root.findAllByType('GlobalProject').map(node => node.props.projectId)).toEqual(['project-1'])
    act(() => tree.unmount())
})
