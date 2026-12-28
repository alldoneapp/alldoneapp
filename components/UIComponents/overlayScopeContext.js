import { createContext, useContext } from 'react'

// Which box a global overlay's `position: fixed` children are laid out in (AT-3336).
//
// `WorkspaceOverlayLayer` normally scopes its children to the Alldone pane: it is a fixed box at
// the pane's rect, so a fixed overlay inside it covers the pane and `getWorkspaceInsets()` (which
// trims the screen's insets to the part that overlaps the pane) is the right padding. Two cases
// render the children in the whole browser window instead (`display: contents`): `fullWindow`
// (the new-day popup in the assistant layouts) and a reload prompt while the assistant hides the
// pane. There the pane-trimmed insets are the wrong numbers. On the iPhone Duo's outer display the
// hidden pane ends at the 84px status-bar column, so the trimmed right inset is 0 and the
// "needs to reload" card was centred on the whole 466px screen, 10px into the column.
//
// `true` means "the children are window-relative": overlay padding must use the screen's own
// insets. Outside any layer (every component test, plain Alldone) the default is `false`, which
// keeps the pane-aware behaviour, and with no active pane the two are identical anyway.
export const OverlayWindowScopeContext = createContext(false)

export const useOverlayWindowScope = () => useContext(OverlayWindowScopeContext)
