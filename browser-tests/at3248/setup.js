// AT-3248 harness: only data leaves are replaced. The task chat's messages (Firestore listener) come
// from an in-page synthetic thread (messages.js) that a send appends to (chatsCommentsLeaf.js), the
// authors from the AT-3236 synthetic people and the task document from the AT-3244 task leaf.
// TaskChatPopup, RichCommentModal, CommentsList, EditForm (real Quill), AppPopover, the bottom sheet
// and the redux store are shipped code.
const path = require('path')
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(
            /ChatDV\/linkedEmailActions$/,
            path.join(__dirname, 'linkedEmailActionsLeaf.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /backends\/Chats\/chatsFirestore$/,
            path.join(__dirname, 'chatsFirestoreLeaf.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /ContactsView\/Utils\/useGetUserPresentationData$/,
            path.join(__dirname, '..', 'at3236', 'userLeaf.js')
        ),
        new webpack.NormalModuleReplacementPlugin(/hooks\/Chats\/useGetMessages$/, path.join(__dirname, 'messages.js')),
        new webpack.NormalModuleReplacementPlugin(
            /backends\/Chats\/chatsComments$/,
            path.join(__dirname, 'chatsCommentsLeaf.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /backends\/Tasks\/tasksFirestore$/,
            path.join(__dirname, '..', 'at3244', 'tasksFirestoreLeaf.js')
        ),
    ],
})
