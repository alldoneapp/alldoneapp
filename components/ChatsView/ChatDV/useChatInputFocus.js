import { useEffect, useRef } from 'react'

import { createNoteEditingFocusController } from '../../NotesView/NotesDV/EditorView/noteEditingFocus'

/**
 * AT-3328: reports when the user starts writing in a chat composer and when focus leaves it, so
 * the task chat can take the compact header while its text field is in use.
 *
 * Reuses the Notes editing-focus controller (AT-3323) on the composer:
 * - editor root: the composer's Quill text (`.ql-editor`), scope: the whole composer (text field +
 *   its buttons), and like Notes anything the composer opened (assistant picker, mention list,
 *   modals) counts as part of it;
 * - engage on a click/tap in the text or an editing keystroke in it (typing into the field the
 *   desktop auto-focus prepared counts, `Tab` does not: it switches the detail tabs). Focus alone
 *   never engages, because the composer is focused programmatically on open, after a quote, a
 *   draft hand-off or a mention pick — a task chat must still open with the full header;
 * - leave when focus actually leaves the composer (focus elsewhere, or a blur to nothing on a
 *   focused page such as the phone keyboard closing). A press outside only leaves once focus is
 *   gone too, so scrolling the thread by touch with the keyboard up keeps the layout.
 *
 * `composerRef` must point at a DOM node that contains the composer (react-native-web View ref).
 */
export default function useChatInputFocus({ enabled, composerRef, onEngage, onLeave }) {
    const handlersRef = useRef({ onEngage, onLeave })
    handlersRef.current = { onEngage, onLeave }

    useEffect(() => {
        if (!enabled || typeof document === 'undefined') return undefined
        const controller = createNoteEditingFocusController({
            getEditorRoot: () => composerRef.current?.querySelector?.('.ql-editor') || null,
            getScopeRoot: () => composerRef.current || null,
            onEngage: kind => handlersRef.current.onEngage?.(kind),
            onLeave: () => handlersRef.current.onLeave?.(),
            engageOnFocus: false,
            leaveOnOutsidePress: false,
            ignoredKeys: ['Tab'],
        })
        return () => controller.dispose()
    }, [enabled, composerRef])
}
