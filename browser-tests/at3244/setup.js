// AT-3244 harness: only data leaves are replaced. The task chat's messages (Firestore listener) come
// from a synthetic list, authors from the AT-3236 synthetic people, and the task document (parent
// object read and task listener) from taskLeaf.js. TaskChatPopup,
// RichCommentModal, CommentsList, VmInteractionCard, AppPopover, the Anna activity card, anna.css
// and the redux store are shipped code.
const path = require('path')
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(
            /ContactsView\/Utils\/useGetUserPresentationData$/,
            path.join(__dirname, '..', 'at3236', 'userLeaf.js')
        ),
        new webpack.NormalModuleReplacementPlugin(/hooks\/Chats\/useGetMessages$/, path.join(__dirname, 'messages.js')),
        // Firestore is unreachable: the task itself comes from the harness (the `.js` re-export
        // inside these leaves does not match the patterns, so it still reaches the real module).
        new webpack.NormalModuleReplacementPlugin(
            /backends\/Chats\/chatsComments$/,
            path.join(__dirname, 'chatsCommentsLeaf.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /backends\/Tasks\/tasksFirestore$/,
            path.join(__dirname, 'tasksFirestoreLeaf.js')
        ),
    ],
})
