const path = require('path')

// AT-3251: the mic button, its gesture, the recording pill, the waveform, the hold overlay and the
// note banner are all REAL. Only the leaves that would open a real microphone or reach Firebase are
// replaced, so a run never leaves 127.0.0.1 and never records anything:
//   - useRambleRecorder → a simulated recorder whose level follows a synthetic speech envelope
//   - ramblerWarmup / ramblerBackend → inert (processing stays pending so it can be captured)
//   - redux/store → a two-method stub (RambleButton only dispatches on errors)
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(
            /hooks\/useRambleRecorder$/,
            path.join(__dirname, 'fakeRambleRecorder.js')
        ),
        new webpack.NormalModuleReplacementPlugin(/utils\/ramblerWarmup$/, path.join(__dirname, 'stubs.js')),
        new webpack.NormalModuleReplacementPlugin(/Rambler\/ramblerBackend$/, path.join(__dirname, 'stubs.js')),
        new webpack.NormalModuleReplacementPlugin(/redux\/store$/, path.join(__dirname, 'store.js')),
    ],
})
