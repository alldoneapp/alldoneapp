'use strict'

// A phone call over the public network is matched to an account by its caller ID, and caller ID
// can be forged (security audit NV-35). Twilio passes the STIR/SHAKEN verdict of the originating
// carrier as `StirVerstat`; only full attestation (`TN-Validation-Passed-A`: the carrier knows the
// customer AND that they may use this number) is treated as proof that the account holder is
// calling. Every other value, including no value at all (international calls, carriers without
// STIR/SHAKEN), runs the call as an unverified caller: a voice conversation that can search the
// public web and nothing else. It never sees the account's chats, tasks, notes, mail or memory and
// can neither write nor send anything.

const VERIFIED_STIR_VERSTAT = 'TN-Validation-Passed-A'

// `callerAttestation` of a call on which the caller proved to be the account holder with something only
// that person has: the code the watch app dials (phoneCallCode.js) or the PIN in the number the
// app shows (phoneCallPin.js). Such a call may do everything a WhatsApp call may.
const ONE_TIME_CODE = 'one-time-code'
const PHONE_PIN = 'phone-pin'

// Tools an unverified caller may still use: they read only public information and change nothing.
// Every tool must also be enabled on the assistant itself.
const UNVERIFIED_CALLER_TOOLS = Object.freeze(['web_search'])

function isFullyAttestedStirVerstat(stirVerstat) {
    return String(stirVerstat || '').trim() === VERIFIED_STIR_VERSTAT
}

function isUnverifiedCallerRuntime(toolRuntimeContext) {
    return toolRuntimeContext?.callerIdentityUnverified === true
}

function restrictToolsForUnverifiedCaller(toolNames) {
    if (!Array.isArray(toolNames)) return []
    return toolNames.filter(name => UNVERIFIED_CALLER_TOOLS.includes(name))
}

// A session that does not say its caller was verified is unverified: failing closed covers phone
// sessions created before the attestation was recorded.
function isUnverifiedPhoneCallSession(session) {
    return session?.channel === 'phone_call' && session?.callerVerified !== true
}

function isPhoneCallProvenByCode(session) {
    return (
        session?.channel === 'phone_call' &&
        session?.callerVerified === true &&
        [ONE_TIME_CODE, PHONE_PIN].includes(session?.callerAttestation)
    )
}

module.exports = {
    ONE_TIME_CODE,
    PHONE_PIN,
    VERIFIED_STIR_VERSTAT,
    UNVERIFIED_CALLER_TOOLS,
    isFullyAttestedStirVerstat,
    isUnverifiedCallerRuntime,
    restrictToolsForUnverifiedCaller,
    isUnverifiedPhoneCallSession,
    isPhoneCallProvenByCode,
}
