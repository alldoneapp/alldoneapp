// Records where the link navigates. `getDvMainTabLink` mirrors utils/LinkingHelper for tasks (main
// tab = properties; pinned by EmailFollowUpReminderLink.test.js and LinkingHelper's own tests).
export const getDvMainTabLink = (projectId, objectId, objectType) => {
    window.mainTabLinkCalls = [...(window.mainTabLinkCalls || []), [projectId, objectId, objectType]]
    return `/projects/${projectId}/${objectType}/${objectId}/properties`
}
const URLTrigger = {
    processUrl: (navigation, url) => {
        window.navigatedTo = [...(window.navigatedTo || []), url]
    },
}
export default URLTrigger
