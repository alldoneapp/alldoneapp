import { useSyncExternalStore } from 'react'
import { useSelector } from 'react-redux'

import { CONNECTION_HEALTH_LIVE, hasDelayedSync, subscribeDelayedSync } from '../../utils/connectionHealth'
import { getOptimisticSession, OPTIMISTIC_PENDING, subscribeOptimisticSession } from '../../utils/optimisticSession'

const isOptimisticSessionPending = () => getOptimisticSession().status === OPTIMISTIC_PENDING

// A blocking load or connectivity problem takes priority over background sync.
export default function useConnectionChipStatus() {
    const health = useSelector(state => state.connectionHealth)
    const optimisticBoot = useSyncExternalStore(subscribeOptimisticSession, isOptimisticSessionPending)
    const delayedSync = useSyncExternalStore(subscribeDelayedSync, hasDelayedSync)
    if (health && health !== CONNECTION_HEALTH_LIVE) return health
    if (delayedSync) return 'syncing'
    return optimisticBoot ? 'auth' : null
}
