const path = require('path')

// The REAL filter chain stays real: TaskFiltersLine (chips, counts, visibility, the selection
// clean-up effects), taskPriorityFilterHelper (counts and filters), the redux action creators and
// the real translations. Only the leaves that would reach Firebase or the full app store are
// replaced, so nothing can leave 127.0.0.1.
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(/redux\/store$/, path.join(__dirname, 'store.js')),
        // openTasks.js is the Firestore watcher module; the helper only needs its section constants.
        new webpack.NormalModuleReplacementPlugin(/backends\/openTasks$/, path.join(__dirname, 'openTasksIndexes.js')),
        new webpack.NormalModuleReplacementPlugin(
            /backends\/Assistants\/vmSessionStatus$/,
            path.join(__dirname, 'vmSessionStatus.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /AutoPostpone\/AutoPostponeTasksModal$/,
            path.join(__dirname, 'autoPostponeTasksModal.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /ProjectsSettings\/ProjectHelper(\.js)?$/,
            path.join(__dirname, 'projectHelper.js')
        ),
    ],
})
