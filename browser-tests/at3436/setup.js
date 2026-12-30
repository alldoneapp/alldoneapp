const path = require('path')

// The All projects line of the task boards shows the time to work and the plan button: their two data
// sources are the in-memory fakes of at3315. The Chats line's two bulk actions stay real down to the
// backend call, which is recorded instead (harnessBackends.js). Nothing can reach a network.
const at3315 = path.join(__dirname, '..', 'at3315')
const backends = path.join(__dirname, 'harnessBackends.js')

module.exports = (config, webpack) => {
    const replaceIn = (request, issuer, replacement) =>
        new webpack.NormalModuleReplacementPlugin(request, resource => {
            if (issuer.test(resource.contextInfo.issuer)) resource.request = replacement
        })
    return {
        ...config,
        plugins: [
            ...config.plugins,
            new webpack.NormalModuleReplacementPlugin(
                /\/useMeetingTimeToday(\.js)?$/,
                path.join(at3315, 'meetingView.js')
            ),
            new webpack.NormalModuleReplacementPlugin(
                /backends\/Tasks\/dailyPlan(\.js)?$/,
                path.join(at3315, 'dailyPlanBackend.js')
            ),
            replaceIn(/backends\/Chats\/chatsComments$/, /ChatsView\/MarkAsRead\.js$/, backends),
            replaceIn(/linkedEmailActions$/, /useLinkedEmailArchive\.js$/, backends),
            replaceIn(/emailCommentReadSync$/, /unreadEmailArchiveContext\.js$/, backends),
            replaceIn(/backends\/Users\/usersFirestore$/, /Tasks\/ProjectGroupingModalItems\.js$/, backends),
        ],
    }
}
