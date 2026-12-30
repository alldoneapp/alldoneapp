// The AT-3373 harness (real AnnaShell and ArtifactPopup, synthetic artifacts) with the popup's real place.
const path = require('path')
const shell = require('../at3373/shell.setup.js')
module.exports = (config, webpack) => {
    const base = shell(config, webpack)
    const helpers = new webpack.NormalModuleReplacementPlugin(/utils\/HelperFunctions$/, resource => {
        if (/ArtifactPopup\.js$/.test(resource.contextInfo?.issuer || ''))
            resource.request = path.join(__dirname, 'helpers.js')
    })
    return { ...base, plugins: [helpers, ...base.plugins] }
}
