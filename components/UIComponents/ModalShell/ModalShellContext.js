import { createContext, useContext } from 'react'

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
