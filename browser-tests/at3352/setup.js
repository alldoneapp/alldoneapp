// AT-3352 harness: the AT-3248 data leaves (synthetic thread, authors, task listener) with the task
// from IMG_0357.png. The popup, its header, the workflow bar and the bottom sheet are shipped code.
const path = require('path')
module.exports = (config, webpack) => {
    const base = require('../at3248/setup')(config, webpack)
    return {
        ...base,
        plugins: [
            ...base.plugins,
            new webpack.NormalModuleReplacementPlugin(/\/taskLeaf$/, path.join(__dirname, 'taskLeaf.js')),
            new webpack.NormalModuleReplacementPlugin(
                /at3244\/tasksFirestoreLeaf\.js$/,
                path.join(__dirname, 'tasksFirestoreLeaf.js')
            ),
            new webpack.NormalModuleReplacementPlugin(
                /Assistants\/vmSessionStatus$/,
                path.join(__dirname, 'vmSessionStatusLeaf.js')
            ),
        ],
    }
}
