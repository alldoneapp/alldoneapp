/**
 * @jest-environment jsdom
 */
import React from 'react'
import renderer, { act } from 'react-test-renderer'

jest.mock('../../../utils/backends/firestore', () => ({ runHttpsCallableFunction: jest.fn() }))
jest.mock('../../../utils/HelperFunctions', () => ({ applyPopoverWidth: () => ({}), copyTextToClipboard: jest.fn() }))
jest.mock('../../../utils/useWindowSize', () => () => [1200, 800])
jest.mock('../../../utils/modalSafeArea', () => ({ getSafeAreaModalMaxHeight: height => height }))
jest.mock('../../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('./ModalHeader', () => () => null)
jest.mock(
    '../../UIControls/CustomScrollView',
    () =>
        ({ children }) =>
            children
)
jest.mock('../../UIControls/Button', () => () => null)

import Button from '../../UIControls/Button'
import { runHttpsCallableFunction } from '../../../utils/backends/firestore'
import { copyTextToClipboard } from '../../../utils/HelperFunctions'
import PhoneCallPinModal from './PhoneCallPinModal'

const render = async (status, phone = '+491234') => {
    if (status instanceof Error) runHttpsCallableFunction.mockRejectedValueOnce(status)
    else runHttpsCallableFunction.mockResolvedValueOnce(status)
    let tree
    await act(async () => {
        tree = renderer.create(<PhoneCallPinModal phone={phone} closeModal={() => {}} />)
    })
    const titles = () => tree.root.findAllByType(Button).map(button => button.props.title)
    const press = title =>
        act(async () => {
            tree.root
                .findAllByType(Button)
                .find(button => button.props.title === title)
                .props.onPress()
        })
    return { titles, press, text: () => JSON.stringify(tree.toJSON()) }
}

describe('PhoneCallPinModal', () => {
    beforeEach(() => jest.clearAllMocks())

    it('creates a PIN and copies the number with it', async () => {
        const modal = await render({ active: false, locked: false })
        expect(runHttpsCallableFunction).toHaveBeenCalledWith('phoneCallPinSecondGen', { action: 'status' })
        expect(modal.titles()).toEqual(['Create PIN'])

        const dialString = '+493041735050,12345678'
        runHttpsCallableFunction.mockResolvedValueOnce({ active: true, locked: false, pin: '12345678', dialString })
        await modal.press('Create PIN')
        expect(runHttpsCallableFunction).toHaveBeenLastCalledWith('phoneCallPinSecondGen', { action: 'create' })
        expect(modal.text()).toContain(dialString)

        await modal.press('Copy number with PIN')
        expect(copyTextToClipboard).toHaveBeenCalledWith(dialString)
        expect(modal.titles()).toEqual(['Copied'])
    })

    it('offers to replace or remove an existing PIN', async () => {
        const modal = await render({ active: true, locked: true })
        expect(modal.text()).toContain('Phone call PIN locked')
        expect(modal.titles()).toEqual(['Remove PIN', 'Create new PIN'])
        runHttpsCallableFunction.mockResolvedValueOnce({ active: false, locked: false })
        await modal.press('Remove PIN')
        expect(modal.titles()).toEqual(['Create PIN'])
    })

    it('asks for the phone number first', async () => {
        const modal = await render({ active: false, locked: false }, '')
        expect(modal.text()).toContain('Phone call PIN needs phone')
        expect(modal.titles()).toEqual([])
    })

    it('can be tried again when the status did not load', async () => {
        const modal = await render(new Error('internal'))
        expect(modal.text()).toContain('Phone call PIN error')
        expect(modal.titles()).toEqual(['Try again'])
        runHttpsCallableFunction.mockResolvedValueOnce({ active: false, locked: false })
        await modal.press('Try again')
        expect(modal.titles()).toEqual(['Create PIN'])
    })

    it('explains why the server refused', async () => {
        const modal = await render({ active: false, locked: false })
        runHttpsCallableFunction.mockRejectedValueOnce(new Error('no_phone'))
        await modal.press('Create PIN')
        expect(modal.text()).toContain('Phone call PIN no phone match')
    })
})
