import { computeSafeAreaModalMaxWidth, computeSafeAreaOverlayPadding } from '../../../utils/modalSafeArea'
import { isSheetPresentation, resolveWideModalWidth } from '../../../hooks/useModalSizing'
import { POPOVER_MOBILE_WIDTH } from '../../styles/global'
import { MODAL_WIDE_COMPACT_BREAKPOINT } from '../../styles/modals'

/**
 * Where the "A new day has begun" popup is placed (AT-3083).
 *
 * App mode (`alldone`) keeps the popup in the Alldone pane, as before. In Assistant
 * (`chat`) and Both (`split`) the popup covers the whole browser window: the pane can be
 * hidden there (Assistant mode, a phone or narrow window with the chat in front, the
 * browser or VM screen), and a pane-scoped overlay is then hidden with it while it still
 * holds the daily reload. Decided with the product owner on 2026-11-18: in both assistant
 * layouts it always uses the whole window, including over the chat.
 */
export const isNewDayFullWindowLayout = layout => layout === 'chat' || layout === 'split'

/**
 * Card width, compact flag and overlay padding for the whole-window placement.
 *
 * The redux screen flags (`smallScreenNavigation`, `isMiddleScreen`) and the shared
 * popup helpers follow the Alldone pane in assistant mode, which is the wrong box
 * once the popup covers the window. The shared wide-modal width formula is applied
 * directly to the browser window here.
 */
export const getNewDayFullWindowLayout = ({ windowWidth, insets } = {}) => {
    const width = Number.isFinite(windowWidth) ? windowWidth : 0
    const isSheet = isSheetPresentation(width)
    const maxWidth = computeSafeAreaModalMaxWidth({ windowWidth: width, insets })
    const cardWidth = resolveWideModalWidth({
        windowWidth: width,
        availableWidth: maxWidth,
        isSheet,
        fallbackWidth: POPOVER_MOBILE_WIDTH,
    })
    return {
        compact: cardWidth < MODAL_WIDE_COMPACT_BREAKPOINT,
        cardStyle: { minWidth: cardWidth, maxWidth: cardWidth, width: cardWidth },
        overlayPadding: computeSafeAreaOverlayPadding({ insets }),
    }
}
