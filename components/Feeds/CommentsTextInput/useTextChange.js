import { useEffect, useRef } from 'react'

export default function useTextChange(text, onTextEndChange, timeToEndChange) {
    const isInitialMountRef = useRef(true)

    useEffect(() => {
        if (isInitialMountRef.current) {
            isInitialMountRef.current = false
            onTextEndChange()
            return undefined
        }

        const timeoutId = setTimeout(() => {
            onTextEndChange()
        }, timeToEndChange)
        return () => {
            clearTimeout(timeoutId)
        }
    }, [text])

    return null
}
