import React, { useContext } from 'react'
import { createPortal } from 'react-dom'
import { AnnaTasksSlotContext } from './AnnaTopStripContext'

/**
 * The task pill of a top bar whose buttons float beside the status bar (iPhone Duo), so no row is left
 * for it. AT-3392: over the chat it floats in the chat's own slot (AnnaShell, `.anna-tasks-float`) and the
 * messages scroll behind it; it stays a React child of the bar, so its clicks take the same way. With
 * another screen in front (a VM, the browser, an app) it keeps a line of its own above that screen.
 */
export default function AnnaTasksLine({ className, children }) {
    const slot = useContext(AnnaTasksSlotContext)
    if (slot) return createPortal(children, slot)
    return <div className={className}>{children}</div>
}
