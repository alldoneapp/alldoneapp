// The anna-workspace harness (real AnnaShell, conversation, cards and CSS) with synthetic artifacts.
// The comment modal is a stand-in here; popup.entry.js mounts the real one.
const path = require('path')
const workspace = require('../anna-workspace/webpack.setup.js')
module.exports = (config, webpack) => {
    const replace = (pattern, file) => new webpack.NormalModuleReplacementPlugin(pattern, path.join(__dirname, file))
    return workspace(
        {
            ...config,
            plugins: [
                ...config.plugins,
                replace(/Artifacts\/artifactsFirestore$/, 'shellArtifacts.js'),
                replace(/RichCommentModal\/RichCommentModal$/, 'commentModal.js'),
            ],
        },
        webpack
    )
}
