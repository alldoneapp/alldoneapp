const path = require('path')
module.exports = (config, webpack) => ({
    ...config,
    plugins: [
        ...config.plugins,
        new webpack.NormalModuleReplacementPlugin(
            /(?:NotesEditorView|NoteTitlePresentation|sharedNoteSubscriptions)$/,
            path.join(__dirname, 'note-content.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /(?:TagList|BackButton|NoteTitleEdition|BotLine|DVHamburgButton)$/,
            resource => {
                if (resource.context.endsWith('/NotesView/NotesDV')) resource.request = path.join(__dirname, 'empty.js')
            }
        ),
        ...[
            /react-redux$/,
            /redux\/store$/,
            /ModalsManager\/modalsManager$/,
            /ContactsView\/Utils\/ContactsHelper$/,
            /utils\/backends\/firestore$|^\.\.\/firestore$/,
            /utils\/backends\/Chats\/chatsComments$/,
            /utils\/backends\/Chats\/commentOutbox$/,
            /utils\/backends\/Assistants\/browserApprovals$/,
            /utils\/backends\/Assistants\/browserTakeover$/,
            /utils\/backends\/Assistants\/assistantRuns$/,
            /utils\/assistantHelper$/,
            /utils\/appResume$/,
            /utils\/NavigationService$/,
            /utils\/SharedHelper$/,
            /URLSystem\/URLTrigger$/,
            /i18n\/TranslationService$/,
            /AdminPanel\/Assistants\/assistantsHelper$/,
            /UIComponents\/AssistantVoiceCallProvider$/,
            /Feeds\/Utils\/HelperFunctions$/,
            /ChatsView\/Utils\/ChatHelper$/,
        ].map(pattern => new webpack.NormalModuleReplacementPlugin(pattern, path.join(__dirname, 'services.js'))),
        new webpack.NormalModuleReplacementPlugin(/hooks\/Chats\/useGetMessages$/, path.join(__dirname, 'messages.js')),
        new webpack.NormalModuleReplacementPlugin(/hooks\/useRambleRecorder$/, path.join(__dirname, 'recorder.js')),
        new webpack.NormalModuleReplacementPlugin(
            /(?:^|[\/])(?:BackendBridge|WrapperMentionsModal|ProjectHelper|TasksHelper|PremiumHelper|LinkingHelper|RecordVideo|ScreenRecording|NotAvailableScreenRecording|\w+Firestore)(\.js)?$/,
            path.join(__dirname, '../at2718/dependencies.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /NotesView\/NotesDV\/EditorView\/mentionsHelper$/,
            path.join(__dirname, '../at2718/dependencies.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /utils\/HelperFunctions$/,
            path.join(__dirname, '../at2718/dependencies.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /(AnnaWorkspaceHighlight|useAnnaMessageReadState|VoiceMicrophoneStatus|AssistantVoiceCallButton|MentionsModal\/GoalProgress|TopBar\/TopBarStatisticArea|TopBar\/NotificationArea|\/ChatsButton)$/,
            path.join(__dirname, 'empty.js')
        ),
        // The real popup is checked by at3244; here only which chat it opens for.
        new webpack.NormalModuleReplacementPlugin(
            /RichCommentModal\/TaskChatPopup$/,
            path.join(__dirname, 'task-chat-popup.js')
        ),
        new webpack.NormalModuleReplacementPlugin(
            /ChatsView\/ChatDV\/EditorView\/MessageItemBody$/,
            path.join(__dirname, 'message.js')
        ),
    ],
})
