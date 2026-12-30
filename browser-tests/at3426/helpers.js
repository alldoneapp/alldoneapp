// The harness stubs HelperFunctions; the artifact popup's place needs the real rule (utils/HelperFunctions.js).
import { getWorkspaceViewport } from '../../utils/workspaceViewport'

export * from '../anna-workspace/services'
export const popoverToTopContainerStyle = { position: 'fixed' }
export const popoverToTop = ({ popoverRect }) => {
    const pane = getWorkspaceViewport()
    return { top: pane.top + 80, left: pane.left + (pane.width - popoverRect.width) / 2 }
}
