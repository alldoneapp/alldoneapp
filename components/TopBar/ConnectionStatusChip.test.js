import React from 'react'
import { StyleSheet } from 'react-native'
import { Provider } from 'react-redux'
import { create, act } from 'react-test-renderer'

// AppPopover is exercised by its own suites; here it would only demand real DOM
// rects (react-tiny-popover measures its target), and mocking those unrealistically
// is exactly the trap AT-2189 documents. Render it as a passthrough so this suite
// tests the chip's own decisions: what shows, when, and what the button calls.
jest.mock('../UIComponents/ModalShell/AppPopover', () => {
    const React = require('react')
    return ({ children, content, isOpen }) =>
        React.createElement(React.Fragment, null, children, isOpen ? content : null)
})

import ConnectionStatusChip from './ConnectionStatusChip'
import store from '../../redux/store'
import { setConnectionHealth, toggleSmallScreenNavigation } from '../../redux/actions'
import * as connectionHealth from '../../utils/connectionHealth'

const renderChip = props => {
    let tree
    act(() => {
        tree = create(
            <Provider store={store}>
                <ConnectionStatusChip {...props} />
            </Provider>
        )
    })
    return tree
}

const treeText = tree => JSON.stringify(tree.toJSON())

const setHealth = health =>
    act(() => {
        store.dispatch(setConnectionHealth(health))
    })

const setMobile = mobile =>
    act(() => {
        store.dispatch(toggleSmallScreenNavigation(mobile))
    })

describe('ConnectionStatusChip', () => {
    afterEach(() => {
        setHealth('live')
        setMobile(false)
        jest.restoreAllMocks()
    })

    it('renders nothing while the connection is live', () => {
        const tree = renderChip()
        expect(tree.toJSON()).toBeNull()
        act(() => tree.unmount())
    })

    it('renders nothing for an unknown state rather than an empty chip', () => {
        const tree = renderChip()
        setHealth('something-new')
        expect(tree.toJSON()).toBeNull()
        act(() => tree.unmount())
    })

    it('shows the stale chip — the state the app could not see before', () => {
        const tree = renderChip()
        setHealth('stale')
        expect(tree.toJSON()).not.toBeNull()
        expect(treeText(tree)).toContain('Not up to date')
        act(() => tree.unmount())
    })

    it('shows the reconnecting chip', () => {
        const tree = renderChip()
        setHealth('reconnecting')
        expect(treeText(tree)).toContain('Reconnecting')
        act(() => tree.unmount())
    })

    it('offers offline work when the server is reachable but slow', async () => {
        const workOffline = jest.spyOn(connectionHealth, 'continueOffline').mockResolvedValue('offline')
        const tree = renderChip()
        setHealth('slow')

        expect(treeText(tree)).toContain('Slow loading')
        const chip = tree.root.findByProps({ testID: 'connection-status-chip-slow' })
        act(() => {
            chip.props.onPress()
        })

        expect(treeText(tree)).toContain('Stay online')
        const button = tree.root.findByProps({ testID: 'connection-status-work-offline' })
        await act(async () => {
            await button.props.onPress()
        })

        expect(workOffline).toHaveBeenCalledTimes(1)
        act(() => tree.unmount())
    })

    it('keeps the slow status actionable in the floating overlay', () => {
        setMobile(true)
        const tree = renderChip({ overlay: true })
        setHealth('slow')

        const chip = tree.root.findByProps({ testID: 'connection-status-chip-slow' })
        expect(chip.props.accessibilityLabel).toBe('Slow loading')
        expect(treeText(tree)).toContain('Slow loading')
        // Floats over the content: absolutely positioned, and taps outside the pill
        // fall through to whatever is underneath.
        const overlay = tree.root.findByProps({ testID: 'connection-status-overlay' })
        expect(StyleSheet.flatten(overlay.props.style)).toMatchObject({
            position: 'absolute',
            top: 36,
            left: 0,
            right: 0,
        })
        expect(overlay.props.pointerEvents).toBe('box-none')

        act(() => {
            chip.props.onPress()
        })
        expect(treeText(tree)).toContain('Work offline')
        expect(treeText(tree)).toContain('Stay online')
        act(() => tree.unmount())
    })

    it.each(['slow', 'offline', 'reconnecting', 'stale'])(
        'keeps the %s overlay on the header line and honors the boot safe area',
        health => {
            jest.spyOn(require('../../utils/safeAreaInsets'), 'getSafeAreaInsets').mockReturnValue({ top: 47 })
            setHealth(health)
            for (const [safeAreaTop, expectedTop] of [
                [false, 36],
                [true, 83],
            ]) {
                const tree = renderChip({ overlay: true, safeAreaTop })
                const overlay = tree.root.findByProps({ testID: 'connection-status-overlay' })
                expect(StyleSheet.flatten(overlay.props.style).top).toBe(expectedTop)
                act(() => tree.unmount())
            }
        }
    )

    it('offers offline work as soon as the first probe enters reconnecting', async () => {
        const workOffline = jest.spyOn(connectionHealth, 'continueOffline').mockResolvedValue('offline')
        const tree = renderChip()
        setHealth('reconnecting')

        const chip = tree.root.findByProps({ testID: 'connection-status-chip-reconnecting' })
        act(() => {
            chip.props.onPress()
        })

        const button = tree.root.findByProps({ testID: 'connection-status-work-offline' })
        await act(async () => {
            await button.props.onPress()
        })

        expect(workOffline).toHaveBeenCalledTimes(1)
        act(() => tree.unmount())
    })

    it('shows the offline chip', () => {
        const tree = renderChip()
        setHealth('offline')
        expect(treeText(tree)).toContain('Offline')
        act(() => tree.unmount())
    })

    it('goes back to rendering nothing when the connection recovers', () => {
        const tree = renderChip()
        setHealth('stale')
        expect(tree.toJSON()).not.toBeNull()
        setHealth('live')
        expect(tree.toJSON()).toBeNull()
        act(() => tree.unmount())
    })

    it('opens the explanation, and reconnecting goes through connectionHealth', async () => {
        const reconnect = jest.spyOn(connectionHealth, 'reconnectNow').mockResolvedValue('live')

        const tree = renderChip()
        setHealth('stale')

        const chip = tree.root.findByProps({ testID: 'connection-status-chip-stale' })
        act(() => {
            chip.props.onPress()
        })

        // The card explains the state and must never claim work is blocked —
        // Firestore queues writes and flushes them on reconnect.
        expect(treeText(tree)).toContain('You can keep working')

        const button = tree.root.findByProps({ testID: 'connection-status-reconnect' })
        await act(async () => {
            await button.props.onPress()
        })

        expect(reconnect).toHaveBeenCalled()
        act(() => tree.unmount())
    })

    // AT-2426. The chip is labelled in BOTH placements now. The old icon-only branch was
    // guarded on `!smallScreenNavigation`, which could never be false in the header — the
    // header is not mounted at those sizes — so it never ran, and an unlabelled yellow
    // circle says nothing a user can act on.
    it.each([
        ['in the header', {}],
        ['in the overlay', { overlay: true }],
    ])('labels the chip %s', (_placement, props) => {
        const tree = renderChip(props)
        setHealth('slow')

        expect(treeText(tree)).toContain('Slow loading')
        act(() => tree.unmount())
    })

    it('shows delayed saves as quiet sync with offline access, below a blocking read in priority', () => {
        jest.useFakeTimers()
        const tree = renderChip({ overlay: true })
        const finishSync = connectionHealth.startConnectionLatencySample('write_ack', { syncOnly: true })
        try {
            act(() => jest.advanceTimersByTime(14999))
            expect(tree.toJSON()).toBeNull()
            act(() => jest.advanceTimersByTime(1))
            expect(treeText(tree)).not.toContain('Slow loading')
            const chip = tree.root.findByProps({ testID: 'connection-status-chip-syncing' })
            act(() => chip.props.onPress())
            expect(treeText(tree)).toContain('still syncing your changes')
            expect(treeText(tree)).toContain('Work offline')
            setHealth('slow')
            expect(treeText(tree)).toContain('Slow loading')
            setHealth('live')
            expect(treeText(tree)).toContain('Syncing')
            expect(treeText(tree)).not.toContain('Work offline')
            act(() => finishSync())
            expect(tree.toJSON()).toBeNull()
        } finally {
            act(() => tree.unmount())
            finishSync()
            jest.useRealTimers()
        }
    })

    it('says "Syncing" without a menu while an optimistic boot waits for Firebase Auth', () => {
        const session = require('../../utils/optimisticSession')
        session.resetOptimisticSessionForTests()
        const tree = renderChip({ overlay: true })
        expect(tree.toJSON()).toBeNull()

        act(() => session.beginOptimisticSession('user-1'))
        const chip = tree.root.findByProps({ testID: 'connection-status-chip-syncing' })
        expect(treeText(tree)).toContain('Syncing')
        expect(chip.props.onPress).toBeUndefined()

        act(() => session.confirmOptimisticSession())
        expect(tree.root.findAllByProps({ testID: 'connection-status-chip-syncing' })).toHaveLength(0)
        act(() => tree.unmount())
        session.resetOptimisticSessionForTests()
    })
})
