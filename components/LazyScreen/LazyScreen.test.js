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

// A static import on any path from the start puts a part back into the start bundle, with no visible sign.
describe('the start bundle', () => {
    const root = path.resolve(__dirname, '../..')
    const read = file => fs.readFileSync(path.join(root, file), 'utf8')
    const loaded = [
        ...read('components/LazyScreen/screenLoaders.js').matchAll(/(\w+): \(\) =>\s*import\([^']*'([^']+)'\)/g),
    ].map(([, name, file]) => ({ name, file: path.relative(root, path.resolve(__dirname, `${file}.js`)) }))

    const resolveFile = (from, target) =>
        [target, `${target}.js`, `${target}/index.js`]
            .map(candidate => path.resolve(path.dirname(from), candidate))
            .find(candidate => /\.js$/.test(candidate) && fs.existsSync(candidate))

    // Every app file the start reaches through static imports, with the file that first imports it.
    const collectStartFiles = () => {
        const importedBy = new Map([[path.join(root, 'App.js'), null]])
        for (const file of importedBy.keys()) {
            const code = fs.readFileSync(file, 'utf8')
            for (const [, target] of code.matchAll(/(?:\bfrom\s+|\brequire\(|^import\s+)'(\.[^']+)'/gm)) {
                const resolved = resolveFile(file, target)
                if (resolved && !importedBy.has(resolved)) importedBy.set(resolved, file)
            }
        }
        return importedBy
    }

    it('reaches no part that loads on demand', () => {
        const importedBy = collectStartFiles()
        // The walk works: it gets from App.js to the task board and the text fields.
        expect(importedBy.has(path.join(root, 'components/TaskListView/MainTasksView.js'))).toBe(true)
        expect(importedBy.has(path.join(root, 'components/Feeds/CommentsTextInput/CustomTextInput3.js'))).toBe(true)

        expect(loaded).toHaveLength(25)
        const found = [
            ...loaded.map(({ file }) => file),
            'components/NotesView/NotesDV/EditorView/NotesEditorView.js',
            'components/NotesView/NotesDV/EditorView/EditorToolbar.js',
        ]
            .filter(file => importedBy.has(path.join(root, file)))
            .map(file => {
                const chain = []
                for (let at = path.join(root, file); at; at = importedBy.get(at)) chain.push(path.relative(root, at))
                return chain.join(' <- ')
            })
        expect(found).toEqual([])
    })

    // The database layer loads first. With the formats in it, most of the UI ran before the store and
    // the comment popup read a function that did not exist yet.
    it('keeps the text formats out of the database layer', () => {
        expect(read('components/NotesView/NotesDV/EditorView/notesHelper.js')).not.toMatch(/\/editorFormats'/)
    })

    it('knows every part that is preloaded or asked for', () => {
        const names = loaded.map(({ name }) => name)
        const asked = [
            'AppNavigator.js',
            'components/RootView/MainViewsContainer.js',
            'components/UIComponents/Calendar/AppCalendar.js',
        ].flatMap(file => [...read(file).matchAll(/createLazyScreen\('(\w+)'/g)].map(match => match[1]))
        expect([...asked].sort()).toEqual([...names].sort())
        expect(names).toEqual(expect.arrayContaining(PRELOADED_SCREENS))
    })
})
