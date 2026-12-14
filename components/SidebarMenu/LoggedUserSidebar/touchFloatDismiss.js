// The collapsed sidebar floats open on hover (`sidebarHovered`). A touch screen has no hover: WebKit
// turns a tap into `mouseenter` (and drops that tap's click, because the content changed), so the
// first tap on the rail floats it open, but no `mouseleave` ever comes, and it stayed over the
// content for good (iPhone Duo, 2026-12-11). While it floats, a touch outside the sidebar closes it,
// and so does a touch pick inside it that navigates (the URL changes, which includes entering the
// assistant). Folding a project or opening a menu inside it keeps it open. Mouse hover is untouched.
//
// A pick that need not change the URL (All projects, the assistant button) is marked
// `dataSet={SIDEBAR_PICK_DATASET}` and closes the float as well: without the mark the sidebar stayed
// open after it, unlike after a project (Karsten, 2026-12-14).

export const SIDEBAR_PICK_DATASET = { sidebarPick: 'true' }
const SIDEBAR_PICK_SELECTOR = '[data-sidebar-pick="true"]'

const NAVIGATION_SETTLE_MS = 60

const isTouch = event => !!event.pointerType && event.pointerType !== 'mouse'

/**
 * Listens on the document while the sidebar floats open. Returns the cleanup.
 * @param {() => Element | null} getSidebar the sidebar's element
 * @param {() => void} close ends the float
 */
export function listenForTouchFloatDismiss(getSidebar, close) {
    if (typeof document === 'undefined') return () => {}
    let touchInside = false
    let hrefAtTouch = ''
    let timer = null

    const onPointerDown = event => {
        touchInside = false
        if (!isTouch(event)) return
        const sidebar = getSidebar()
        if (sidebar && event.target instanceof Node && sidebar.contains(event.target)) {
            touchInside = true
            hrefAtTouch = window.location.href
            return
        }
        close()
    }
    const onClick = event => {
        if (!touchInside) return
        const sidebar = getSidebar()
        if (!sidebar || !(event.target instanceof Node) || !sidebar.contains(event.target)) return
        // Right after the pick's own press, never before it: closing collapses the sidebar, which drops
        // the row's label, and a click whose target left the page never reaches the row's press, so
        // the tap on "All projects" or the assistant closed the sidebar but went nowhere (iPhone Duo,
        // 2026-12-14). When the press redraws the sidebar (between the assistant and the app), that ends
        // this listener, and the cleanup closes it instead.
        if (event.target.closest && event.target.closest(SIDEBAR_PICK_SELECTOR)) {
            clearTimeout(timer)
            timer = setTimeout(() => {
                timer = null
                close()
            }, 0)
            return
        }
        const before = hrefAtTouch
        clearTimeout(timer)
        timer = setTimeout(() => {
            timer = null
            if (window.location.href !== before) close()
        }, NAVIGATION_SETTLE_MS)
    }

    // Capture: a control that stops propagation (the chat's own buttons) must still close it.
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('click', onClick, true)
    return () => {
        // A pick inside was still pending: the sidebar is being redrawn for it (a project picked beside
        // the assistant leaves it, which redraws the sidebar), so it navigated, or it is a marked pick.
        // Close instead of dropping it, which left the sidebar open over the project (2026-12-14).
        if (timer) close()
        clearTimeout(timer)
        timer = null
        document.removeEventListener('pointerdown', onPointerDown, true)
        document.removeEventListener('click', onClick, true)
    }
}
