let register = null

/**
 * For code that the database layer loads (notesHelper.js) and that needs the text formats: it must not
 * import editorFormats.js. That reaches most of the UI, which would then load before the store and read
 * values that do not exist yet, with no error. editorFormats.js comes with the text fields and hands its
 * function over here.
 */
export const setEditorFormatsRegistration = callback => {
    register = callback
}

export const ensureEditorFormats = () => register?.()
