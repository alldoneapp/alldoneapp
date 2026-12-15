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
export default function StatusColumnBar({ top, right, buttonSize, maxHeight = null, hidden = false, children }) {
    if (typeof document === 'undefined') return null
    const scrollable = maxHeight != null
    return createPortal(
        <div
            className={scrollable ? 'status-column-bar status-column-bar-scrollable' : 'status-column-bar'}
            data-testid="status-column-bar"
            aria-hidden={hidden || undefined}
            style={{
                display: hidden ? 'none' : undefined,
                top,
                right,
                width: getStatusColumnCapsuleWidth(buttonSize),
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
