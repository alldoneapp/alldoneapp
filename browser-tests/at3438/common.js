import { setColorModePreference } from '../../Themes/colorMode'
// The explicit extension bypasses the anna-workspace harness's TranslationService replacement.
import { setLanguage } from '../../i18n/TranslationService.js'
import { startVirtualKeyboardViewport } from '../../utils/virtualKeyboard'

// After the harness entry, which sets a mode of its own.
export default function start() {
    setColorModePreference(new URLSearchParams(window.location.search).get('mode') === 'dark' ? 'dark' : 'light')
    setLanguage('de')
    startVirtualKeyboardViewport()
}
