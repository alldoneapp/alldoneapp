// Two active projects and an archived one, sorted as given.
export const ALL_PROJECTS_INDEX = -1
export const PROJECT_TYPE_ACTIVE = 0
export const PROJECT_TYPE_GUIDE = 1
export const PROJECT_TYPE_TEMPLATE = 2
export const PROJECT_TYPE_ARCHIVED = 3
export const PROJECT_TYPE_SHARED = 4
export const checkIfSelectedProject = index => index >= 0
const inList = (projects, ids = []) => projects.filter(project => ids.includes(project.id))
const ProjectHelper = () => null
Object.assign(ProjectHelper, {
    getArchivedProjectsInList: inList,
    getGuideProjectsInList: inList,
    getTemplateProjectsInList: inList,
    getActiveProjectsInList: (projects, _ids, ...inactive) =>
        projects.filter(project => !inactive.flat().includes(project.id)),
    sortProjects: projects => projects,
    getProjectIndexById: () => 0,
    getPeopleTypeUsingId: () => 'contacts',
    checkIfProjectIdBelongsToInactiveProject: id => ({
        inactive: id === 'p9',
        projectType: id === 'p9' ? PROJECT_TYPE_ARCHIVED : PROJECT_TYPE_ACTIVE,
    }),
    // The page load itself is only recorded: it would leave the harness.
    navigateToInactiveProject: (_type, url) => {
        window.__pageLoad = url
    },
})
export default ProjectHelper
