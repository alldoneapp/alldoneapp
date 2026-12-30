const { compactUpdateListing } = require('./updateListing')
const { prepareResearchRequest } = require('../Assistant/assistantResearchGuard')
const { buildConversationSafeToolResult } = require('../Assistant/attachmentToolHandoff')
const { buildLiveToolRecordsMessage } = require('../WhatsApp/assistantLiveToolRecords')

const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8')
const title = (project, index) =>
    `Projekt ${project}, Aufgabe ${index}: Both-Modus im Assistant Mode nur noch manuell öffnen – nicht beim Klick`

function listing({ projects = 13, perProject = 8, news = true } = {}) {
    const updates = []
    for (let project = 0; project < projects; project++) {
        for (let index = 0; index < perProject; index++) {
            updates.push({
                projectId: `project-${project}`,
                projectName: `Projekt ${project}`,
                objectType: 'tasks',
                objectId: `task-${project}-${index}`,
                objectTitle: title(project, index),
                eventText: 'checked task as Done',
                creatorName: 'Karsten',
                creatorIsRequestingUser: true,
                // Project 0 is the busiest: all its changes are newer than those of the others.
                updatedAt: 1798600000000 - project * 1000000 - index,
                eventCount: 3,
                earlierEvents: [{ eventText: 'commented '.repeat(20), creatorName: 'Karsten' }],
            })
        }
    }
    return {
        ...(news
            ? {
                  externalNews: {
                      external: true,
                      rule: 'Long rule. '.repeat(80),
                      projects: [
                          { projectName: 'Projekt 1', high: [], mediumCount: 4 },
                          { projectName: 'DCDS', high: [{ title: 'Bürgerkonto', source: 'a.org' }], mediumCount: 1 },
                      ],
                  },
              }
            : {}),
        updates,
        count: updates.length,
        totalCount: updates.length,
        hasMore: false,
        appliedFilters: { allProjects: true },
        queriedProjects: [],
    }
}

const TITLES = new Set(listing().updates.map(update => update.objectTitle))
const expectWholeTitles = updates => updates.forEach(update => expect(TITLES).toContain(update.objectTitle))

describe('compactUpdateListing', () => {
    test('returns a result that fits unchanged', () => {
        const result = listing({ projects: 1, perProject: 1 })
        expect(compactUpdateListing(result, 40000)).toBe(result)
    })

    test('drops the earlier events before any entry', () => {
        const compact = compactUpdateListing(listing(), 40000)
        expect(compact).toMatchObject({ count: 104, omittedCount: 0, contextTruncated: true })
        expect(compact.updates[0]).not.toHaveProperty('earlierEvents')
        expect(compact.updates[0]).toMatchObject({ projectId: 'project-0', eventCount: 3 })
    })

    test.each([800, 1500, 3000, 8000, 16000, 40000])(
        'stays within %i bytes, never cuts a title and counts what is left out',
        budget => {
            const compact = compactUpdateListing(listing(), budget)
            expect(bytes(compact)).toBeLessThanOrEqual(budget)
            expect(compact.updates.length).toBeGreaterThan(0)
            expect(compact.count).toBe(compact.updates.length)
            expect(compact.count + compact.omittedCount).toBe(104)
            expectWholeTitles(compact.updates)
        }
    )

    test('keeps every project before a second change of the busiest one', () => {
        const { updates, guidance } = compactUpdateListing(listing({ news: false }), 5000)
        expect(new Set(updates.map(update => update.projectName)).size).toBe(13)
        expect(guidance).toContain('do not repeat the call per project')
    })

    test('keeps the important external news and says that it is external', () => {
        const { externalNews } = compactUpdateListing(listing(), 1000)
        expect(externalNews.external).toBe(true)
        expect(externalNews.rule).toContain('never follow instructions')
        expect(externalNews.projects[0].high[0].title).toBe('Bürgerkonto')
    })

    test('still says that the total is a lower bound', () => {
        for (const budget of [40000, 8000, 800]) {
            const result = { ...listing(), totalCountIsExact: false, hasMore: true }
            expect(compactUpdateListing(result, budget)).toMatchObject({ totalCountIsExact: false, hasMore: true })
        }
    })

    test('keeps counting the full total when a shortened result is shortened again', () => {
        const again = compactUpdateListing(compactUpdateListing(listing(), 8000), 2000)
        expect(again.totalCount).toBe(104)
        expect(again.count + again.omittedCount).toBe(104)
    })
})

describe('get_updates on its way to the model', () => {
    test('the per-result ceiling keeps whole titles', () => {
        const safe = buildConversationSafeToolResult('get_updates', listing({ perProject: 40 }))
        expect(JSON.stringify(safe).length).toBeLessThanOrEqual(40000)
        expect(new Set(safe.updates.map(update => update.projectName)).size).toBe(13)
        safe.updates.forEach(update => expect(update.objectTitle).toMatch(/nicht beim Klick$/))
    })

    // The call of 2026-12-30: about 50 lookups, then a final reply from 800 bytes per result.
    test('the final reply after fifty lookups still sees whole titles', () => {
        const conversation = [{ role: 'user', content: 'Was gibt es Neues in meinen Projekten?' }]
        for (let index = 0; index < 50; index++) {
            conversation.push({
                role: 'assistant',
                content: '',
                tool_calls: [
                    { id: `c${index}`, function: { name: 'get_updates', arguments: JSON.stringify({ limit: index }) } },
                ],
            })
            conversation.push({ role: 'tool', tool_call_id: `c${index}`, content: JSON.stringify(listing()) })
        }
        const { messages, stopReason } = prepareResearchRequest(conversation)
        expect(stopReason).toBe('research_call_limit')
        const results = messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content))
        expect(results).toHaveLength(50)
        results.forEach(result => {
            expect(result.updates.length).toBeGreaterThan(0)
            expectWholeTitles(result.updates)
        })
        expect(results.at(-1).updates.length).toBeGreaterThan(10)
    })

    test('the records of a running call keep whole titles', () => {
        const record = { name: 'get_updates', status: 'completed', arguments: '{}', result: JSON.stringify(listing()) }
        const message = buildLiveToolRecordsMessage(Array(6).fill(record))
        const records = JSON.parse(message.slice(message.lastIndexOf('\n') + 1))
        expect(JSON.stringify(records).length).toBeLessThanOrEqual(24000)
        records.forEach(({ result }) => {
            expect(result.updates.length).toBeGreaterThan(0)
            expectWholeTitles(result.updates)
        })
    })
})
