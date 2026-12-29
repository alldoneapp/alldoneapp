// Shared by the browser and the SIP controller, so every channel greets the same way.
const LIVE_GREETING_EVENT = 'alldone_live_greeting'

// An instruction, not commentary: GPT-Live may paraphrase commentary, and a call once
// opened with only "Hey!" (AT-3406). Instructions are the event for fixed wording.
function buildLiveGreeting(greeting) {
    return {
        type: 'session.instructions.append',
        event_id: LIVE_GREETING_EVENT,
        delegation_id: null,
        content: `Immediately say the following opening greeting exactly and in full, then listen: "${greeting}"`,
    }
}

module.exports = { LIVE_GREETING_EVENT, buildLiveGreeting }
