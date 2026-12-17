import React from 'react'
import renderer, { act } from 'react-test-renderer'

import EnlargeAssistantModeButton, {
    ENLARGE_ASSISTANT_MODE_BUTTON_TEST_ID,
    resolveAssistantModeTarget,
} from './EnlargeAssistantModeButton'
import AnnaChatNavigationContext from '../../Anna/AnnaChatNavigationContext'

let mockState = {}
jest.mock('react-redux', () => ({
    shallowEqual: (a, b) => a === b || (a && b && Object.keys(a).every(k => a[k] === b[k])),
    useSelector: selector => selector(mockState),
}))
jest.mock('../../Icon', () => 'Icon')
jest.mock('../../../i18n/TranslationService', () => ({ translate: key => key }))

const anna = { uid: 'anna', displayName: 'Anna Alldone' }
const cto = { uid: 'cto', displayName: 'Alldone CTO' }
const secondary = { uid: 'secondary', displayName: 'Secondary Helper' }
const globalCoach = { uid: 'coach', displayName: 'Global Coach' }

const baseState = () => ({
    loggedUser: {
        uid: 'u1',
        defaultProjectId: 'p1',
        projectIds: ['p1', 'p2', 'p3'],
        archivedProjectIds: [],
        templateProjectIds: [],
        guideProjectIds: [],
        isAnonymous: false,
    },
    loggedUserProjectsMap: {
        p1: { id: 'p1', name: 'Home', userIds: ['u1'] },
        p2: { id: 'p2', name: 'Product', userIds: ['u1'], assistantId: 'cto' },
        p3: { id: 'p3', name: 'Steercom', userIds: ['u1'] },
    },
    projectAssistants: {
        p2: [cto, secondary],
    },
    globalAssistants: [globalCoach],
    defaultAssistant: anna,
})

describe('resolveAssistantModeTarget', () => {
    it('supports the default assistant on All Projects and maps it to null (Automatic)', () => {
        const state = baseState()
        expect(
            resolveAssistantModeTarget({
                assistantId: 'anna',
                currentProjectId: null,
                user: state.loggedUser,
                projectsMap: state.loggedUserProjectsMap,
                projectAssistants: state.projectAssistants,
                globalAssistants: state.globalAssistants,
                defaultAssistant: state.defaultAssistant,
            })
        ).toEqual({ supported: true, projectId: null })
    })

    it('supports a project answering assistant and targets that project', () => {
        const state = baseState()
        expect(
            resolveAssistantModeTarget({
                assistantId: 'cto',
                currentProjectId: 'p2',
                user: state.loggedUser,
                projectsMap: state.loggedUserProjectsMap,
                projectAssistants: state.projectAssistants,
                globalAssistants: state.globalAssistants,
                defaultAssistant: state.defaultAssistant,
            })
        ).toEqual({ supported: true, projectId: 'p2' })
    })

    it('maps the default assistant picked inside a project with another assistant back to Automatic (null)', () => {
        const state = baseState()
        expect(
            resolveAssistantModeTarget({
                assistantId: 'anna',
                currentProjectId: 'p2',
                user: state.loggedUser,
                projectsMap: state.loggedUserProjectsMap,
                projectAssistants: state.projectAssistants,
                globalAssistants: state.globalAssistants,
                defaultAssistant: state.defaultAssistant,
            })
        ).toEqual({ supported: true, projectId: null })
    })

    it('rejects secondary project assistants and unconfigured global assistants', () => {
        const state = baseState()
        expect(
            resolveAssistantModeTarget({
                assistantId: 'secondary',
                currentProjectId: 'p2',
                user: state.loggedUser,
                projectsMap: state.loggedUserProjectsMap,
                projectAssistants: state.projectAssistants,
                globalAssistants: state.globalAssistants,
                defaultAssistant: state.defaultAssistant,
            })
        ).toEqual({ supported: false, projectId: null })

        expect(
            resolveAssistantModeTarget({
                assistantId: 'coach',
                currentProjectId: 'p2',
                user: state.loggedUser,
                projectsMap: state.loggedUserProjectsMap,
                projectAssistants: state.projectAssistants,
                globalAssistants: state.globalAssistants,
                defaultAssistant: state.defaultAssistant,
            })
        ).toEqual({ supported: false, projectId: null })
    })

    it('rejects anonymous users', () => {
        const state = baseState()
        state.loggedUser.isAnonymous = true
        expect(
            resolveAssistantModeTarget({
                assistantId: 'anna',
                currentProjectId: null,
                user: state.loggedUser,
                projectsMap: state.loggedUserProjectsMap,
                projectAssistants: state.projectAssistants,
                globalAssistants: state.globalAssistants,
                defaultAssistant: state.defaultAssistant,
            })
        ).toEqual({ supported: false, projectId: null })
    })
})

describe('EnlargeAssistantModeButton', () => {
    beforeEach(() => {
        mockState = baseState()
    })

    it('opens full assistant mode (layout: chat) for the selected project assistant', () => {
        const showChat = jest.fn()
        const tree = renderer.create(
            <AnnaChatNavigationContext.Provider value={showChat}>
                <EnlargeAssistantModeButton assistant={cto} projectId="p2" />
            </AnnaChatNavigationContext.Provider>
        )
        const button = tree.root.findByProps({ testID: ENLARGE_ASSISTANT_MODE_BUTTON_TEST_ID })
        expect(button.props.accessibilityLabel).toBe('Alldone CTO: Open assistant chat')
        expect(button.findByType('Icon').props.name).toBe('maximize-2')

        act(() => button.props.onPress({ preventDefault: jest.fn(), stopPropagation: jest.fn() }))
        expect(showChat).toHaveBeenCalledWith({ projectId: 'p2', layout: 'chat' })
    })

    it('renders nothing for an unsupported secondary assistant or outside AnnaShell', () => {
        const showChat = jest.fn()
        const unsupported = renderer.create(
            <AnnaChatNavigationContext.Provider value={showChat}>
                <EnlargeAssistantModeButton assistant={secondary} projectId="p2" />
            </AnnaChatNavigationContext.Provider>
        )
        expect(unsupported.toJSON()).toBeNull()

        const disabledContext = renderer.create(
            <AnnaChatNavigationContext.Provider value={null}>
                <EnlargeAssistantModeButton assistant={anna} projectId={null} />
            </AnnaChatNavigationContext.Provider>
        )
        expect(disabledContext.toJSON()).toBeNull()
    })
})
