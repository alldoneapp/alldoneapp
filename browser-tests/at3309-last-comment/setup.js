// AT-3309 follow-up harness: only Firestore leaves are replaced (see README.md). The Last comment
// area, the card, the popover, the popup, useGetMessages, the scroll hooks and the redux store are
// shipped code.
const path = require('path')
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(
            /ChatDV\/linkedEmailActions$/,
            path.join(__dirname, '..', 'at3248', 'linkedEmailActionsLeaf.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /backends\/Chats\/chatsFirestore$/,
            path.join(__dirname, 'chatsFirestoreLeaf.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /backends\/firestoreDirectRead$/,
            path.join(__dirname, 'firestoreDirectReadLeaf.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /ContactsView\/Utils\/useGetUserPresentationData$/,
            path.join(__dirname, '..', 'at3236', 'userLeaf.js')
        ),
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
