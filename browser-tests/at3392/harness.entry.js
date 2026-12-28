/**
 * AT-3392 harness: the at3346 harness (REAL AnnaShell, top bars, conversation and anna.css on synthetic
 * data) plus a record of the screens the app is asked to open.
 */
// The explicit extension bypasses the harness's NavigationService replacement: this is the one
// navigateToHome uses.
import NavigationService from '../../utils/NavigationService.js'
import '../at3346/harness.entry'

window.__openedScreens = []
NavigationService.subscribe(({ routeName }) => window.__openedScreens.push(routeName))
