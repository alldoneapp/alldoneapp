// AT-3317 harness: only data leaves are replaced. Authors come from the AT-3236 synthetic people, the
// popup's chat messages from messages.js, every task (the chat's own task and the tasks on the cards)
// from tasks.js, the popup's parent object read from chatsCommentsLeaf.js, the hosting URL from the
// AT-3316 firestore leaf and the iOS shell's page origin from the AT-3316 safeUrl leaf. MessageItem
// (with its swipe-to-quote Swipeable), AnnaMessageBody, MessageItemBody, ChatUiCard, ChatUiObjectCard,
// ChatUiOpenLink, TaskChatPopup, RichCommentModal, CommentsList, Comment, AppPopover, anna.css and
// React Native Web are shipped code. The router (URLTrigger.processUrl) is replaced in the page.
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
        new webpack.NormalModuleReplacementPlugin(
            /backends\/Chats\/chatsComments$/,
            path.join(__dirname, 'chatsCommentsLeaf.js')
        ),
        new webpack.NormalModuleReplacementPlugin(/backends\/Tasks\/tasksFirestore$/, path.join(__dirname, 'tasks.js')),
        new webpack.NormalModuleReplacementPlugin(
            /utils\/safeUrl$/,
            path.join(__dirname, '..', 'at3316', 'safeUrlLeaf.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /backends\/firestore$/,
            path.join(__dirname, '..', 'at3316', 'firestoreLeaf.js')
        ),
        // AT3317_BEFORE_FIX=1 builds the harness against the code before the fix, which has no
        // ChatUiOpenLink module yet (README.md, --expect-broken).
        ...(process.env.AT3317_BEFORE_FIX
            ? [
                  new webpack.NormalModuleReplacementPlugin(
                      /ChatUi\/ChatUiOpenLink$/,
                      path.join(__dirname, 'beforeFixLeaf.js')
                  ),
              ]
            : []),
    ],
})
