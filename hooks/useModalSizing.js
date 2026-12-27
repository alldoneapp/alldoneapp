import useVirtualKeyboardInset from './useVirtualKeyboardInset'
import useWindowSize from '../utils/useWindowSize'
import useVirtualKeyboardVisible from './useVirtualKeyboardVisible'
import { getLayoutHeightWithoutKeyboard, opensOnScreenKeyboard } from '../utils/virtualKeyboard'
import { getSafeAreaInsets } from '../utils/safeAreaInsets'
import { getWorkspaceInsets, getWorkspaceKeyboardInset, getWorkspacePortalInsets } from '../utils/workspaceViewport'
import {
    MODAL_EDGE_GAP,
    MODAL_SHEET_BREAKPOINT,
    MODAL_SHEET_MAX_SHORT_SIDE,
    MODAL_WIDE_WIDTH_FRACTION,
    MODAL_WIDTH_L,
    MODAL_WIDTH_M,
    MODAL_WIDTH_WIDE_MAX,
    MODAL_WIDTHS,
} from '../components/styles/modals'

/**
 * Target card width for rich centered overlay dialogs (`size: 'WIDE'`).
 *
 * Uses 2/3 of the viewport width on tablet and desktop, floored at MODAL_WIDTH_L
 * (so mid-width windows like 640–959px never shrink below the large-modal scale or
 * create a cliff above MODAL_SHEET_BREAKPOINT) and capped at MODAL_WIDTH_WIDE_MAX,
 * always clamped to `availableWidth` (viewport minus safe-area insets and edge gaps).
 * Below the sheet breakpoint / on compact touch screens (`isSheet`) it takes the full
 * available width.
 */
export const resolveWideModalWidth = ({ windowWidth, availableWidth, isSheet, fallbackWidth = MODAL_WIDTH_M }) => {
    if (isSheet) return availableWidth > 0 ? availableWidth : fallbackWidth
    const proportional = Math.round(windowWidth * MODAL_WIDE_WIDTH_FRACTION)
    const desired = Math.min(Math.max(MODAL_WIDTH_L, proportional), MODAL_WIDTH_WIDE_MAX)
    return availableWidth > 0 ? Math.min(desired, availableWidth) : desired
}

// Use the short side on touch devices so turning the Duo keeps the same sheet.
// Measure before the keyboard opens: switching presentations on focus would
// reparent the input, blur it and immediately close the keyboard again.
export const isSheetPresentation = windowWidth =>
    windowWidth < MODAL_SHEET_BREAKPOINT ||
    (opensOnScreenKeyboard() && Math.min(windowWidth, getLayoutHeightWithoutKeyboard()) <= MODAL_SHEET_MAX_SHORT_SIDE)

/**
 * Reactive, keyboard-aware popup sizing (MODAL_IMPROVEMENT_PLAN.md, Phase 1).
 *
 * Returns popup dimensions plus keyboard and safe-area insets.
 * - `isSheet`: window is below MODAL_SHEET_BREAKPOINT, or a compact touch viewport
 *   (`isSheetPresentation`) — mobile presentation.
 * - `width`: full window width minus the edge gap when `isSheet`, otherwise the
 *   requested size from the MODAL_WIDTHS scale, always clamped to the window.
 * - `maxHeight` fits inside the safe area and subtracts the *visual*-viewport keyboard inset: the app shell's
 *   `--app-keyboard-inset` shrink (utils/virtualKeyboard.js) cannot move a
 *   popup — popover portals are position:fixed against the viewport, and iOS
 *   never resizes the layout viewport for the keyboard — so popups must
 *   subtract the inset themselves. Android with
 *   `interactive-widget=resizes-content` shrinks window.innerHeight instead;
 *   there the inset measures ~0 and useWindowSize already reflects the shrink.
 *
 * Unlike applyPopoverWidth() this subscribes to resize and visualViewport
 * changes, so an open popup follows rotation and the keyboard.
 *
 * `windowScoped` measures the browser window instead of the Alldone pane, for a popup in a
 * `WorkspaceOverlayLayer fullWindow` (pass `useOverlayWindowScope()`). Opt-in: popovers anchored in the
 * pane keep the pane's sizes.
 */
export default function useModalSizing({ size = 'M', windowScoped = false } = {}) {
    const [windowWidth, windowHeight] = useWindowSize({ windowScoped })
    const screenKeyboardInset = useVirtualKeyboardInset()
    const keyboardInset = windowScoped ? screenKeyboardInset : getWorkspaceKeyboardInset(screenKeyboardInset)
    const keyboardVisible = useVirtualKeyboardVisible()

    const isSheet = isSheetPresentation(windowWidth)
    const workspaceInsets = windowScoped ? getSafeAreaInsets() : getWorkspaceInsets(getSafeAreaInsets())
    // A keyboard that shrank the layout viewport itself (Android; iOS 27.3 with the shell's
    // `interactive-widget=resizes-content`) reports no inset, yet it covers the home indicator just
    // the same: the page now ends at the keyboard. Keeping the bottom inset there left a 34px strip
    // under every sheet and lifted Add task's ✓ in the iPhone Duo's column that far above the
    // keyboard (2026-12-14).
    const safeAreaInsets = keyboardVisible && keyboardInset === 0 ? { ...workspaceInsets, bottom: 0 } : workspaceInsets
    // An open software keyboard already covers the bottom safe area; counting
    // both would leave an unnecessary gap above it.
    const bottomInset = keyboardInset > 0 ? keyboardInset : safeAreaInsets.bottom
    const availableWidth = windowWidth - safeAreaInsets.left - safeAreaInsets.right - MODAL_EDGE_GAP * 2
    const desiredWidth =
        size === 'WIDE'
            ? resolveWideModalWidth({ windowWidth, availableWidth, isSheet })
            : isSheet
              ? availableWidth
              : MODAL_WIDTHS[size] || MODAL_WIDTHS.M
    const width = availableWidth > 0 ? Math.min(desiredWidth, availableWidth) : desiredWidth
    const maxHeight = Math.max(windowHeight - safeAreaInsets.top - bottomInset - MODAL_EDGE_GAP * 2, 0)

    return {
        width,
        maxHeight,
        isSheet,
        windowWidth,
        windowHeight,
        keyboardInset,
        keyboardVisible,
        safeAreaInsets,
        portalInsets: windowScoped ? { top: 0, left: 0, right: 0, bottom: 0 } : getWorkspacePortalInsets(),
    }
}
