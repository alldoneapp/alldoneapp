import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import ReactQuill from 'react-quill-new'
import CustomTextInput3 from '../Feeds/CommentsTextInput/CustomTextInput3'
import {
    insertAttachmentInsideEditor,
    insertFilesAsAttachments,
    TASK_THEME,
} from '../Feeds/CommentsTextInput/textInputHelper'
import { checkIsLimitedByTraffic } from '../Premium/PremiumHelper'
import { CHAT_INPUT_LIMIT_IN_CHARACTERS } from '../../utils/assistantHelper'
import { warmAssistantChatBackend } from '../../utils/assistantWarmup'

const Delta = ReactQuill.Quill.import('delta')

// AT-3262: the field rests at one 24px line (it rested at two until 2026-12-11) and grows as the
// text wraps, up to `maxHeight`. anna.css gives the editor the same `min-height`.
export const ANNA_COMPOSER_MIN_HEIGHT = 24
// A short page (a small phone in landscape, or one with its keyboard open) has less than 35% left:
// the bars above, the edge of the messages and the composer's own toolbar take about 254px. A longer
// draft scrolls inside the field there instead of pushing + and Send below the edge of the screen.
// `--anna-safe-bottom` (anna.css) is the home indicator's room, 0 while the keyboard covers it (AT-3397).
// `--anna-composer-notice` (anna.css) is the room of an offline or error line above the field.
export const ANNA_COMPOSER_MAX_HEIGHT =
    'min(240px, 35dvh, max(24px, 100dvh - var(--app-keyboard-inset, 0px) - env(safe-area-inset-top, 0px) - var(--anna-safe-bottom, 0px) - 254px - var(--anna-composer-notice, 0px)))'

// Reuse the chat editor's picker, embeds and serialization. Anna keeps its own
// dictation controls and send lifecycle, including concurrent messages/retries.
const AnnaChatComposer = forwardRef(function AnnaChatComposer(
    { projectId, placeholder, label, disabled, initialText, onChangeText, onFocus, onSubmit, onResize },
    ref
) {
    const initialDraft = useRef(initialText)
    const [height, setHeight] = useState(ANNA_COMPOSER_MIN_HEIGHT)
    const input = useRef(null)
    const editor = useRef(null)
    const selection = useRef({ index: 0, length: 0 })
    const mentionsActive = useRef(false)
    const frame = useRef(null)

    useEffect(() => {
        editor.current?.root.setAttribute('aria-label', label)
    }, [label])

    useEffect(() => {
        if (!frame.current || !onResize || typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(onResize)
        observer.observe(frame.current)
        return () => observer.disconnect()
    }, [onResize])

    // AT-3346: closing a phone's keyboard takes the focus but leaves the caret, and both Quill and
    // react-quill put a remembered caret back when the content changes, which focuses the editor. So
    // sending from a field the user had left would open the keyboard again. Quill's own blur drops the
    // caret. Only when it is in this editor: the page has one selection, and it may be in a note.
    const forgetCaret = () => {
        if (editor.current?.getSelection()) editor.current.blur()
    }

    useImperativeHandle(ref, () => ({
        focus: () => input.current?.focus(),
        hasFocus: () => !!editor.current?.hasFocus(),
        blur: forgetCaret,
        clear: () => {
            if (!editor.current?.hasFocus()) forgetCaret()
            input.current?.clear()
            selection.current = { index: 0, length: 0 }
            mentionsActive.current = false
        },
        setContent: text => input.current?.clearAndSetContent(text),
        // AT-3427: the live words of a dictation, drawn after the draft and never part of it.
        setDictationPreview: text => input.current?.setDictationPreview(text),
        getPane: () => frame.current?.closest('.anna-conversation'),
        addAttachment: (text, uri) => {
            const quill = editor.current
            if (!quill || disabled) return
            const { index } = quill.getSelection() || selection.current
            insertAttachmentInsideEditor(index, quill, text, uri)
        },
        // AT-2928: files dropped on the chat pane. Same embeds, size limit and traffic limit
        // as the attach button and a paste, so sending uploads them through the usual path.
        addFiles: files => {
            const quill = editor.current
            if (!quill || disabled || checkIsLimitedByTraffic(projectId)) return []
            const { index, length } = quill.getSelection() || selection.current
            const startIndex = Math.min(index + length, Math.max(0, quill.getLength() - 1))
            const { addedFiles, nextCursorIndex } = insertFilesAsAttachments({ files, editor: quill, startIndex })
            if (addedFiles.length > 0) selection.current = { index: nextCursorIndex, length: 0 }
            return addedFiles
        },
        // Returns whether the transcript actually landed, so a hold-to-send (AT-2929) never
        // sends a draft the transcript did not reach.
        insertDictation: (text, visible) => {
            const quill = editor.current
            if (!quill || disabled || !text) return false
            const shouldFocus = visible && frame.current?.closest('form')?.contains(document.activeElement)
            const { index, length } = quill.getSelection() || selection.current
            const before = index > 0 ? quill.getText(index - 1, 1) : ''
            const after = quill.getText(index + length, 1)
            const insertion = `${before && !/\s/.test(before) ? ' ' : ''}${text}${
                after && !/^[\s.,!?;:)\]}]/.test(after) ? ' ' : ''
            }`
            quill.updateContents(new Delta().retain(index).delete(length).insert(insertion), 'user')
            const caret = Math.min(index + insertion.length, quill.getLength() - 1)
            selection.current = { index: caret, length: 0 }
            // setSelection focuses Quill: a delayed transcript must leave the
            // workspace in control when the user has moved away from the chat.
            if (shouldFocus) quill.setSelection(caret, 0, 'silent')
            return true
        },
    }))

    return (
        <div
            ref={frame}
            className="anna-rich-composer"
            onFocusCapture={event => {
                warmAssistantChatBackend()
                onFocus?.(event)
            }}
            onKeyDownCapture={event => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                event.preventDefault()
                if (mentionsActive.current) return
                event.stopPropagation()
                if (event.shiftKey) {
                    const quill = editor.current
                    if (disabled || !quill) return
                    const { index, length } = quill.getSelection() || selection.current
                    quill.updateContents(new Delta().retain(index).delete(length).insert('\n'), 'user')
                    quill.setSelection(index + 1, 0, 'silent')
                    return
                }
                if (!disabled) onSubmit()
            }}
        >
            <CustomTextInput3
                ref={input}
                projectId={projectId}
                placeholder={placeholder}
                styleTheme={TASK_THEME}
                initialTextExtended={initialDraft.current}
                focusOnInitialText={false}
                autoExpand
                fixedHeight={height}
                maxHeight={ANNA_COMPOSER_MAX_HEIGHT}
                onContentSizeChange={(_, naturalHeight) => setHeight(Math.max(ANNA_COMPOSER_MIN_HEIGHT, naturalHeight))}
                characterLimit={CHAT_INPUT_LIMIT_IN_CHARACTERS}
                otherFormats={['image', 'attachment', 'customImageFormat', 'videoFormat']}
                disabledEdition={disabled}
                keepBreakLines
                hideDictation
                // AT-3370: anna.css gives the editor no top padding, so the first 24px line starts at 0.
                clearButtonTop={0}
                insertAssistantAsMention
                getMentionViewport={() => {
                    const bounds = frame.current?.closest('.anna-conversation')?.getBoundingClientRect()
                    return bounds && { ...bounds.toJSON(), active: true }
                }}
                onChangeText={text => {
                    if (text) warmAssistantChatBackend()
                    onChangeText?.(text)
                }}
                setMentionsModalActive={active => {
                    mentionsActive.current = active
                }}
                onCustomSelectionChange={range => {
                    if (range) selection.current = range
                }}
                setEditor={quill => {
                    editor.current = quill
                    quill.root.setAttribute('role', 'textbox')
                    quill.root.setAttribute('aria-label', label)
                    quill.root.setAttribute('aria-multiline', 'true')
                }}
            />
        </div>
    )
})

export default AnnaChatComposer
