jest.mock('firebase-admin', () => ({ firestore: jest.fn() }))
const mockValidateWebhookSignature = jest.fn(() => true)
const mockSendWhatsAppMessage = jest.fn(async () => ({ success: true }))
jest.mock('../Services/TwilioWhatsAppService', () =>
    jest.fn().mockImplementation(() => ({
        validateWebhookSignature: mockValidateWebhookSignature,
        sendWhatsAppMessage: mockSendWhatsAppMessage,
    }))
)
jest.mock('./whatsAppDailyTopic', () => ({ getOrCreateWhatsAppDailyTopic: jest.fn() }))
jest.mock('./whatsAppIncomingHandler', () => ({
    findUserByPhone: jest.fn(),
    getDefaultAssistantId: jest.fn(),
    normalizePhoneNumber: jest.fn(),
}))
jest.mock('./phoneCallCode', () => ({
    CODE_LENGTH: 8,
    isPhoneCallCodeExpected: jest.fn(async () => false),
    redeemPhoneCallCode: jest.fn(async () => false),
}))
jest.mock('./phoneCallPin', () => ({
    isPhoneCallPinSet: jest.fn(async () => false),
    verifyPhoneCallPin: jest.fn(async () => false),
}))
jest.mock('./whatsAppCallSecurity', () => ({ createRoutingToken: jest.fn() }))
jest.mock('./whatsAppCallSessions', () => ({
    createCallSessionWithLease: jest.fn(),
    finalizeCallSession: jest.fn(),
    renewCallRoute: jest.fn(async () => false),
    updateCallSession: jest.fn(),
}))
jest.mock('./callWebhookWarmup', () => ({ wakeOpenAIWebhook: jest.fn(async () => {}) }))
jest.mock('./whatsAppCallConfig', () => ({ getWhatsAppCallConfig: jest.fn() }))

const admin = require('firebase-admin')
const { getWhatsAppCallConfig } = require('./whatsAppCallConfig')
const { getOrCreateWhatsAppDailyTopic } = require('./whatsAppDailyTopic')
const { findUserByPhone, getDefaultAssistantId, normalizePhoneNumber } = require('./whatsAppIncomingHandler')
const { isPhoneCallCodeExpected, redeemPhoneCallCode } = require('./phoneCallCode')
const { isPhoneCallPinSet, verifyPhoneCallPin } = require('./phoneCallPin')
const { createRoutingToken } = require('./whatsAppCallSecurity')
const { createCallSessionWithLease, finalizeCallSession, renewCallRoute } = require('./whatsAppCallSessions')
const { wakeOpenAIWebhook } = require('./callWebhookWarmup')
const {
    buildSipTwiML,
    getCallEligibilityReason,
    getPhoneRejectionMessage,
    getRejectionMessage,
    handleIncomingPhoneCall,
    handleIncomingWhatsAppCall,
    handlePhoneCallStatus,
    handleWhatsAppCallStatus,
    validateTwilioRequest,
} = require('./whatsAppCallTwilioWebhook')

describe('WhatsApp call Twilio routing', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockValidateWebhookSignature.mockReturnValue(true)
        getWhatsAppCallConfig.mockReturnValue({ twilioStatusCallbackUrl: 'https://example.test/status' })
    })

    test('builds TLS and SRTP SIP TwiML with an opaque custom header and no recording', () => {
        const xml = buildSipTwiML({
            openAiProjectId: 'project-123',
            routingToken: 'opaque-route',
            statusCallbackUrl: 'https://example.test/status',
        })
        expect(xml).toContain(
            'sip:project-123@sip.api.openai.com;transport=tls;secure=true?x-alldone-route=opaque-route'
        )
        expect(xml).toContain('statusCallback="https://example.test/status"')
        expect(xml).not.toContain('record=')
        expect(xml).not.toContain('<Record')
    })

    test('enforces feature flag, linked premium user, Gold, and default project', () => {
        const eligibleUser = { premium: { status: 'premium' }, gold: 11, defaultProjectId: 'project-1' }
        expect(getCallEligibilityReason({ config: { enabled: false }, user: eligibleUser })).toBe('disabled')
        expect(getCallEligibilityReason({ config: { enabled: true }, user: null })).toBe('unlinked')
        expect(
            getCallEligibilityReason({
                config: { enabled: true },
                user: { ...eligibleUser, premium: { status: 'free' } },
            })
        ).toBe('premium_required')
        expect(getCallEligibilityReason({ config: { enabled: true }, user: { ...eligibleUser, gold: 0 } })).toBe(
            'gold_required'
        )
        // Every call is a GPT-Live session, which charges its 15-second / 10-Gold minimum on accept.
        expect(getCallEligibilityReason({ config: { enabled: true }, user: { ...eligibleUser, gold: 10 } })).toBe(
            'gold_required'
        )
        expect(
            getCallEligibilityReason({ config: { enabled: true }, user: { ...eligibleUser, defaultProjectId: '' } })
        ).toBe('missing_project')
        expect(getCallEligibilityReason({ config: { enabled: true }, user: eligibleUser })).toBe(null)
    })

    test('provides a caller-facing reason for active-call rejection', () => {
        expect(getRejectionMessage('active_call')).toContain('active assistant call')
        expect(getPhoneRejectionMessage('active_call')).toContain('active assistant call')
    })

    test('validates Twilio signatures against the exact configured webhook URL', () => {
        const req = { headers: { 'x-twilio-signature': 'signature' }, body: { CallSid: 'call-1' } }

        expect(validateTwilioRequest(req, 'https://example.test/incoming')).toBe(true)
        expect(mockValidateWebhookSignature).toHaveBeenCalledWith(
            'signature',
            'https://example.test/incoming',
            req.body
        )
    })

    test('prioritizes terminal DialCallStatus and returns valid empty TwiML', async () => {
        const req = {
            method: 'POST',
            headers: { 'x-twilio-signature': 'signature' },
            body: { CallSid: 'call-1', CallStatus: 'in-progress', DialCallStatus: 'completed' },
        }
        const res = {
            type: jest.fn().mockReturnThis(),
            status: jest.fn().mockReturnThis(),
            send: jest.fn().mockReturnThis(),
        }

        await handleWhatsAppCallStatus(req, res)

        expect(finalizeCallSession).toHaveBeenCalledWith('call-1', 'twilio_completed', 'completed')
        expect(res.type).toHaveBeenCalledWith('text/xml')
        expect(res.send.mock.calls[0][0]).toContain('<Response')
    })

    describe.each([
        ['phone', handleIncomingPhoneCall],
        ['WhatsApp', handleIncomingWhatsAppCall],
    ])('%s Live configuration', (channel, handler) => {
        test.each(['openAiApiKey', 'openAiProjectId', 'openAiWebhookSecret', 'routingTokenSecret'])(
            'does not create a route when %s is missing',
            async field => {
                getWhatsAppCallConfig.mockReturnValue({
                    enabled: true,
                    phoneCallsEnabled: true,
                    openAiApiKey: 'key',
                    openAiProjectId: 'project',
                    openAiWebhookSecret: 'secret',
                    routingTokenSecret: 'route',
                    [field]: '',
                })
                findUserByPhone.mockResolvedValue('user-1')
                admin.firestore.mockReturnValue({
                    doc: () => ({
                        get: async () => ({
                            exists: true,
                            id: 'user-1',
                            data: () => ({ premium: { status: 'premium' }, gold: 100, defaultProjectId: 'project-1' }),
                        }),
                    }),
                })
                const res = {
                    type: jest.fn().mockReturnThis(),
                    status: jest.fn().mockReturnThis(),
                    send: jest.fn().mockReturnThis(),
                }
                await handler(
                    {
                        method: 'POST',
                        headers: { 'x-twilio-signature': 'signature' },
                        body: { CallSid: 'CA1', From: '+123' },
                    },
                    res
                )
                expect(createCallSessionWithLease).not.toHaveBeenCalled()
                expect(res.send.mock.calls[0][0]).not.toContain('<Dial')
                if (channel === 'phone') expect(res.send.mock.calls[0][0]).toContain('GPT-Live')
                else
                    expect(mockSendWhatsAppMessage).toHaveBeenCalledWith(
                        '+123',
                        expect.stringContaining('Live SIP webhook'),
                        expect.anything()
                    )
            }
        )
    })

    test.each([
        ['phone', handlePhoneCallStatus],
        ['WhatsApp', handleWhatsAppCallStatus],
    ])('gives a %s caller an explicit Live connection failure after a failed Dial', async (channel, handler) => {
        const res = {
            type: jest.fn().mockReturnThis(),
            status: jest.fn().mockReturnThis(),
            send: jest.fn().mockReturnThis(),
        }
        await handler(
            {
                method: 'POST',
                headers: { 'x-twilio-signature': 'signature' },
                body: { CallSid: 'CA1', From: '+123', DialCallStatus: 'no-answer' },
            },
            res
        )
        if (channel === 'phone') expect(res.send.mock.calls[0][0]).toContain('GPT-Live')
        else
            expect(mockSendWhatsAppMessage).toHaveBeenCalledWith(
                '+123',
                expect.stringContaining('GPT-Live'),
                expect.anything()
            )
    })

    test('routes an eligible caller through the existing default assistant and daily topic', async () => {
        const user = {
            premium: { status: 'premium' },
            gold: 30,
            defaultProjectId: 'project-1',
        }
        getWhatsAppCallConfig.mockReturnValue({
            enabled: true,
            openAiApiKey: 'key',
            openAiProjectId: 'openai-project',
            openAiWebhookSecret: 'webhook-secret',
            routingTokenSecret: 'route-secret',
            routeTokenTtlMs: 120000,
            callLeaseMs: 2100000,
            maxDurationSeconds: 1800,
            twilioIncomingCallUrl: 'https://example.test/incoming',
            twilioStatusCallbackUrl: 'https://example.test/status',
        })
        normalizePhoneNumber.mockReturnValue('+1234567890')
        findUserByPhone.mockResolvedValue('user-1')
        admin.firestore.mockReturnValue({
            doc: jest.fn(() => ({
                get: jest.fn(async () => ({ exists: true, id: 'user-1', data: () => user })),
            })),
        })
        getDefaultAssistantId.mockResolvedValue('assistant-1')
        getOrCreateWhatsAppDailyTopic.mockResolvedValue({ chatId: 'chat-1' })
        createRoutingToken.mockReturnValue('opaque-route')
        createCallSessionWithLease.mockResolvedValue({ success: true })
        const req = {
            method: 'POST',
            headers: { 'x-twilio-signature': 'signature' },
            body: { CallSid: 'call-1', From: 'whatsapp:+1234567890' },
        }
        const res = {
            type: jest.fn().mockReturnThis(),
            status: jest.fn().mockReturnThis(),
            send: jest.fn().mockReturnThis(),
        }

        await handleIncomingWhatsAppCall(req, res)

        expect(getDefaultAssistantId).toHaveBeenCalledWith(expect.objectContaining(user), 'project-1')
        expect(getOrCreateWhatsAppDailyTopic).toHaveBeenCalledWith(
            'user-1',
            'project-1',
            'assistant-1',
            expect.objectContaining(user)
        )
        expect(createCallSessionWithLease).toHaveBeenCalledWith(
            expect.objectContaining({
                sessionId: 'call-1',
                routingToken: 'opaque-route',
                userId: 'user-1',
                assistantId: 'assistant-1',
                chatId: 'chat-1',
            })
        )
        expect(res.send.mock.calls[0][0]).toContain('x-alldone-route=opaque-route')
    })

    test('routes an eligible phone caller through the shared SIP bridge', async () => {
        const user = {
            premium: { status: 'premium' },
            gold: 30,
            defaultProjectId: 'project-1',
        }
        getWhatsAppCallConfig.mockReturnValue({
            phoneCallsEnabled: true,
            openAiApiKey: 'key',
            openAiProjectId: 'openai-project',
            openAiWebhookSecret: 'webhook-secret',
            routingTokenSecret: 'route-secret',
            routeTokenTtlMs: 120000,
            callLeaseMs: 2100000,
            maxDurationSeconds: 1800,
            phoneIncomingCallUrl: 'https://example.test/phone',
            phoneStatusCallbackUrl: 'https://example.test/phone-status',
        })
        normalizePhoneNumber.mockReturnValue('+1234567890')
        findUserByPhone.mockResolvedValue('user-1')
        admin.firestore.mockReturnValue({
            doc: jest.fn(() => ({
                get: jest.fn(async () => ({ exists: true, id: 'user-1', data: () => user })),
            })),
        })
        getDefaultAssistantId.mockResolvedValue('assistant-1')
        getOrCreateWhatsAppDailyTopic.mockResolvedValue({ chatId: 'chat-1' })
        createRoutingToken.mockReturnValue('phone-route')
        createCallSessionWithLease.mockResolvedValue({ success: true })
        const req = {
            method: 'POST',
            headers: { 'x-twilio-signature': 'signature' },
            body: { CallSid: 'call-1', From: '+1234567890' },
        }
        const res = {
            type: jest.fn().mockReturnThis(),
            status: jest.fn().mockReturnThis(),
            send: jest.fn().mockReturnThis(),
        }

        await handleIncomingPhoneCall(req, res)

        expect(createCallSessionWithLease).toHaveBeenCalledWith(
            expect.objectContaining({
                sessionId: 'call-1',
                channel: 'phone_call',
                routingToken: 'phone-route',
                userId: 'user-1',
                // No StirVerstat at all: the caller ID is not proof of identity (NV-35).
                callerVerification: { verified: false, attestation: null },
            })
        )
        expect(res.send.mock.calls[0][0]).toContain('statusCallback="https://example.test/phone-status"')
        expect(res.send.mock.calls[0][0]).toContain('x-alldone-route=phone-route')
    })

    // NV-35: only full STIR/SHAKEN attestation marks the phone caller as verified.
    test.each([
        ['TN-Validation-Passed-A', true],
        ['TN-Validation-Passed-B', false],
        ['TN-Validation-Passed-C', false],
        ['No-TN-Validation', false],
        ['TN-Validation-Failed-A', false],
    ])('records StirVerstat %s on the phone call session as verified=%s', async (stirVerstat, verified) => {
        getWhatsAppCallConfig.mockReturnValue({
            phoneCallsEnabled: true,
            openAiApiKey: 'key',
            openAiProjectId: 'openai-project',
            openAiWebhookSecret: 'webhook-secret',
            routingTokenSecret: 'route-secret',
            routeTokenTtlMs: 120000,
            callLeaseMs: 2100000,
            maxDurationSeconds: 1800,
            phoneIncomingCallUrl: 'https://example.test/phone',
        })
        normalizePhoneNumber.mockReturnValue('+1234567890')
        findUserByPhone.mockResolvedValue('user-1')
        admin.firestore.mockReturnValue({
            doc: jest.fn(() => ({
                get: jest.fn(async () => ({
                    exists: true,
                    id: 'user-1',
                    data: () => ({ premium: { status: 'premium' }, gold: 30, defaultProjectId: 'project-1' }),
                })),
            })),
        })
        getDefaultAssistantId.mockResolvedValue('assistant-1')
        getOrCreateWhatsAppDailyTopic.mockResolvedValue({ chatId: 'chat-1' })
        createRoutingToken.mockReturnValue('phone-route')
        createCallSessionWithLease.mockResolvedValue({ success: true })
        const res = {
            type: jest.fn().mockReturnThis(),
            status: jest.fn().mockReturnThis(),
            send: jest.fn().mockReturnThis(),
        }

        await handleIncomingPhoneCall(
            {
                method: 'POST',
                headers: { 'x-twilio-signature': 'signature' },
                body: { CallSid: 'call-1', From: '+1234567890', StirVerstat: stirVerstat },
            },
            res
        )

        expect(createCallSessionWithLease).toHaveBeenCalledWith(
            expect.objectContaining({ callerVerification: { verified, attestation: stirVerstat } })
        )
    })

    describe('with the code of the Apple Watch app or the PIN from the phone contact', () => {
        const call = async body => {
            getWhatsAppCallConfig.mockReturnValue({
                phoneCallsEnabled: true,
                openAiApiKey: 'key',
                openAiProjectId: 'openai-project',
                openAiWebhookSecret: 'webhook-secret',
                routingTokenSecret: 'route-secret',
                phoneIncomingCallUrl: 'https://example.test/phone',
                openAiWebhookUrl: 'https://example.test/openai',
            })
            findUserByPhone.mockResolvedValue('user-1')
            const user = { premium: { status: 'premium' }, gold: 30, defaultProjectId: 'project-1' }
            admin.firestore.mockReturnValue({
                doc: () => ({ get: async () => ({ exists: true, id: 'user-1', data: () => user }) }),
            })
            getDefaultAssistantId.mockResolvedValue('assistant-1')
            getOrCreateWhatsAppDailyTopic.mockResolvedValue({ chatId: 'chat-1' })
            createRoutingToken.mockReturnValue('phone-route')
            createCallSessionWithLease.mockResolvedValue({ success: true })
            const res = {
                type: jest.fn().mockReturnThis(),
                status: jest.fn().mockReturnThis(),
                send: jest.fn().mockReturnThis(),
            }
            const headers = { 'x-twilio-signature': 'signature' }
            await handleIncomingPhoneCall(
                { method: 'POST', headers, body: { CallSid: 'call-1', From: '+1234567890', ...body } },
                res
            )
            return res.send.mock.calls[0][0]
        }
        const verification = () => createCallSessionWithLease.mock.calls[0][0].callerVerification

        test('waits for the tones when a code is expected, and only then', async () => {
            isPhoneCallCodeExpected.mockResolvedValueOnce(true)
            const xml = await call({})
            expect(xml).toContain('<Gather')
            expect(xml).toContain('numDigits="8"')
            expect(xml).toContain('timeout="8"')
            expect(xml).toContain('actionOnEmptyResult="true"')
            expect(xml).toContain('action="https://example.test/phone"')
            expect(createCallSessionWithLease).not.toHaveBeenCalled()
            expect(await call({})).toContain('<Dial')
        })

        test('wakes the OpenAI webhook while the phone still sends the tones', async () => {
            isPhoneCallPinSet.mockResolvedValueOnce(true)
            await call({})
            expect(wakeOpenAIWebhook).toHaveBeenCalledWith({ url: 'https://example.test/openai' })
            await call({ Digits: '01234567' })
            expect(wakeOpenAIWebhook).toHaveBeenCalledTimes(1)
        })

        test('a right code verifies the caller', async () => {
            redeemPhoneCallCode.mockResolvedValueOnce(true)
            expect(await call({ Digits: '01234567' })).toContain('<Dial')
            expect(redeemPhoneCallCode).toHaveBeenCalledWith('user-1', '01234567')
            expect(verification()).toEqual({ verified: true, attestation: 'one-time-code' })
            // It would count as a wrong PIN.
            expect(verifyPhoneCallPin).not.toHaveBeenCalled()
        })

        test('waits for the tones when the account has a PIN', async () => {
            isPhoneCallPinSet.mockResolvedValueOnce(true)
            const xml = await call({})
            expect(isPhoneCallPinSet).toHaveBeenCalledWith('user-1')
            expect(xml).toContain('<Gather')
            expect(xml).toContain('timeout="5"')
            expect(createCallSessionWithLease).not.toHaveBeenCalled()
        })

        test('a right PIN verifies the caller', async () => {
            verifyPhoneCallPin.mockResolvedValueOnce(true)
            expect(await call({ Digits: '01234567' })).toContain('<Dial')
            expect(verifyPhoneCallPin).toHaveBeenCalledWith('user-1', '01234567')
            expect(verification()).toEqual({ verified: true, attestation: 'phone-pin' })
        })

        test.each(['99999999', ''])('with the digits "%s" the caller stays unverified', async Digits => {
            isPhoneCallCodeExpected.mockResolvedValue(true)
            expect(await call({ Digits })).toContain('<Dial')
            isPhoneCallCodeExpected.mockResolvedValue(false)
            expect(verification()).toEqual({ verified: false, attestation: null })
        })

        test('an attested caller needs none', async () => {
            expect(await call({ StirVerstat: 'TN-Validation-Passed-A' })).toContain('<Dial')
            expect(isPhoneCallCodeExpected).not.toHaveBeenCalled()
        })
    })

    describe.each([
        ['phone', handlePhoneCallStatus, 'https://example.test/phone-status'],
        ['WhatsApp', handleWhatsAppCallStatus, 'https://example.test/whatsapp-status'],
    ])('when OpenAI does not answer a %s call', (channel, handler, statusUrl) => {
        const report = async body => {
            getWhatsAppCallConfig.mockReturnValue({
                openAiProjectId: 'openai-project',
                routingTokenSecret: 'route-secret',
                routeTokenTtlMs: 120000,
                phoneStatusCallbackUrl: 'https://example.test/phone-status',
                twilioStatusCallbackUrl: 'https://example.test/whatsapp-status',
            })
            createRoutingToken.mockReturnValue('second-route')
            const res = {
                type: jest.fn().mockReturnThis(),
                status: jest.fn().mockReturnThis(),
                send: jest.fn().mockReturnThis(),
            }
            await handler({ method: 'POST', headers: { 'x-twilio-signature': 'signature' }, body }, res)
            return res.send.mock.calls[0][0]
        }
        const failedDial = { CallSid: 'call-1', CallStatus: 'in-progress', DialCallStatus: 'failed' }

        test.each(['failed', 'no-answer'])('dials again with a new route after %s', async DialCallStatus => {
            renewCallRoute.mockResolvedValueOnce(true)
            const xml = await report({ ...failedDial, DialCallStatus })
            expect(createRoutingToken).toHaveBeenCalledWith('call-1:redial', 'route-secret')
            expect(renewCallRoute).toHaveBeenCalledWith(
                expect.objectContaining({ sessionId: 'call-1', routingToken: 'second-route' })
            )
            expect(xml).toContain('x-alldone-route=second-route')
            expect(xml).toContain(`action="${statusUrl}"`)
            expect(finalizeCallSession).not.toHaveBeenCalled()
        })

        test('ends the call when the session allows no further attempt', async () => {
            expect(await report(failedDial)).not.toContain('<Dial')
            expect(finalizeCallSession).toHaveBeenCalledWith('call-1', 'twilio_failed', 'failed')
        })

        test.each([
            ['our webhook refused the call', { DialCallStatus: 'busy' }],
            ['the caller hung up', { CallStatus: 'completed' }],
        ])('does not dial again when %s', async (_, body) => {
            await report({ ...failedDial, ...body })
            expect(renewCallRoute).not.toHaveBeenCalled()
            expect(finalizeCallSession).toHaveBeenCalled()
        })

        test('the late failure notice of the first leg does not end the second attempt', async () => {
            await report({ ParentCallSid: 'call-1', CallSid: 'leg-1', CallStatus: 'failed' })
            expect(finalizeCallSession).not.toHaveBeenCalled()
            // Hung up while it was ringing: no Dial action decides about that.
            await report({ ParentCallSid: 'call-1', CallSid: 'leg-1', CallStatus: 'canceled' })
            expect(finalizeCallSession).toHaveBeenCalledWith('call-1', 'twilio_canceled', 'failed')
        })
    })

    test('phone status callback uses the configured phone callback URL', async () => {
        getWhatsAppCallConfig.mockReturnValue({ phoneStatusCallbackUrl: 'https://example.test/phone-status' })
        const req = {
            method: 'POST',
            headers: { 'x-twilio-signature': 'signature' },
            body: { CallSid: 'call-1', CallStatus: 'completed' },
        }
        const res = {
            type: jest.fn().mockReturnThis(),
            status: jest.fn().mockReturnThis(),
            send: jest.fn().mockReturnThis(),
        }

        await handlePhoneCallStatus(req, res)

        expect(mockValidateWebhookSignature).toHaveBeenCalledWith(
            'signature',
            'https://example.test/phone-status',
            req.body
        )
        expect(finalizeCallSession).toHaveBeenCalledWith('call-1', 'twilio_completed', 'completed')
    })
})
