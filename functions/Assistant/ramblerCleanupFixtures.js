'use strict'

/**
 * Dictation cleanup fixtures (AT-3253): a raw Deepgram-style transcript, outputs a correct
 * medium-strength cleanup may produce (`accept`), and outputs that lost content (`reject`, with the
 * reason `ramblerOutputGuard.assessCleanupOutput` must report).
 *
 * `ramblerOutputGuard.test.js` runs every case. The table also works as an eval set for a future
 * live-model check, so a case documents what a good cleanup looks like, not only what the guard
 * catches. Some rules (keep a hedge such as "ungefähr", do not "correct" an unfamiliar name) live
 * only in the prompt; the guard cannot see them, so those cases only list accepted outputs.
 */

const CLEANUP_FIXTURES = [
    {
        name: 'de: fillers removed, an obvious misrecognition corrected, nothing dropped',
        language: 'de',
        transcript:
            'Ähm also ich muss morgen äh den Bericht für den Kunden Müller fertig machen und um drei Ohr haben wir dann das Meeting mit dem ganzen Team wegen der Planung.',
        accept: [
            'Ich muss morgen den Bericht für den Kunden Müller fertig machen, und um drei Uhr haben wir dann das Meeting mit dem ganzen Team wegen der Planung.',
        ],
        reject: [{ output: 'Bericht für Müller fertigstellen.', reason: 'content_dropped' }],
    },
    {
        name: 'de: an ambiguous unfamiliar term is left as transcribed',
        language: 'de',
        transcript: 'frag bitte Herrn Kowalczyk wegen dem Plexo Export ob der bis Freitag klappt',
        accept: ['Frag bitte Herrn Kowalczyk wegen dem Plexo Export, ob der bis Freitag klappt.'],
        reject: [],
    },
    {
        name: 'de: negations are kept',
        language: 'de',
        transcript:
            'Bitte die Rechnung noch nicht an den Kunden schicken, weil die Zahlen vom Oktober noch nicht geprüft sind.',
        accept: [
            'Bitte die Rechnung noch nicht an den Kunden schicken, weil die Zahlen vom Oktober noch nicht geprüft sind.',
            'Bitte schick die Rechnung noch nicht an den Kunden, da die Oktober-Zahlen noch nicht geprüft sind.',
        ],
        reject: [
            {
                output: 'Bitte die Rechnung an den Kunden schicken, weil die Zahlen vom Oktober geprüft sind.',
                reason: 'negation_lost',
            },
        ],
    },
    {
        name: 'de: numbers, dates and hedges are kept; reformatted numbers still count',
        language: 'de',
        transcript:
            'Wir brauchen 250 Lizenzen bis zum 15. Januar, das Budget liegt bei ungefähr 12.000 Euro, vielleicht auch etwas mehr.',
        accept: [
            'Wir brauchen 250 Lizenzen bis zum 15. Januar. Das Budget liegt bei ungefähr 12000 Euro, vielleicht auch etwas mehr.',
        ],
        reject: [
            {
                output: 'Wir brauchen 200 Lizenzen bis zum 15. Januar. Das Budget liegt bei ungefähr 12.000 Euro, vielleicht auch etwas mehr.',
                reason: 'numbers_lost',
            },
        ],
    },
    {
        name: 'de: a spoken self-correction is applied',
        language: 'de',
        transcript: 'Termin mit Anna am Dienstag um 3, nein, warte, um 4 Uhr',
        accept: ['Termin mit Anna am Dienstag um 4 Uhr'],
        reject: [],
    },
    {
        name: 'de: a time written differently is still the same number',
        language: 'de',
        transcript: 'Call mit Jens morgen um 15:00 Uhr',
        accept: ['Call mit Jens morgen um 15 Uhr'],
        reject: [],
    },
    {
        name: 'de: a dictated opening that looks like a chat reply is the speaker’s own',
        language: 'de',
        transcript: 'klar ich komme morgen zum Abendessen',
        accept: ['Klar, ich komme morgen zum Abendessen.'],
        reject: [],
    },
    {
        name: 'de: a long dictated task title is not shortened into a summary',
        language: 'de',
        transcript:
            'Ich muss mit dem Vermieter klären ob die Nebenkostenabrechnung für 2025 stimmt weil die Heizkosten fast doppelt so hoch sind wie letztes Jahr und ich nicht weiß ob der Zählerstand vom Januar richtig übernommen wurde und ob wir eine Nachzahlung leisten müssen',
        accept: [
            'Mit dem Vermieter klären, ob die Nebenkostenabrechnung für 2025 stimmt, weil die Heizkosten fast doppelt so hoch sind wie letztes Jahr und ich nicht weiß, ob der Zählerstand vom Januar richtig übernommen wurde und ob wir eine Nachzahlung leisten müssen',
        ],
        reject: [{ output: 'Nebenkostenabrechnung 2025 mit Vermieter klären', reason: 'content_dropped' }],
    },
    {
        name: 'en: a summary is rejected; a medium edit that merges a repeated point is accepted',
        language: 'en',
        transcript:
            'so um the Q4 report needs to go out by Friday and uh it needs to include the churn numbers, the churn numbers really need to be in there, and also the new pricing test results from Berlin and Munich',
        accept: [
            'The Q4 report needs to go out by Friday. It needs to include the churn numbers, as well as the new pricing test results from Berlin and Munich.',
        ],
        reject: [{ output: 'Send the Q4 report by Friday.', reason: 'content_dropped' }],
    },
    {
        name: 'en: negations and doubt are kept',
        language: 'en',
        transcript: "we should not launch on Friday unless the payment bug is fixed, I don't think it's ready yet",
        accept: ["We should not launch on Friday unless the payment bug is fixed. I don't think it's ready yet."],
        reject: [
            {
                output: "We should launch on Friday once the payment bug is fixed. I think it's ready.",
                reason: 'negation_lost',
            },
        ],
    },
    {
        name: 'en: a chat-style answer instead of the edited dictation is rejected',
        language: 'en',
        transcript: 'remind me to call the dentist tomorrow morning',
        accept: ['Remind me to call the dentist tomorrow morning.'],
        reject: [
            { output: "Sure! I'll remind you to call the dentist tomorrow morning.", reason: 'assistant_reply' },
            { output: '```\nRemind me to call the dentist tomorrow morning.\n```', reason: 'assistant_reply' },
        ],
    },
    {
        name: 'en: invented content is rejected',
        language: 'en',
        transcript: 'buy milk',
        accept: ['Buy milk'],
        reject: [
            {
                output: 'Buy milk. Also remember to buy bread, eggs and butter for the weekend breakfast with the family.',
                reason: 'content_added',
            },
        ],
    },
    {
        name: 'en: "no wait" is a correction, not a negation; spelled-out numbers count',
        language: 'en',
        transcript: 'send the 3 contracts to Mark, no wait, send them to Julia',
        accept: ['Send the three contracts to Julia.', 'Send the 3 contracts to Julia.'],
        reject: [],
    },
    {
        name: 'es: negation is kept',
        language: 'es',
        transcript: 'no hay que pagar la factura todavía porque falta el contrato firmado',
        accept: ['No hay que pagar la factura todavía, porque falta el contrato firmado.'],
        reject: [{ output: 'Hay que pagar la factura porque falta el contrato firmado.', reason: 'negation_lost' }],
    },
]

module.exports = { CLEANUP_FIXTURES }
