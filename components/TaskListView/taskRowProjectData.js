import { isEqual } from 'lodash'
import { useSelector } from 'react-redux'

const describeUser = (user, projectId) => [user.uid, user.displayName, user.photoURL, user.workflow?.[projectId]]
const describePerson = person => [person.uid, person.displayName, person.photoURL]

const readSources = (state, projectId) => [
    state.projectUsers?.[projectId],
    state.projectContacts?.[projectId],
    state.projectWorkstreams?.[projectId],
    state.projectAssistants,
    state.globalAssistants,
    state.administratorUser?.uid,
    state.loggedUser?.realTemplateProjectIds,
    state.loggedUserProjectsMap?.[projectId]?.parentTemplateId,
    state.loggedUserProjectsMap?.[projectId]?.name,
]

const describe = ([users, contacts, workstreams, ...others], projectId) => [
    (users || []).map(user => describeUser(user, projectId)),
    (contacts || []).map(describePerson),
    (workstreams || []).map(describePerson),
    ...others,
]

const revisions = new Map()

/**
 * A number that changes when something a task row shows, but does not subscribe to, has changed: names and
 * photos of the people in the project, their workflows, the assistants, the project's name, guide rights.
 *
 * Rows look these up in the store while they render (`TasksHelper.getTaskOwner`, `getAssistant`,
 * `checkIfLoggedUserIsNormalUserInGuide`, …). That went unnoticed as long as every action rendered every row
 * (AT-3457). The user documents themselves change all the time (gold, statistics, focus), so they are compared
 * by what a row shows. The comparison runs once per project and change, not once per row.
 */
export const selectTaskRowRevision = (state, projectId) => {
    const sources = readSources(state, projectId)
    const last = revisions.get(projectId)
    if (last && last.sources.every((source, index) => source === sources[index])) return last.revision

    const shown = describe(sources, projectId)
    const revision = last ? last.revision + (isEqual(last.shown, shown) ? 0 : 1) : 0
    revisions.set(projectId, { sources, shown, revision })
    return revision
}

export const useTaskRowProjectData = projectId => useSelector(state => selectTaskRowRevision(state, projectId))
