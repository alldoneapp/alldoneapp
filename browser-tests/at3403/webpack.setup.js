const path = require('path')
const workspaceSetup = require('../anna-workspace/webpack.setup')

// The preview's tasks come from Firestore; without any it shows the focus task alone, which is enough here.
module.exports = (config, webpack) => {
    const base = workspaceSetup(config, webpack)
    return {
        ...base,
        plugins: [
            ...base.plugins,
            new webpack.NormalModuleReplacementPlugin(
                /useTodayTasksPreview$/,
                path.join(__dirname, 'today-tasks-preview.js')
            ),
        ],
    }
}
