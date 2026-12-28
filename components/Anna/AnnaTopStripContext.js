import { createContext } from 'react'

// AnnaShell shows its desktop strip (AnnaTopStrip) in windows wider than this.
export const ANNA_PHONE_QUERY = '(max-width: 760px)'
export const isAnnaPhoneWindow = () =>
    (typeof window !== 'undefined' && window.matchMedia?.(ANNA_PHONE_QUERY).matches) || false

// True while AnnaShell shows its own top strip above Alldone and, in assistant mode, the chat.
// Gold, search, chats and updates live in that strip then, so Alldone's own top bar stays hidden
// (TopBarContainer), and Alldone keeps the desktop sidebar instead of mobile navigation
// (responsiveLayout.js), because no bar is left to open a mobile sidebar from.
const AnnaTopStripContext = createContext(false)

// Plain Alldone on desktop: the strip to render in Alldone's own top bar slot (AnnaStripSlot, in
// RootView's TopBarContainer and the detail views' TopBarColumn), right of the sidebar, which then
// runs up to the top as it does outside AnnaShell. A screen that renders it calls `claim` (and the
// returned release on unmount); while nothing claims it, AnnaShell keeps the strip above everything.
// Null in assistant mode and on phones.
export const AnnaStripSlotContext = createContext(null)

// Whether Alldone itself is on screen: false in assistant mode while the chat or another screen is
// in front, where the views behind it are not what the user looks at (topBarNavSelection.js).
export const AnnaAppShownContext = createContext(true)

// Phones, with the chat in front: AnnaShell shows Alldone's phone bar above the chat ('shell'), while
// Alldone's own bar stays mounted, hidden behind the chat ('behind'). In the iPhone Duo's status-bar
// column the bar that claims last owns the column, and when both claimed in one render (the app
// opening with the chat in front, a fold) the hidden one won: its buttons floated over the chat and
// opened the drawer and popups in the hidden app, so they seemed to do nothing (2026-12-14). The one
// behind the chat leaves the column to the shell's (TopBarMobile). Null elsewhere.
export const AnnaPhoneBarContext = createContext(null)

// True inside AnnaShell in its phone layout (a window up to 760px): Alldone always takes its phone bar
// there (TopBarContainer, TopBarColumn), even where its own navigation is still the desktop one.
export const AnnaPhoneLayoutContext = createContext(false)

// AT-3392: the element over the chat that takes the task pill where the bar has no row for it (AnnaTasksLine).
// Null while the chat is not in front.
export const AnnaTasksSlotContext = createContext(null)

export default AnnaTopStripContext
