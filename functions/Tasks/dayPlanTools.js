'use strict'

/**
 * AT-3354 — the two tools of "Plan my day" for assistants and MCP clients.
 *
 * - `get_day_plan` reads the proposal and changes nothing.
 * - `show_day_plan_card` puts one step on a confirmation card in Alldone and changes no task either. Only a press by
 *   the user on that card applies it (dayPlanCard.js), with Undo. No tool applies a plan: "the user said yes" would be
 *   the agent's own statement, the press is the user's.
 *
 * Both act for `userId`, the authenticated person of the run or the MCP session; no argument can name another user.
 */

const {
    DAY_PLAN_STEPS,
    DayPlanInputError,
    STEP_POSTPONE,
    buildDayPlan,
    buildDayPlanSelection,
    describeDayPlan,
    loadDayPlanState,
} = require('./dayPlanProposal')

const CARD_TOOL = 'show_day_plan_card'
const NOT_POSTED = 'Nothing was posted and no task was changed.'

const refusal = (error, extra = {}) => ({ success: false, shown: false, error, ...extra, message: NOT_POSTED })

/** Runs `work`; a wrong argument becomes a tool result the caller can fix. */
async function withInputErrors(work) {
    try {
        return await work()
    } catch (error) {
        if (error instanceof DayPlanInputError) return refusal(error.message)
        throw error
    }
}

const assertStep = (step, required) => {
    if (!required && (step === undefined || step === null)) return null
    if (!DAY_PLAN_STEPS.includes(step)) {
        throw new DayPlanInputError(`step must be ${DAY_PLAN_STEPS.map(value => `"${value}"`).join(' or ')}.`)
    }
    return step
}

async function getDayPlan({ db, userId, userData, toolArgs = {}, now = Date.now() }) {
    return withInputErrors(async () => {
        const step = assertStep(toolArgs.step, false)
        const { showFrom, tickFrom } = toolArgs
        const state = await loadDayPlanState({ db, userId, userData, now })
        const plan = buildDayPlan(state, { showFrom, tickFrom })
        return {
            success: true,
            ...describeDayPlan(state, plan, { step }),
            note:
                'A proposal only: no task was changed. To let the user apply it, call show_day_plan_card; ' +
                'only their press on that card in Alldone changes tasks.',
        }
    })
}

const countPriority = (rows, priority) => rows.filter(row => row.priority === priority).length

/** The card's fixed words in the user's language: counts and the date, no task names. */
function cardTexts(selection, language) {
    const { noticeText } = require('../Assistant/noticeLanguage')
    const { step, rows, localDateKey } = selection
    const [year, month, day] = localDateKey.split('-')
    const vars = {
        date: { de: `${day}.${month}.${year}`, es: `${day}/${month}/${year}` }[language] || localDateKey,
        count: rows.length,
        must: countPriority(rows, 'must_do'),
        should: countPriority(rows, 'should_do'),
    }
    const name = step === STEP_POSTPONE ? 'postpone' : 'must'
    return {
        title: noticeText(language, `card.dayPlan.${name}.title`, vars),
        text: noticeText(language, `card.dayPlan.${name}.text`, vars),
    }
}

/**
 * `postComment({ comment, ui: { input, dayPlanSelection } })` writes the card into the topic the arguments name
 * (assistantHelper.js); without a topic the card goes under the assistant's own answer.
 */
async function showDayPlanCard({ db, userId, userData, toolArgs = {}, runtime = {}, postComment, now = Date.now() }) {
    return withInputErrors(async () => {
        const step = assertStep(toolArgs.step, true)
        const named = value => typeof value === 'string' && !!value.trim()
        const inTopic = named(toolArgs.chatId) || named(toolArgs.chatTitle)
        if (!inTopic && typeof runtime.onToolCard !== 'function') {
            return refusal('There is no Alldone answer here to put the card under. Pass chatId or chatTitle.')
        }

        const state = await loadDayPlanState({ db, userId, userData, now })
        const { showFrom, tickFrom, postpone, keep, must, should, clear } = toolArgs
        // The priorities depend on what is postponed, so both steps accept `postpone` and `keep`.
        const plan = buildDayPlan(state, { showFrom, tickFrom, postpone, keep, must, should, clear })
        const selection = buildDayPlanSelection(state, plan, step)
        if (!selection) {
            const { status } = describeDayPlan(state, plan, { step: STEP_POSTPONE }).postponeStep
            return refusal(
                step !== STEP_POSTPONE
                    ? 'These priorities are set already; there is nothing to confirm.'
                    : status === 'ready'
                      ? 'No task is selected to postpone.'
                      : 'There are no postpone suggestions yet (see get_day_plan).',
                { reason: 'nothing_to_confirm' }
            )
        }

        const { normalizeNoticeLanguage } = require('../Assistant/noticeLanguage')
        const { title, text } = cardTexts(selection, normalizeNoticeLanguage(userData.language))
        const input = {
            fallbackText: text,
            components: [
                { id: 'root', component: 'Card', child: 'plan' },
                {
                    id: 'plan',
                    component: 'ConfirmCard',
                    text: title,
                    action: {
                        event: { name: 'applyDayPlan', context: { step, localDateKey: selection.localDateKey } },
                    },
                },
            ],
        }
        const dayPlanSelection = { ...selection, userId }

        let posted = {}
        if (inTopic) {
            const result = await postComment({ comment: text, input, dayPlanSelection })
            if (result.success === false) return refusal(result.error, { errors: result.errors, reason: result.reason })
            posted = { projectId: result.projectId, chatId: result.chatId, commentId: result.commentId }
            if (result.chatUrl) posted.chatUrl = result.chatUrl
        } else {
            const { attachToolCard } = require('../Assistant/chatUi/chatUiToolCards')
            const card = await attachToolCard(
                { ...runtime, requestUserId: userId, dayPlanSelection },
                { tool: CARD_TOOL, ...input },
                { db }
            )
            if (!card.attached) {
                return refusal('The card cannot be shown in this conversation. Show the proposal as text instead.', {
                    reason: card.reason,
                })
            }
        }
        const { rows, localDateKey } = selection
        return {
            success: true,
            shown: true,
            step,
            date: localDateKey,
            ...(step === STEP_POSTPONE
                ? { postponeCount: rows.length }
                : { mustCount: countPriority(rows, 'must_do'), shouldCount: countPriority(rows, 'should_do') }),
            ...posted,
            message:
                'The card is shown; no task has been changed. Only the user can apply it, by pressing the button on ' +
                'the card in Alldone (today, with Undo). Do not say that the plan was applied.',
        }
    })
}

module.exports = { getDayPlan, showDayPlanCard }
