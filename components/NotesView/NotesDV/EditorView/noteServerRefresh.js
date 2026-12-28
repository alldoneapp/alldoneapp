/**
 * Brings content the server wrote into the open editor (AT-3341).
 *
 * One download at a time; a request made while one is running starts another afterwards, because the
 * running one may have read the older file. A failed download stays owed and is retried with growing
 * pauses, or by `resume` once the browser is back online.
 */
export const createNoteServerRefresh = ({
    load,
    apply,
    isOffline = () => false,
    retryDelayMs = 5000,
    maxRetryDelayMs = 60000,
}) => {
    let owed = false
    let running = false
    let disposed = false
    let timer = null
    let delay = retryDelayMs

    const run = async () => {
        if (!owed || running || disposed) return
        clearTimeout(timer)
        running = true
        owed = false
        let failed = false
        try {
            const data = await load()
            if (disposed) return
            apply(new Uint8Array(data))
            delay = retryDelayMs
        } catch (error) {
            failed = owed = true
            if (!disposed) console.warn('Could not load the note content written by the server; will retry', error)
        } finally {
            running = false
        }
        if (!owed || disposed) return
        if (!failed) return run()
        if (isOffline()) return
        timer = setTimeout(run, delay)
        delay = Math.min(delay * 2, maxRetryDelayMs)
    }

    return {
        request() {
            owed = true
            return run()
        },
        resume: run,
        dispose() {
            disposed = true
            clearTimeout(timer)
        },
    }
}
