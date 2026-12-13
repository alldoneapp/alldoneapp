import React from 'react'
import renderer from 'react-test-renderer'

const mockLoadLottie = jest.fn()
const mockLoadData = jest.fn()
jest.mock('./loadLottieAnimation', () => ({
    loadLottie: (...args) => mockLoadLottie(...args),
    loadLottieAnimationData: (...args) => mockLoadData(...args),
}))

const { default: LazyLottie, __resetLazyLottieForTests } = require('./LazyLottie')

const FakeLottie = props => `lottie:${props.animationData.name}:${props.autoplay}`
const flush = () => renderer.act(() => new Promise(resolve => setTimeout(resolve, 0)))

describe('LazyLottie', () => {
    beforeEach(() => {
        __resetLazyLottieForTests()
        mockLoadLottie.mockReset().mockResolvedValue({ default: FakeLottie })
        mockLoadData.mockReset().mockImplementation(name => Promise.resolve({ default: { name } }))
    })

    const render = element => {
        let tree
        renderer.act(() => {
            tree = renderer.create(element)
        })
        return tree
    }

    test('keeps the box empty until lottie and the animation have loaded, then draws it', async () => {
        const tree = render(<LazyLottie animation="newDayStars" autoplay style={{ width: 132, height: 86 }} />)
        expect(tree.root.findAllByProps({ testID: 'lazy-lottie-newDayStars' }).length).toBeGreaterThan(0)
        await flush()
        expect(tree.toJSON()).toBe('lottie:newDayStars:true')
    })

    test('loads each animation once and draws a second use at once', async () => {
        render(<LazyLottie animation="goldCoin" autoplay={false} />)
        render(<LazyLottie animation="goldCoin" autoplay={false} />)
        await flush()
        expect(mockLoadData).toHaveBeenCalledTimes(1)
        expect(render(<LazyLottie animation="goldCoin" autoplay={false} />).toJSON()).toBe('lottie:goldCoin:false')
    })

    test('switches animations', async () => {
        const tree = render(<LazyLottie animation="newDayCloud" />)
        await flush()
        expect(tree.toJSON()).toBe('lottie:newDayCloud:undefined')
        renderer.act(() => tree.update(<LazyLottie animation="newDayStars" />))
        await flush()
        expect(tree.toJSON()).toBe('lottie:newDayStars:undefined')
    })

    test('stays an empty box when the chunk cannot load, and retries on the next mount', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        mockLoadData.mockImplementationOnce(() => Promise.reject(new Error('offline')))
        const tree = render(<LazyLottie animation="newDayStars" />)
        await flush()
        expect(tree.root.findAllByProps({ testID: 'lazy-lottie-newDayStars' }).length).toBeGreaterThan(0)
        const retry = render(<LazyLottie animation="newDayStars" />)
        await flush()
        expect(retry.toJSON()).toBe('lottie:newDayStars:undefined')
        console.warn.mockRestore()
    })
})
