import { createContext } from 'react'

/**
 * AT-3121, the "Anna on top" sidebar (the only navigation since AT-3281; stored as `sectionsTop`). With
 * the chat open on a wide desktop window AnnaShell draws the one sidebar itself, left of the chat
 * (sidebar | chat | Alldone), so it stays on screen with the chat alone too. Inside the workspace this
 * is true and the screens leave their own sidebar out (CustomSideMenu).
 */
export const AnnaShellSidebarContext = createContext(false)

/**
 * Around the sidebar AnnaShell draws: true while Anna is alone on screen. Alldone's compact rule
 * (`sidebarCompact`, responsiveLayout.js) measures Alldone's pane, which is hidden then, so the sidebar
 * shows as the person left it, and kept open it moves the chat over instead of floating over it
 * (iPhone Duo, 2026-12-11). See useSidebarShownExpanded.
 */
export const AnnaShellSidebarRoomContext = createContext(false)

/**
 * What that sidebar knows about the chat. Null outside AnnaShell. The sidebar has no button for the
 * assistant (2026-12-28): the one in the middle of the top bar opens it.
 * - `chatShown`: the chat is on screen (alone or with Alldone beside it).
 * - `onLeaveChat()`: leaves the chat for Alldone, keeping the page; the sidebar calls it when a
 *   project, All projects or a section is picked while Anna is alone on screen.
 */
export const AnnaSidebarModeContext = createContext(null)
