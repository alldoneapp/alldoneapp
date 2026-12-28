/**
 * @jest-environment jsdom
 */

/**
 * AT-3336: the blocking "Alldone.app needs to reload" popup on the iPhone Duo's outer display
 * (466×678, an 84px status-bar column on the right) ran into the column in Assistant mode.
 *
 * In Assistant mode the Alldone pane is hidden but still the workspace viewport (0..382). The
 * reload prompt's WorkspaceOverlayLayer then renders over the whole window, while its padding was
 * computed from the pane-trimmed insets, which report 0 on the right because the pane already ends
 * at the column. The 317px card was centred on all 466px (74.5..391.5) instead of beside the column.
 */
import React from 'react'
import { Provider } from 'react-redux'
import { act, cleanup, render, screen } from '@testing-library/react'

import WorkspaceOverlayLayer from './WorkspaceOverlayLayer'
import ConfirmPopup, { CONFIRM_POPUP_MANDATORY_NOTIFICATION, CONFIRM_POPUP_TIMEOUT } from './ConfirmPopup'
import useSafeAreaOverlayPadding, { useFixedModalOverlayPadding } from '../../hooks/useSafeAreaOverlayPadding'
import store from '../../redux/store'
import { hideConfirmPopup, showConfirmPopup } from '../../redux/actions'
import { setWorkspaceViewport } from '../../utils/workspaceViewport'

let mockInsets = { top: 0, right: 0, bottom: 0, left: 0 }
jest.mock('../../utils/safeAreaInsets', () => ({
    ...jest.requireActual('../../utils/safeAreaInsets'),
    getSafeAreaInsets: () => mockInsets,
}))

jest.mock('../../utils/Observers', () => ({ deleteCacheAndRefresh: jest.fn() }))

const DUO_OUTER = { width: 466, height: 678 }
const DUO_OUTER_LANDSCAPE = { width: 678, height: 466 }

// One device state: window size, insets, and the pane AnnaShell publishes (null in plain Alldone).
const setScreen = ({ width, height }, insets, pane, paneVisible = true) => {
    window.innerWidth = width
    window.innerHeight = height
    mockInsets = insets
    act(() => setWorkspaceViewport(pane, paneVisible))
}

const paneBeside = ({ width, height }, insets) => ({
    top: insets.top,
    left: insets.left,
    width: width - insets.left - insets.right,
    height: height - insets.top - insets.bottom,
})

let lastPadding
const Probe = ({ fixed }) => {
    lastPadding = fixed ? useFixedModalOverlayPadding({ horizontal: 16 }) : useSafeAreaOverlayPadding()
    return null
}

afterEach(() => {
    cleanup()
    act(() => setWorkspaceViewport(null))
    store.dispatch(hideConfirmPopup())
    mockInsets = { top: 0, right: 0, bottom: 0, left: 0 }
})

describe('AT-3336: overlay padding follows the box the layer renders in', () => {
    const RIGHT_COLUMN = { top: 0, right: 84, bottom: 0, left: 0 }
    const LEFT_COLUMN = { top: 0, right: 0, bottom: 21, left: 84 }

    it.each([
        ['right column (portrait outer display)', DUO_OUTER, RIGHT_COLUMN],
        ['left column (landscape, turned 180°)', DUO_OUTER_LANDSCAPE, LEFT_COLUMN],
    ])('a reload prompt over hidden Alldone (Assistant mode) pads the %s', (_, size, insets) => {
        setScreen(size, insets, paneBeside(size, insets), false)

        render(
            <WorkspaceOverlayLayer visibleWhenWorkspaceHidden>
                <Probe fixed />
            </WorkspaceOverlayLayer>
        )

        expect(lastPadding).toEqual({
            paddingTop: 80,
            paddingRight: Math.max(16, insets.right),
            paddingBottom: Math.max(16, insets.bottom),
            paddingLeft: Math.max(16, insets.left),
        })
    })

    it('fullWindow layers (the new-day popup in the assistant layouts) use the screen insets too', () => {
        setScreen(DUO_OUTER, RIGHT_COLUMN, paneBeside(DUO_OUTER, RIGHT_COLUMN), true)

        render(
            <WorkspaceOverlayLayer fullWindow>
                <Probe />
            </WorkspaceOverlayLayer>
        )

        expect(lastPadding.paddingRight).toBe(84)
    })

    it('a pane-scoped layer keeps the pane-trimmed insets (the pane already clears the column)', () => {
        // Both / App mode below the strip: the layer is a fixed box at the pane's rect, so adding
        // the column again would leave a second 84px gap inside the pane.
        setScreen(DUO_OUTER, RIGHT_COLUMN, paneBeside(DUO_OUTER, RIGHT_COLUMN), true)

        render(
            <WorkspaceOverlayLayer visibleWhenWorkspaceHidden>
                <Probe />
            </WorkspaceOverlayLayer>
        )

        expect(screen.getByTestId('workspace-overlay-layer').style.position).toBe('fixed')
        expect(lastPadding.paddingRight).toBe(0)
    })

    it('plain Alldone (no workspace viewport) is unchanged', () => {
        setScreen(DUO_OUTER, RIGHT_COLUMN, null)

        render(
            <WorkspaceOverlayLayer>
                <Probe />
            </WorkspaceOverlayLayer>
        )

        expect(lastPadding).toEqual({ paddingTop: 0, paddingRight: 84, paddingBottom: 0, paddingLeft: 0 })
    })

    it('a standard phone without insets keeps the old top gap and gains only a 16px side floor', () => {
        setScreen({ width: 375, height: 667 }, { top: 0, right: 0, bottom: 0, left: 0 }, null)

        render(
            <WorkspaceOverlayLayer>
                <Probe fixed />
            </WorkspaceOverlayLayer>
        )

        expect(lastPadding).toEqual({ paddingTop: 80, paddingRight: 16, paddingBottom: 16, paddingLeft: 16 })
    })
})

describe('AT-3336: the reload popup in Assistant mode on the iPhone Duo', () => {
    // react-native-web turns the static overlay style into classes; the safe-area padding is the
    // only inline padding on the way up from the button, so the first ancestor carrying it is the
    // overlay.
    const overlayOf = element => {
        let node = element
        while (node && !node.style?.paddingRight) node = node.parentElement
        return node
    }

    it.each([CONFIRM_POPUP_MANDATORY_NOTIFICATION, CONFIRM_POPUP_TIMEOUT])(
        '%s: the overlay clears the column and the card cannot outgrow it',
        trigger => {
            const insets = { top: 0, right: 84, bottom: 0, left: 0 }
            setScreen(DUO_OUTER, insets, paneBeside(DUO_OUTER, insets), false)
            store.dispatch(showConfirmPopup({ trigger, object: {} }))

            render(
                <Provider store={store}>
                    <WorkspaceOverlayLayer visibleWhenWorkspaceHidden>
                        <ConfirmPopup />
                    </WorkspaceOverlayLayer>
                </Provider>
            )

            // The layer stays window-relative (the pane is hidden) …
            expect(screen.getByTestId('workspace-overlay-layer').style.display).toBe('contents')
            if (trigger === CONFIRM_POPUP_MANDATORY_NOTIFICATION) {
                const refresh = screen.getByTestId('refreshMandatory')
                const overlay = overlayOf(refresh)
                // … and its padding keeps the card out of the 84px column.
                expect(overlay.style.paddingRight).toBe('84px')
                expect(overlay.style.paddingLeft).toBe('16px')
            }
        }
    )
})
