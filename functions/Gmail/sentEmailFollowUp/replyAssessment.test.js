'use strict'

const {
    REPLY_ASSESSMENT_SYSTEM_PROMPT,
    buildReplyAssessmentInput,
    classifyReplyByHeaders,
    coerceModelVerdict,
    isSubstantiveVerdict,
} = require('./replyAssessment')

const raw = (headers = {}) => ({
    payload: { headers: Object.entries(headers).map(([name, value]) => ({ name, value })) },
})

describe('AT-3193 reply assessment: rules before any model', () => {
    test('out-of-office notices never count as a reply', () => {
        expect(classifyReplyByHeaders(raw({ From: 'Anna <anna@x.com>', Subject: 'Automatic reply: Contract' }))).toBe(
            'out_of_office'
        )
        expect(classifyReplyByHeaders(raw({ From: 'Jan <jan@x.de>', Subject: 'Abwesenheitsnotiz: Vertrag' }))).toBe(
            'out_of_office'
        )
        expect(classifyReplyByHeaders(raw({ From: 'Ana <ana@x.es>', Subject: 'Respuesta automática: Contrato' }))).toBe(
            'out_of_office'
        )
        expect(
            classifyReplyByHeaders(raw({ From: 'Anna <anna@x.com>', Subject: 'Re: Contract', 'X-Autoreply': 'yes' }))
        ).toBe('out_of_office')
    })

    test('automated mail is recognised from headers, subject and sender', () => {
        expect(
            classifyReplyByHeaders(raw({ From: 'a@x.com', Subject: 'Re: x', 'Auto-Submitted': 'auto-generated' }))
        ).toBe('automated')
        expect(classifyReplyByHeaders(raw({ From: 'a@x.com', Subject: 'Re: x', Precedence: 'bulk' }))).toBe('automated')
        expect(classifyReplyByHeaders(raw({ From: 'a@x.com', Subject: 'Re: x', 'List-Id': '<list.x.com>' }))).toBe(
            'automated'
        )
        expect(
            classifyReplyByHeaders(
                raw({ From: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', Subject: 'x' })
            )
        ).toBe('automated')
        expect(classifyReplyByHeaders(raw({ From: 'support@x.com', Subject: 'Undeliverable: Contract' }))).toBe(
            'automated'
        )
        expect(classifyReplyByHeaders(raw({ From: 'no-reply@tickets.x.com', Subject: 'Re: Contract' }))).toBe(
            'automated'
        )
    })

    test('a normal reply from a person goes on to the model', () => {
        expect(
            classifyReplyByHeaders(raw({ From: 'Anna <anna@x.com>', Subject: 'Re: Contract', 'Auto-Submitted': 'no' }))
        ).toBeNull()
    })
})

describe('AT-3193 reply assessment: model verdicts', () => {
    test('only an answer or a concrete next step is substantive', () => {
        expect(isSubstantiveVerdict('answer')).toBe(true)
        expect(isSubstantiveVerdict('next_step')).toBe(true)
        ;['acknowledgment', 'out_of_office', 'automated', 'unrelated', null, undefined, 'yes'].forEach(verdict =>
            expect(isSubstantiveVerdict(verdict)).toBe(false)
        )
    })

    test('an unusable model answer is unknown, never a verdict', () => {
        expect(coerceModelVerdict({ verdict: 'Answer', reasoning: 'Gives the date' })).toEqual({
            verdict: 'answer',
            reasoning: 'Gives the date',
        })
        expect(coerceModelVerdict({ verdict: 'probably' })).toBeNull()
        expect(coerceModelVerdict(null)).toBeNull()
    })

    test('the prompt names acknowledgments as not enough and prefers them when unsure', () => {
        expect(REPLY_ASSESSMENT_SYSTEM_PROMPT).toContain('"acknowledgment"')
        expect(REPLY_ASSESSMENT_SYSTEM_PROMPT).toContain('When uncertain')
        const input = JSON.parse(
            buildReplyAssessmentInput({
                outstandingAsk: 'Confirm the date',
                sentEmail: { subject: 'Date', bodyText: 'x'.repeat(10000) },
                reply: { from: 'Anna', bodyText: 'Thursday works' },
            })
        )
        expect(input.outstandingAsk).toBe('Confirm the date')
        expect(input.sentEmail.body.length).toBeLessThanOrEqual(3001)
        expect(input.laterMessage.body).toBe('Thursday works')
    })
})
