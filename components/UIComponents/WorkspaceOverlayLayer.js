import React from 'react'
import { View } from 'react-native'
import useWorkspaceViewport from '../../hooks/useWorkspaceViewport'
import { OverlayWindowScopeContext } from './overlayScopeContext'

// Global dialogs live outside the route tree. Give fixed and absolute children
// the same containing block as overlays rendered inside Alldone itself. Keep
// the wrapper mounted across zoom changes so open forms retain their state.
export default function WorkspaceOverlayLayer({ children, visibleWhenWorkspaceHidden = false, fullWindow = false }) {
    const workspace = useWorkspaceViewport()
    // Reload prompts concern the whole app, including a chat-only or mobile
    // assistant surface. Use the browser when the Alldone pane is hidden.
    // `fullWindow` always uses the browser window (the new-day popup in the
    // assistant layouts, AT-3083), whether the pane is visible or not.
    const windowScoped = fullWindow || (workspace.hidden && visibleWhenWorkspaceHidden)
    const viewport = windowScoped ? { active: false } : workspace
    return (
        <OverlayWindowScopeContext.Provider value={!viewport.active}>
            <View
                testID="workspace-overlay-layer"
                pointerEvents="box-none"
                aria-hidden={viewport.hidden || undefined}
                style={
                    viewport.active
                        ? {
                              position: 'fixed',
                              top: viewport.top,
                              left: viewport.left,
                              width: viewport.width,
                              height: viewport.height,
                              transform: [{ translateX: 0 }],
                              zIndex: 999,
                              visibility: viewport.hidden ? 'hidden' : 'visible',
                          }
                        : { display: 'contents' }
                }
            >
                {children}
            </View>
        </OverlayWindowScopeContext.Provider>
    )
}
