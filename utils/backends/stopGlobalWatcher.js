import { globalWatcherUnsub } from './firestore'

/**
 * Stops a listener registered in `globalWatcherUnsub` and forgets its entry.
 *
 * The counters (task, note and chat amounts, "show more" buttons) register a fresh `v4()` key on
 * every effect run. Their unwatchers used to call the unsubscribe and keep the entry, so a tab left
 * open for days collected one dead closure per remount, project switch and opened chat. Each closure
 * still reaches the component callback it was created with (and through it the unmounted fiber), so
 * none of that memory could be collected. `unwatch()` in firestore.js already deleted its entry.
 */
export const stopGlobalWatcher = watcherKey => {
    const unsubscribe = globalWatcherUnsub[watcherKey]
    delete globalWatcherUnsub[watcherKey]
    if (typeof unsubscribe === 'function') unsubscribe()
}
