import { modeColor } from '../../../../Themes/colorMode'

// The colours of chat messages on the page (2026-12-28, Karsten: the grey answers looked depressing):
// answers and the live activity card in a very light blue, your own messages in the strong Alldone blue
// with white text, so it stays clear who is writing. Used by Assistant Mode (annaThemeVariables.js) and
// the object chats (chatMessageBubble.js). Each pair is [light mode, dark mode]. The comment popup is
// always navy and keeps its own colours.
export const CHAT_ANSWER_SURFACE = modeColor('#F2F7FF', '#1A2536')
export const CHAT_ANSWER_BORDER = modeColor('#D3E3FB', '#2B405F')
export const CHAT_ANSWER_ACCENT = modeColor('#0C66FF', '#5AACFF')
// Small text on the answer surface: at least 4.5:1 in both modes.
export const CHAT_ANSWER_LABEL = modeColor('#46648F', '#A9C7EE')

export const CHAT_OWN_SURFACE = modeColor('#0C66FF', '#0A55D6')
// Everything written straight on the own bubble. White is 4.9:1 on the light mode's blue, so small
// text (time, channel) is white too: any paler shade would fall below 4.5:1.
export const CHAT_OWN_TEXT = '#FFFFFF'
// Fills and lines on the own bubble (quotes, code, table lines).
export const CHAT_OWN_FILL = 'rgba(0, 20, 70, 0.22)'
export const CHAT_OWN_LINE = 'rgba(255, 255, 255, 0.4)'
