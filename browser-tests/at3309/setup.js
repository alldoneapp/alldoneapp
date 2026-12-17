// AT-3309 harness: only data leaves are replaced (see README.md); the popup, the scroll hooks and the
// redux store are shipped code.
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
            path.join(__dirname, '..', 'at3248', 'chatsFirestoreLeaf.js')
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
