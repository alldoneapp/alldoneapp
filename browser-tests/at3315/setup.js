const path = require('path')

// AT-3315: the REAL All projects line, plan button, planning dialog and plan menu stay real. Only
// the two data sources are replaced: the meeting view hook (Firestore listeners) by a synthetic
// view per scenario, and the plan callable/records by an in-memory fake. Nothing can reach a network.
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(
            /AllProjectsLine\/useMeetingTimeToday(\.js)?$/,
            path.join(__dirname, 'meetingView.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /backends\/Tasks\/dailyPlan(\.js)?$/,
            path.join(__dirname, 'dailyPlanBackend.js')
        ),
    ],
})
