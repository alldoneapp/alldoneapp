import { createContext, useContext } from 'react'
import { MODAL_SHEET_BREAKPOINT, MODAL_SHEET_MAX_SHORT_SIDE } from '../../styles/modals'

// Lets modal content ask which shell presentation it is rendered in
// ('sheet' for the mobile bottom sheet; null outside a shell). Migrated
// contents use this to relinquish their own card chrome (width, radius,
// shadow) to the shell instead of guessing from breakpoints.
export const ModalShellContext = createContext(null)

export const useModalShellPresentation = () => {
    const value = useContext(ModalShellContext)
    return value ? value.presentation : null
}

/**
 * In a bottom sheet: the most height its content may take (below the handle, above the home
 * indicator or the keyboard). Null outside a sheet, where a popup keeps its own cap.
 */
export const useModalShellContentMaxHeight = () => {
    const value = useContext(ModalShellContext)
    return value && value.presentation === 'sheet' && Number.isFinite(value.contentMaxHeight)
        ? value.contentMaxHeight
        : null
}

// The shell has already subtracted the keyboard, handle and safe areas. A short
// sheet can occur on a wide foldable too, even when the layout viewport stays tall.
export function shortSheetStyle(shell) {
    if (
        shell?.presentation !== 'sheet' ||
        !Number.isFinite(shell.contentMaxHeight) ||
        // Beyond the regular breakpoint only compact touch devices use sheets.
        // Keep their full-width layout even before the portrait keyboard opens.
        (shell.contentMaxHeight > MODAL_SHEET_MAX_SHORT_SIDE && (shell.sheetWidth ?? 0) < MODAL_SHEET_BREAKPOINT)
    )
        return null

    return {
        width: '100%',
        minWidth: 0,
        maxWidth: '100%',
        maxHeight: shell.contentMaxHeight,
        paddingVertical: 6,
        borderRadius: 0,
        boxShadow: 'none',
        elevation: 0,
    }
}

export const WIDE_SHEET_MIN_WIDTH = 560

export const useModalShellWide = () => {
    const value = useContext(ModalShellContext)
    return (
        !!value &&
        value.presentation === 'sheet' &&
        Number.isFinite(value.sheetWidth) &&
        value.sheetWidth >= WIDE_SHEET_MIN_WIDTH
    )
}

export const useShortSheetStyle = () => shortSheetStyle(useContext(ModalShellContext))
