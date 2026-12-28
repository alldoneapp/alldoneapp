'use strict'

/**
 * An answer the output limit (max_tokens) cut into something unusable: nothing but hidden reasoning,
 * or tool arguments that end mid-JSON. It is neither transient (the same request tends to run into
 * the same limit) nor a broken run: a smaller request usually fits. A caller that can ask for less
 * recognises it here and goes on (the wiki ingest, 2026-12-28); for every other caller it stays an
 * ordinary error.
 */
const MODEL_OUTPUT_CUT_OFF_CODE = 'MODEL_OUTPUT_CUT_OFF'

function createModelOutputCutOffError(message) {
    const error = new Error(message)
    error.code = MODEL_OUTPUT_CUT_OFF_CODE
    return error
}

function isModelOutputCutOffError(error) {
    return error?.code === MODEL_OUTPUT_CUT_OFF_CODE
}

module.exports = { MODEL_OUTPUT_CUT_OFF_CODE, createModelOutputCutOffError, isModelOutputCutOffError }
