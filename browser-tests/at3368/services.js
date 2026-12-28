// The anna-workspace account and transport, with the store actions global search needs.
import base, { useDispatch as useBaseDispatch } from '../anna-workspace/services'
export * from '../anna-workspace/services'

const PROJECTS = [
    { id: 'p1', name: 'Launch', color: '#0c66ff', userIds: ['demo'], sortIndexByUser: { demo: 3 } },
    { id: 'p2', name: 'Alldone Product', color: '#ff8a00', userIds: ['demo'], sortIndexByUser: { demo: 2 } },
    { id: 'p9', name: 'Launch 2025', color: '#2fb46c', userIds: ['demo'], sortIndexByUser: { demo: 1 } },
]
const baseDispatch = useBaseDispatch()
const dispatch = action => {
    for (const item of [action].flat()) {
        if (item.type === 'Show global search popup') window.__annaActivity({ showGlobalSearchPopup: true })
        else if (item.type === 'Hide global search popup') window.__annaActivity({ showGlobalSearchPopup: false })
        else baseDispatch(item)
    }
}
baseDispatch({
    type: 'Store logged user',
    loggedUser: {
        projectIds: ['p1', 'p2', 'p9'],
        realProjectIds: ['p1', 'p2'],
        realArchivedProjectIds: ['p9'],
        realGuideProjectIds: [],
        realTemplateProjectIds: [],
        archivedProjectIds: ['p9'],
        guideProjectIds: [],
        templateProjectIds: [],
        workstreams: {},
    },
})
window.__annaActivity({
    loggedUserProjects: PROJECTS,
    loggedUserProjectsMap: Object.fromEntries(PROJECTS.map(project => [project.id, project])),
    selectedProjectIndex: -1,
    searchText: '',
    openModals: {},
    limitQuotaModalData: {},
    recordVideoModalData: {},
    screenRecordingModalData: {},
    taskSuggestedCommentModalData: {},
    showConfirmPopupData: {},
    endCopyProjectPopupData: {},
    projectUsers: { p1: [], p2: [], p9: [] },
    projectContacts: { p1: [], p2: [], p9: [] },
    projectWorkstreams: { p1: [], p2: [], p9: [] },
    projectAssistants: { p1: [], p2: [], p9: [] },
})

export const useDispatch = () => dispatch
// The search button's neighbours read the chat counts.
export {
    getFollowedAndUnfollowedChatNotificationsAmount,
    resetNotificationsWhenUserHasAnActiveChat,
} from '../../utils/notificationBadges'
export const getAllUserProjects = async () => PROJECTS
export const GLOBAL_SEARCH_MODAL_ID = 'search'
export const storeModal = () => {}
export const removeModal = () => {}
export default {
    ...base,
    dispatch,
    // Like the app's detail routes, which read the object before they write the address.
    directProcessUrl: async (navigation, path) => {
        window.__opened = [...(window.__opened || []), path]
        await new Promise(resolve => setTimeout(resolve, 60))
        return base.processUrl(navigation, path)
    },
}
