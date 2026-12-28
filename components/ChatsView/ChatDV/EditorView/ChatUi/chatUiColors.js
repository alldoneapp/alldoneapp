import { colors } from '../../../../styles/global'
import { DARK_PALETTE, LIGHT_PALETTE, modeColor } from '../../../../../Themes/colorMode'

// The accents of a chat card (AT-3350). Surfaces, borders and text are the app's tokens; these are
// the colours that have no token and were too dim on the dark card. Light mode keeps exactly what the
// cards always used (Karsten, 2026-12-23); dark mode reaches 4.5:1 for text.

/** Links, outlined buttons and chips. */
export const CHAT_UI_ACCENT = modeColor(colors.Primary100, DARK_PALETTE.AccentText)
/** The fill of a primary button or chosen chip, under white text. */
export const CHAT_UI_FILL = modeColor(colors.Primary100, colors.Primary200)
/** Errors and the required mark; the same pair as VmInteractionCard. */
export const CHAT_UI_DANGER = modeColor(colors.UtilityRed200, '#FF6B6B')
/** Text of a row that is dimmed as a whole ("Not available"). */
export const CHAT_UI_MUTED = modeColor(LIGHT_PALETTE.Text03, DARK_PALETTE.Text02)
