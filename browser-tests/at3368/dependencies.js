export * from '../at2718/dependencies'
// The Alt+F shortcut's host (CheatSheet) and the results' rows.
export const shortcutPreviewMount = () => {}
export const shortcutPreviewUnmount = () => {}
export const getDvNoteTabLink = (projectId, id, type) => `/projects/${projectId}/${type}/${id}/note`
export const getDvMainTabLink = (projectId, id, type) => `/projects/${projectId}/${type}/${id}/properties`
export const getPopoverWidth = () => 305
const Helper = () => null
Helper.getProjectIndexById = () => 0
Helper.getPeopleTypeUsingId = () => 'contacts'
Helper.getPeopleById = () => ({ uid: 'demo', displayName: 'Alex' })
export default Helper
