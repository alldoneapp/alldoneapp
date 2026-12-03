// AT-3212 harness build hook. Only backend leaves are replaced; Comment, CommentsList,
// MessageItemBody, EmailFollowUpReminderLink, its access rules (utils/Gmail/emailFollowUpReminderLink)
// and the German translations are shipped code.
const path = require('path')

const LINK_LEAVES = [
    [/utils\/backends\/firestore$/, 'backendLeaf.js'],
    [/URLSystem\/URLTrigger$/, 'navigationLeaf.js'],
    [/utils\/NavigationService$/, 'navigationLeaf.js'],
    [/utils\/LinkingHelper$/, 'navigationLeaf.js'],
]

module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(
            /(?:TranslationService|AdminPanel\/Assistants\/AssistantAvatar)$/,
            path.join(__dirname, 'leaves.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /ContactsView\/Utils\/useGetUserPresentationData$/,
            path.join(__dirname, 'leaves.js')
        ),
        new webpack.NormalModuleReplacementPlugin(/EditorView\/McpAppViews$/, path.join(__dirname, 'emptyLeaf.js')),
        // The link's task read and navigation: replaced ONLY where the link asks for them, so
        // every other module keeps the real ones.
        new webpack.NormalModuleReplacementPlugin(/./, resolveData => {
            const issuer = resolveData.contextInfo && resolveData.contextInfo.issuer
            if (!issuer || !issuer.endsWith('EmailFollowUpReminderLink.js')) return
            const leaf = LINK_LEAVES.find(([pattern]) => pattern.test(resolveData.request))
            if (leaf) resolveData.request = path.join(__dirname, leaf[1])
        }),
    ],
})
