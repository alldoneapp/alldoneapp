const path = require('path')

// Replace only the two leaves that would talk to a server; see fakes.js.
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(
            /NotesDV\/EditorView\/(?:noteLocalPersistence|noteCollaborationProvider)$|^\.\/(?:noteLocalPersistence|noteCollaborationProvider)$/,
            path.join(__dirname, 'fakes.js')
        ),
    ],
})
