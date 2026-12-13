import React from 'react'
import renderer from 'react-test-renderer'

jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState), useDispatch: () => mockDispatch }))
jest.mock('../SettingsView/Profile/Achievements/Skyline/webglSupport', () => ({ canRenderSkyline: jest.fn() }))
jest.mock('../UIComponents/Ghosts/ghostAnimation', () => ({ currentReducedMotionPreference: jest.fn(() => false) }))
const mockLoadLottieGoldFallback = jest.fn(() =>
    Promise.resolve({ GoldChain: () => 'lottie-chain', GoldEarnedAnimation: () => 'lottie-coins' })
)
jest.mock('../UIComponents/LazyLottie/loadLottieAnimation', () => ({
    loadLottieGoldFallback: (...args) => mockLoadLottieGoldFallback(...args),
}))
const mockLaunchGoldCoins = jest.fn()
jest.mock('./GoldCoins/loadGoldCoinsOverlay', () => ({
    loadGoldCoinsOverlay: () => Promise.resolve({ launchGoldCoins: mockLaunchGoldCoins }),
}))

const mockDispatch = jest.fn()
let mockState

const { canRenderSkyline } = require('../SettingsView/Profile/Achievements/Skyline/webglSupport')
const { currentReducedMotionPreference } = require('../UIComponents/Ghosts/ghostAnimation')
const {
    default: GoldAnimationsContainer,
    __resetGoldAnimationsContainerForTests,
} = require('./GoldAnimationsContainer')

const flush = () => renderer.act(() => new Promise(resolve => setTimeout(resolve, 0)))

const render = () => {
    let tree
    renderer.act(() => {
        tree = renderer.create(<GoldAnimationsContainer />)
    })
    return tree
}

describe('gold reward animation', () => {
    beforeEach(() => {
        mockDispatch.mockClear()
        mockLoadLottieGoldFallback.mockClear()
        __resetGoldAnimationsContainerForTests()
        mockState = {
            showGoldChain: true,
            showGoldCoin: true,
            goldEarnedData: { goldEarned: 3, checkBoxId: 'task-1' },
            loggedUser: { gold: 100, sidebarExpanded: true },
            smallScreenNavigation: false,
        }
    })

    it('flies 3D coins where WebGL is available, and keeps the Gold icon visible', () => {
        canRenderSkyline.mockReturnValue(true)
        const tree = render()
        expect(tree.toJSON()).toBeNull()
        // The Lottie fallback (and lottie-web with it) is never loaded where the 3D coins run.
        expect(mockLoadLottieGoldFallback).not.toHaveBeenCalled()
        const types = mockDispatch.mock.calls.map(([action]) => action.type)
        expect(types).toEqual(expect.arrayContaining(['Hide gold chain', 'Hide gold coin']))
    })

    it('launches one coin per gold earned from the checkbox to the Gold icon', async () => {
        canRenderSkyline.mockReturnValue(true)
        mockLaunchGoldCoins.mockClear()
        document.body.innerHTML = '<div check-box-id="task-1"></div><div id="goldArea"></div>'
        mockState.goldEarnedData = { goldEarned: 4, checkBoxId: 'task-1' }
        render()
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(mockLaunchGoldCoins).toHaveBeenCalledTimes(1)
        expect(mockLaunchGoldCoins.mock.calls[0][0].count).toBe(4)
        // A second mounted container (a detailed view) must not launch the same trigger again.
        render()
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(mockLaunchGoldCoins).toHaveBeenCalledTimes(1)
        document.body.innerHTML = ''
    })

    it('keeps the Lottie animations without WebGL, loaded as their own chunk', async () => {
        canRenderSkyline.mockReturnValue(false)
        const tree = render()
        expect(tree.toJSON()).toBeNull()
        await flush()
        expect(tree.toJSON()).toEqual(['lottie-chain', 'lottie-coins'])
        expect(mockLoadLottieGoldFallback).toHaveBeenCalledTimes(1)
        // A second container (a detailed view) reuses the loaded chunk and draws at once.
        expect(render().toJSON()).toEqual(['lottie-chain', 'lottie-coins'])
        expect(mockLoadLottieGoldFallback).toHaveBeenCalledTimes(1)
    })

    it('keeps the Lottie animations under reduced motion', async () => {
        canRenderSkyline.mockReturnValue(true)
        currentReducedMotionPreference.mockReturnValue(true)
        const tree = render()
        await flush()
        expect(tree.toJSON()).toEqual(['lottie-chain', 'lottie-coins'])
        currentReducedMotionPreference.mockReturnValue(false)
    })

    it('lowers the flags when the Lottie chunk cannot load, so nothing stays pending', async () => {
        canRenderSkyline.mockReturnValue(false)
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        mockLoadLottieGoldFallback.mockImplementationOnce(() => Promise.reject(new Error('offline')))
        const tree = render()
        await flush()
        expect(tree.toJSON()).toBeNull()
        const types = mockDispatch.mock.calls.map(([action]) => action.type)
        expect(types).toEqual(expect.arrayContaining(['Hide gold chain', 'Hide gold coin']))
        console.warn.mockRestore()
    })
})
