// AT-3350 harness: the surfaces and data leaves of at3317 (real MessageItem, AnnaMessageBody,
// TaskChatPopup → RichCommentModal → CommentsList → Comment, ChatUiCard and Themes/colorMode), with
// this directory's cards instead of at3317's.
const path = require('path')
const at3317 = require('../at3317/setup')
module.exports = (config, webpack) => {
    const next = at3317(config, webpack)
    return {
        ...next,
        plugins: [
            ...next.plugins,
            new webpack.NormalModuleReplacementPlugin(/^\.\/cards$/, resource => {
                if (/at3317$/.test(resource.context)) resource.request = path.join(__dirname, 'cards.js')
            }),
            new webpack.NormalModuleReplacementPlugin(
                /backends\/Artifacts\/artifactsFirestore$/,
                path.join(__dirname, 'artifactsLeaf.js')
            ),
        ],
    }
}
