const admin = require('firebase-admin')
const twilio = require('twilio')
const { PLAN_STATUS_PREMIUM } = require('../Payment/premiumHelper')
const TwilioWhatsAppService = require('../Services/TwilioWhatsAppService')
const { getOrCreateWhatsAppDailyTopic } = require('./whatsAppDailyTopic')
const { findUserByPhone, getDefaultAssistantId, normalizePhoneNumber } = require('./whatsAppIncomingHandler')
const { ONE_TIME_CODE, PHONE_PIN, isFullyAttestedStirVerstat } = require('../shared/callerVerification')
const { CODE_LENGTH, isPhoneCallCodeExpected, redeemPhoneCallCode } = require('./phoneCallCode')
const { isPhoneCallPinSet, verifyPhoneCallPin } = require('./phoneCallPin')
const { createRoutingToken } = require('./whatsAppCallSecurity')
const { getSafeCallErrorDetails } = require('./whatsAppCallPrivacy')
const {
    createCallSessionWithLease,
    finalizeCallSession,
    renewCallRoute,
    updateCallSession,
} = require('./whatsAppCallSessions')
const { wakeOpenAIWebhook } = require('./callWebhookWarmup')
const { LIVE_SIP_SETUP, getLiveConfigurationError } = require('./assistantLiveConfig')
const { getWhatsAppCallConfig } = require('./whatsAppCallConfig')
const { LIVE_INITIALIZATION_SECONDS, calculateLiveVoiceGold } = require('./assistantLivePricing')

// Every call is a GPT-Live session, which charges a minimum on accept.
const MIN_CALL_GOLD = calculateLiveVoiceGold(LIVE_INITIALIZATION_SECONDS)

const TERMINAL_TWILIO_STATUSES = new Set(['completed', 'busy', 'failed', 'no-answer', 'canceled'])
const FAILED_DIAL_STATUSES = new Set(['failed', 'busy', 'no-answer'])

function getCallEligibilityReason({ config, user }) {
    if (!config.enabled) return 'disabled'
    if (!user) return 'unlinked'
    if (user?.premium?.status !== PLAN_STATUS_PREMIUM) return 'premium_required'
    if ((Number(user.gold) || 0) <= MIN_CALL_GOLD) return 'gold_required'
    if (!user.defaultProjectId) return 'missing_project'
    return null
}

function getRejectionMessage(reason) {
    const messages = {
        disabled: 'WhatsApp assistant calls are not available right now. You can still message the assistant here.',
        unlinked:
            'This number is not linked to an Alldone account. Add your WhatsApp number in Alldone settings first.',
        premium_required: 'WhatsApp assistant calls are available to premium Alldone users.',
        gold_required: `You need more than ${MIN_CALL_GOLD} Gold before starting a WhatsApp assistant call.`,
        missing_project: 'Set a default project in Alldone before calling the assistant.',
        missing_assistant: 'No default assistant is available for your WhatsApp call.',
        active_call: 'You already have an active assistant call. End it before starting another one.',
        configuration:
            'GPT-Live calls are unavailable. Please ask Alldone support to check the OpenAI key, project and Live SIP webhook setup.',
    }
    return messages[reason] || 'The assistant could not accept this WhatsApp call. Please try again later.'
}

function getPhoneRejectionMessage(reason) {
    const messages = {
        disabled: 'Assistant phone calls are not available right now.',
        unlinked: 'This phone number is not linked to an Alldone account. Please add it in Alldone settings first.',
        premium_required: 'Assistant phone calls are available to premium Alldone users.',
        gold_required: `You need more than ${MIN_CALL_GOLD} Gold before starting an assistant call.`,
        missing_project: 'Please set a default project in Alldone before calling the assistant.',
        missing_assistant: 'No default assistant is available for your call.',
        active_call: 'You already have an active assistant call. Please end it before starting another one.',
        configuration:
            'GPT-Live calls are unavailable. Please ask Alldone support to check the OpenAI key, project and Live SIP webhook setup.',
    }
    return messages[reason] || 'The assistant could not accept this call. Please try again later.'
}

async function rejectCall(res, fromNumber, reason) {
    const service = new TwilioWhatsAppService()
    await service
        .sendWhatsAppMessage(fromNumber, getRejectionMessage(reason), { suppressSensitiveLogging: true })
        .catch(error => {
            console.warn('WhatsApp Call: Failed sending rejection message', {
                reason,
                error: getSafeCallErrorDetails(error),
            })
        })
    const response = new twilio.twiml.VoiceResponse()
    response.reject({ reason: 'busy' })
    res.type('text/xml').status(200).send(response.toString())
}

function rejectVoiceCall(res, reason) {
    const response = new twilio.twiml.VoiceResponse()
    response.say({ voice: 'alice' }, getPhoneRejectionMessage(reason))
    response.hangup()
    res.type('text/xml').status(200).send(response.toString())
}

function validateTwilioRequest(req, webhookUrl) {
    const signature = req.headers['x-twilio-signature']
    if (!signature) return false
    return new TwilioWhatsAppService().validateWebhookSignature(signature, webhookUrl, req.body)
}

function buildSipTwiML({ openAiProjectId, routingToken, statusCallbackUrl }) {
    // transport=tls encrypts only the signaling. secure=true makes Twilio send the audio as SRTP,
    // without which GPT-Live refuses the call with `srtp_required` (AT-3405).
    const sipUri =
        `sip:${encodeURIComponent(openAiProjectId)}@sip.api.openai.com;transport=tls;secure=true` +
        `?x-alldone-route=${encodeURIComponent(routingToken)}`
    const response = new twilio.twiml.VoiceResponse()
    const dial = response.dial({
        answerOnBridge: true,
        timeout: 25,
        action: statusCallbackUrl,
        method: 'POST',
    })
    dial.sip(
        {
            statusCallback: statusCallbackUrl,
            statusCallbackMethod: 'POST',
            statusCallbackEvent: 'initiated ringing answered completed',
        },
        sipUri
    )
    return response.toString()
}

// The phone dials the code as tones once this answers. Twilio then sends the same request again with `Digits`,
// empty when none came.
function buildCodeTwiML(incomingCallUrl, timeout) {
    const response = new twilio.twiml.VoiceResponse()
    response.gather({
        input: 'dtmf',
        numDigits: CODE_LENGTH,
        timeout,
        actionOnEmptyResult: true,
        action: incomingCallUrl,
        method: 'POST',
    })
    return response.toString()
}

async function handleIncomingWhatsAppCall(req, res) {
    if (req.method !== 'POST') return res.status(405).send('Method Not Allowed')

    const config = getWhatsAppCallConfig()
    if (!validateTwilioRequest(req, config.twilioIncomingCallUrl)) {
        console.warn('WhatsApp Call: Invalid Twilio signature')
        return res.status(403).send('Forbidden')
    }

    const fromNumber = req.body?.From
    const twilioCallSid = String(req.body?.CallSid || '').trim()
    if (!twilioCallSid || !fromNumber) return res.status(400).send('Missing call data')

    const [userId] = await Promise.all([
        findUserByPhone(normalizePhoneNumber(fromNumber)),
        wakeOpenAIWebhook({ url: config.openAiWebhookUrl }),
    ])
    const userDoc = userId ? await admin.firestore().doc(`users/${userId}`).get() : null
    const user = userDoc?.exists ? { ...userDoc.data(), uid: userDoc.id } : null
    const eligibilityReason = getCallEligibilityReason({ config, user })
    if (eligibilityReason) return rejectCall(res, fromNumber, eligibilityReason)

    const configurationError = getLiveConfigurationError(config, { sip: true })
    if (configurationError) {
        console.error('Live SIP Call: Configuration unavailable', {
            code: 'gpt_live_configuration',
            action: configurationError,
        })
        return rejectCall(res, fromNumber, 'configuration')
    }

    const projectId = user.defaultProjectId
    const assistantId = await getDefaultAssistantId(user, projectId)
    if (!assistantId) return rejectCall(res, fromNumber, 'missing_assistant')

    const { chatId } = await getOrCreateWhatsAppDailyTopic(userId, projectId, assistantId, user)
    const routingToken = createRoutingToken(twilioCallSid, config.routingTokenSecret)
    const now = Date.now()
    const leaseResult = await createCallSessionWithLease({
        sessionId: twilioCallSid,
        routingToken,
        routingSecret: config.routingTokenSecret,
        routeExpiresAt: now + config.routeTokenTtlMs,
        leaseExpiresAt: now + config.callLeaseMs,
        sessionExpiresAt: now + config.maxDurationSeconds * 1000,
        userId,
        projectId,
        assistantId,
        chatId,
        twilioCallSid,
        language: user.language,
        channel: 'whatsapp_call',
    })
    if (!leaseResult.success) return rejectCall(res, fromNumber, leaseResult.reason || 'active_call')

    console.log('WhatsApp Call: Routed eligible call', {
        sessionId: twilioCallSid,
        userId,
        projectId,
        assistantId,
    })
    return res
        .type('text/xml')
        .status(200)
        .send(
            buildSipTwiML({
                openAiProjectId: config.openAiProjectId,
                routingToken,
                statusCallbackUrl: config.twilioStatusCallbackUrl,
            })
        )
}

async function handleIncomingPhoneCall(req, res) {
    if (req.method !== 'POST') return res.status(405).send('Method Not Allowed')

    const config = getWhatsAppCallConfig()
    if (!validateTwilioRequest(req, config.phoneIncomingCallUrl)) {
        console.warn('Phone Call: Invalid Twilio signature')
        return res.status(403).send('Forbidden')
    }

    const fromNumber = req.body?.From
    const twilioCallSid = String(req.body?.CallSid || '').trim()
    if (!twilioCallSid || !fromNumber) return res.status(400).send('Missing call data')

    // Caller ID alone does not prove who is calling; only full STIR/SHAKEN attestation does. An
    // unattested call still reaches the assistant, but as an unverified caller (NV-35). A call that the Apple
    // Watch app started proves it with the code it dials (phoneCallCode.js), any other call with the PIN
    // that is part of the number the app shows (phoneCallPin.js).
    const callerAttestation = String(req.body?.StirVerstat || '').trim() || null
    const callerVerification = {
        verified: isFullyAttestedStirVerstat(callerAttestation),
        attestation: callerAttestation,
    }
    const [userId] = await Promise.all([
        findUserByPhone(normalizePhoneNumber(fromNumber)),
        // Not again for the request that brings the tones.
        req.body?.Digits === undefined ? wakeOpenAIWebhook({ url: config.openAiWebhookUrl }) : null,
    ])
    const userDoc = userId ? await admin.firestore().doc(`users/${userId}`).get() : null
    const user = userDoc?.exists ? { ...userDoc.data(), uid: userDoc.id } : null
    const eligibilityReason = getCallEligibilityReason({
        config: { ...config, enabled: config.phoneCallsEnabled },
        user,
    })
    if (eligibilityReason) return rejectVoiceCall(res, eligibilityReason)

    const configurationError = getLiveConfigurationError(config, { sip: true })
    if (configurationError) {
        console.error('Live SIP Call: Configuration unavailable', {
            code: 'gpt_live_configuration',
            action: configurationError,
        })
        return rejectVoiceCall(res, 'configuration')
    }

    if (!callerVerification.verified) {
        const digits = req.body?.Digits
        if (digits === undefined) {
            const [codeExpected, pinSet] = await Promise.all([
                isPhoneCallCodeExpected(userId),
                isPhoneCallPinSet(userId),
            ])
            // With only a PIN, a call made without it should not wait longer than the tones need.
            if (codeExpected || pinSet) {
                const twiml = buildCodeTwiML(config.phoneIncomingCallUrl, codeExpected ? 8 : 5)
                return res.type('text/xml').status(200).send(twiml)
            }
        }
        if (digits) {
            // The code first: a right one must not count as a wrong PIN.
            if (await redeemPhoneCallCode(userId, digits)) callerVerification.attestation = ONE_TIME_CODE
            else if (await verifyPhoneCallPin(userId, digits)) callerVerification.attestation = PHONE_PIN
            callerVerification.verified = [ONE_TIME_CODE, PHONE_PIN].includes(callerVerification.attestation)
        }
    }

    const projectId = user.defaultProjectId
    const assistantId = await getDefaultAssistantId(user, projectId)
    if (!assistantId) return rejectVoiceCall(res, 'missing_assistant')

    const { chatId } = await getOrCreateWhatsAppDailyTopic(userId, projectId, assistantId, user)
    const routingToken = createRoutingToken(twilioCallSid, config.routingTokenSecret)
    const now = Date.now()
    const leaseResult = await createCallSessionWithLease({
        sessionId: twilioCallSid,
        routingToken,
        routingSecret: config.routingTokenSecret,
        routeExpiresAt: now + config.routeTokenTtlMs,
        leaseExpiresAt: now + config.callLeaseMs,
        sessionExpiresAt: now + config.maxDurationSeconds * 1000,
        userId,
        projectId,
        assistantId,
        chatId,
        twilioCallSid,
        language: user.language,
        channel: 'phone_call',
        callerVerification,
    })
    if (!leaseResult.success) return rejectVoiceCall(res, leaseResult.reason || 'active_call')

    console.log('Phone Call: Routed eligible call', {
        sessionId: twilioCallSid,
        callerVerified: callerVerification.verified,
        callerAttestation: callerVerification.attestation,
        userId,
        projectId,
        assistantId,
    })
    return res
        .type('text/xml')
        .status(200)
        .send(
            buildSipTwiML({
                openAiProjectId: config.openAiProjectId,
                routingToken,
                statusCallbackUrl: config.phoneStatusCallbackUrl,
            })
        )
}

async function handleWhatsAppCallStatus(req, res) {
    if (req.method !== 'POST') return res.status(405).send('Method Not Allowed')

    const config = getWhatsAppCallConfig()
    if (!validateTwilioRequest(req, config.twilioStatusCallbackUrl)) {
        console.warn('WhatsApp Call Status: Invalid Twilio signature')
        return res.status(403).send('Forbidden')
    }

    return handleTwilioCallStatus(req, res, 'whatsapp_call', config)
}

async function handlePhoneCallStatus(req, res) {
    if (req.method !== 'POST') return res.status(405).send('Method Not Allowed')

    const config = getWhatsAppCallConfig()
    if (!validateTwilioRequest(req, config.phoneStatusCallbackUrl)) {
        console.warn('Phone Call Status: Invalid Twilio signature')
        return res.status(403).send('Forbidden')
    }

    return handleTwilioCallStatus(req, res, 'phone_call', config)
}

/**
 * Dials OpenAI a second time when it never got an answer from our webhook, which mostly means that the webhook was
 * still starting. A call that the webhook did pick up failed for another reason, and `busy` is its own refusal.
 */
async function buildRedialTwiML(req, sessionId, channel, config) {
    const callerIsGone = TERMINAL_TWILIO_STATUSES.has(req.body?.CallStatus)
    if (callerIsGone || !['failed', 'no-answer'].includes(req.body?.DialCallStatus)) return null

    const routingToken = createRoutingToken(`${sessionId}:redial`, config.routingTokenSecret)
    const renewed = await renewCallRoute({
        sessionId,
        routingToken,
        routingSecret: config.routingTokenSecret,
        routeExpiresAt: Date.now() + config.routeTokenTtlMs,
    })
    if (!renewed) return null

    console.warn('Live SIP Call: Dialing again', { sessionId, status: req.body.DialCallStatus })
    return buildSipTwiML({
        openAiProjectId: config.openAiProjectId,
        routingToken,
        statusCallbackUrl: channel === 'phone_call' ? config.phoneStatusCallbackUrl : config.twilioStatusCallbackUrl,
    })
}

async function handleTwilioCallStatus(req, res, channel, config) {
    const sessionId = String(req.body?.ParentCallSid || req.body?.CallSid || '').trim()
    const callStatus = String(req.body?.DialCallStatus || req.body?.CallStatus || '').trim()
    const sendAcknowledgement = () => {
        const response = new twilio.twiml.VoiceResponse()
        return res.type('text/xml').status(200).send(response.toString())
    }
    if (!sessionId) return sendAcknowledgement()

    // The Dial action reports the same failure and decides whether to dial again. This notification of the leg can
    // arrive many seconds later and would then end the second attempt. If the caller hangs up meanwhile, the
    // status of the call itself ends the session.
    const isLegNotification = !!req.body?.ParentCallSid && !req.body?.DialCallStatus
    if (isLegNotification && FAILED_DIAL_STATUSES.has(callStatus)) return sendAcknowledgement()

    const redialTwiML = await buildRedialTwiML(req, sessionId, channel, config)
    if (redialTwiML) return res.type('text/xml').status(200).send(redialTwiML)

    if (TERMINAL_TWILIO_STATUSES.has(callStatus)) {
        await finalizeCallSession(
            sessionId,
            `twilio_${callStatus}`,
            callStatus === 'completed' ? 'completed' : 'failed'
        )
    } else {
        await updateCallSession(sessionId, { twilioStatus: callStatus })
    }
    // Only the Dial action response is executed on the caller's line. Leg status
    // notifications must not send repeated messages or try to speak to the caller.
    if (FAILED_DIAL_STATUSES.has(req.body?.DialCallStatus)) {
        console.error('Live SIP Call: Dial failed', { sessionId, status: callStatus, action: LIVE_SIP_SETUP })
        if (channel === 'phone_call') return rejectVoiceCall(res, 'configuration')
        if (req.body?.From) return rejectCall(res, req.body.From, 'configuration')
    }
    return sendAcknowledgement()
}

module.exports = {
    buildSipTwiML,
    getCallEligibilityReason,
    getPhoneRejectionMessage,
    getRejectionMessage,
    handleIncomingPhoneCall,
    handleIncomingWhatsAppCall,
    handlePhoneCallStatus,
    handleWhatsAppCallStatus,
    validateTwilioRequest,
}
