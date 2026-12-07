'use strict'

const {
    CONVERSATIONAL_STYLE_INSTRUCTION,
    PROACTIVE_WEB_RESEARCH_INSTRUCTION,
    getConversationStyleInstructions,
} = require('./assistantConversationStyle')

describe('assistantConversationStyle', () => {
    test('includes proactive web_search guidance only when web_search is allowed and excludes jokes/small talk', () => {
        expect(getConversationStyleInstructions(['get_tasks'])).toEqual([CONVERSATIONAL_STYLE_INSTRUCTION])

        const withSearch = getConversationStyleInstructions(['get_tasks', 'web_search'])
        expect(withSearch).toEqual([CONVERSATIONAL_STYLE_INSTRUCTION, PROACTIVE_WEB_RESEARCH_INSTRUCTION])
        expect(PROACTIVE_WEB_RESEARCH_INSTRUCTION).toMatch(/Never call web_search for creative requests, jokes/i)
    })
})
