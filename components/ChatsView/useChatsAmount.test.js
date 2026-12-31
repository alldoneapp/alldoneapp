/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'

import useChatsAmount from './useChatsAmount'
import { getChatsAmount } from '../../utils/backends/Chats/chatNumbers'

jest.mock('../../utils/backends/Chats/chatNumbers', () => ({ getChatsAmount: jest.fn() }))

let amount
const Probe = props => {
    amount = useChatsAmount(props)
    return null
}
const show = async (tree, props) => {
    await act(async () => {
        if (tree) tree.update(<Probe {...props} />)
        else tree = renderer.create(<Probe {...props} />)
    })
    return tree
}

describe('useChatsAmount (AT-3448)', () => {
    beforeEach(() => jest.clearAllMocks())

    it('uses the watched amount while it is exact', async () => {
        await show(null, { projectId: 'p', activeTab: 0, loadedAmount: 3, visibleAmount: 10 })
        expect(amount).toBe(3)
        expect(getChatsAmount).not.toHaveBeenCalled()
    })

    it('counts once when there are more chats than shown, and again for another tab', async () => {
        getChatsAmount.mockResolvedValueOnce(42).mockResolvedValueOnce(50)
        const props = { projectId: 'p', activeTab: 0, loadedAmount: 11, visibleAmount: 10 }
        const tree = await show(null, props)
        expect(amount).toBe(42)
        await show(tree, { ...props })
        expect(getChatsAmount).toHaveBeenCalledTimes(1)
        await show(tree, { ...props, activeTab: 1 })
        expect(getChatsAmount).toHaveBeenLastCalledWith('p', 1)
        expect(amount).toBe(50)
    })

    it('shows no number when counting fails offline', async () => {
        getChatsAmount.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'offline' }))
        await show(null, { projectId: 'p', activeTab: 0, loadedAmount: 11, visibleAmount: 10 })
        expect(amount).toBeUndefined()
    })
})
