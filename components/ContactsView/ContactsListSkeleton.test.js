import React from 'react'
import { AccessibilityInfo } from 'react-native'
import renderer, { act } from 'react-test-renderer'

import ContactsListSkeleton from './ContactsListSkeleton'
import { FlatGhostRow } from '../TaskListView/FlatGhosts'

jest.mock('../../i18n/TranslationService', () => ({
    translate: value => value,
}))

const render = async element => {
    let tree
    await act(async () => {
        tree = renderer.create(element)
        await Promise.resolve()
    })
    return tree
}

describe('ContactsListSkeleton', () => {
    const originalIsReduceMotionEnabled = AccessibilityInfo.isReduceMotionEnabled
    const originalAddEventListener = AccessibilityInfo.addEventListener

    beforeEach(() => {
        AccessibilityInfo.isReduceMotionEnabled = jest.fn(() => Promise.resolve(false))
        AccessibilityInfo.addEventListener = jest.fn(() => ({ remove: jest.fn() }))
    })

    afterEach(() => {
        AccessibilityInfo.isReduceMotionEnabled = originalIsReduceMotionEnabled
        AccessibilityInfo.addEventListener = originalAddEventListener
    })

    it('renders one ghost per requested row and announces itself as busy', async () => {
        const tree = await render(<ContactsListSkeleton rowCount={4} contactKeys={['a', 'b', 'c', 'd']} />)

        expect(tree.root.findAllByType(FlatGhostRow)).toHaveLength(4)
        expect(tree.root.findByProps({ testID: 'contacts-list-loading-skeleton' }).props.accessibilityRole).toBe(
            'progressbar'
        )
    })

    it('falls back to three rows when the caller cannot size the batch', async () => {
        const tree = await render(<ContactsListSkeleton />)
        expect(tree.root.findAllByType(FlatGhostRow)).toHaveLength(3)
    })

    it('renders nothing rather than crashing on a non-positive row count', async () => {
        const tree = await render(<ContactsListSkeleton rowCount={0} />)
        expect(tree.root.findAllByType(FlatGhostRow)).toHaveLength(0)
    })

    it('drops the shimmer sweep when the user prefers reduced motion', async () => {
        AccessibilityInfo.isReduceMotionEnabled = jest.fn(() => Promise.resolve(true))
        const reduced = await render(<ContactsListSkeleton rowCount={1} />)

        AccessibilityInfo.isReduceMotionEnabled = jest.fn(() => Promise.resolve(false))
        const normalMotion = await render(<ContactsListSkeleton rowCount={1} />)

        const countSweeps = tree =>
            tree.root.findAll(node => node.props?.pointerEvents === 'none', { deep: true }).length

        expect(countSweeps(reduced)).toBe(0)
        expect(countSweeps(normalMotion)).toBeGreaterThan(0)
    })
})
