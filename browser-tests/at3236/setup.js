// The only stubbed leaf is the author lookup (Firestore user / assistant documents): synthetic
// people and assistants instead. MessageItem, MessageItemHeader, MessageItemBody, Comment,
// CommentsList, AssistantProgress, React Native Web and the colour tokens are shipped code.
const path = require('path')
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(
            /ContactsView\/Utils\/useGetUserPresentationData$/,
            path.join(__dirname, 'userLeaf.js')
        ),
    ],
})
