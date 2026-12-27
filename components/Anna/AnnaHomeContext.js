import { createContext } from 'react'

/**
 * AT-3356: what the Home button (TopBar/HomeButton) does inside AnnaShell. Null outside it (shared
 * links), where Home is the open task list.
 * - `opensAssistant`: the person's saved mode (utils/homeMode.js) is the assistant.
 * - `goHome()`: opens the assistant's chat or the open tasks, by that mode.
 */
export default createContext(null)
