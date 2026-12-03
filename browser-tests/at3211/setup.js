const path = require('node:path')

// Like at2778: the real AnnaConversation, AnnaGoldNotice, Icon and anna.css; Firebase-backed leaves are
// replaced with inert fakes (no network, no Firebase), NavigationService with a recorder.
module.exports = (config, webpack) => {
    const stubs = [
        'connectionState',
        'firestore',
        'assistantHelper',
        'FloatingAssistantVoiceCall',
        'useGetMessages',
        'AnnaMessageBody',
        'useAnnaMessageReadState',
        'useAnnaContextNotices',
        'useAnnaProjectSwitchNotices',
        'useAnnaActivityNotices',
        'useAnnaMessageSends',
        'annaWorkspaceWorkState',
        'ContactsHelper',
        'RambleButton',
        'AddFeedAttachButton',
        'useRambleRecorder',
        'AnnaChatComposer',
        'AnnaMessageAuthor',
        'AnnaTimestamp',
        'AnnaActivityNotice',
        'AssistantProgress',
        'ChatHelper',
        'NavigationService',
        'AssistantTaskSearchButtonWrapper',
        'ComposerModelButton',
    ]
    const leaf = request =>
        request.endsWith('useAnnaMessageSends')
            ? 'sends.js'
            : request.endsWith('useGetMessages')
              ? 'messages.js'
              : request.endsWith('useAnnaContextNotices')
                ? 'viewNotice.js'
                : /useAnna(?:MessageReadState|ProjectSwitchNotices|ActivityNotices)$/.test(request)
                  ? 'notices.js'
                  : request.endsWith('AnnaChatComposer')
                    ? 'composer.js'
                    : request.endsWith('NavigationService')
                      ? 'navigation.js'
                      : 'stubs.js'
    return {
        ...config,
        plugins: [
            ...config.plugins,
            new webpack.NormalModuleReplacementPlugin(new RegExp(`(?:^|/)(?:${stubs.join('|')})$`), resource => {
                resource.request = path.join(__dirname, leaf(resource.request))
            }),
        ],
    }
}
