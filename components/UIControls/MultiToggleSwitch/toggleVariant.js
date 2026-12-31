import { createContext } from 'react'

export const TOGGLE_VARIANT_PILL = 'pill'
export const TOGGLE_VARIANT_TEXT = 'text'

/**
 * AT-3447: how a section's toggle (Open / Workflow / Done, Followed / All) is drawn. The section header
 * sets it, so every section's own toggle component follows without a prop through each of them: the
 * raised pill by default, plain text under the phone's icon tabs.
 */
export const ToggleVariantContext = createContext(TOGGLE_VARIANT_PILL)
