import { colors } from '../../../styles/global'
import { alphaColor } from '../../../../Themes/colorMode'
import { CHAT_ANSWER_BORDER, CHAT_ANSWER_SURFACE, CHAT_OWN_SURFACE } from './chatColors'
import { isAnnaMessageWorking } from '../../../Anna/annaMessageBubble'

// AT-3236: the object chats (ChatBoard → MessageItem: task, goal, note, contact and topic chats)
// and the task comment popup (RichCommentModal → CommentsList → Comment) draw their messages as
// the same chat bubbles as Assistant Mode (AT-3233, `.anna-message` in anna.css). Assistant Mode
// styles its DOM with CSS; these views are React Native styles, so the geometry is repeated here
// once and both views read it from this module. Keep it in step with `.anna-message`:
//   - your own messages on the right, everyone else (assistants and other people) on the left;
//   - a 16px radius with a 4px corner on the sender's top side;
//   - the bubble fits its content up to a shared maximum: 85% of the chat column, 92% when the
//     column is 520px or narrower (the same plain-CSS step as `--anna-bubble-max`, written as the
//     max-width itself, so `100%` is the bubble's column);
//   - while an assistant message shows a card instead of text (Thinking card of a live chat run,
//     VM approval: `isAnnaMessageWorking`), it takes that maximum width on the assistant's side and
//     draws no bubble around the card.

export const CHAT_BUBBLE_MAX_WIDTH = 'clamp(85%, (521px - 100%) * 1000, 92%)'
export const CHAT_BUBBLE_RADIUS = 16
export const CHAT_BUBBLE_SENDER_CORNER_RADIUS = 4

// The same predicate Assistant Mode uses (annaMessageBubble.js), so both decide alike when a
// message is a card rather than a bubble.
export const isChatBubbleWorking = isAnnaMessageWorking

/** Your own message: written by you, not by an assistant answering as you. */
export const isOwnChatMessage = (message, userId) =>
    !!userId && !!message && message.creatorId === userId && !message.fromAssistant

// Page palette: the same colours as Assistant Mode (chatColors.js, --anna-answer / --anna-own), each a
// light/dark pair. On your own bubble the content is drawn with `onAccent` (white text).
// Popup palette: the comment popup is always dark navy (Secondary400) in both modes, so its bubbles
// are the same shapes in navy tones: a lighter navy on the left, a blue one for your own.
const PALETTES = {
    page: {
        other: { backgroundColor: CHAT_ANSWER_SURFACE, borderColor: CHAT_ANSWER_BORDER },
        own: { backgroundColor: CHAT_OWN_SURFACE, borderColor: CHAT_OWN_SURFACE },
        padding: { paddingVertical: 12, paddingHorizontal: 16 },
    },
    popup: {
        other: { backgroundColor: colors.Secondary300, borderColor: colors.Secondary200 },
        own: { backgroundColor: alphaColor(colors.Primary350, 0.4), borderColor: colors.Primary350 },
        // The popup is 305px wide: a slightly tighter inset leaves the text more room.
        padding: { paddingVertical: 10, paddingHorizontal: 12 },
    },
}

/**
 * The style of one message bubble.
 *   own      your message (right) or anyone else's (left)
 *   working  an assistant message that shows a card instead of text: full bubble width, no bubble
 *   editing  the message is open in the edit composer: the row keeps the full width, no bubble
 *   palette  'page' (chat views) or 'popup' (the dark comment popup)
 *   project  the other project the message is about (AT-3395, messageProject.js), whose tones replace
 *            the role's
 */
export const getChatBubbleStyle = ({
    own = false,
    working = false,
    editing = false,
    palette = 'page',
    project = null,
} = {}) => {
    if (editing) return { alignSelf: 'stretch' }
    if (working && !own) {
        return {
            alignSelf: 'flex-start',
            width: CHAT_BUBBLE_MAX_WIDTH,
            maxWidth: CHAT_BUBBLE_MAX_WIDTH,
            minWidth: 0,
        }
    }
    const tones = PALETTES[palette] || PALETTES.page
    return {
        alignSelf: own ? 'flex-end' : 'flex-start',
        maxWidth: CHAT_BUBBLE_MAX_WIDTH,
        minWidth: 0,
        borderWidth: 1,
        borderRadius: CHAT_BUBBLE_RADIUS,
        borderTopLeftRadius: own ? CHAT_BUBBLE_RADIUS : CHAT_BUBBLE_SENDER_CORNER_RADIUS,
        borderTopRightRadius: own ? CHAT_BUBBLE_SENDER_CORNER_RADIUS : CHAT_BUBBLE_RADIUS,
        ...tones.padding,
        ...(own ? tones.own : tones.other),
        ...project?.tones[palette]?.[own ? 'own' : 'other'],
    }
}
