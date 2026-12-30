'use strict'

// security audit 2026-11 (NV-06): an inbound Anna email is routed to an Alldone account by its SMTP
// envelope sender, and an envelope sender is only what the sending server claims. The Cloudflare
// worker (cloudflare/email-worker/src/senderAuthentication.mjs) verifies the message's DKIM
// signatures itself and forwards the results as `senderAuthentication`; this module decides whether
// they prove the sender:
//
//   - a DKIM signature that VERIFIED, whose d= domain is aligned with the envelope sender's domain
//     (equal, or one is a subdomain of the other - DMARC's relaxed alignment without a public-suffix
//     list; a d= of a bare public suffix cannot publish a key anybody controls), or
//   - an SPF pass for exactly the envelope sender's domain, which the worker forwards only when the
//     deployment trusts Cloudflare's own Authentication-Results stamp (TRUST_CLOUDFLARE_AUTH_RESULTS).
//
// A valid signature from some OTHER domain proves nothing about the sender: anybody can sign mail
// with their own domain's key and put a victim's address in MAIL FROM.
//
// Both proofs name a DOMAIN, not a person: at a freemail provider everybody gets a valid signature of
// that domain. Somebody could therefore take a mail that Gmail signed for their own address and
// deliver it with another Gmail user's address in MAIL FROM. So the From header, which the signature
// covers and the provider writes, must also name exactly the envelope sender.
//
// Only an rsa-sha256 signature counts as proof (AT-3205). The worker still verifies ed25519-sha256
// (RFC 8463), but after the NSA advisory of 2026-12-01 a 256-bit elliptic curve may be weaker than
// assumed, and a forged Ed25519 signature for a domain would let anybody act as its users. Domains
// that sign with Ed25519 sign with RSA as well in practice, because many receivers do not check
// Ed25519. A pass without a named algorithm does not count either: every worker that sends a verdict
// names it.
//
// Rollout: a worker deployed before this change sends no `senderAuthentication` at all. Until
// LEGACY_WORKER_GRACE_UNTIL_MS such a payload keeps the old behaviour (with a warning), so merging
// the functions before `wrangler deploy` cannot lock every user out of Anna email. After that date
// a missing verdict is treated as unauthenticated. The worker hop itself is authenticated with the
// bearer token, so only our worker can claim a verdict.
const SENDER_AUTHENTICATION_VERSION = 1
const LEGACY_WORKER_GRACE_UNTIL_MS = Date.UTC(2026, 10, 23)
const PROOF_DKIM_ALGORITHMS = new Set(['rsa-sha256'])

function domainOf(email) {
    const value = String(email || '')
        .trim()
        .toLowerCase()
    const at = value.lastIndexOf('@')
    return at === -1 ? '' : value.slice(at + 1).replace(/\.$/, '')
}

function normalizeDomain(domain) {
    return String(domain || '')
        .trim()
        .toLowerCase()
        .replace(/\.$/, '')
}

function isAlignedDomain(signingDomain, senderDomain) {
    const signer = normalizeDomain(signingDomain)
    const sender = normalizeDomain(senderDomain)
    if (!signer || !sender || !signer.includes('.')) return false
    return signer === sender || sender.endsWith(`.${signer}`) || signer.endsWith(`.${sender}`)
}

function normalizeAlgorithm(algorithm) {
    return String(algorithm || '')
        .trim()
        .toLowerCase()
}

// The RSA modulus size the worker measured (AT-3205); absent from a worker deployed before it did.
function keyBitsOf(signature) {
    const bits = Number(signature && signature.keyBits)
    return Number.isFinite(bits) && bits > 0 ? bits : null
}

// Drops quoted strings and (nested) comments, whose text is free: `"<victim@x>" <attacker@x>` is mail
// from the attacker. Returns null when either is left open.
function stripQuotedText(value) {
    let out = ''
    let quoted = false
    let commentDepth = 0
    for (let index = 0; index < value.length; index += 1) {
        const char = value[index]
        if (char === '\\' && (quoted || commentDepth)) index += 1
        else if (quoted) quoted = char !== '"'
        else if (char === '(') commentDepth += 1
        else if (char === ')') {
            if (!commentDepth) return null
            commentDepth -= 1
            out += ' '
        } else if (commentDepth) continue
        else if (char === '"') {
            quoted = true
            out += ' '
        } else out += char
    }
    return quoted || commentDepth ? null : out
}

// The one address the From header names, or '' when it names none, several, or cannot be read. Several
// From headers arrive joined by a comma, so they count as several addresses.
function readFromHeaderAddress(headers) {
    const values = Object.entries(headers || {})
        .filter(([name]) => name.toLowerCase() === 'from')
        .map(([, value]) => String(value || ''))
    const text = stripQuotedText(values.join(', '))
    if (!text) return ''
    const addresses = new Set((text.match(/[^\s<>,;:]+@[^\s<>,;:]+/g) || []).map(address => address.toLowerCase()))
    return addresses.size === 1 ? [...addresses][0] : ''
}

function evaluateSenderAuthentication(payload = {}, options = {}) {
    const domainProof = evaluateSenderDomain(payload, options)
    if (!domainProof.authenticated || domainProof.legacy) return domainProof

    const fromAddress = readFromHeaderAddress(payload.headers)
    if (!fromAddress) return { authenticated: false, reason: 'from_header_unreadable' }
    if (
        fromAddress !==
        String(payload.fromEmail || '')
            .trim()
            .toLowerCase()
    ) {
        return { authenticated: false, reason: 'from_header_mismatch' }
    }
    return domainProof
}

// The verified signatures that prove the sender's domain.
function getProofSignatures(payload = {}) {
    const senderDomain = domainOf(payload.fromEmail)
    const signatures = payload.senderAuthentication?.dkim
    return (Array.isArray(signatures) ? signatures.filter(Boolean) : []).filter(
        signature =>
            signature.result === 'pass' &&
            isAlignedDomain(signature.domain, senderDomain) &&
            PROOF_DKIM_ALGORITHMS.has(normalizeAlgorithm(signature.algorithm))
    )
}

function evaluateSenderDomain(payload, { now = Date.now() } = {}) {
    const senderDomain = domainOf(payload.fromEmail)
    const verdict = payload.senderAuthentication
    if (!senderDomain) return { authenticated: false, reason: 'no_sender_domain' }

    if (!verdict || typeof verdict !== 'object') {
        if (now < LEGACY_WORKER_GRACE_UNTIL_MS) {
            return { authenticated: true, reason: 'legacy_worker_grace', legacy: true }
        }
        return { authenticated: false, reason: 'missing_verdict' }
    }
    if (Number(verdict.version) !== SENDER_AUTHENTICATION_VERSION) {
        return { authenticated: false, reason: 'unsupported_verdict_version' }
    }

    const signatures = Array.isArray(verdict.dkim) ? verdict.dkim.filter(Boolean) : []
    const alignedPasses = signatures.filter(
        signature => signature.result === 'pass' && isAlignedDomain(signature.domain, senderDomain)
    )
    // The strongest key wins, so the logged key size says whether the sender would still pass if
    // the RSA minimum were raised.
    const proof = getProofSignatures(payload).sort((a, b) => (keyBitsOf(b) || 0) - (keyBitsOf(a) || 0))[0]
    if (proof) {
        return {
            authenticated: true,
            reason: 'dkim_aligned_pass',
            method: 'dkim',
            domain: normalizeDomain(proof.domain),
            algorithm: normalizeAlgorithm(proof.algorithm),
            keyBits: keyBitsOf(proof),
        }
    }

    const spf = verdict.spf
    if (spf && spf.result === 'pass' && normalizeDomain(spf.domain) === senderDomain) {
        return { authenticated: true, reason: 'spf_pass', method: 'spf', domain: senderDomain }
    }

    return {
        authenticated: false,
        reason: alignedPasses.length
            ? 'dkim_algorithm_not_accepted'
            : signatures.some(signature => signature.result === 'pass')
              ? 'dkim_pass_not_aligned'
              : signatures.length
                ? 'dkim_not_passed'
                : 'no_dkim_signature',
        dkim: signatures.slice(0, 5).map(signature => ({
            domain: normalizeDomain(signature.domain),
            algorithm: normalizeAlgorithm(signature.algorithm),
            result: String(signature.result || ''),
            keyBits: keyBitsOf(signature),
        })),
    }
}

module.exports = {
    SENDER_AUTHENTICATION_VERSION,
    LEGACY_WORKER_GRACE_UNTIL_MS,
    PROOF_DKIM_ALGORITHMS,
    isAlignedDomain,
    readFromHeaderAddress,
    getProofSignatures,
    evaluateSenderAuthentication,
}
