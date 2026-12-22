import React from 'react'
import { Provider } from 'react-redux'
import { create, act } from 'react-test-renderer'

import ConnectionStateModal from './ConnectionStateModal'
import ConnectionStateToast from './ConnectionStateToast'
import store from '../../../redux/store'
import { setConnectionState } from '../../../redux/actions'
import { setNotesUnsynced } from '../../../utils/Notes/noteSaveRecovery'

const renderToast = () => {
    let tree
    act(() => {
        tree = create(
            <Provider store={store}>
                <ConnectionStateToast />
            </Provider>
        )
    })
    return tree
}

const treeText = tree => JSON.stringify(tree.toJSON())

describe('ConnectionStateToast (global mount)', () => {
    afterEach(() => {
        act(() => {
            store.dispatch(setConnectionState(''))
            setNotesUnsynced(false)
        })
    })

    it('renders nothing before any connectivity transition', () => {
        const tree = renderToast()
        expect(tree.toJSON()).toBeNull()
        act(() => tree.unmount())
    })

    it('shows the offline toast when the app goes offline', () => {
        const tree = renderToast()
        act(() => {
            store.dispatch(setConnectionState('offline'))
        })
        expect(treeText(tree)).toContain('Alldone is offline')
        act(() => tree.unmount())
    })

    it('shows the recovery toast when the app comes back online', () => {
        const tree = renderToast()
        act(() => {
            store.dispatch(setConnectionState('offline'))
        })
        act(() => {
            store.dispatch(setConnectionState('online'))
        })
        expect(treeText(tree)).toContain('Alldone is online')
        act(() => tree.unmount())
    })

    it('re-shows the toast on the next transition after an earlier state', () => {
        const tree = renderToast()
        act(() => {
            store.dispatch(setConnectionState('offline'))
        })
        act(() => {
            store.dispatch(setConnectionState('online'))
        })
        act(() => {
            store.dispatch(setConnectionState('offline'))
        })
        expect(treeText(tree)).toContain('Alldone is offline')
        act(() => tree.unmount())
    })

    it('says while a closed note cannot be saved, until it is saved (AT-3341)', () => {
        const tree = renderToast()
        act(() => setNotesUnsynced(true))
        expect(treeText(tree)).toContain('A note is not synced yet')
        // Offline explains it already.
        act(() => {
            store.dispatch(setConnectionState('offline'))
        })
        expect(treeText(tree)).toContain('Alldone is offline')
        expect(treeText(tree)).not.toContain('A note is not synced yet')
        act(() => {
            store.dispatch(setConnectionState(''))
        })
        act(() => setNotesUnsynced(false))
        expect(tree.toJSON()).toBeNull()
        act(() => tree.unmount())
    })

    it('a dismissed note notice stays away until the next time', () => {
        const tree = renderToast()
        act(() => setNotesUnsynced(true))
        act(() => tree.root.findByType(ConnectionStateModal).props.closeModal())
        expect(tree.toJSON()).toBeNull()
        act(() => setNotesUnsynced(false))
        act(() => setNotesUnsynced(true))
        expect(treeText(tree)).toContain('A note is not synced yet')
        act(() => tree.unmount())
    })
})
