const path = require('path')

// Faked boundaries only: the Firestore/Backend layer (fakeBackend.js: simulated callable and
// note upload) and the websocket collaboration provider. Everything the user sees and the whole
// recording chain (hook, AudioWorklet capture, IndexedDB queue, Quill, Yjs, y-quill, the note
// editor, toolbar and status banner) is the real app code. No Firebase, Deepgram or Gold.
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(
            /(?:utils\/backends\/firestore|utils\/BackendBridge|backends\/Notes\/notesFirestore)(\.js)?$/,
            path.join(__dirname, 'fakeBackend.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /EditorView\/noteCollaborationProvider(\.js)?$/,
            path.join(__dirname, 'fakeProvider.js')
        ),
    ],
})
