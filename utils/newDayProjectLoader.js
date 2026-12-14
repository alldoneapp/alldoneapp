/**
 * Pauses between the automatic retries of a project whose summary could not be read.
 *
 * The popup usually opens the moment a laptop wakes, before Wi-Fi is back. Nothing tells the app
 * that the network returned when the browser never reported it as gone, so a failed project used
 * to stay on the "could not load" list until the user pressed reconnect (2026-12-14: 13 of 14
 * projects). About ten minutes in total; after that the reconnect button and the connection and
 * visibility signals remain.
 */
export const NEW_DAY_STATISTICS_RETRY_DELAYS_MS = [5000, 15000, 30000, 60000, 120000, 300000]

// A saved summary is readable independently of day-rate maintenance. One loader
// owns a project for the lifetime of the popup's user/date scope.
//
// `retryDelaysMs` turns on the automatic retries of a failed read. They are quiet: the project
// stays on the failed list until an answer arrives, so the card does not flicker on every attempt.
// `canRetry` postpones an attempt (without spending it) while the device is known to be offline.
export const createNewDayProjectLoader = ({
    read,
    reconcile,
    isCurrent,
    onStatistics,
    onReadStart,
    onReadError,
    onDayRateState,
    onMaintenanceError,
    timeoutMs = 15000,
    retryDelaysMs = [],
    canRetry = () => true,
    now = () => Date.now(),
}) => {
    let disposed = false
    let hasStatistics = false
    let readVersion = 0
    let readTimer
    let retryTimer
    let retryIndex = 0
    let reading = false
    let lastReadAt = -Infinity
    let maintenanceTimer
    let maintenanceRunning = false
    let maintenanceComplete = !reconcile
    let refreshNeeded = false
    let attempt = 0
    const controller = new AbortController()
    const active = () => !disposed && isCurrent()

    const clearRetry = () => {
        clearTimeout(retryTimer)
        retryTimer = undefined
    }

    const scheduleRetry = () => {
        clearRetry()
        if (hasStatistics || retryIndex >= retryDelaysMs.length || !active()) return
        retryTimer = setTimeout(() => {
            retryTimer = undefined
            if (!active() || hasStatistics) return
            // Offline the attempt could only fail; the connection's return retries through load().
            if (!canRetry()) return scheduleRetry()
            retryIndex++
            // After day-rate corrections only a server-verified answer is good enough.
            readStatistics(refreshNeeded, { quiet: true })
        }, retryDelaysMs[retryIndex])
    }

    const readStatistics = (refresh = false, { quiet = false } = {}) => {
        if (!active()) return
        const version = ++readVersion
        const readAttempt = ++attempt
        const startedAt = Date.now()
        lastReadAt = now()
        reading = true
        clearTimeout(readTimer)
        clearRetry()
        if (!quiet) onReadStart()
        const current = () => active() && version === readVersion
        const fail = error => {
            if (!current()) return
            clearTimeout(readTimer)
            reading = false
            const context = {
                stage: refresh ? 'statistics-refresh' : 'statistics-read',
                elapsedMs: Date.now() - startedAt,
                attempt: readAttempt,
            }
            if (refresh) onDayRateState('failed')
            if (hasStatistics) {
                refreshNeeded = true
                onDayRateState('failed')
                onMaintenanceError(error, context)
            } else {
                onReadError(error, context)
                scheduleRetry()
            }
        }
        readTimer = setTimeout(
            () => fail({ code: 'deadline-exceeded', message: 'Statistics loading timed out' }),
            timeoutMs
        )
        try {
            Promise.resolve(
                read(
                    statistics => {
                        if (!current()) return
                        clearTimeout(readTimer)
                        reading = false
                        hasStatistics = true
                        onStatistics(statistics)
                        if (refresh && maintenanceComplete) {
                            refreshNeeded = false
                            onDayRateState('complete')
                        }
                    },
                    fail,
                    { refresh }
                )
            ).catch(fail)
        } catch (error) {
            fail(error)
        }
    }

    const startMaintenance = () => {
        if (!reconcile || maintenanceRunning || maintenanceComplete || !active()) return
        maintenanceRunning = true
        const startedAt = Date.now()
        onDayRateState('updating')
        const report = error =>
            onMaintenanceError(error, {
                stage: 'day-rate-reconciliation',
                elapsedMs: Date.now() - startedAt,
                attempt,
            })
        maintenanceTimer = setTimeout(() => {
            if (!active()) return
            onDayRateState('delayed')
            report({
                code: 'deadline-exceeded',
                message: 'Day-rate update timed out; saved statistics remain available',
            })
            // A pending SDK write cannot be cancelled. Keep ownership until it
            // settles so repeated retry taps cannot duplicate its corrections.
        }, timeoutMs)
        Promise.resolve()
            .then(() => {
                if (!active()) return
                return reconcile(controller.signal)
            })
            .then(
                () => {
                    maintenanceRunning = false
                    clearTimeout(maintenanceTimer)
                    if (!active()) return
                    maintenanceComplete = true
                    refreshNeeded = true
                    onDayRateState('updating')
                    // Invalidates the earlier read so a late pre-reconciliation response
                    // cannot overwrite the corrected figures.
                    readStatistics(true)
                },
                error => {
                    maintenanceRunning = false
                    clearTimeout(maintenanceTimer)
                    if (!active()) return
                    onDayRateState('failed')
                    report(error)
                }
            )
    }

    return {
        load: () => {
            if (!active()) return
            // An explicit load (first open, reconnect, connection back) earns a fresh retry series.
            if (!hasStatistics) retryIndex = 0
            if (!hasStatistics || refreshNeeded) readStatistics(refreshNeeded)
            startMaintenance()
        },
        /**
         * The page became visible again: try a failed project now instead of waiting for its next
         * pause. Quiet like the timed retries, and a no-op while a read is running, after a
         * success, or right after the last attempt (browsers report one return several ways).
         */
        retry: () => {
            if (!active() || hasStatistics || reading) return
            if (now() - lastReadAt < (retryDelaysMs[0] ?? 0)) return
            retryIndex = 0
            readStatistics(refreshNeeded, { quiet: true })
        },
        dispose: () => {
            disposed = true
            controller.abort()
            clearTimeout(readTimer)
            clearRetry()
            clearTimeout(maintenanceTimer)
        },
    }
}
