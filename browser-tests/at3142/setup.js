const path = require('path')

// The REAL "Plan my day" chain stays real: DailyPlanEntry → DailyPlanModal (WorkspaceModal,
// useModalSizing, the review and postpone steps, the model) → AppPopover summary, the redux
// filter actions and the real translations. Only the store, the project helper and the callable
// wrapper (utils/backends/Tasks/dailyPlan.js) are replaced, so nothing can reach a network.
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(/redux\/store$/, path.join(__dirname, 'store.js')),
        new webpack.NormalModuleReplacementPlugin(
            /ProjectsSettings\/ProjectHelper(\.js)?$/,
            path.join(__dirname, 'projectHelper.js')
        ),
        // The tags in task names watch colors and linked objects.
        new webpack.NormalModuleReplacementPlugin(/utils\/BackendBridge$/, path.join(__dirname, 'backendBridge.js')),
        // The date popup (DueDateModal) is real, its writers are not.
        new webpack.NormalModuleReplacementPlugin(/goalsFirestore$/, path.join(__dirname, 'writesBackend.js')),
        new webpack.NormalModuleReplacementPlugin(
            /backends\/Tasks\/dailyPlan(\.js)?$/,
            path.join(__dirname, 'dailyPlanBackend.js')
        ),
    ],
})
