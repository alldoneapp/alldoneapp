// Only for AT3317_BEFORE_FIX builds: the code before the fix has no ChatUiOpenLink, so the harness's
// Anna popup opener has nothing to provide.
import { createContext } from 'react'

export const ChatUiOpenerContext = createContext(null)
