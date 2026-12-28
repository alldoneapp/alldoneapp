// AT-3368: marks the top bars' search buttons. Every other control there belongs to the app and leaves
// the assistant for it first (AnnaShell); search opens over the assistant, which stays as it is.
export const GLOBAL_SEARCH_BUTTON_DATASET = { globalSearchButton: 'true' }

export const isGlobalSearchButtonEvent = event => !!event?.target?.closest?.('[data-global-search-button]')
