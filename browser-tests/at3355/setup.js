// AT-3355 harness: only the data leaves are replaced. RootView, the top bar, the scroll container, the
// chat filters, the project lines, the bulk buttons and the archive/redirect logic are shipped code.
const path = require('path')

const leaf = name => path.join(__dirname, name)

module.exports = (config, webpack) => {
    const replace = (pattern, file) => new webpack.NormalModuleReplacementPlugin(pattern, leaf(file))
    return {
        ...config,
        plugins: [
            ...config.plugins,
            // Reads: the synthetic chats and messages.
            replace(/hooks\/Chats\/useGetUnreadChats$/, 'chatHooksLeaf.js'),
            replace(/hooks\/Chats\/useGetChats$/, 'getChatsLeaf.js'),
            replace(/hooks\/Chats\/useGetStickyChats$/, 'getStickyChatsLeaf.js'),
            replace(/hooks\/Chats\/useGetUnreadChatMessages$/, 'unreadMessagesLeaf.js'),
            replace(/backends\/Chats\/chatNumbers$/, 'chatNumbersLeaf.js'),
            // Writes: recorded in window.__calls instead of reaching a mailbox or Firestore.
            replace(/EmailLine\/emailLineBackend$/, 'mailboxLeaf.js'),
            replace(/EmailLine\/emailCommentReadSync$/, 'mailboxLeaf.js'),
            replace(/Chats\/markChatCommentsAsRead$/, 'readStateLeaf.js'),
            replace(/\/chatReadNotifications$/, 'readStateLeaf.js'),
        ],
    }
}
