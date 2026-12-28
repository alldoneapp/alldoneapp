const path = require('path')

// Same leaf replacements as at2770: the popup, its host and the overlay layer are real; the
// account, the server read and the network are fixtures (no login, no production requests).
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(
            /(?:BackendBridge|Observers|HelperFunctions|ContactsHelper|EstimationHelper|\w+Firestore|UserDataCache|newDayAcknowledgement|reportNewDayStatisticsError|appResume|DayRateTimeLogHelper|happinessProjects|EndDayStatisticsHelper|DateFormatPickerModal|connectionHealth|TranslationService|NavigationService|ProjectHelper|assistantsHelper|suggestedTaskBulkActions|redux\/store|redux\/actions|backends\/firestore)$/,
            path.join(__dirname, 'dependencies.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /(?:lottie-react|GoalProgress|ProjectDayActivity|ProjectHappinessRatingList)$/,
            path.join(__dirname, 'empty.js')
        ),
    ],
})
