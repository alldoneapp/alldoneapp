/**
 * AT-3350 browser harness: chat cards (A2UI) in both colour modes. The page is at3317's
 * (?view=chat|popup|anna[&popup=1], &dark=1) with this directory's cards (?case=, cards.js), plus
 * what that page leaves out: the app's `*:focus { outline: none }` (setRootStyles), without which a
 * missing focus ring would look fine here, and `window.__setColorMode` to switch the mode live.
 */
import '../at3317/harness.entry'
import HelperFunctions from '../../utils/HelperFunctions'
import { setColorModePreference } from '../../Themes/colorMode'

HelperFunctions.setRootStyles()
window.__setColorMode = setColorModePreference
