import React, { useCallback, useSyncExternalStore } from 'react'
import { Text } from 'react-native'

import { parseLastEdited } from '../../Utils/ChatHelper'

/** How long ago a message was written. Renders only when that text changes, not on every tick. */
export default function MessageTime({ clock, timestamp, style }) {
    const text = useSyncExternalStore(
        clock.subscribe,
        useCallback(() => parseLastEdited(clock.getTime(), timestamp), [clock, timestamp])
    )
    return <Text style={style}> • {text}</Text>
}
