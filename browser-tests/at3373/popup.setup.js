// Only data leaves are replaced: ArtifactPopup, ArtifactPreview, ArtifactCommentsPopup,
// RichCommentModal, AppPopover, BottomSheet and the redux store are shipped code.
const path = require('path')
module.exports = (config, webpack) => {
    const replace = (pattern, file) => new webpack.NormalModuleReplacementPlugin(pattern, path.join(__dirname, file))
    return {
        ...config,
        plugins: [
            ...config.plugins,
            replace(/ContactsView\/Utils\/useGetUserPresentationData$/, '../at3236/userLeaf.js'),
            replace(/hooks\/Chats\/useGetMessages$/, 'popupMessages.js'),
            replace(/backends\/Chats\/chatsComments$/, 'popupChats.js'),
            replace(/Artifacts\/artifactsFirestore$/, 'popupArtifacts.js'),
        ],
    }
}
