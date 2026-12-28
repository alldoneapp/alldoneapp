/**
 * AT-3314: one-tap clear for the Quill inputs (CustomTextInput3) — the clear itself and where its ×
 * sits next to the in-field + and mic.
 */

/**
 * Empties a Quill editor as a USER edit and leaves the caret at the start.
 *
 * - 'user' source: the change runs the editor's normal onChange path, so the host only sees
 *   onChangeText('') — whatever it does with an emptied field (nothing, autosave, disable Send) is
 *   what happens. The clear never saves, sends or submits by itself.
 * - It lands in Quill's history (`userOnly: true`), so Cmd/Ctrl+Z brings the text back.
 * - It deletes up to, not including, the final newline. The change is a single `delete` op with
 *   no inserted '\n': title inputs treat an inserted breakline as Enter
 *   (`forceTriggerEnterActionForBreakLines`), and `setContents` would emit exactly that.
 *
 * Returns whether anything was removed.
 */
export function clearQuillText(editor) {
    if (!editor) return false
    const length = editor.getLength()
    const removed = length > 1
    if (removed) editor.deleteText(0, length - 1, 'user')
    editor.focus()
    editor.setSelection(0, 0, 'silent')
    return removed
}

// Geometry of the clear × relative to the in-field + and mic (24px each, 4px gap, 8px from the
// frame's right edge — see localDictationWrapperStyle in CustomTextInput3).
const IN_FIELD_CONTROL_SIZE = 24
const IN_FIELD_CONTROL_GAP = 4
const IN_FIELD_CONTROLS_RIGHT = 8

/** Width the + and mic take inside the field (none when they live in a toolbar below it). */
export function getInFieldControlsWidth({ controlsInToolbar, stacked, attachment, dictation }) {
    if (controlsInToolbar) return 0
    const count = (attachment ? 1 : 0) + (dictation ? 1 : 0)
    if (count === 0) return 0
    // A stacked column (+ above the mic) is one control wide.
    if (stacked) return IN_FIELD_CONTROL_SIZE
    return count * IN_FIELD_CONTROL_SIZE + (count - 1) * IN_FIELD_CONTROL_GAP
}

/** `right` of the × band: just left of the other controls, or where the mic would be alone. */
export function getClearButtonRight(inFieldControlsWidth) {
    return IN_FIELD_CONTROLS_RIGHT + inFieldControlsWidth + (inFieldControlsWidth > 0 ? IN_FIELD_CONTROL_GAP : 0)
}

/** Text padding that keeps the × and the other controls clear of the text. Same 2px breathing
 * room as the existing strips (8 + 24 + 2 = 34 for the mic alone, 62 for + and mic). */
export function getClearReservedWidth(clearButtonRight) {
    return clearButtonRight + IN_FIELD_CONTROL_SIZE + 2
}
