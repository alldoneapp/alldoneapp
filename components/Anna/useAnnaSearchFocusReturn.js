import { useCallback, useEffect, useRef } from 'react'
import { useSelector } from 'react-redux'

// The composer's rich text field; a plain field stands in for it in tests.
const COMPOSER_FIELD = '[contenteditable="true"], textarea'

/**
 * AT-3368: closing global search over the assistant puts the person back where they were, so a message
 * they were typing goes on in the composer. Only the composer: a field in Alldone beside the chat would
 * get its caret back in the wrong place, and the app never restores that focus either. `focusChatInput`
 * keeps the keyboard down on a touch screen.
 *
 * Returns a function for a close that opens a search result: the focus then belongs to the result.
 */
export default function useAnnaSearchFocusReturn({ active, chatPane, focusChatInput }) {
    const searchOpen = useSelector(state => !!state.showGlobalSearchPopup)
    const typedInChat = useRef(false)
    const wasOpen = useRef(false)

    // The press on the search button takes the focus off the composer before search opens, so what had
    // it is read on every press and key while search is closed.
    useEffect(() => {
        if (!active || searchOpen) return undefined
        const remember = () => {
            const element = document.activeElement
            typedInChat.current = !!element?.matches?.(COMPOSER_FIELD) && !!chatPane.current?.contains(element)
        }
        document.addEventListener('pointerdown', remember, true)
        document.addEventListener('keydown', remember, true)
        return () => {
            document.removeEventListener('pointerdown', remember, true)
            document.removeEventListener('keydown', remember, true)
        }
    }, [active, searchOpen, chatPane])

    useEffect(() => {
        const closed = wasOpen.current && !searchOpen
        wasOpen.current = searchOpen
        if (!closed || !typedInChat.current) return
        typedInChat.current = false
        // The search field went with the dialog. Anything else that has the focus by now keeps it.
        if (active && (!document.activeElement || document.activeElement === document.body)) focusChatInput()
    }, [searchOpen, active, focusChatInput])

    return useCallback(() => {
        typedInChat.current = false
    }, [])
}
