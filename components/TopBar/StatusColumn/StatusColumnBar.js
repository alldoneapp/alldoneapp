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
export default function StatusColumnBar({ top, right, buttonSize, children }) {
    if (typeof document === 'undefined') return null
    return createPortal(
        <div
            className="status-column-bar"
            data-testid="status-column-bar"
            style={{
                top,
                right,
                width: getStatusColumnCapsuleWidth(buttonSize),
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
