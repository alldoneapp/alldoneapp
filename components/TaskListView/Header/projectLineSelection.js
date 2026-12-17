import { storeCurrentUser, storeLoggedUser, switchProject } from '../../../redux/actions'
import { DV_TAB_ROOT_GOALS } from '../../../utils/TabNavigationConstants'
import { allGoals } from '../../AllSections/allSectionHelper'

/**
 * AT-3311: the project line of a list view selects its project from anywhere on the line, not only
 * from the project name ("Ich sollte überall auf die Projektzeile klicken können um das Projekt
 * auszuwählen — nicht nur auf den Namen selber").
 *
 * The name (ProjectLine) and the rest of the line (ProjectHeader) switch through this one function,
 * so the two can never do different things.
 */
export function switchToProjectFromLine({ dispatch, project, user, loggedUser, selectedSidebarTab }) {
    // What ProjectHelper.checkIfProjectIsGuide reads for a real project index. Not imported from
    // there: ProjectHelper pulls in the project settings screen (and its drag-and-drop list) for
    // every user of the header line.
    const isGuide = project.index > -1 && !!project.parentTemplateId
    let newCurrentUser = isGuide ? loggedUser : user

    if (!isGuide && selectedSidebarTab === DV_TAB_ROOT_GOALS) {
        newCurrentUser = allGoals
    }

    dispatch(storeLoggedUser({ ...loggedUser, showAllProjectsByTime: false }))
    dispatch([switchProject(project.index), storeCurrentUser(newCurrentUser)])
}

/**
 * Whether the rest of the line selects the project. Only a line that lists a project other than
 * the selected one does: on the selected project's own line the name opens the project picker and
 * the rest of the line stays inert, and an anonymous viewer's name opens the project's details.
 */
export function lineSelectsProject({ projectIndex, selectedProjectIndex, isAnonymous }) {
    return !isAnonymous && projectIndex !== undefined && projectIndex !== selectedProjectIndex
}

// Controls inside the line keep their own behaviour. React-native-web's touchables already stop
// the click, so this is the backstop for anything that does not (links, native inputs, controls a
// later change adds).
const INTERACTIVE_SELECTOR = 'a, button, input, textarea, select, [role="button"], [role="link"], [tabindex]'

/**
 * Whether a click that bubbled up to the line is a click on the line itself.
 *
 * - React lets events from a portal bubble through the component tree. The line's popups (the
 *   project picker, the user picker, the ⋮ menu, their bottom sheets) are portals into
 *   document.body, so a click inside one of them reaches the line's handler although it never
 *   touched the line. Only a target the line contains in the DOM counts.
 * - A click whose target sits inside a control of the line belongs to that control.
 * - A click that ends a text selection on the line is a selection, not a pick.
 */
export function isClickOnLineItself(event, win = typeof window !== 'undefined' ? window : undefined) {
    const line = event && event.currentTarget
    const target = event && event.target
    if (!line || !target || typeof line.contains !== 'function') return false
    if (event.defaultPrevented) return false
    if (event.button !== undefined && event.button !== 0) return false
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
    if (!line.contains(target)) return false

    for (let node = target; node && node !== line; node = node.parentElement) {
        if (typeof node.matches === 'function' && node.matches(INTERACTIVE_SELECTOR)) return false
    }

    const selection = win && typeof win.getSelection === 'function' ? win.getSelection() : null
    if (selection && !selection.isCollapsed && String(selection).length > 0) {
        const anchor = selection.anchorNode
        if (anchor && line.contains(anchor)) return false
    }
    return true
}
