import { useSyncExternalStore } from 'react'

export const UNDO_BAR_DEFAULT_HEIGHT = 48

let undoActionBarHeight = 0
const listeners = new Set()

const emit = () => {
    listeners.forEach(listener => listener())
}

export const setUndoActionBarHeight = height => {
    const next = Number.isFinite(height) && height > 0 ? Math.ceil(height) : 0
    if (next === undoActionBarHeight) return
    undoActionBarHeight = next
    emit()
}

export const getUndoActionBarHeight = () => undoActionBarHeight

export const subscribeUndoActionBarHeight = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

export const useUndoActionBarHeight = () =>
    useSyncExternalStore(subscribeUndoActionBarHeight, getUndoActionBarHeight, getUndoActionBarHeight)
