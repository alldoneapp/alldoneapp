import React, { useEffect, useState } from 'react'
import { View } from 'react-native'
import { useSelector } from 'react-redux'

import ConnectionStateModal from './ConnectionStateModal'
import { getSafeAreaEdgeOffsets } from '../../../utils/modalSafeArea'
import useWindowSize from '../../../utils/useWindowSize'
import { useNotesUnsynced } from '../../../utils/Notes/noteSaveRecovery'

/**
 * Single global mount for the online/offline toast (notes follow-ups). It used
 * to render only inside the notes editor with a hardcoded desktop offset —
 * anywhere else in the app the connectivity change was invisible, and on
 * phones the card overlapped the editor content. Now it rides the app-wide
 * `connectionState` slice from GlobalModalsContainerApp: bottom-right card on
 * desktop, safe-area-aware full-width banner above the bottom edge on phones.
 *
 * Dismissal is per state: closing the offline toast keeps it closed while the
 * connection stays offline; any transition shows the toast again (the online
 * one also auto-closes after 5s inside ConnectionStateModal).
 *
 * It also says when a closed note still waits to be saved although the connection
 * is there (AT-3341): nobody would learn of it otherwise.
 */
export default function ConnectionStateToast() {
    useWindowSize()
    const connectionState = useSelector(state => state.connectionState)
    const mobile = useSelector(state => state.smallScreenNavigation)
    const notesUnsynced = useNotesUnsynced()
    const [dismissedStates, setDismissedStates] = useState([])

    useEffect(() => {
        setDismissedStates([])
    }, [connectionState])
    useEffect(() => {
        if (!notesUnsynced) setDismissedStates(states => states.filter(state => state !== 'notesUnsynced'))
    }, [notesUnsynced])

    const toastState = notesUnsynced && connectionState !== 'offline' ? 'notesUnsynced' : connectionState
    const visible = ['online', 'offline', 'notesUnsynced'].includes(toastState) && !dismissedStates.includes(toastState)
    if (!visible) return null

    // AT-2339: all four edges, not just the bottom. In landscape on a notched
    // iPhone the cutout takes ~59px off one SIDE, which a left/right of 16
    // renders straight underneath.
    const { bottom: safeAreaBottom, left: safeAreaLeft, right: safeAreaRight } = getSafeAreaEdgeOffsets()
    const wrapperStyle = mobile
        ? {
              position: 'fixed',
              zIndex: 100000,
              left: 16 + safeAreaLeft,
              right: 16 + safeAreaRight,
              bottom: 16 + safeAreaBottom,
              alignItems: 'center',
          }
        : { position: 'fixed', zIndex: 100000, right: 24 + safeAreaRight, bottom: 24 + safeAreaBottom, width: 320 }

    return (
        <View style={wrapperStyle} pointerEvents="box-none">
            <ConnectionStateModal
                connectionState={toastState}
                closeModal={() => setDismissedStates(states => [...states, toastState])}
            />
        </View>
    )
}
