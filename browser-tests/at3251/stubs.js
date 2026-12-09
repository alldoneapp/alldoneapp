// Inert stand-ins for the rambler backend (see setup.js). `processRamble` never settles, so the
// button stays in its processing phase long enough to be screenshotted.
export const warmRambleBackend = () => false
export const processRamble = () => new Promise(() => {})
export const PROCESS_RAMBLE_TIMEOUT_MS = 60000
