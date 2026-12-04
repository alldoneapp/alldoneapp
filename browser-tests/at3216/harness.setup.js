/**
 * Webpack setup for the AT-3216 harness: replace the task writes and the meeting review backend
 * with the recorders in ./fakes (same mechanism as at2511/realChain.setup.js).
 */
const path = require('path')

const FAKES = path.join(__dirname, 'fakes')

const REPLACEMENTS = [
    [/utils[\\/]backends[\\/]Tasks[\\/]tasksFirestore(\.js)?$/, path.join(FAKES, 'tasksFirestore.js')],
    [/utils[\\/]meetingReview[\\/]meetingReviewBackend(\.js)?$/, path.join(FAKES, 'meetingReviewBackend.js')],
]

module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        ...REPLACEMENTS.map(
            ([pattern, replacement]) =>
                new webpack.NormalModuleReplacementPlugin(pattern, resource => {
                    if (resource.context && resource.context.startsWith(FAKES)) return
                    // beforeResolve matches the request string (`../../utils/backends/Tasks/…`);
                    // a bare `./meetingReviewBackend` only matches the RESOLVED path, in
                    // afterResolve, where the resource itself has to be swapped.
                    if (resource.createData && resource.createData.resource) {
                        resource.createData.resource = replacement
                    } else {
                        resource.request = replacement
                    }
                })
        ),
    ],
})
