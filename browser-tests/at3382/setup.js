// AT-3382 harness: only the Firestore backend module is replaced, so a card's VM comments come from
// the page (`window.__setComment`). Every component is shipped code.
const path = require('path')

module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(/backends\/firestore$/, path.join(__dirname, 'firestoreLeaf.js')),
    ],
})
