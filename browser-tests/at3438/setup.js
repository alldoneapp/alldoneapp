// AT-3438: each surface keeps the data leaves of its existing harness; only the thread is ours.
const path = require('path')
const base = {
    chat: '../at3328/setup',
    popup: '../at3309/setup',
    anna: '../anna-workspace/webpack.setup',
}[process.env.AT3438_SURFACE]

module.exports = (config, webpack) => {
    const result = require(base)(config, webpack)
    return {
        ...result,
        plugins: [
            ...result.plugins,
            // Runs after the base setup has pointed useGetMessages at its own leaf.
            new webpack.NormalModuleReplacementPlugin(
                /browser-tests\/(at3328|at3309|anna-workspace)\/messages\.js$/,
                path.join(__dirname, 'messages.js')
            ),
        ],
    }
}
