// AT-3328 harness leaves: only data reads are replaced. The thread comes from messages.js, authors
// from the AT-3236 synthetic people. TaskDetailedView's Header, NavigationBar, the workflow bar,
// ChatBoard, ChatInput (CustomTextInput3 + real Quill 2), MessageItem and React Native Web are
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
    ],
})
