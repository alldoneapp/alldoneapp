/**
 * The screens (and the calendar) that are not needed to start the app, each loaded in a file of its own
 * the first time it is opened (see LazyScreen.js). In a module of its own so tests can replace it: Jest's
 * Babel setup does not transform dynamic `import()`.
 *
 * A screen only leaves the start bundle while nothing else imports it statically.
 */
export const SCREEN_LOADERS = {
    AdminPanelView: () => import(/* webpackChunkName: "screen-admin" */ '../AdminPanel/AdminPanelView'),
    AppAuthPage: () => import(/* webpackChunkName: "screen-app-auth" */ '../AppAuth/AppAuthPage'),
    ArtifactsView: () => import(/* webpackChunkName: "screen-artifacts" */ '../ArtifactsView/ArtifactsView'),
    AssistantDetailedView: () =>
        import(/* webpackChunkName: "screen-assistant" */ '../AssistantDetailedView/AssistantDetailedView'),
    CalendarGrid: () => import(/* webpackChunkName: "calendar" */ '../UIComponents/Calendar/CalendarGrid'),
    ChatDetailedView: () => import(/* webpackChunkName: "screen-chat" */ '../ChatsView/ChatDetailedView'),
    ChatsView: () => import(/* webpackChunkName: "screen-chats" */ '../ChatsView/ChatsView'),
    ContactDetailedView: () =>
        import(/* webpackChunkName: "screen-contact" */ '../ContactDetailedView/ContactDetailedView'),
    ContactsView: () => import(/* webpackChunkName: "screen-contacts" */ '../ContactsView/ContactsView'),
    GoalDetailedView: () => import(/* webpackChunkName: "screen-goal" */ '../GoalDetailedView/GoalDetailedView'),
    GoalsView: () => import(/* webpackChunkName: "screen-goals" */ '../GoalsView/GoalsView'),
    MeetingBookingPage: () => import(/* webpackChunkName: "screen-meet" */ '../MeetingBooking/MeetingBookingPage'),
    NotesDetailedView: () => import(/* webpackChunkName: "screen-note" */ '../NotesView/NotesDV/NotesDetailedView'),
    NotesView: () => import(/* webpackChunkName: "screen-notes" */ '../NotesView/NotesView'),
    OnboardingView: () => import(/* webpackChunkName: "screen-onboarding" */ '../Onboarding/OnboardingView'),
    PaymentSuccessPage: () => import(/* webpackChunkName: "screen-payment" */ '../PaymentSuccess/PaymentSuccessPage'),
    PrivateResourcePage: () =>
        import(/* webpackChunkName: "screen-private" */ '../PrivateResource/PrivateResourcePage'),
    ProjectDetailedView: () =>
        import(/* webpackChunkName: "screen-project" */ '../ProjectDetailedView/ProjectDetailedView'),
    RootViewFeedsGlobalProject: () =>
        import(/* webpackChunkName: "screen-updates" */ '../Feeds/RootViewFeedsGlobalProject'),
    SettingsView: () => import(/* webpackChunkName: "screen-settings" */ '../SettingsView/SettingsView'),
    SkillDetailedView: () => import(/* webpackChunkName: "screen-skill" */ '../SkillDetailedView/SkillDetailedView'),
    TaskDetailedView: () => import(/* webpackChunkName: "screen-task" */ '../TaskDetailedView/TaskDetailedView'),
    UserDetailedView: () => import(/* webpackChunkName: "screen-user" */ '../UserDetailedView/UserDetailedView'),
    WhatsAppOnboarding: () =>
        import(/* webpackChunkName: "screen-whatsapp-onboarding" */ '../Onboarding/WhatsAppOnboarding'),
    WikiView: () => import(/* webpackChunkName: "screen-wiki" */ '../WikiView/WikiView'),
}
