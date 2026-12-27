import React from 'react'
import { createPortal } from 'react-dom'

import { SYSTEM_INSET_PAINT_Z_INDEX } from '../../CapacitorShell/ShellInsetPainter'
import { getStatusColumnCapsuleWidth } from './statusColumnLayout'
import { ANNA_THEME_VARIABLES } from '../../Anna/annaThemeVariables'
import './statusColumn.css'

/**
 * The top bar's buttons as floating glass capsules in the iPhone Duo's status-bar column
 * (statusColumnLayout.js). Each child is one capsule: pass <StatusColumnGroup>s.
 *
 * Like the "+" in the column (FloatingAddTaskButton), the bar is fixed and portaled into <body>: the
 * app tree ends where <body>'s right padding starts. It sits just above the inset paint
 * (ShellInsetPainter) and below every overlay, so the drawer, sheets and modals cover it.
 */
// `hidden`: kept in the DOM but not shown, while another bar or a sheet owns the column.
// `row` (AT-3318): the iPhone Duo's inner display in portrait, where the status bar is a strip across
// the top. The capsules then run left to right between `left` and `right` (both from the screen's
// edges), at the strip's `top`, in three slots: <StatusRowSlot align="start|center|end">.
// A column on the left (AT-3322 follow-up, useStatusColumn `side: 'left'`) passes `left` instead of
// `right`.
export default function StatusColumnBar({
    top,
    right,
    left,
    buttonSize,
    maxHeight = null,
    hidden = false,
    row = false,
    children,
}) {
    if (typeof document === 'undefined') return null
    const scrollable = !row && maxHeight != null
    const className = row
        ? 'status-column-bar status-row-bar'
        : scrollable
          ? 'status-column-bar status-column-bar-scrollable'
          : 'status-column-bar'
    return createPortal(
        <div
            className={className}
            data-testid={row ? 'status-row-bar' : 'status-column-bar'}
            aria-hidden={hidden || undefined}
            style={{
                display: hidden ? 'none' : undefined,
                top,
                right,
                ...(row
                    ? { left, height: getStatusColumnCapsuleWidth(buttonSize) }
                    : { left, width: getStatusColumnCapsuleWidth(buttonSize) }),
                ...(scrollable ? { maxHeight } : null),
                '--status-column-button-size': `${buttonSize}px`,
                zIndex: SYSTEM_INSET_PAINT_Z_INDEX + 1,
                // The Anna | App switch reads AnnaShell's colours, and <body> is outside the shell.
                ...ANNA_THEME_VARIABLES,
            }}
        >
            {children}
        </div>,
        document.body
    )
}

export function StatusColumnGroup({ children, testID, onClickCapture }) {
    return (
        <div className="status-column-capsule" data-testid={testID} onClickCapture={onClickCapture}>
            {children}
        </div>
    )
}

// One of the row's three slots: the first and last share what the middle one leaves, so the middle
// capsule stays centred between the screen's left edge and the clock.
export function StatusRowSlot({ align = 'start', children }) {
    return <div className={`status-row-slot status-row-slot-${align}`}>{children}</div>
}
