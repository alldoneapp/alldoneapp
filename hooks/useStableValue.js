import { useRef } from 'react'
import { isEqual } from 'lodash'

/** The previous object as long as the new one holds the same values, so a memoized child stays still. */
export default function useStableValue(value) {
    const ref = useRef(value)
    if (ref.current !== value && !isEqual(ref.current, value)) ref.current = value
    return ref.current
}
