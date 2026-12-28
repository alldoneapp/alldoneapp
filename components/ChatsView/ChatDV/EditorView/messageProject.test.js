/**
 * @jest-environment jsdom
 */

// AT-3395: which project a message is about, and the colours it takes from it.

import React from 'react'
import renderer, { act } from 'react-test-renderer'

import { getMessageSourceProjectId, useForeignProject } from './messageProject'
import { CHAT_ANSWER_SURFACE, CHAT_OWN_TEXT } from './chatColors'
import { contrastRatio, mixHex, resolveColor, themed } from '../../../../Themes/colorMode'
import { PROJECT_COLOR_DEFAULT, PROJECT_COLOR_SYSTEM } from '../../../../Themes/Modern/ProjectColors'

let mockState
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState) }))

const foreignProject = (sourceProjectId, currentProjectId, projects) => {
    mockState = { loggedUserProjectsMap: projects }
    let result
    const Probe = () => {
        result = useForeignProject(sourceProjectId, currentProjectId)
        return null
    }
    act(() => {
        renderer.create(<Probe />)
    })
    return result
}

describe('getMessageSourceProjectId', () => {
    it('reads the stored references', () => {
        expect(getMessageSourceProjectId({ sourceObject: { projectId: 'p2' } })).toBe('p2')
        expect(getMessageSourceProjectId({ replyTarget: { projectId: 'p2' } })).toBe('p2')
        expect(getMessageSourceProjectId({ mirroredFrom: { projectId: 'p2' } })).toBe('p2')
    })

    it('never guesses from the text, the mailbox or a broken reference', () => {
        expect(
            getMessageSourceProjectId({
                commentText: 'https://my.alldone.app/projects/p2/tasks/t1/chat',
                gmailData: { projectId: 'p2' },
            })
        ).toBe('')
        expect(getMessageSourceProjectId({ sourceObject: { projectId: 'p/2' }, mirroredFrom: { projectId: '' } })).toBe(
            ''
        )
        expect(getMessageSourceProjectId({ sourceObject: 'p2' })).toBe('')
        expect(getMessageSourceProjectId(null)).toBe('')
    })
})

describe('useForeignProject', () => {
    const projects = { p1: { name: 'Home' }, p2: { name: 'Product', color: '#7C70FF' } }

    it('is the other project with its colour, else nothing', () => {
        expect(foreignProject('p2', 'p1', projects)).toMatchObject({
            projectId: 'p2',
            name: 'Product',
            color: '#7C70FF',
        })
        expect(foreignProject('p1', 'p1', projects)).toBeNull()
        expect(foreignProject('', 'p1', projects)).toBeNull()
        expect(foreignProject('p2', undefined, projects)).toBeNull()
    })

    it('leaves a project this session does not know alone', () => {
        expect(foreignProject('p9', 'p1', projects)).toBeNull()
        expect(foreignProject('p2', 'p1', undefined)).toBeNull()
    })

    it.each([[undefined], [null], [''], ['#123456'], ['constructor']])(
        'gives a project with the colour %p the default colour',
        color => {
            expect(foreignProject('p2', 'p1', { p2: { name: 'Product', color } }).color).toBe(PROJECT_COLOR_DEFAULT)
        }
    )
})

describe.each(Object.keys(PROJECT_COLOR_SYSTEM))('the tones of a project coloured %s', color => {
    const { tones } = foreignProject('p2', 'p1', { p2: { name: 'Product', color } })

    it.each(['light', 'dark'])('keep every text readable in %s mode', mode => {
        const value = token => resolveColor(token, mode)
        const surface = value(tones.page.other.backgroundColor)
        // Text, time and name; the labels of an activity card.
        for (const text of [themed.Text01, themed.Text02, themed.AccentText])
            expect(contrastRatio(value(text), surface)).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(CHAT_OWN_TEXT, value(tones.page.own.backgroundColor))).toBeGreaterThanOrEqual(4.5)
        expect(surface).not.toBe(value(CHAT_ANSWER_SURFACE))
        expect(value(tones.page.own.backgroundColor)).not.toBe(surface)
        // The chip sits on its bubble with its own surface.
        expect(
            contrastRatio(value(themed.Text01), value(PROJECT_COLOR_SYSTEM[color].PROJECT_ITEM_SECTION_ACTIVE))
        ).toBeGreaterThanOrEqual(4.5)
        // The popup keeps its light text (light tokens) on a dark card in both modes.
        const { MARKER } = PROJECT_COLOR_SYSTEM[color]
        const popup = mixHex(MARKER, value(themed.Popup), 0.18)
        expect(tones.popup.other.backgroundColor).toContain('0.18')
        expect(contrastRatio(resolveColor(themed.Text04, 'light'), popup)).toBeGreaterThanOrEqual(4.5)
    })
})
