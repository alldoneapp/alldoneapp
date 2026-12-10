// AT-3252 harness: only data leaves are replaced. The briefing topic's messages (Firestore listener)
// come from a synthetic list, authors from the AT-3236 synthetic people, and the topic's chat object
// (parent object read and chat listener) from topicLeaf.js. TaskChatPopup, RichCommentModal,
// CommentsList, ChatItem, AppPopover, the Anna activity cards, anna.css and the redux store are
// shipped code.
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
        // Firestore is unreachable: the topic itself comes from the harness (the `.js` re-export
        // inside these leaves does not match the patterns, so it still reaches the real module).
        new webpack.NormalModuleReplacementPlugin(
            /backends\/Chats\/chatsComments$/,
            path.join(__dirname, 'chatsCommentsLeaf.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /backends\/Chats\/chatsFirestore$/,
            path.join(__dirname, 'chatsFirestoreLeaf.js')
        ),
    ],
})
