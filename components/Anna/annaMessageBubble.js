import { isAwaitingVmInteraction, showsAssistantLiveActivity } from '../ChatsView/ChatDV/EditorView/messageLoadingState'

// AT-3233: every message in Assistant Mode is a chat bubble (styles in anna.css). The user's sits
// on the right, the assistant's on the left, both fit their content up to the same responsive
// maximum. While the assistant's message shows a card instead of text (the Thinking card of a live
// chat run, a VM approval; the same cases MessageItemBody draws them for) it keeps that width and
// side but draws no bubble of its own around the card (`working`). A plain loading text keeps its
// bubble.
export const isAnnaMessageWorking = ({ own, isAssistant, isLoading, assistantRun }) =>
    !own &&
    !!isAssistant &&
    (showsAssistantLiveActivity(isAssistant, isLoading, assistantRun) || isAwaitingVmInteraction(assistantRun))

export const getAnnaMessageClassName = ({ own, working = false, queued = false }) =>
    [
        'anna-message',
        own ? 'anna-message-user' : 'anna-message-assistant',
        working && 'anna-message-working',
        queued && 'anna-message-queued',
    ]
        .filter(Boolean)
        .join(' ')
