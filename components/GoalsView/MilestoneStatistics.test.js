import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text } from 'react-native'

jest.mock('../../utils/BackendBridge', () => ({
    __esModule: true,
    default: { getMilestoneTasksStatistics: jest.fn() },
}))
jest.mock('../../i18n/TranslationService', () => ({ translate: value => value }))
const mockPageVisibleSubscribers = new Set()
jest.mock('../../utils/appResume', () => ({
    subscribePageVisible: callback => {
        mockPageVisibleSubscribers.add(callback)
        return () => mockPageVisibleSubscribers.delete(callback)
    },
}))
const returnToPage = () => mockPageVisibleSubscribers.forEach(callback => callback({ hiddenMs: 1000 }))

import Backend from '../../utils/BackendBridge'
import MilestoneStatistics, { MILESTONE_STATISTICS_REFRESH_MS } from './MilestoneStatistics'

const flush = () => act(async () => {})

const textOf = tree => tree.root.findByType(Text).props.children

const setVisibility = state => Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })

describe('MilestoneStatistics', () => {
    let tree

    beforeEach(() => {
        jest.useFakeTimers()
        setVisibility('visible')
        Backend.getMilestoneTasksStatistics.mockReset()
        Backend.getMilestoneTasksStatistics.mockResolvedValue({ tasksAmount: 3, storyPointsAmount: 8 })
    })

    afterEach(() => {
        if (tree) act(() => tree.unmount())
        tree = null
        jest.useRealTimers()
    })

    const render = async props => {
        await act(async () => {
            tree = renderer.create(
                <MilestoneStatistics projectId="p1" milestoneTimestamp={0} inDone={false} inBacklog {...props} />
            )
        })
        await flush()
    }

    it('asks for the numbers once instead of opening a listener', async () => {
        await render()

        expect(Backend.getMilestoneTasksStatistics).toHaveBeenCalledTimes(1)
        expect(Backend.getMilestoneTasksStatistics.mock.calls[0][0]).toBe('p1')
        expect(textOf(tree)).toBe('3 Tasks · 8 Story Points')
    })

    it('refreshes periodically while visible and not while hidden', async () => {
        await render()

        await act(async () => jest.advanceTimersByTime(MILESTONE_STATISTICS_REFRESH_MS))
        expect(Backend.getMilestoneTasksStatistics).toHaveBeenCalledTimes(2)

        setVisibility('hidden')
        await act(async () => jest.advanceTimersByTime(MILESTONE_STATISTICS_REFRESH_MS))
        expect(Backend.getMilestoneTasksStatistics).toHaveBeenCalledTimes(2)

        setVisibility('visible')
        await act(async () => returnToPage())
        expect(Backend.getMilestoneTasksStatistics).toHaveBeenCalledTimes(3)
    })

    it('keeps the last numbers when a refresh fails, e.g. offline', async () => {
        await render()
        Backend.getMilestoneTasksStatistics.mockRejectedValue(Object.assign(new Error('offline'), { code: 'offline' }))
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})

        await act(async () => jest.advanceTimersByTime(MILESTONE_STATISTICS_REFRESH_MS))
        await flush()

        expect(textOf(tree)).toBe('3 Tasks · 8 Story Points')
        expect(warn).not.toHaveBeenCalled()
        warn.mockRestore()
    })

    it('does not let a slower earlier answer overwrite a newer one', async () => {
        let resolveFirst
        Backend.getMilestoneTasksStatistics
            .mockReset()
            .mockImplementationOnce(() => new Promise(resolve => (resolveFirst = resolve)))
            .mockResolvedValue({ tasksAmount: 5, storyPointsAmount: 1 })
        await render()

        await act(async () => jest.advanceTimersByTime(MILESTONE_STATISTICS_REFRESH_MS))
        await flush()
        expect(textOf(tree)).toBe('5 Tasks · 1 Story Point')

        await act(async () => resolveFirst({ tasksAmount: 99, storyPointsAmount: 99 }))
        expect(textOf(tree)).toBe('5 Tasks · 1 Story Point')
    })

    it('leaves story points out while they are unknown instead of claiming 0', async () => {
        Backend.getMilestoneTasksStatistics.mockResolvedValue({ tasksAmount: 4, storyPointsAmount: null })
        await render()

        expect(textOf(tree)).toBe('4 Tasks')
    })

    it('stops refreshing after unmount', async () => {
        await render()
        act(() => tree.unmount())
        tree = null

        await act(async () => jest.advanceTimersByTime(MILESTONE_STATISTICS_REFRESH_MS * 3))
        await act(async () => returnToPage())
        expect(Backend.getMilestoneTasksStatistics).toHaveBeenCalledTimes(1)
    })
})
