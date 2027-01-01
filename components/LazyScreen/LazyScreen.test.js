/** @jest-environment jsdom */
import React from 'react'
import fs from 'fs'
import path from 'path'
import { Text } from 'react-native'
import renderer, { act } from 'react-test-renderer'

const mockLoaders = {}
jest.mock('./screenLoaders', () => ({ SCREEN_LOADERS: mockLoaders }))
const mockReload = jest.fn()
jest.mock('../../utils/serviceWorkerActivation', () => ({ reloadIntoLatestBundle: () => mockReload() }))
jest.mock('../UIComponents/Spinner', () => 'Spinner')
jest.mock('../UIControls/Button', () => 'Button')
jest.mock('../../i18n/TranslationService', () => ({ translate: key => key }))

const {
    __resetLazyScreensForTests,
    createLazyScreen,
    loadScreen,
    preloadScreens,
    PRELOADED_SCREENS,
    SPINNER_DELAY_MS,
} = require('./LazyScreen')

const Screen = ({ label }) => <Text>{label}</Text>
const textOf = tree => tree.root.findAllByType(Text).map(node => node.props.children)
const mount = element => {
    let tree
    act(() => {
        tree = renderer.create(element)
    })
    return tree
}
const flush = () => act(async () => {})

beforeEach(() => {
    jest.useFakeTimers()
    __resetLazyScreensForTests()
    Object.keys(mockLoaders).forEach(key => delete mockLoaders[key])
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
})

it('loads the screen on the first visit and passes its props on', async () => {
    mockLoaders.Notes = jest.fn(() => Promise.resolve({ default: Screen }))
    const Lazy = createLazyScreen('Notes')
    expect(mockLoaders.Notes).not.toHaveBeenCalled()

    const tree = mount(<Lazy label="notes" />)
    expect(tree.root.findAllByProps({ testID: 'lazy-screen-loading' }).length).toBeGreaterThan(0)
    await flush()
    expect(textOf(tree)).toEqual(['notes'])

    // The second visit draws the screen in its first pass.
    expect(textOf(mount(<Lazy label="again" />))).toEqual(['again'])
    expect(mockLoaders.Notes).toHaveBeenCalledTimes(1)
})

it('shows the spinner only when loading takes a moment', () => {
    mockLoaders.Notes = () => new Promise(() => {})
    const Lazy = createLazyScreen('Notes')
    const tree = mount(<Lazy />)
    act(() => jest.advanceTimersByTime(SPINNER_DELAY_MS - 1))
    expect(tree.root.findAllByType('Spinner')).toHaveLength(0)
    act(() => jest.advanceTimersByTime(1))
    expect(tree.root.findAllByType('Spinner')).toHaveLength(1)
})

it.each([
    ['the button', tree => tree.root.findByType('Button').props.onPress()],
    ['the connection coming back', () => window.dispatchEvent(new Event('online'))],
])('tries a failed screen again with %s', async (name, retry) => {
    mockLoaders.Notes = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ default: Screen })
    const Lazy = createLazyScreen('Notes')
    const tree = mount(<Lazy label="notes" />)
    await flush()
    expect(textOf(tree)).toEqual(['Screen could not be loaded'])

    act(() => retry(tree))
    await flush()
    expect(textOf(tree)).toEqual(['notes'])
})

it('reloads into the new release when the file is gone for good, but not while offline', async () => {
    mockLoaders.Notes = jest.fn(() => Promise.reject(new Error('missing')))
    const Lazy = createLazyScreen('Notes')
    const tree = mount(<Lazy />)
    await flush()
    const press = async () => {
        act(() => tree.root.findByType('Button').props.onPress())
        await flush()
    }
    const onLine = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    await press()
    await press()
    expect(mockLoaders.Notes).toHaveBeenCalledTimes(3)
    expect(mockReload).not.toHaveBeenCalled()

    onLine.mockReturnValue(true)
    await press()
    expect(mockReload).toHaveBeenCalledTimes(1)
})

it('preloads one screen after the other, past a failure, and stops when told to', async () => {
    const order = []
    const loader = (name, result) => () => {
        order.push(name)
        return result()
    }
    mockLoaders.A = loader('A', () => Promise.reject(new Error('offline')))
    mockLoaders.B = loader('B', () => Promise.resolve({ default: Screen }))
    mockLoaders.C = loader('C', () => Promise.resolve({ default: Screen }))
    const step = async () => {
        jest.advanceTimersByTime(200)
        for (let i = 0; i < 10; i++) await Promise.resolve()
    }

    const stop = preloadScreens(['A', 'B', 'C'])
    expect(order).toEqual([])
    await step()
    expect(order).toEqual(['A'])
    await step()
    expect(order).toEqual(['A', 'B'])
    stop()
    await step()
    expect(order).toEqual(['A', 'B'])
    expect(await loadScreen('B')).toBe(Screen)
})

// One static import anywhere puts a screen back into the start bundle without any visible sign.
describe('the start bundle', () => {
    const root = path.resolve(__dirname, '../..')
    const loaderSource = fs.readFileSync(path.join(__dirname, 'screenLoaders.js'), 'utf8')
    const screens = [...loaderSource.matchAll(/(\w+): \(\) =>\s*import\([^']*'([^']+)'\)/g)].map(([, name, file]) => ({
        name,
        file: path.resolve(__dirname, file),
    }))

    const sources = []
    const collect = dir =>
        fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
            const full = path.join(dir, entry.name)
            if (entry.isDirectory()) {
                if (!/^(node_modules|__tests__|__mocks__)$/.test(entry.name)) collect(full)
            } else if (/\.js$/.test(entry.name) && !/\.test\.js$/.test(entry.name)) sources.push(full)
        })
    ;['components', 'hooks', 'redux', 'URLSystem', 'utils'].forEach(dir => collect(path.join(root, dir)))
    ;['App.js', 'AppContent.js', 'AppNavigator.js'].forEach(file => sources.push(path.join(root, file)))

    it('has no static import of a screen that loads on demand', () => {
        expect(screens).toHaveLength(24)
        const files = new Map(screens.map(screen => [screen.file, screen.name]))
        const found = []
        sources.forEach(source => {
            const code = fs.readFileSync(source, 'utf8')
            for (const [, target] of code.matchAll(/(?:from\s+|require\(|^import\s+)'(\.[^']+)'/gm)) {
                const resolved = path.resolve(path.dirname(source), target)
                if (files.has(resolved)) found.push(`${path.relative(root, source)} -> ${files.get(resolved)}`)
            }
        })
        expect(found).toEqual([])
    })

    it('knows every screen that is preloaded or asked for', () => {
        const names = screens.map(screen => screen.name)
        const asked = ['AppNavigator.js', 'components/RootView/MainViewsContainer.js'].flatMap(file =>
            [...fs.readFileSync(path.join(root, file), 'utf8').matchAll(/createLazyScreen\('(\w+)'\)/g)].map(m => m[1])
        )
        expect([...asked].sort()).toEqual([...names].sort())
        expect(names).toEqual(expect.arrayContaining(PRELOADED_SCREENS))
    })
})
