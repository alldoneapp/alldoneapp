const path = require('path')

// The real AnnaConversation, activity cards, MessageItem, CommentsList and store. Only leaves that
// need Firebase or a rich editor are replaced: the message/notice subscriptions (messages.js), the
// author lookup, and the composer with its buttons.
const LEAVES = [
    [/(?:^|\/)useGetMessages$/, 'messages.js'],
    [/(?:^|\/)useAnnaActivityNotices$/, 'notices.js'],
    [/(?:^|\/)useAnnaMessageSends$/, 'sends.js'],
    [/ContactsView\/Utils\/useGetUserPresentationData$/, 'people.js'],
    [
        /(?:^|\/)(?:useAnnaMessageReadState|useAnnaContextNotices|AnnaChatComposer|AssistantTaskSearchButtonWrapper|ComposerModelButton|AddFeedAttachButton)$/,
        'empty.js',
    ],
]

module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        ...LEAVES.map(
            ([pattern, file]) => new webpack.NormalModuleReplacementPlugin(pattern, path.join(__dirname, file))
        ),
    ],
})
