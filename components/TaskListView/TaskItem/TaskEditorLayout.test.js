import { getActionBarSpacing } from './TaskEditorLayout'

// AT-3324: the inline editor's action bar on a narrow phone layout (iPhone Duo outer display beside
// its status column) pushed Save out past the editor's border. Six secondary 40px controls with the
// regular spacing need 6 * 48 + 4 = 292px next to Save.
describe('getActionBarSpacing', () => {
    test('keeps the regular layout while it fits, and before anything is measured', () => {
        expect(getActionBarSpacing({ availableWidth: 292, controlCount: 6 })).toBeNull()
        expect(getActionBarSpacing({ availableWidth: 600, controlCount: 6 })).toBeNull()
        expect(getActionBarSpacing({ availableWidth: 0, controlCount: 6 })).toBeNull()
        expect(getActionBarSpacing({ availableWidth: undefined, controlCount: 6 })).toBeNull()
        expect(getActionBarSpacing({ availableWidth: 200, controlCount: 0 })).toBeNull()
    })

    test('shrinks the gaps first and keeps 40px buttons (the reported layout)', () => {
        // 324px bar - 2 * 9 padding - 40 Save = 266px for six controls.
        expect(getActionBarSpacing({ availableWidth: 266, controlCount: 6 })).toEqual({ gap: 4, buttonWidth: 40 })
        expect(getActionBarSpacing({ availableWidth: 291, controlCount: 6 })).toEqual({ gap: 8, buttonWidth: 40 })
        expect(getActionBarSpacing({ availableWidth: 252, controlCount: 6 })).toEqual({ gap: 2, buttonWidth: 40 })
    })

    test('narrows the buttons only below that, never under 32px', () => {
        expect(getActionBarSpacing({ availableWidth: 230, controlCount: 6 })).toEqual({ gap: 2, buttonWidth: 36 })
        expect(getActionBarSpacing({ availableWidth: 204, controlCount: 6 })).toEqual({ gap: 2, buttonWidth: 32 })
        expect(getActionBarSpacing({ availableWidth: 150, controlCount: 6 })).toEqual({ gap: 2, buttonWidth: 32 })
    })

    test('whatever it returns fits the available width down to the 32px floor', () => {
        for (let controlCount = 3; controlCount <= 7; controlCount++) {
            for (let availableWidth = controlCount * 34; availableWidth < 400; availableWidth++) {
                const spacing = getActionBarSpacing({ availableWidth, controlCount })
                const used = spacing ? controlCount * (spacing.buttonWidth + spacing.gap) : controlCount * 48 + 4
                expect(used).toBeLessThanOrEqual(availableWidth)
                if (spacing) expect(spacing.buttonWidth).toBeGreaterThanOrEqual(32)
            }
        }
    })
})
