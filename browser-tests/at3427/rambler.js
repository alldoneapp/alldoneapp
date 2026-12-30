// The cleaned text arrives when the test says so: window.__finishCleanup(text).
export const warmRambleBackend = () => false
export const PROCESS_RAMBLE_TIMEOUT_MS = 60000
export const processRamble = () =>
    new Promise(resolve => {
        window.__finishCleanup = text => resolve({ text })
    })
