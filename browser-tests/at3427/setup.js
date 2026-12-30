const path = require('path')

// CustomTextInput3, Quill, styles.css, RambleButton and the hold overlay are real. Replaced: the
// backend, the store, and the recorder (no microphone, no network), which the page drives by hand.
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(/redux\/store$/, path.join(__dirname, 'store.js')),
        new webpack.NormalModuleReplacementPlugin(/hooks\/useRambleRecorder$/, path.join(__dirname, 'recorder.js')),
        new webpack.NormalModuleReplacementPlugin(
            /utils\/ramblerWarmup$|Rambler\/ramblerBackend$/,
            path.join(__dirname, 'rambler.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /(?:^|[\/])(?:BackendBridge|WrapperMentionsModal|ProjectHelper|TasksHelper|PremiumHelper|TranslationService|LinkingHelper|HelperFunctions|assistantsHelper|RecordVideo|ScreenRecording|NotAvailableScreenRecording|\w+Firestore)(\.js)?$/,
            path.join(__dirname, 'dependencies.js')
        ),
    ],
})
