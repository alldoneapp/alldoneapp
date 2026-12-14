import React from 'react'
import fs from 'fs'
import path from 'path'
import { Text } from 'react-native'
import renderer, { act } from 'react-test-renderer'

import SelectModelOption from './SelectModelOption'
import ThreadAssistantModelModal from './ThreadAssistantModelModal'
import ThreadModelAssistantAvatar from './ThreadModelAssistantAvatar'
import { resetThreadAssistantModelCache, useThreadAssistantModel } from './threadAssistantModelState'
import { setLanguage } from '../../../../../i18n/TranslationService'
import {
    readThreadAssistantModelOverride,
    setThreadAssistantModelOverride,
} from '../../../../../utils/backends/Assistants/threadAssistantModel'

const mockState = {
    smallScreenNavigation: false,
    isMiddleScreen: false,
    loggedUser: { sidebarExpanded: false },
}

jest.mock('react-redux', () => ({
    shallowEqual: jest.fn(),
    useDispatch: () => jest.fn(),
    useSelector: selector => selector(mockState),
}))
jest.mock(
    'react-hot-keys',
    () =>
        ({ children }) =>
            children
)
jest.mock('../../../../../utils/useWindowSize', () => () => [1024, 768])
jest.mock('../../../../../utils/HelperFunctions', () => ({ applyPopoverWidth: () => ({ width: 432 }) }))
jest.mock('../../../../UIComponents/FloatModals/ModalHeader', () => 'ModalHeader')
jest.mock('../../../../UIControls/CustomScrollView', () => 'CustomScrollView')
jest.mock('../../../../UIControls/Shortcut', () => ({ __esModule: true, default: 'Shortcut', SHORTCUT_LIGHT: 'light' }))
jest.mock('../../../../../utils/backends/Assistants/threadAssistantModel', () => ({
    canOverrideThreadAssistantModel: jest.fn(() => true),
    readThreadAssistantModelOverride: jest.fn(() => Promise.resolve(null)),
    setThreadAssistantModelOverride: jest.fn((p, o, t, model) =>
        Promise.resolve(model === 'INHERIT_ASSISTANT_MODEL' ? null : model)
    ),
}))

const flush = async () => {
    await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
    })
}

// react-native-web renders <Text> as a <div>, so the rendered tree has no 'Text' nodes to find.
const textsOf = tree => JSON.stringify(tree.toJSON())

describe('the per-thread model UI (AT-2502)', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        resetThreadAssistantModelCache()
    })

    describe('the row in the assistant popup', () => {
        it('names the assistant default when the thread pins nothing', () => {
            const tree = renderer.create(
                <SelectModelOption threadModel={null} assistantModel={'MODEL_GPT6_SOL'} onPress={jest.fn()} />
            )

            const texts = textsOf(tree)
            expect(texts).toContain('Select model')
            expect(texts).toContain('Sol')
            expect(texts).toContain('Assistant default')
            expect(texts).not.toContain('Only for this thread')
        })

        // The whole point of the feature is that this thread can differ from the assistant, so the
        // row has to say which of the two the user is looking at without opening the picker.
        it('names the pinned model and says it applies only here', () => {
            const tree = renderer.create(
                <SelectModelOption
                    threadModel={'MODEL_DEEPSEEK_V4_FLASH'}
                    assistantModel={'MODEL_GPT6_SOL'}
                    onPress={jest.fn()}
                />
            )

            const texts = textsOf(tree)
            expect(texts).toContain('DeepSeek Flash')
            expect(texts).toContain('Only for this thread')
            expect(texts).not.toContain('Sol')
        })

        // An assistant left on a retired model has no friendly name; the row still has to say
        // something true rather than render an empty line.
        it('survives an assistant configured with a model outside the menu', () => {
            const tree = renderer.create(
                <SelectModelOption threadModel={null} assistantModel={'MODEL_GPT5_5'} onPress={jest.fn()} />
            )

            expect(textsOf(tree)).toContain('Assistant default')
        })

        // AT-3162 follow-up: an assistant still storing the replaced Sol key runs on Sol, and the row
        // said "Assistant default · Assistant default" for it.
        it('names the model the server runs for a replaced key', () => {
            const tree = renderer.create(
                <SelectModelOption threadModel={null} assistantModel={'MODEL_GPT5_6_SOL'} onPress={jest.fn()} />
            )

            expect(textsOf(tree)).toContain('Sol · Assistant default')
        })
    })

    describe('the picker', () => {
        const renderPicker = (props = {}) =>
            renderer.create(
                <ThreadAssistantModelModal
                    closeModal={jest.fn()}
                    selectedModel={null}
                    assistantModel={'MODEL_GPT6_SOL'}
                    updateModel={jest.fn()}
                    {...props}
                />
            )

        const optionsOf = tree =>
            tree.root.findAll(node => typeof node.type === 'function' && node.type.name === 'OptionItem', {
                deep: false,
            })
        // The RENDERED lines of the inherit entry (label, then the line under it).
        const inheritLines = tree =>
            optionsOf(tree)[0]
                .findAllByType(Text)
                .map(node => node.props.children)
                // The selected entry's check mark is an icon-font glyph; only the lines a user reads count.
                .filter(text => typeof text === 'string' && !/^[\uE000-\uF8FF]$/.test(text))

        // Without a way back the pin would be a one-way door: a thread could be moved off the
        // assistant's model and never returned to it.
        it('says "this thread" by default and takes a composer\'s own wording (AT-3162)', () => {
            const header = tree => tree.root.findByType('ModalHeader').props

            expect(header(renderPicker())).toEqual(
                expect.objectContaining({
                    title: 'Model for this thread',
                    description: 'This model is used only in this thread',
                })
            )
            expect(
                header(
                    renderPicker({
                        title: 'Model for the next chat',
                        description: 'Used for the chat your next message starts',
                    })
                )
            ).toEqual(
                expect.objectContaining({
                    title: 'Model for the next chat',
                    description: 'Used for the chat your next message starts',
                })
            )
        })

        it('offers a way back to the assistant model, first, naming it on a line of its own', () => {
            const tree = renderPicker()

            expect(optionsOf(tree)[0].props.modelData.model).toBe('INHERIT_ASSISTANT_MODEL')
            // Asserted on the RENDERED text rather than on `modelData`. Asserting the prop is
            // precisely what let AT-2512 ship: `OptionItem` translates that prop, so a finished
            // sentence handed to it rendered as `[missing "en.…" translation]` in production while
            // this test stayed green on the string that never reached the screen.
            expect(textsOf(tree)).not.toContain('[missing')
            // AT-3162 follow-up: the model under the label, as the menu names it below.
            expect(inheritLines(tree)).toEqual(['Use assistant model', 'GPT 6.2 Sol'])
        })

        // The line names the ASSISTANT's model, resolved like the server: never the chat's pin, and
        // also for an assistant on a replaced key or without a model (the production case).
        it.each([
            ['a replaced Sol key', 'MODEL_GPT5_6_SOL', 'GPT 6.2 Sol'],
            ['a replaced Luna key', 'MODEL_GPT5_6_LUNA', 'GPT 6 Luna'],
            ['no model at all', undefined, 'GPT 6.2 Sol'],
            ['a blank model', '  ', 'GPT 6.2 Sol'],
        ])('names the model the server runs for %s', (_label, assistantModel, expected) => {
            expect(inheritLines(renderPicker({ assistantModel }))).toEqual(['Use assistant model', expected])
        })

        it('names the assistant model, not the pinned one, while a chat is pinned', () => {
            const tree = renderPicker({ selectedModel: 'MODEL_DEEPSEEK_V4_FLASH', assistantModel: 'MODEL_GPT6_LUNA' })

            expect(inheritLines(tree)).toEqual(['Use assistant model', 'GPT 6 Luna'])
        })

        it('offers every selectable model with its Gold rate', () => {
            const options = optionsOf(renderPicker())

            expect(options.map(option => option.props.modelData.model)).toEqual([
                'INHERIT_ASSISTANT_MODEL',
                'MODEL_GPT6_ASTRA',
                'MODEL_GEMINI4_NEON',
                'MODEL_GPT6_SOL',
                'MODEL_GPT5_6_TERRA',
                'MODEL_GPT6_LUNA',
                'MODEL_DEEPSEEK_V4_FLASH',
            ])
            expect(options.slice(1).every(option => option.props.modelData.tokensPerGold > 0)).toBe(true)
        })

        it('shows the inherit entry as selected for an unpinned thread', () => {
            expect(optionsOf(renderPicker())[0].props.selectedModel).toBe('INHERIT_ASSISTANT_MODEL')
        })

        it('shows the pinned model as selected', () => {
            const options = optionsOf(renderPicker({ selectedModel: 'MODEL_GPT6_LUNA' }))

            expect(options[0].props.selectedModel).toBe('MODEL_GPT6_LUNA')
        })

        // AT-2512. `OptionItem` treats `text` as a translation KEY, so the inherit entry — the one
        // option whose label carries a runtime value — must interpolate rather than pre-translate.
        // Every case below asserts the RENDERED label, because the placeholder i18n emits for an
        // unknown key is only ever visible after the render.
        describe('the inherit label is a real translation, never a placeholder (AT-2512)', () => {
            // Asserting only `toContain(expected)` is NOT enough, and getting that wrong is how the
            // defect hid twice. i18n renders an unknown key as `[missing "en.<key>" translation]`,
            // which EMBEDS the key — so the expected label is a substring of the very failure it is
            // meant to catch. The placeholder check is the load-bearing half, and it matches on
            // `[missing` alone because `JSON.stringify` escapes the quote that follows it to `\"`.
            const expectLabel = (tree, expected) => {
                const rendered = textsOf(tree)

                expect(rendered).not.toContain('[missing')
                expect(rendered).toContain(expected)
            }

            it.each([
                ['MODEL_GPT6_ASTRA', 'GPT 6.3 Astra'],
                ['MODEL_GEMINI4_NEON', 'Gemini 4 Neon'],
                ['MODEL_GPT6_SOL', 'GPT 6.2 Sol'],
                ['MODEL_GPT5_6_TERRA', 'GPT 6.1 Terra'],
                ['MODEL_GPT6_LUNA', 'GPT 6 Luna'],
                ['MODEL_DEEPSEEK_V4_FLASH', 'DeepSeek V4.1 Flash'],
            ])('names %s without a missing-translation placeholder', (assistantModel, expected) => {
                const tree = renderPicker({ assistantModel })

                expectLabel(tree, expected)
                expect(inheritLines(tree)).toEqual(['Use assistant model', expected])
            })

            // A model key that is no longer selectable resolves to no name at all, so the entry
            // shows its label alone rather than an empty or wrong line.
            it('shows no model line when the assistant model has no name', () => {
                const tree = renderPicker({ assistantModel: 'MODEL_RETIRED' })

                expectLabel(tree, 'Use assistant model')
                expect(inheritLines(tree)).toEqual(['Use assistant model'])
            })

            it('translates the label and the model line in every locale', () => {
                try {
                    setLanguage('de')
                    expect(textsOf(renderPicker())).not.toContain('[missing')
                    expect(inheritLines(renderPicker())).toEqual(['Assistenten-Modell verwenden', 'GPT 6.2 Sol'])

                    setLanguage('es')
                    expect(textsOf(renderPicker())).not.toContain('[missing')
                    expect(inheritLines(renderPicker())).toEqual(['Usar el modelo del asistente', 'GPT 6.2 Sol'])
                } finally {
                    setLanguage('en')
                }
            })
        })

        it('stores the choice and closes', () => {
            const updateModel = jest.fn()
            const closeModal = jest.fn()
            const options = optionsOf(renderPicker({ updateModel, closeModal }))

            act(() => {
                options[2].props.selectModel('MODEL_GPT5_6_TERRA')
            })

            expect(updateModel).toHaveBeenCalledWith('MODEL_GPT5_6_TERRA')
            expect(closeModal).toHaveBeenCalled()
        })
    })

    describe('the badge on the assistant avatar', () => {
        const renderAvatar = (props = {}) =>
            renderer.create(
                <ThreadModelAssistantAvatar
                    projectId={'project-1'}
                    objectId={'object-1'}
                    objectType={'tasks'}
                    assistantId={'assistant-1'}
                    {...props}
                />
            )

        const badges = tree => tree.root.findAll(node => node.props?.accessibilityLabel === 'thread-model-override')

        it('is absent for a thread that follows its assistant', async () => {
            readThreadAssistantModelOverride.mockResolvedValue(null)
            let tree
            await act(async () => {
                tree = renderAvatar()
            })
            await flush()

            expect(badges(tree)).toHaveLength(0)
        })

        it('appears for a pinned thread', async () => {
            readThreadAssistantModelOverride.mockResolvedValue('MODEL_GPT5_6_TERRA')
            let tree
            await act(async () => {
                tree = renderAvatar()
            })
            await flush()

            expect(badges(tree)).toHaveLength(1)
        })

        // It sits on top of the button that opens the picker, so it must never swallow the press.
        it('cannot intercept the press that opens the popup', async () => {
            readThreadAssistantModelOverride.mockResolvedValue('MODEL_GPT5_6_TERRA')
            let tree
            await act(async () => {
                tree = renderAvatar()
            })
            await flush()

            expect(badges(tree)[0].props.pointerEvents).toBe('none')
        })

        // The task list renders one of these per row; a badge there would cost one document read
        // per visible task, so the button opts in and the list does not.
        it('reads nothing when the caller does not opt in', async () => {
            await act(async () => {
                renderAvatar({ projectId: null, objectId: null })
            })
            await flush()

            expect(readThreadAssistantModelOverride).not.toHaveBeenCalled()
        })
    })

    describe('the shared thread state', () => {
        const Harness = ({ onRender }) => {
            const state = useThreadAssistantModel('project-1', 'object-1', 'tasks')
            onRender(state)
            return null
        }

        it('reads a thread once however many surfaces are showing it', async () => {
            readThreadAssistantModelOverride.mockResolvedValue('MODEL_GPT6_LUNA')
            const seen = []
            await act(async () => {
                renderer.create(<Harness onRender={state => seen.push(state.model)} />)
                renderer.create(<Harness onRender={() => {}} />)
            })
            await flush()

            expect(readThreadAssistantModelOverride).toHaveBeenCalledTimes(1)
            expect(seen[seen.length - 1]).toBe('MODEL_GPT6_LUNA')
        })

        // The popup closes the moment a model is picked, so the badge behind it has to be right
        // already — without a second read.
        it('updates every surface from one selection, with no refetch', async () => {
            readThreadAssistantModelOverride.mockResolvedValue(null)
            const seen = []
            let controls
            let badgeTree
            await act(async () => {
                renderer.create(
                    <Harness
                        onRender={state => {
                            controls = state
                            seen.push(state.model)
                        }}
                    />
                )
                badgeTree = renderer.create(
                    <ThreadModelAssistantAvatar
                        projectId={'project-1'}
                        objectId={'object-1'}
                        objectType={'tasks'}
                        assistantId={'assistant-1'}
                    />
                )
            })
            await flush()

            await act(async () => {
                await controls.updateModel('MODEL_GPT5_6_TERRA')
            })
            await flush()

            expect(setThreadAssistantModelOverride).toHaveBeenCalledWith(
                'project-1',
                'object-1',
                'tasks',
                'MODEL_GPT5_6_TERRA'
            )
            expect(seen[seen.length - 1]).toBe('MODEL_GPT5_6_TERRA')
            expect(
                badgeTree.root.findAll(node => node.props?.accessibilityLabel === 'thread-model-override')
            ).toHaveLength(1)
            expect(readThreadAssistantModelOverride).toHaveBeenCalledTimes(1)
        })

        // Clearing has to be reflected as "no pin", not as a stale value the badge keeps showing.
        it('clears the pin back to the assistant default', async () => {
            readThreadAssistantModelOverride.mockResolvedValue('MODEL_GPT5_6_TERRA')
            const seen = []
            let controls
            await act(async () => {
                renderer.create(
                    <Harness
                        onRender={state => {
                            controls = state
                            seen.push(state.model)
                        }}
                    />
                )
            })
            await flush()
            expect(seen[seen.length - 1]).toBe('MODEL_GPT5_6_TERRA')

            await act(async () => {
                await controls.updateModel('INHERIT_ASSISTANT_MODEL')
            })
            await flush()

            expect(seen[seen.length - 1]).toBeNull()
        })
    })

    // `BotOptionsModal` cannot be rendered here — its import graph reaches the Firebase client and
    // the env-injected config. The three units above ARE its content; this pins that it actually
    // hosts them, and that picking a model never touches the thread's assistant.
    describe('the popup wiring', () => {
        const source = fs.readFileSync(path.join(__dirname, 'BotOptionsModal.js'), 'utf8')

        it('renders the model row from the shared thread state', () => {
            expect(source).toContain("import SelectModelOption from './SelectModelOption'")
            expect(source).toContain("import { useThreadAssistantModel } from './threadAssistantModelState'")
            expect(source).toContain('useThreadAssistantModel(projectId, objectId, normalizedObjectType)')
            expect(source).toMatch(/canPinThreadModel && \(/)
            expect(source).toMatch(/<SelectModelOption[\s\S]*?threadModel=\{threadModel\}/)
        })

        it('opens the per-thread picker, not the assistant-level one', () => {
            expect(source).toMatch(/showModels \? \(\s*<ThreadAssistantModelModal/)
            expect(source).toMatch(/<ThreadAssistantModelModal[\s\S]*?updateModel=\{updateThreadModel\}/)
        })

        // `DvBotButton` is BOTH the detail-view header avatar (one thread on screen) and the
        // task-list row button (one per visible task). The badge costs a document read, so the
        // header opts in and the list must not — the difference is one prop, and it is exactly
        // the kind of thing a later edit adds "for consistency" without noticing the cost.
        it('badges the detail-view header avatars but never a task-list row', () => {
            const read = file => fs.readFileSync(path.join(__dirname, '../../../..', file), 'utf8')

            expect(read('TaskDetailedView/Header/TagList.js')).toMatch(
                /<DvBotButton[\s\S]*?showThreadModelBadge=\{true\}[\s\S]*?\/>/
            )
            expect(read('NotesView/NotesDV/TagList.js')).toMatch(
                /<DvBotButton[\s\S]*?showThreadModelBadge=\{true\}[\s\S]*?\/>/
            )
            expect(read('TaskListView/TaskItem/TaskAssistantButton.js')).not.toContain('showThreadModelBadge')
            // …and the control itself must keep the badge off by default, so a new call site is
            // cheap until it deliberately asks.
            expect(read('UIControls/DvBotButton.js')).toContain('showThreadModelBadge = false')
        })

        it('leaves the thread assistant alone when a model is picked', () => {
            const modelBlock = source.slice(
                source.indexOf('<ThreadAssistantModelModal'),
                source.indexOf(') : selectedTask')
            )
            expect(modelBlock).not.toContain('setAssistantForObject')
            expect(modelBlock).not.toContain('setAssistantId')
        })
    })
})
