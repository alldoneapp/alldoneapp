import { colors } from '../styles/global'
import { themed } from '../../Themes/colorMode'
import {
    CHAT_ANSWER_ACCENT,
    CHAT_ANSWER_BORDER,
    CHAT_ANSWER_SURFACE,
    CHAT_OWN_SURFACE,
    CHAT_OWN_TEXT,
} from '../ChatsView/ChatDV/EditorView/chatColors'
import { getAnnaWorkingGlowVariables } from '../ChatsView/ChatDV/EditorView/assistantProgressGlow'

// The custom properties anna.css reads. AnnaShell sets them on its root; a surface that reuses
// Anna's styles outside the shell (the main app's floating call panel, AT-3038) sets the same
// ones, so both follow light and dark mode through the same tokens.
export const ANNA_THEME_VARIABLES = {
    '--anna-ink': colors.Text01,
    '--anna-muted': colors.Text02,
    '--anna-placeholder': colors.Text03,
    '--anna-accent': colors.Primary200,
    // Blue text that reads on both surfaces (activity card labels, AT-3046).
    '--anna-accent-text': themed.AccentText,
    '--anna-unread': colors.UtilityRed200,
    // AT-3382: a card whose VM is blocked on the user. Amber, so it is neither unread (red) nor a link.
    '--anna-attention': colors.UtilityYellow300,
    '--anna-attention-tint': colors.UtilityYellow112,
    // White text reads on it in both modes (the plain accent is too light for small text).
    '--anna-button': colors.Primary300,
    '--anna-neutral': colors.Grey200,
    // The chat bubbles: answers in the colour of the live activity card, the user's in strong blue.
    '--anna-answer': CHAT_ANSWER_SURFACE,
    '--anna-answer-border': CHAT_ANSWER_BORDER,
    '--anna-own': CHAT_OWN_SURFACE,
    '--anna-own-ink': CHAT_OWN_TEXT,
    '--anna-tint': colors.UtilityBlue100,
    '--anna-hover': colors.UtilityBlue112,
    '--anna-border': colors.Grey300,
    '--anna-bezel': colors.Grey400,
    '--anna-focus': colors.UtilityBlue150,
    '--anna-surface': colors.Grey100,
    // The composer: the top bar's grey, and a strong blue ring while it has the focus.
    '--anna-composer-surface': themed.GraySidebar,
    '--anna-composer-ring': CHAT_ANSWER_ACCENT,
    // AT-3057: the Empty Inbox celebration in the header: a green pill, tinted in dark mode.
    '--anna-success': colors.UtilityGreen300,
    '--anna-success-tint': colors.UtilityGreen100,
    '--anna-success-border': colors.UtilityGreen150,
    // AT-3238: the glow of the workspace frame and its working label, in the colours of the
    // live activity card's glow.
    ...getAnnaWorkingGlowVariables(),
}
