const path = require('path')
const annaSetup = require('../anna-workspace/webpack.setup')

const ANNA_SERVICES = path.join(__dirname, '../anna-workspace/services.js')
const DEPENDENCIES = path.join(__dirname, '../at2718/dependencies.js')
const EMPTY = path.join(__dirname, '../anna-workspace/empty.js')
// Of the app-wide modal host only search is under test; every other dialog in it is left out.
const HOST_KEEPS = /(GlobalSearchModal|WorkspaceOverlayLayer|annaMode|redux\/actions|^react(-redux)?)$/

// The anna-workspace harness, plus the real search button, dialog and modal host.
module.exports = (config, webpack) => {
    const replace = (pattern, target) => new webpack.NormalModuleReplacementPlugin(pattern, target)
    const base = annaSetup(config, webpack)
    return {
        ...base,
        plugins: [
            replace(/ProjectsSettings\/ProjectHelper$|^\.\/ProjectHelper$/, path.join(__dirname, 'project-helper.js')),
            replace(/utils\/typesenseSearch$/, path.join(__dirname, 'typesense.js')),
            replace(/(TopBarStatisticArea|MentionsModal\/GoalProgress)$/, EMPTY),
            replace(/./, resource => {
                if (!/GlobalModalsContainerApp\.js$/.test(resource.contextInfo?.issuer || '')) return
                if (!HOST_KEEPS.test(resource.request) && resource.request.startsWith('.')) resource.request = EMPTY
            }),
            ...base.plugins.filter(plugin => {
                if (plugin.newResource === ANNA_SERVICES) plugin.newResource = path.join(__dirname, 'services.js')
                if (plugin.newResource === DEPENDENCIES) plugin.newResource = path.join(__dirname, 'dependencies.js')
                return !String(plugin.resourceRegExp).includes('NotificationArea')
            }),
        ],
    }
}
