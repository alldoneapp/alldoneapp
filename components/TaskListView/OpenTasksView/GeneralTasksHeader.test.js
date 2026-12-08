import React from 'react'
import renderer from 'react-test-renderer'
import { StyleSheet, Text, View } from 'react-native'

import GeneralTasksHeader, { GENERAL_TASKS_HEADER_MIN_HEIGHT, GENERAL_TASKS_LABEL_INSET } from './GeneralTasksHeader'
import globalStyles from '../../styles/global'
import { PROJECT_COLOR_DEFAULT } from '../../../Themes/Modern/ProjectColors'
import {
    GROUP_OUTLINE_COLOR,
    ProjectSectionBorderContext,
    ProjectSectionContext,
    TaskHierarchyBackgroundContext,
    taskHierarchyStyles,
} from '../TaskHierarchy'
import { taskPresentationLayout } from '../TaskItem/TaskPresentation/TaskPresentationLayout'

jest.mock('../../../i18n/TranslationService', () => ({
    translate: key => key,
}))
jest.mock('../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    getProjectById: jest.fn(),
}))

const ProjectHelper = require('../../SettingsView/ProjectsSettings/ProjectHelper')

const LONG_PROJECT_NAME = 'JTL Software - Project Juno'
const SECTION_BORDER = '#A1B2C3'

// `inProjectSection`: inside a project card (ProjectSection), whose line already names the project.
const render = ({ name = LONG_PROJECT_NAME, inProjectSection = true, border, ...props } = {}) => {
    ProjectHelper.getProjectById.mockReturnValue({ id: 'p1', name, color: PROJECT_COLOR_DEFAULT })
    return renderer.create(
        <ProjectSectionContext.Provider value={inProjectSection}>
            <ProjectSectionBorderContext.Provider value={border}>
                <GeneralTasksHeader projectId="p1" {...props} />
            </ProjectSectionBorderContext.Provider>
        </ProjectSectionContext.Provider>
    ).root
}

const flatten = node => StyleSheet.flatten(node.props.style)

const parts = root => {
    const views = root.findAllByType(View)
    const texts = root.findAllByType(Text)
    return {
        container: views[0],
        views,
        label: texts[0],
        divider: root.findByProps({ testID: 'general-tasks-header-divider' }),
    }
}

const textOf = node =>
    []
        .concat(node.props.children)
        .map(child => (child && child.props ? textOf(child) : child || ''))
        .join('')

describe('GeneralTasksHeader (AT-3235 section label)', () => {
    it('reads "General tasks" alone inside a project card, whose line already names the project', () => {
        const { label } = parts(render())
        expect(textOf(label)).toBe('General tasks')
    })

    it('adds the project name as secondary text where no project card line shows it', () => {
        const { label } = parts(render({ inProjectSection: false }))
        const [projectName] = label.findAllByType(Text).filter(node => node !== label)

        expect(textOf(label)).toBe(`General tasks  ·  ${LONG_PROJECT_NAME}`)
        expect(flatten(projectName).color).not.toBe(flatten(label).color)
    })

    // The baseline: a goal-row frame and the 71px goal title inset with no progress badge read as
    // "a goal with something missing".
    it('is not drawn as a goal row: no progress box, no frame of its own, no goal inset', () => {
        const { container, views } = parts(render())
        const style = flatten(container)

        expect(style.borderWidth || 0).toBe(0)
        views.forEach(view => {
            const viewStyle = flatten(view) || {}
            expect(viewStyle).not.toMatchObject({ width: 52, height: 32 })
            expect(viewStyle.position).not.toBe('absolute')
        })
        expect(views.some(view => flatten(view) === taskHierarchyStyles.goalRowOutline)).toBe(false)
        expect(style.paddingLeft ?? style.paddingHorizontal).toBe(GENERAL_TASKS_LABEL_INSET)
    })

    // The label sits on the add-task icon / checkbox column: the task list's own horizontal padding.
    it('starts the label where the task rows start', () => {
        expect(GENERAL_TASKS_LABEL_INSET).toBe(taskPresentationLayout.listContainer.paddingHorizontal)
    })

    it('separates itself from the rows with a 1px divider in the group outline colour', () => {
        expect(flatten(parts(render({ border: SECTION_BORDER })).divider)).toMatchObject({
            height: 1,
            backgroundColor: SECTION_BORDER,
        })
        // Without a project section border: the shared, mode-aware group outline colour.
        expect(flatten(parts(render()).divider).backgroundColor).toBe(GROUP_OUTLINE_COLOR)
    })

    it('reads as a label, not as a task: secondary colour, smaller than a task title', () => {
        const style = flatten(parts(render()).label)
        expect(style.fontSize).toBeLessThan(globalStyles.body1.fontSize)
        expect(style.color).not.toBe(globalStyles.body1.color)
    })

    // AT-2399: never a fixed height, so a larger font grows the row instead of painting over it.
    it('never pins the row to a fixed height', () => {
        const style = flatten(parts(render()).container)
        expect(style.height).toBeUndefined()
        expect(style.minHeight).toBe(GENERAL_TASKS_HEADER_MIN_HEIGHT)
    })

    it('fits one label line and the divider into its minimum height', () => {
        const { container, label, divider } = parts(render())
        const containerStyle = flatten(container)
        const dividerStyle = flatten(divider)
        const content =
            containerStyle.paddingTop + flatten(label).lineHeight + dividerStyle.marginTop + dividerStyle.height
        expect(content).toBeLessThanOrEqual(GENERAL_TASKS_HEADER_MIN_HEIGHT)
    })

    it('keeps the label on one line and lets it shrink so it ellipsizes', () => {
        const { label } = parts(render())
        expect(label.props.numberOfLines).toBe(1)
        expect(flatten(label).minWidth).toBe(0)
    })

    it('lets a swipe wrapper own its spacing so the swipe background stays hidden at rest', () => {
        expect(flatten(parts(render({ noVerticalMargin: true })).container).marginVertical).toBe(0)
    })

    it('covers both swipe actions at rest with the surrounding project surface', () => {
        ProjectHelper.getProjectById.mockReturnValue({
            id: 'p1',
            name: LONG_PROJECT_NAME,
            color: PROJECT_COLOR_DEFAULT,
        })
        const surface = '#F0F7FA'
        const root = renderer.create(
            <TaskHierarchyBackgroundContext.Provider value={surface}>
                <GeneralTasksHeader projectId="p1" noVerticalMargin={true} />
            </TaskHierarchyBackgroundContext.Provider>
        ).root

        expect(flatten(parts(root).container).backgroundColor).toBe(surface)
        expect(flatten(parts(render()).container).backgroundColor).toBeUndefined()
    })

    it('renders nothing when the project is unknown', () => {
        ProjectHelper.getProjectById.mockReturnValue(undefined)
        expect(renderer.create(<GeneralTasksHeader projectId="missing" />).toJSON()).toBeNull()
    })
})
