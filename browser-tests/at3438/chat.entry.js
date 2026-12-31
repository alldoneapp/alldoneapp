// The REAL task chat tab with ChatBoard (AT-3328 harness) plus the app's software-keyboard handling.
import '../at3328/harness.entry'
import store from '../../redux/store'
import start from './common'

// `useTranslator` takes the language from the user, whom that harness creates without one. Set before
// its first render, which waits for the (aborted) Firebase start.
store.getState().loggedUser.language = 'de'
start()
