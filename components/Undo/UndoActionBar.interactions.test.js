import React from 'react'
import renderer, { act } from 'react-test-renderer'

import UndoActionBar from './UndoActionBar'
import { getUndoActionBarHeight, setUndoActionBarHeight, UNDO_BAR_DEFAULT_HEIGHT } from './undoActionBarOccupancy'
import { reverseUndoAction } from '../../utils/undo/undoActions'
import { UNDO_BURST_SETTLE_MS } from '../../utils/undo/undoActionGrouping'

const mockOnSnapshot = jest.fn()

jest.mock('react-redux', () => ({
    useSelector: selector =>
        selector({
            loggedIn: true,
            loggedUser: { uid: 'user-1' },
        }),
}))
jest.mock('firebase/compat/app', () => ({
    __esModule: true,
    default: {
        firestore: () => ({
            collection: () => ({
                orderBy: () => ({
                    limit: () => ({ onSnapshot: mockOnSnapshot }),
                }),
            }),
        }),
    },
}))
jest.mock('../../utils/undo/undoActions', () => ({ reverseUndoAction: jest.fn(() => Promise.resolve()) }))
jest.mock('../../hooks/useModalSizing', () => ({
    __esModule: true,
    default: () => ({ safeAreaInsets: { left: 47, right: 12, bottom: 34 } }),
}))
jest.mock('../styles/global', () => ({
    __esModule: true,
    default: { body2: {}, button: {} },
    colors: { Text01: '#000000', UtilityBlue200: '#0000FF' },
    hexColorToRGBa: () => 'rgba(0,0,0,0.8)',
}))
jest.mock('../../i18n/TranslationService', () => ({ translate: value => value }))

const action = {
    actionId: 'action-1',
    createdAt: Date.now(),
    lastChangedAt: Date.now(),
    label: 'Moved task',
    status: 'applied',
}

const renderActionBar = (renderedAction = action) => {
    let tree
    act(() => {
        tree = renderer.create(<UndoActionBar />)
    })
    act(() => {
        mockOnSnapshot.mock.calls[0][0]({ docs: [{ data: () => renderedAction }] })
    })
    act(() => {
        jest.advanceTimersByTime(UNDO_BURST_SETTLE_MS)
    })
    return tree
}

describe('UndoActionBar interactions', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        jest.useFakeTimers()
    })

    afterEach(() => jest.useRealTimers())

    it('uses the safe-area position for the rendered banner', () => {
        const tree = renderActionBar()
        const overlayStyle = tree.root.findByProps({ testID: 'undo-action-overlay' }).props.style

        // Side insets come from <body>'s padding; only the home indicator is added.
        expect(overlayStyle[1]).toEqual({ left: 24, right: 92, bottom: 58 })
    })

    it('dismisses when the notification background is pressed without undoing', () => {
        const tree = renderActionBar()

        act(() => tree.root.findByProps({ testID: 'undo-action-bar' }).props.onPress())

        expect(reverseUndoAction).not.toHaveBeenCalled()
        expect(tree.root.findAllByProps({ testID: 'undo-action-bar' })).toHaveLength(0)
    })

    it('performs undo and stops the action press from bubbling to the notification', async () => {
        const tree = renderActionBar()
        const event = { stopPropagation: jest.fn() }

        await act(async () => {
            tree.root.findByProps({ testID: 'undo-action-button' }).props.onPress(event)
        })

        expect(event.stopPropagation).toHaveBeenCalledTimes(1)
        expect(reverseUndoAction).toHaveBeenCalledWith('action-1', 'undo')
        expect(tree.root.findByProps({ testID: 'undo-action-bar' })).toBeTruthy()
    })

    it('abbreviates a long task name but keeps the Undo button and the full name (AT-2626)', () => {
        const fullLabel =
            'Completed “Kremer den aktuellen AVV schicken (Y Chi): https://jtl-software.atlassian.net/browse/LEG-257?atlOrigin=eyJpIjoiNWRkNTljNzYxNjVmNDY3MDlhMDU5Y2ZhYzA5YTRkZjUiLCJwIjoiaiJ9”'
        const tree = renderActionBar({ ...action, label: fullLabel })

        const shownText = tree.root.findByProps({ testID: 'undo-action-message' }).props.children
        expect(shownText.length).toBeLessThan(fullLabel.length)
        expect(shownText).toContain('jtl-software')
        expect(shownText).not.toContain('atlOrigin')
        expect(tree.root.findByProps({ testID: 'undo-action-button' })).toBeTruthy()
        expect(tree.root.findByProps({ testID: 'undo-action-bar' }).props.accessibilityLabel).toBe(
            `Dismiss: ${fullLabel}`
        )
    })

    it('reports its live height while visible and clears it when dismissed', () => {
        setUndoActionBarHeight(0)
        expect(getUndoActionBarHeight()).toBe(0)

        const tree = renderActionBar()
        expect(getUndoActionBarHeight()).toBe(UNDO_BAR_DEFAULT_HEIGHT)

        act(() => {
            tree.root
                .findByProps({ testID: 'undo-action-bar-container' })
                .props.onLayout({ nativeEvent: { layout: { height: 64 } } })
        })
        expect(getUndoActionBarHeight()).toBe(64)

        act(() => tree.root.findByProps({ testID: 'undo-action-bar' }).props.onPress())
        expect(getUndoActionBarHeight()).toBe(0)
    })
})
