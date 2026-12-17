// AT-3316 harness: the AT-3244 data leaves (task chat messages, people, task document), the
// production hosting URL (firestoreLeaf.js), and a leaf for utils/safeUrl.js, which resolves routes against the iOS shell's page origin when the page
// asks for it (`?shell=1`). Everything else, including LinkTag, AnnaMessageBody, the Anna link
// helpers and TaskChatPopup, is shipped code.
const path = require('path')
const at3244 = require('../at3244/setup')

module.exports = (config, webpack) => {
    const base = at3244(config, webpack)
    return {
        ...base,
        plugins: [
            ...base.plugins,
            new webpack.NormalModuleReplacementPlugin(/utils\/safeUrl$/, path.join(__dirname, 'safeUrlLeaf.js')),
            new webpack.NormalModuleReplacementPlugin(/backends\/firestore$/, path.join(__dirname, 'firestoreLeaf.js')),
            // The AT-3244 leaves read their task from `./taskLeaf`; this one carries the reported title.
            new webpack.NormalModuleReplacementPlugin(/^\.\/taskLeaf$/, path.join(__dirname, 'taskLeaf.js')),
        ],
    }
}
