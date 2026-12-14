import React from 'react'
import { Provider } from 'react-redux'
import store from '../../../redux/store'
import { setNewVersion } from '../../../redux/actions'
import { Platform } from 'react-native'
import renderer from 'react-test-renderer'

// MyPlatform.osType only consults window.navigator off the mobile path,
// and the react-native preset reports ios.
Platform.OS = 'web'

import NotificationModalOptional from '../../../components/UIComponents/FloatModals/NotificationModalOptional'

describe('NotificationModalOptional component', () => {
    describe('NotificationModalOptional snapshot test', () => {
        it('should render correctly', () => {
            const tree = renderer
                .create(
                    <Provider store={store}>
                        <NotificationModalOptional />
                    </Provider>
                )
                .toJSON()
            expect(tree).toMatchSnapshot()
        })
    })

    const textOf = tree => JSON.stringify(tree)

    // The iOS shell offers a downloaded bundle before a release number may be known (shellOtaUpdater.js).
    it('names the release when its number is known, else says an update is available', () => {
        const render = () =>
            renderer
                .create(
                    <Provider store={store}>
                        <NotificationModalOptional />
                    </Provider>
                )
                .toJSON()

        store.dispatch(setNewVersion({ major: 0, minor: 0, patch: 0 }))
        expect(textOf(render())).toContain('Update available')

        store.dispatch(setNewVersion({ major: 4, minor: 12, patch: 0 }))
        expect(textOf(render())).toContain('4.12')

        store.dispatch(setNewVersion({ major: 0, minor: 0, patch: 0 }))
    })
})
