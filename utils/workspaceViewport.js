// The Alldone pane is the app's viewport while the assistant chat is beside it.
// Portal coordinates remain browser-relative; inline fixed overlays use the
// pane as their CSS containing block. Keep this module independent of app state.
export const WORKSPACE_VIEWPORT_EVENT = 'alldone-workspace-viewport-change'
const VIEWPORT_KEY = '__alldoneWorkspaceViewport'

export const getWorkspaceViewport = (fallback = {}) => {
    const viewport = typeof window !== 'undefined' ? window[VIEWPORT_KEY] : null
    if (viewport) return viewport
    const width = fallback.width ?? (typeof window !== 'undefined' ? window.innerWidth : 0)
    const height = fallback.height ?? (typeof window !== 'undefined' ? window.innerHeight : 0)
    return { active: false, top: 0, left: 0, right: width, bottom: height, width, height }
}

export const setWorkspaceViewport = (rect, visible = true) => {
    if (typeof window === 'undefined') return
    const next =
        rect?.width > 0 && rect?.height > 0
            ? {
                  active: true,
                  top: rect.top,
                  left: rect.left,
                  right: rect.left + rect.width,
                  bottom: rect.top + rect.height,
                  width: rect.width,
                  height: rect.height,
                  ...(!visible ? { hidden: true } : {}),
              }
            : null
    const previous = window[VIEWPORT_KEY] || null
    if (JSON.stringify(previous) === JSON.stringify(next)) return
    window[VIEWPORT_KEY] = next
    window.dispatchEvent(new Event(WORKSPACE_VIEWPORT_EVENT))
}

// The pane can only take away from what the screen's insets cover, never add to it. While the window
// and the pane disagree for a moment (iOS 27.3 grows the web view back after the keyboard, iPhone Duo
// inner display, 2026-12-14: pane 669 high, window still 391), the difference used to be added: the
// column's "+" took a 312px bottom inset and stayed that high after Add task was cancelled.
const overlap = (inset, gap) => Math.min(inset, Math.max(0, inset - gap))

export const getWorkspaceInsets = (insets, viewport = getWorkspaceViewport()) => {
    if (!viewport.active) return insets
    return {
        top: overlap(insets.top, viewport.top),
        left: overlap(insets.left, viewport.left),
        right: overlap(insets.right, window.innerWidth - viewport.right),
        bottom: overlap(insets.bottom, window.innerHeight - viewport.bottom),
    }
}

export const getWorkspaceKeyboardInset = (inset, viewport = getWorkspaceViewport()) =>
    viewport.active ? overlap(inset, window.innerHeight - viewport.bottom) : inset

export const getWorkspacePortalInsets = (viewport = getWorkspaceViewport()) =>
    viewport.active
        ? {
              top: viewport.top,
              left: viewport.left,
              right: Math.max(0, window.innerWidth - viewport.right),
              bottom: Math.max(0, window.innerHeight - viewport.bottom),
          }
        : { top: 0, left: 0, right: 0, bottom: 0 }
