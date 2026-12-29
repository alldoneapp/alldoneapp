/**
 * AT-3403 harness: the at3392 harness (REAL AnnaShell, top bars, AnnaFocusTask and scroll code on
 * synthetic data) with a task list behind it (`?reveal=1`) that loads the way All projects does: the
 * focus task's row mounts some time after the list was opened, and a section above it arrives later still.
 */
import { getWorkspaceTasks, notifyWorkspaceTasks } from '../anna-workspace/services'
import NavigationService from '../../utils/NavigationService.js'
import '../at3392/harness.entry'

const ROW_AFTER_MS = 400
const SECTION_AFTER_MS = 900

NavigationService.subscribe(({ routeName }) => {
    if (routeName !== 'Root' || getWorkspaceTasks().length) return
    setTimeout(() => {
        getWorkspaceTasks().push({ id: 'focus1', title: 'Switch between the assistant and the app' })
        notifyWorkspaceTasks()
    }, ROW_AFTER_MS)
    setTimeout(() => {
        const section = document.createElement('div')
        section.dataset.testid = 'late-section'
        section.style.cssText = 'height: 420px; background: #eef4ff'
        document.querySelector('[data-anna-object-id="focus1"]').parentElement.prepend(section)
    }, SECTION_AFTER_MS)
})
