const {
    GOAL_NOT_REACHED_TAG,
    buildGoalOutcomePromptLines,
    extractVmGoalOutcome,
    stripVmGoalMarker,
} = require('./vmGoalOutcome')

const REPORT = '**MR !1124 ist nicht gemergt:** GitLab meldet einen Merge-Konflikt mit `master`.'

describe('extractVmGoalOutcome', () => {
    test('a report without the marker reached its goal and is delivered as it is', () => {
        expect(extractVmGoalOutcome(`  ${REPORT}\n`)).toEqual({ output: REPORT, goalNotReached: false, reason: '' })
        expect(extractVmGoalOutcome(null)).toEqual({ output: '', goalNotReached: false, reason: '' })
    })

    test.each([
        `[[${GOAL_NOT_REACHED_TAG}: Konflikt mit master]]`,
        `\`[[${GOAL_NOT_REACHED_TAG}: Konflikt mit master]]\``,
        `**[[${GOAL_NOT_REACHED_TAG}: Konflikt mit master ]]**  `,
    ])('reads the marker line and keeps it from the reader: %s', marker => {
        expect(extractVmGoalOutcome(`${REPORT}\n\n${marker}\n`)).toEqual({
            output: REPORT,
            goalNotReached: true,
            reason: 'Konflikt mit master',
        })
    })

    test('works without a reason, and gives the same answer every time', () => {
        const output = `${REPORT}\n[[${GOAL_NOT_REACHED_TAG}]]`
        for (let i = 0; i < 3; i++) {
            expect(extractVmGoalOutcome(output)).toEqual({ output: REPORT, goalNotReached: true, reason: '' })
        }
    })

    test('a report that is only the marker still says something', () => {
        expect(extractVmGoalOutcome(`[[${GOAL_NOT_REACHED_TAG}: Pipeline rot]]`).output).toBe('Pipeline rot')
        expect(extractVmGoalOutcome(`[[${GOAL_NOT_REACHED_TAG}]]`).output).toBeTruthy()
    })

    test('a sentence that mentions the marker is not the marker', () => {
        const text = `The agent ends with [[${GOAL_NOT_REACHED_TAG}: reason]] when it fails.`
        expect(extractVmGoalOutcome(text)).toEqual({ output: text, goalNotReached: false, reason: '' })
    })
})

test('the marker does not show in the live progress', () => {
    expect(stripVmGoalMarker(`Not merged.\n[[${GOAL_NOT_REACHED_TAG}: conflict]]`).trim()).toBe('Not merged.')
})

test('the agent of a task run learns the marker it is parsed for; a topic run does not', () => {
    const lines = buildGoalOutcomePromptLines({ objectType: 'tasks' })
    const marker = lines.find(line => line.startsWith('[['))
    expect(extractVmGoalOutcome(`Not merged.\n${marker}`).goalNotReached).toBe(true)
    expect(buildGoalOutcomePromptLines({}).length).toBeGreaterThan(0)
    expect(buildGoalOutcomePromptLines({ objectType: 'topics' })).toEqual([])
})
