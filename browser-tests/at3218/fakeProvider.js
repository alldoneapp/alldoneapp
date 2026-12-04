// Offline-style collaboration provider: real y-protocols Awareness, no websocket.
import { Awareness } from 'y-protocols/awareness'

export const NOTE_COLLABORATION_TOKEN_WAIT_MS = 5000
export const NOTE_COLLABORATION_TOKEN_REFRESH_MS = 600000
export const buildNoteCollaborationParams = () => ({})
export const buildNoteCollaborationUrl = () => ''
export function createNoteCollaborationProvider({ doc }) {
    const listeners = {}
    const provider = {
        awareness: new Awareness(doc),
        synced: true,
        wsconnected: true,
        on: (event, callback) => (listeners[event] = (listeners[event] || []).concat(callback)),
        off: () => {},
        once: (event, callback) => provider.on(event, callback),
        emit: (event, args) => (listeners[event] || []).forEach(callback => callback(...args)),
        connect: () => {},
        disconnect: () => {},
        destroy: () => provider.awareness.destroy(),
    }
    return provider
}
