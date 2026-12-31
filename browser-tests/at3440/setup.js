const path = require('path')

// The board's Firestore listeners and the preview's query are the only stand-ins (handler.js, preview.js),
// plus the two data sources of the All projects line (at3315).
module.exports = (config, webpack) => {
    const replace = (request, file) => new webpack.NormalModuleReplacementPlugin(request, path.join(__dirname, file))
    return {
        ...config,
        plugins: [
            ...config.plugins,
            replace(/\/OpenTasksByProjectHandler(\.js)?$/, 'handler.js'),
            replace(/\/useTodayTasksPreview(\.js)?$/, 'preview.js'),
            replace(/\/useMeetingTimeToday(\.js)?$/, '../at3315/meetingView.js'),
            replace(/backends\/Tasks\/dailyPlan(\.js)?$/, '../at3315/dailyPlanBackend.js'),
        ],
    }
}
