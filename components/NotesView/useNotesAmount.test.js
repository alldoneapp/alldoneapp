import React from 'react'
import renderer, { act } from 'react-test-renderer'

import {
    getAllNotesAmount,
    getFollowedNotesAmount,
    unwatchNotesAmount,
    watchAllNotesAmount,
    watchFollowedNotesAmount,
} from '../../utils/backends/Notes/noteNumbers'
import useNotesAmount from './useNotesAmount'

jest.mock('../../utils/backends/Notes/noteNumbers', () => ({
    getAllNotesAmount: jest.fn(),
    getFollowedNotesAmount: jest.fn(),
    unwatchNotesAmount: jest.fn(),
    watchAllNotesAmount: jest.fn(),
    watchFollowedNotesAmount: jest.fn(),
}))

let amount
const Amount = props => {
    amount = useNotesAmount(props)
    return null
}

const render = async props => {
    let tree
    await act(async () => {
        tree = renderer.create(<Amount projectId="project-1" activeTab={0} inAllProjects {...props} />)
        await Promise.resolve()
        await Promise.resolve()
    })
    return tree
}

describe('useNotesAmount', () => {
    beforeEach(() => {
        jest.useFakeTimers()
        jest.clearAllMocks()
        getAllNotesAmount.mockResolvedValue(12)
        getFollowedNotesAmount.mockResolvedValue(10)
    })

    afterEach(() => jest.useRealTimers())

    it('counts in All projects without a document listener', async () => {
        const tree = await render()

        expect(getFollowedNotesAmount).toHaveBeenCalledWith(['project-1'])
        expect(watchFollowedNotesAmount).not.toHaveBeenCalled()
        expect(amount).toBe(10)

        act(() => tree.unmount())
        await act(async () => jest.advanceTimersByTime(60000))
        expect(getFollowedNotesAmount).toHaveBeenCalledTimes(1)
    })

    it('listens in a single project and stops when it goes away', async () => {
        const tree = await render({ activeTab: 1, inAllProjects: false })

        expect(watchAllNotesAmount).toHaveBeenCalledTimes(1)
        expect(getAllNotesAmount).not.toHaveBeenCalled()
        act(() => watchAllNotesAmount.mock.calls[0][2](7))
        expect(amount).toBe(7)

        act(() => tree.unmount())
        expect(unwatchNotesAmount).toHaveBeenCalledWith(watchAllNotesAmount.mock.calls[0][1])
    })
})
