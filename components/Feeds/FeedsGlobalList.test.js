/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { useSelector } from 'react-redux'

import FeedsGlobalList, { MAX_INITIAL_LOAD_RETRIES } from './FeedsGlobalList'
import { getInitialData, processInitialFeeds } from './Utils/FeedsHelper'
import { ALL_TAB, FOLLOWED_TAB } from './Utils/FeedsConstants'

jest.mock('react-redux', () => ({ useDispatch: () => jest.fn(), useSelector: jest.fn() }))

const HISTORICAL_MODE = 'historical'

jest.mock('./Utils/FeedsHelper', () => {
    const HISTORICAL = 'historical'
    return {
        LOADING_MODE: 'loading',
        HISTORICAL_MODE: HISTORICAL,
        NEW_FEEDS_MODE: 'new',
        MAX_FEEDS_AMOUNT_TO_DISPLAY: 99,
        getLimitFeedAmountToDisplay: jest.fn(() => 5),
        getInitialData: jest.fn((tab, counterNewFeedsData, followedFeeds, allFeeds) => ({
            mode: HISTORICAL,
            feedsToProcess: (tab === 0 ? followedFeeds : allFeeds).slice(0, 5),
        })),
        // Stands in for the real async grouping: records the feeds it was handed and mirrors the
        // one state update the component's own logic depends on.
        processInitialFeeds: jest.fn(
            (mode, projectId, tab, feeds, setFeedsByDate, setFeedsOrderedArray, setDisplayedFeedsOrdered) => {
                setFeedsByDate({})
                setFeedsOrderedArray([])
                setDisplayedFeedsOrdered(feeds)
                return Promise.resolve()
            }
        ),
        mergeFeedsInFeedsByDate: jest.fn(),
        mergeLocalFeedInFeedsByDate: jest.fn(),
        removedCommentFeedFromFeedsByDate: jest.fn(),
        removeFeedFromFeedsByDate: jest.fn(),
        removeFeedObjectFromFeedsByDate: jest.fn(),
        updateFeedsState: jest.fn(),
    }
})

jest.mock('./Utils/HelperFunctions', () => ({ UNFOLLOWED_TYPES: [] }))
jest.mock('./FeedsList', () => () => null)
jest.mock('./FeedsListSkeleton', () => 'FeedsListSkeleton')

const mockShowMoreProps = []
jest.mock('./Commons/ShowMoreButton', () => props => {
    mockShowMoreProps.push(props)
    return null
})

const PROJECT_ID = 'project-1'
const makeFeeds = amount => Array.from({ length: amount }, (_, index) => ({ id: `feed-${index}` }))

const renderList = (allFeeds, extraProps = {}) => {
    useSelector.mockImplementation(selector => selector({ newLocalFeedData: null }))
    let tree
    act(() => {
        tree = renderer.create(
            <FeedsGlobalList
                projectId={PROJECT_ID}
                currentDateFormated="07082026"
                feedViewData={{ type: 'globalProject' }}
                feedActiveTab={ALL_TAB}
                updateProjectNewFeedAmount={jest.fn()}
                counterNewFeedsData={[]}
                followedFeedsData={undefined}
                allFeeds={allFeeds}
                followedFeeds={[]}
                {...extraProps}
            />
        )
    })
    return tree
}

const renderProps = (overrides = {}) => (
    <FeedsGlobalList
        projectId={PROJECT_ID}
        currentDateFormated="07082026"
        feedViewData={{ type: 'globalProject' }}
        feedActiveTab={ALL_TAB}
        updateProjectNewFeedAmount={jest.fn()}
        counterNewFeedsData={[]}
        followedFeedsData={undefined}
        allFeeds={[]}
        followedFeeds={[]}
        {...overrides}
    />
)

const pressShowMore = () => {
    const expandButton = mockShowMoreProps.filter(props => props.forExpand).pop()
    expect(expandButton).toBeDefined()
    act(() => {
        expandButton.onPress()
    })
}

describe('FeedsGlobalList "show more" with a capped listener', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockShowMoreProps.length = 0
    })

    it('asks the project for every feed when the list is expanded', () => {
        const onRequestAllFeeds = jest.fn()
        renderList(makeFeeds(5), { onRequestAllFeeds })

        pressShowMore()

        // The listener only holds the first page, so the extra feeds must be requested.
        expect(onRequestAllFeeds).toHaveBeenCalledTimes(1)
    })

    it('renders the extra feeds once the widened listener delivers them', () => {
        const onRequestAllFeeds = jest.fn()
        const tree = renderList(makeFeeds(5), { onRequestAllFeeds })

        pressShowMore()
        expect(processInitialFeeds).toHaveBeenLastCalledWith(
            HISTORICAL_MODE,
            PROJECT_ID,
            ALL_TAB,
            expect.arrayContaining([expect.objectContaining({ id: 'feed-4' })]),
            ...Array(5).fill(expect.anything()),
            undefined,
            // Widening an already-rendered list skips an unreadable object instead of failing.
            { dropUnreadable: true }
        )
        expect(processInitialFeeds.mock.calls[processInitialFeeds.mock.calls.length - 1][3]).toHaveLength(5)

        // The wider snapshot lands.
        act(() => {
            tree.update(renderProps({ allFeeds: makeFeeds(99), onRequestAllFeeds }))
        })

        // Without the top-up effect the expanded list would stay stuck on the first 5 feeds.
        expect(processInitialFeeds.mock.calls[processInitialFeeds.mock.calls.length - 1][3]).toHaveLength(99)
    })

    it('does not re-process anything before the list is expanded', () => {
        const tree = renderList(makeFeeds(5), { onRequestAllFeeds: jest.fn() })
        const callsAfterMount = processInitialFeeds.mock.calls.length

        act(() => {
            tree.update(renderProps({ allFeeds: makeFeeds(99) }))
        })

        expect(processInitialFeeds.mock.calls.length).toBe(callsAfterMount)
    })

    it('stops topping the list up after it is collapsed again', () => {
        const onRequestAllFeeds = jest.fn()
        const tree = renderList(makeFeeds(5), { onRequestAllFeeds })

        pressShowMore()
        // The widened listener delivers, so the list now holds 99 feeds and can be collapsed.
        act(() => {
            tree.update(renderProps({ allFeeds: makeFeeds(99), onRequestAllFeeds }))
        })

        const collapseButton = mockShowMoreProps.filter(props => !props.forExpand).pop()
        expect(collapseButton).toBeDefined()
        act(() => {
            collapseButton.onPress()
        })
        const callsAfterCollapse = processInitialFeeds.mock.calls.length

        act(() => {
            tree.update(renderProps({ allFeeds: makeFeeds(99), onRequestAllFeeds }))
        })

        // A snapshot arriving after "show less" must not silently re-expand the list.
        expect(processInitialFeeds.mock.calls.length).toBe(callsAfterCollapse)
    })

    it('still works when no expansion callback is supplied', () => {
        renderList(makeFeeds(5))

        expect(() => pressShowMore()).not.toThrow()
    })

    it('shows the first page from the capped listener exactly as before', () => {
        renderList(makeFeeds(5), { onRequestAllFeeds: jest.fn() })

        expect(getInitialData).toHaveBeenCalled()
        expect(processInitialFeeds.mock.calls[0][0]).toBe(HISTORICAL_MODE)
        expect(processInitialFeeds.mock.calls[0][3]).toHaveLength(5)
    })

    it('renders the active tab without waiting for the inactive subscription', () => {
        renderList(undefined, {
            feedActiveTab: FOLLOWED_TAB,
            followedFeeds: makeFeeds(2),
        })

        expect(getInitialData).toHaveBeenCalledWith(FOLLOWED_TAB, [], makeFeeds(2), undefined)
        expect(processInitialFeeds.mock.calls[0][3]).toHaveLength(2)
    })

    it('retries a failed feed-object read without losing the initial counter', async () => {
        jest.useFakeTimers()
        processInitialFeeds.mockImplementationOnce(() => Promise.reject(new Error('projection pending')))
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})

        try {
            const tree = renderList(makeFeeds(1), { counterNewFeedsData: [{ id: 'new-feed' }] })
            await act(async () => {
                await Promise.resolve()
            })
            expect(processInitialFeeds).toHaveBeenCalledTimes(1)
            // Ghost rows while it waits, not an empty card under the project header.
            expect(tree.root.findAllByType('FeedsListSkeleton')).toHaveLength(1)

            await act(async () => {
                jest.advanceTimersByTime(500)
                await Promise.resolve()
            })
            expect(processInitialFeeds).toHaveBeenCalledTimes(2)
            expect(getInitialData.mock.calls[1][1]).toEqual([{ id: 'new-feed' }])
        } finally {
            warn.mockRestore()
            jest.useRealTimers()
        }
    })
    it('stops retrying an unreadable object and renders what it can read instead', async () => {
        jest.useFakeTimers()
        const failures = MAX_INITIAL_LOAD_RETRIES
        for (let i = 0; i < failures; i++) {
            processInitialFeeds.mockImplementationOnce(() => Promise.reject(new Error('permission-denied')))
        }
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        const dropFlags = () => processInitialFeeds.mock.calls.map(call => call[10]?.dropUnreadable)

        try {
            renderList(makeFeeds(1), { counterNewFeedsData: [{ id: 'new-feed' }] })
            for (let i = 0; i <= failures; i++) {
                await act(async () => {
                    jest.advanceTimersByTime(10000)
                    await Promise.resolve()
                })
            }

            // Every attempt before the cap keeps waiting for the access projection...
            expect(dropFlags().slice(0, failures)).toEqual(Array(failures).fill(false))
            // ...and the one after it gives up on the unreadable objects instead of looping forever.
            expect(dropFlags()[failures]).toBe(true)
            expect(processInitialFeeds).toHaveBeenCalledTimes(failures + 1)
        } finally {
            warn.mockRestore()
            jest.useRealTimers()
        }
    })

    it('loads unread notifications immediately without waiting for feedsStore', () => {
        const unread = [{ id: 'unread-1' }]
        getInitialData.mockReturnValueOnce({ mode: 'new', feedsToProcess: unread })

        renderList(undefined, {
            feedActiveTab: FOLLOWED_TAB,
            followedFeeds: undefined,
            counterNewFeedsData: unread,
        })

        expect(processInitialFeeds).toHaveBeenCalledTimes(1)
        expect(processInitialFeeds.mock.calls[0][0]).toBe('new')
        expect(processInitialFeeds.mock.calls[0][3]).toEqual(unread)
    })

    it('expands out of NEW_FEEDS_MODE once the lazy feedsStore snapshot arrives', () => {
        const unread = [{ id: 'unread-1' }]
        const onRequestAllFeeds = jest.fn()
        getInitialData.mockReturnValueOnce({ mode: 'new', feedsToProcess: unread })

        const tree = renderList(undefined, {
            feedActiveTab: FOLLOWED_TAB,
            followedFeeds: undefined,
            counterNewFeedsData: unread,
            onRequestAllFeeds,
        })
        expect(processInitialFeeds).toHaveBeenCalledTimes(1)

        // Clicking Show more while followedFeeds is still undefined requests the store without crashing.
        pressShowMore()
        expect(onRequestAllFeeds).toHaveBeenCalledTimes(1)
        expect(processInitialFeeds).toHaveBeenCalledTimes(1)

        // Once the lazy store snapshot lands, the expanded list processes it immediately.
        act(() => {
            tree.update(
                renderProps({
                    feedActiveTab: FOLLOWED_TAB,
                    followedFeeds: makeFeeds(10),
                    allFeeds: undefined,
                    counterNewFeedsData: [],
                    onRequestAllFeeds,
                })
            )
        })

        expect(processInitialFeeds).toHaveBeenCalledTimes(2)
        expect(processInitialFeeds.mock.calls[1][3]).toHaveLength(10)
    })

    it('waits cleanly when switching to a tab whose feedsStore snapshot has not arrived yet', () => {
        const tree = renderList(undefined, {
            feedActiveTab: FOLLOWED_TAB,
            followedFeeds: makeFeeds(2),
            counterNewFeedsData: [],
        })
        expect(processInitialFeeds).toHaveBeenCalledTimes(1)

        // Switch to ALL_TAB before allFeeds has arrived: must not throw.
        act(() => {
            tree.update(
                renderProps({
                    feedActiveTab: ALL_TAB,
                    followedFeeds: makeFeeds(2),
                    allFeeds: undefined,
                    counterNewFeedsData: [],
                })
            )
        })
        expect(processInitialFeeds).toHaveBeenCalledTimes(1)

        // Once allFeeds arrives, the new tab loads.
        act(() => {
            tree.update(
                renderProps({
                    feedActiveTab: ALL_TAB,
                    followedFeeds: makeFeeds(2),
                    allFeeds: makeFeeds(4),
                    counterNewFeedsData: [],
                })
            )
        })
        expect(processInitialFeeds).toHaveBeenCalledTimes(2)
        expect(processInitialFeeds.mock.calls[1][3]).toHaveLength(4)
    })
})
