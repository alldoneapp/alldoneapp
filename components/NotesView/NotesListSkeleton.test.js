import React from 'react'
import { AccessibilityInfo, StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'
import renderer, { act } from 'react-test-renderer'

import NotesListSkeleton from './NotesListSkeleton'
import { FlatGhostRow } from '../TaskListView/FlatGhosts'
import {
    FLAT_ROW_PADDING,
    FLAT_STRIP_HEIGHT,
    FLAT_STRIP_HEIGHT_DESKTOP,
    FLAT_TITLE_LINE_HEIGHT,
    flatListStyles,
} from '../TaskListView/flatList'

jest.mock('react-redux', () => ({ useSelector: jest.fn() }))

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

describe('NotesListSkeleton', () => {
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
        const tree = await render(<NotesListSkeleton rowCount={4} noteKeys={['a', 'b', 'c', 'd']} />)

        expect(tree.root.findAllByType(FlatGhostRow)).toHaveLength(4)
        expect(tree.root.findByProps({ testID: 'notes-list-loading-skeleton' }).props.accessibilityRole).toBe(
            'progressbar'
        )
    })

    it('has the height of a real row, so arriving notes do not shift the list', async () => {
        const tree = await render(<NotesListSkeleton rowCount={1} />)
        const row = tree.root.findByProps({ testID: 'note-loading-skeleton-row' })
        // FlatObjectRow: a 22px title line, 2px, a 20px second line, and its padding.
        const content = FLAT_TITLE_LINE_HEIGHT + 2 + flatListStyles.secondLine.lineHeight
        expect(row.findByType(View).props.style.height).toBe(content + 2 * FLAT_ROW_PADDING)
    })

    it.each([
        [true, FLAT_STRIP_HEIGHT],
        [false, FLAT_STRIP_HEIGHT_DESKTOP],
    ])('reserves the strip of the project (phone: %s)', async (smallScreenNavigation, height) => {
        useSelector.mockImplementation(selector => selector({ smallScreenNavigation }))
        const tree = await render(<NotesListSkeleton rowCount={3} showProjectHeader />)
        const header = tree.root.findByProps({ testID: 'notes-project-loading-skeleton-header' })

        expect(StyleSheet.flatten(header.props.style).height).toBe(height)
        expect(tree.root.findAllByType(FlatGhostRow)).toHaveLength(3)
    })

    it('drops the shimmer sweep when the user prefers reduced motion', async () => {
        AccessibilityInfo.isReduceMotionEnabled = jest.fn(() => Promise.resolve(true))

        const reduced = await render(<NotesListSkeleton rowCount={1} />)
        const normalMotion = await (async () => {
            AccessibilityInfo.isReduceMotionEnabled = jest.fn(() => Promise.resolve(false))
            return render(<NotesListSkeleton rowCount={1} />)
        })()

        const countSweeps = tree =>
            tree.root.findAll(node => node.props?.pointerEvents === 'none', { deep: true }).length

        expect(countSweeps(reduced)).toBe(0)
        expect(countSweeps(normalMotion)).toBeGreaterThan(0)
    })
})
