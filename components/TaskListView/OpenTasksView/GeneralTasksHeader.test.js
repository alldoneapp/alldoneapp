import React from 'react'
import renderer from 'react-test-renderer'
import { StyleSheet } from 'react-native'

import GeneralTasksHeader, { GENERAL_TASKS_HEADER_MIN_HEIGHT, GENERAL_TASKS_TITLE_INSET } from './GeneralTasksHeader'
import globalStyles from '../../styles/global'
import { PROJECT_COLOR_DEFAULT } from '../../../Themes/Modern/ProjectColors'
import { TaskHierarchyBackgroundContext, TaskHierarchyContext, taskHierarchyStyles } from '../TaskHierarchy'

jest.mock('../../../i18n/TranslationService', () => ({
    translate: key => key,
}))
jest.mock('../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    getProjectById: jest.fn(),
}))

const ProjectHelper = require('../../SettingsView/ProjectsSettings/ProjectHelper')

const LONG_PROJECT_NAME = 'JTL Software - Project Juno'

const render = (name = LONG_PROJECT_NAME, inHierarchy = true) => {
    ProjectHelper.getProjectById.mockReturnValue({ id: 'p1', name, color: PROJECT_COLOR_DEFAULT })
    return renderer.create(
        <TaskHierarchyContext.Provider value={inHierarchy}>
            <GeneralTasksHeader projectId="p1" />
        </TaskHierarchyContext.Provider>
    ).root
}

const flatten = node => StyleSheet.flatten(node.props.style)

const parts = root => {
    const views = root.findAllByType(require('react-native').View)
    const texts = root.findAllByType(require('react-native').Text)
    return { container: views[0], views, title: texts[0] }
}

describe('GeneralTasksHeader (AT-2399 mobile layout)', () => {
    it('renders the translated label together with the project name', () => {
        const { title } = parts(render())
        expect(title.props.children.flat().join('')).toBe(`General tasks: ${LONG_PROJECT_NAME}`)
    })

    // The defect: the row was `height: 40`, so a project name long enough to wrap produced
    // 2 x lineHeight 24 = 48px of text inside a 40px box, and the text was painted across the
    // card border rather than the card giving way.
    it('never pins the row to a fixed height', () => {
        const { container } = parts(render())
        const style = flatten(container)

        expect(style.height).toBeUndefined()
        expect(style.minHeight).toBe(GENERAL_TASKS_HEADER_MIN_HEIGHT)
    })

    it('lets a swipe wrapper own its spacing so the swipe background stays hidden at rest', () => {
        ProjectHelper.getProjectById.mockReturnValue({
            id: 'p1',
            name: LONG_PROJECT_NAME,
            color: PROJECT_COLOR_DEFAULT,
        })
        const root = renderer.create(<GeneralTasksHeader projectId="p1" noVerticalMargin={true} />).root
        expect(StyleSheet.flatten(parts(root).container.props.style).marginVertical).toBe(0)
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

    it('keeps the title on one line and truncates it', () => {
        const { title } = parts(render())

        expect(title.props.numberOfLines).toBe(1)
    })

    // With numberOfLines={1} react-native-web sets `white-space: nowrap`, so the title's
    // min-content width is the WHOLE untruncated string. A flex item's `min-width` defaults to
    // `auto` = min-content, and react-native-web gives `View` a `minWidth: 0` but not `Text` —
    // so without an explicit one the title refuses to shrink and overflows the row sideways
    // instead of showing an ellipsis.
    it('lets the title shrink below its own text width, which is what makes it ellipsize', () => {
        const { title } = parts(render())
        const style = flatten(title)

        expect(style.flex).toBe(1)
        expect(style.minWidth).toBe(0)
    })

    it('stays exactly one line tall for a title that fits', () => {
        const { title, container } = parts(render())
        const style = flatten(title)

        // One line plus its vertical margin has to fit inside the row, or the "single line"
        // contract silently becomes "grows the row by a few pixels".
        const titleBoxHeight = globalStyles.body1.lineHeight + 2 * style.marginVertical
        const rowContentHeight = GENERAL_TASKS_HEADER_MIN_HEIGHT - 2 * (flatten(container).borderWidth || 0)
        expect(titleBoxHeight).toBeLessThanOrEqual(rowContentHeight)
    })

    // AT-3217 — a General tasks group has no progress. An empty percentage box (or a tinted
    // progress panel) read as "0%", which on a real goal row is a meaningful value.
    it('draws no progress box or progress panel', () => {
        const { views } = parts(render())
        const outline = flatten(views[views.length - 1])

        // The container and the shared card outline - nothing else.
        expect(views).toHaveLength(2)
        expect(outline.position).toBe('absolute')
        expect(outline).toMatchObject({ borderWidth: taskHierarchyStyles.goalRowOutline.borderWidth })
    })

    // The doubled outline of AT-3217: the row's own 1px border on top of `goalRowOutline`.
    it('leaves the frame to the card outline inside a project card', () => {
        const { container } = parts(render())
        expect(flatten(container).borderWidth).toBe(0)
    })

    it('draws its own single frame outside a project card', () => {
        const { container, views } = parts(render(LONG_PROJECT_NAME, false))
        expect(flatten(container).borderWidth).toBe(1)
        expect(views).toHaveLength(1)
    })

    it('starts the title where goal titles start, with or without its own border', () => {
        // GoalItemPresentation: internalContainer paddingLeft 4 + GoalProgress 52 + marginRight 8
        // + the title's marginLeft 7.
        expect(GENERAL_TASKS_TITLE_INSET).toBe(71)
        ;[true, false].forEach(inHierarchy => {
            const { container, title } = parts(render(LONG_PROJECT_NAME, inHierarchy))
            const containerStyle = flatten(container)
            const titleStyle = flatten(title)
            expect(containerStyle.borderWidth + containerStyle.paddingLeft + (titleStyle.marginLeft || 0)).toBe(71)
        })
    })

    it('renders nothing when the project is unknown', () => {
        ProjectHelper.getProjectById.mockReturnValue(undefined)
        expect(renderer.create(<GeneralTasksHeader projectId="missing" />).toJSON()).toBeNull()
    })
})
