/**
 * AT-3346 harness: the anna-workspace harness (REAL AnnaShell, AnnaConversation, Quill composer and
 * anna.css on synthetic data) plus the app's REAL software-keyboard handling, which App starts.
 */
import { startVirtualKeyboardViewport } from '../../utils/virtualKeyboard'
import '../anna-workspace/harness.entry'

startVirtualKeyboardViewport()
