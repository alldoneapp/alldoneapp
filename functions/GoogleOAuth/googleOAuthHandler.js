const { google } = require('googleapis')
const { debugLog } = require('../Utils/debugLog')
const admin = require('firebase-admin')
const { getEnvFunctions } = require('../envFunctionsHelper.js')
const {
    CONNECTION_SERVICE_CALENDAR,
    CONNECTION_SERVICE_EMAIL,
    EMAIL_PROVIDER_GOOGLE,
    buildCalendarConnectionUpdate,
    buildConnectionId,
    buildEmailConnectionUpdate,
    findConnectionsForProject,
    getConnection,
    getConnectionsMapField,
    hasExistingDefaultConnection: hasExistingResolvedDefaultConnection,
    listCalendarConnections,
    listEmailConnections,
    materializeConnectionsMap,
    resolveCalendarConnection,
    resolveEmailConnection,
} = require('../Integrations/providerConnections')
const { isExpiredAccessTokenError, runWithGoogleAuthRetry } = require('./googleAuthRetry')
const { FieldValue, Timestamp } = require('firebase-admin/firestore')

// Google OAuth uses service ids 'gmail'/'calendar'; the connection model uses
// 'email'/'calendar'.
function googleServiceToConnectionService(service) {
    return service === 'calendar' ? CONNECTION_SERVICE_CALENDAR : CONNECTION_SERVICE_EMAIL
}

// Account-level connection ids look like email_google_3f2a9c1b / calendar_microsoft_....
function isConnectionId(value) {
    return typeof value === 'string' && /^(email|calendar)_(google|microsoft)_[0-9a-f]{8}$/.test(value)
}

async function loadUserDataForConnections(userId) {
    const userDoc = await admin.firestore().collection('users').doc(userId).get()
    return userDoc.exists ? userDoc.data() || {} : {}
}

// Helper function to get the correct base URL based on environment
function getBaseUrl() {
    if (process.env.FUNCTIONS_EMULATOR) {
        return 'http://localhost:5000'
    }

    let projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT
    if (!projectId) {
        try {
            const cfg = process.env.FIREBASE_CONFIG ? JSON.parse(process.env.FIREBASE_CONFIG) : null
            if (cfg && cfg.projectId) projectId = cfg.projectId
        } catch (_) {}
    }
    if (!projectId) {
        try {
            projectId = (admin.app() && admin.app().options && admin.app().options.projectId) || undefined
        } catch (_) {}
    }

    if (projectId === 'alldonealeph') {
        return 'https://my.alldone.app'
    }
    if (projectId === 'alldonestaging') {
        return 'https://mystaging.alldone.app'
    }

    return 'https://my.alldone.app'
}

// Get OAuth2 client with credentials
function getOAuth2Client() {
    const envFunctions = getEnvFunctions()
    const clientId = envFunctions.GOOGLE_OAUTH_CLIENT_ID
    const clientSecret = envFunctions.GOOGLE_OAUTH_CLIENT_SECRET
    const baseUrl = getBaseUrl()

    // Debug logging (built on every Gmail/Calendar poll; the error below still fires when unset)
    debugLog('googleOAuth', '🔐 OAuth Configuration:', {
        clientId: clientId ? `${clientId.substring(0, 20)}...` : 'MISSING',
        clientSecret: clientSecret ? 'SET' : 'MISSING',
        baseUrl,
    })

    if (!clientId || !clientSecret) {
        console.error('❌ Missing OAuth credentials!', {
            clientId: !!clientId,
            clientSecret: !!clientSecret,
            envFunctions: Object.keys(envFunctions),
        })
        throw new Error('OAuth credentials not configured')
    }

    // Redirect URI points to our callback function
    const redirectUri = `${baseUrl}/googleOAuthCallback`

    return new google.auth.OAuth2(clientId, clientSecret, redirectUri)
}

// Scopes required for Calendar
const CALENDAR_SCOPES = [
    'https://www.googleapis.com/auth/calendar.events',
    'https://www.googleapis.com/auth/userinfo.email',
]

// Scopes required for Gmail
const BROWSER_MISMATCH_MESSAGE =
    'This connection was started in a different browser. Start it again from Alldone in this browser.'

const GMAIL_SCOPES = [
    'https://www.googleapis.com/auth/gmail.modify',
    'https://www.googleapis.com/auth/gmail.labels',
    'https://www.googleapis.com/auth/userinfo.email',
]

/**
 * Initiate OAuth flow
 * Returns the authorization URL to redirect the user to
 * @param {string} userId - The user ID
 * @param {string} projectId - The project ID
 * @param {string} service - 'calendar' or 'gmail' (optional, defaults to both for backward compatibility if needed, but we should enforce it)
 */
async function initiateOAuth(userId, projectId, service, returnUrl, connectionId = null, browserNonceHash = null) {
    // NV-23: the browser that starts the flow must be the one that completes it (oauthBrowserBinding.js).
    const { normalizeBrowserNonceHash, normalizeOAuthReturnUrl } = require('../Utils/oauthBrowserBinding')
    const boundNonceHash = normalizeBrowserNonceHash(browserNonceHash)
    if (!boundNonceHash) throw new Error('Refresh Alldone and start the connection again.')
    if (returnUrl && !normalizeOAuthReturnUrl(returnUrl)) throw new Error('returnUrl must point to Alldone')

    const oauth2Client = getOAuth2Client()

    // Determine scopes based on service
    let scopes = []
    if (service === 'calendar') {
        scopes = CALENDAR_SCOPES
    } else if (service === 'gmail') {
        scopes = GMAIL_SCOPES
    } else {
        // Fallback or error? Let's default to combined for safety if not specified,
        // but the goal is separation.
        // For now, if no service specified, we might want to throw error or default to calendar?
        // Let's assume service is required for the new flow.
        if (!service) {
            console.warn('[oauth] No service specified, defaulting to Calendar scopes')
            scopes = CALENDAR_SCOPES
        } else {
            throw new Error(`Invalid service specified: ${service}`)
        }
    }

    // A reconnect targets an existing account-level connection; keep its default project.
    // A fresh connect requires a projectId, which becomes the connection's default project.
    if (isConnectionId(connectionId)) {
        const userData = await loadUserDataForConnections(userId)
        const connection = getConnection(userData, googleServiceToConnectionService(service), connectionId)
        if (connection && !projectId) {
            projectId = connection.defaultProjectId
        }
    }
    if (!projectId) {
        throw new Error('A default project is required to connect a Google account')
    }

    // Store state in Firestore to verify callback
    // We include the service in the state so we know what we are connecting
    const state = `${userId}:${projectId}:${service || 'calendar'}:${Date.now()}`
    const stateDoc = {
        userId,
        projectId,
        service: service || 'calendar',
        connectionId: isConnectionId(connectionId) ? connectionId : null,
        returnUrl: returnUrl || null,
        browserNonceHash: boundNonceHash,
        createdAt: Timestamp.now(),
        expiresAt: Timestamp.fromDate(new Date(Date.now() + 10 * 60 * 1000)), // 10 minutes
    }

    await admin.firestore().collection('googleOAuthStates').doc(state).set(stateDoc)

    // Generate authorization URL
    console.log('[oauth] 🚀 Initiating OAuth flow...')
    console.log('[oauth] 📋 Service:', service)
    console.log('[oauth] 📋 Requested scopes:', scopes)
    console.log('[oauth] 🔗 Return URL:', returnUrl)

    const authUrl = oauth2Client.generateAuthUrl({
        access_type: 'offline', // Required to get refresh token
        scope: scopes,
        state: state,
        prompt: 'consent', // Force consent to ensure we get refresh token
    })

    return authUrl
}

/**
 * Handle OAuth callback
 * Exchange authorization code for tokens and store them
 */
async function handleOAuthCallback(code, state, { request } = {}) {
    if (typeof state !== 'string' || !state) throw new Error('Invalid or expired state parameter')
    // Verify state
    const stateDoc = await admin.firestore().collection('googleOAuthStates').doc(state).get()

    if (!stateDoc.exists) {
        throw new Error('Invalid or expired state parameter')
    }

    const { userId, projectId, service, expiresAt, returnUrl, browserNonceHash } = stateDoc.data()

    // Check if state is expired
    if (expiresAt.toDate() < new Date()) {
        await admin.firestore().collection('googleOAuthStates').doc(state).delete()
        throw new Error('State parameter expired')
    }

    // NV-23: only the browser that started the flow may complete it. A forwarded consent URL is
    // completed elsewhere and must never connect that account to the initiator. Checked before the
    // code is exchanged; the state is spent either way.
    const { requestMatchesBrowserBinding } = require('../Utils/oauthBrowserBinding')
    if (!requestMatchesBrowserBinding(request, browserNonceHash)) {
        await admin.firestore().collection('googleOAuthStates').doc(state).delete()
        throw new Error(BROWSER_MISMATCH_MESSAGE)
    }

    // Exchange code for tokens
    console.log('[oauth] Exchanging code for tokens...')
    console.log('[oauth] 📝 Service:', service)

    const oauth2Client = getOAuth2Client()
    const { tokens } = await oauth2Client.getToken(code)

    if (!tokens.access_token) {
        console.error('[oauth] ❌ No access token received from Google')
        throw new Error('No access token received from Google')
    }

    // Get user's email from Google
    oauth2Client.setCredentials(tokens)

    // We need to explicitly set the access token for the userinfo request
    const oauth2 = google.oauth2({
        version: 'v2',
        auth: oauth2Client,
    })

    let userInfoResponse
    let userInfo
    try {
        userInfoResponse = await oauth2Client.request({
            url: 'https://www.googleapis.com/oauth2/v2/userinfo',
        })
        userInfo = userInfoResponse.data
    } catch (error) {
        console.error('[oauth] ❌ Error fetching user info:', error)
        throw error
    }

    console.log('[oauth] 👤 Google User Info received:', {
        email: userInfo.email,
        id: userInfo.id,
    })

    // Store tokens keyed by the account-level connection id — reconnecting the same
    // account always lands on the same doc, deduping for free.
    const connectionService = googleServiceToConnectionService(service)
    const connectionId = buildConnectionId(connectionService, EMAIL_PROVIDER_GOOGLE, userInfo.email)
    const tokenDocId = `googleAuth_${connectionId}`

    const tokenDocRef = admin.firestore().collection('users').doc(userId).collection('private').doc(tokenDocId)

    // We ask for `prompt: 'consent'`, so Google normally returns a refresh token. If it ever
    // does not, keep the one we already hold: Firestore runs with ignoreUndefinedProperties,
    // so writing `refresh_token: undefined` would silently strip the field and leave a
    // connection that can never refresh again.
    let refreshToken = tokens.refresh_token
    if (!refreshToken) {
        const existingTokenDoc = await tokenDocRef.get().catch(() => null)
        refreshToken = existingTokenDoc?.exists ? existingTokenDoc.data()?.refreshToken : undefined
        console.warn(
            `[oauth] ⚠️ Google returned no refresh token for ${userInfo.email}; ${
                refreshToken ? 'keeping the stored one' : 'no stored token to keep'
            }.`
        )
    }

    const tokenData = {
        refreshToken,
        accessToken: tokens.access_token,
        // Never store a null expiry: an unknown expiry used to read as "never expires" and
        // permanently suppressed refresh (AT-2195). Fall back to Google's 1h lifetime.
        tokenExpiry: Timestamp.fromMillis(tokens.expiry_date ? tokens.expiry_date : Date.now() + 60 * 60 * 1000),
        scopes: tokens.scope ? tokens.scope.split(' ') : [],
        email: userInfo.email,
        createdAt: Timestamp.now(),
        lastUsed: Timestamp.now(),
        service: service,
        connectionId,
        // A fresh consent clears any previous reconnect-required state.
        authInvalid: false,
        authInvalidAt: FieldValue.delete(),
    }

    await tokenDocRef.set(tokenData, { merge: true })

    // Google has just told us which mailbox these credentials belong to, which is the one
    // moment the ownership is actually proven. Record it so the Anna email channel can
    // trust this connection when it decides who an inbound message belongs to (AT-2483).
    if (connectionService === CONNECTION_SERVICE_EMAIL) {
        const { recordEmailIdentityAttestation } = require('../Email/emailIdentityAttestation')
        await recordEmailIdentityAttestation({
            userId,
            email: userInfo.email,
            provider: EMAIL_PROVIDER_GOOGLE,
            connectionId,
            source: 'google_oauth_connect',
        })
    }

    const userRef = admin.firestore().collection('users').doc(userId)
    const userDoc = await userRef.get()
    const userData = userDoc.exists ? userDoc.data() || {} : {}
    const existingApisConnected = userData.apisConnected || {}

    // Upsert the account-level connection. An existing entry (reconnect) keeps its
    // defaultProjectId and default-account flag; a new one takes the project chosen at
    // connect time and becomes the default account when none exists yet.
    const mapField = getConnectionsMapField(connectionService)
    const existingConnections =
        connectionService === CONNECTION_SERVICE_CALENDAR
            ? listCalendarConnections(userData)
            : listEmailConnections(userData)
    const existingEntry = (userData[mapField] || {})[connectionId] || null
    const hasAnyDefaultAccount = existingConnections.some(connection => connection.isDefaultAccount)
    const now = Timestamp.now()

    const updateData = {
        [`${mapField}.${connectionId}.provider`]: EMAIL_PROVIDER_GOOGLE,
        [`${mapField}.${connectionId}.emailAddress`]: String(userInfo.email || '').toLowerCase(),
        [`${mapField}.${connectionId}.defaultProjectId`]: existingEntry?.defaultProjectId || projectId,
        [`${mapField}.${connectionId}.isDefaultAccount`]: existingEntry
            ? existingEntry.isDefaultAccount === true
            : !hasAnyDefaultAccount,
        [`${mapField}.${connectionId}.authInvalid`]: false,
        // A fresh consent clears the reconnect-required state on the map the client reads,
        // not only on the token document.
        [`${mapField}.${connectionId}.authInvalidAt`]: FieldValue.delete(),
        [`${mapField}.${connectionId}.updatedAt`]: now,
    }
    if (!existingEntry) {
        updateData[`${mapField}.${connectionId}.connectedAt`] = now
    }

    // Keep the legacy per-project shape updated during the transition so not-yet-updated
    // clients still see the connection. (No cross-provider token deletes anymore — a
    // Google and a Microsoft account can coexist as separate connections.)
    const legacyProjectId = existingEntry?.defaultProjectId || projectId
    if (service === 'calendar') {
        const hasExistingDefaultCalendar = hasExistingDefaultConnection(
            existingApisConnected,
            resolveCalendarConnection
        )
        Object.assign(
            updateData,
            buildCalendarConnectionUpdate(
                legacyProjectId,
                EMAIL_PROVIDER_GOOGLE,
                userInfo.email,
                !hasExistingDefaultCalendar
            )
        )
    } else if (service === 'gmail') {
        const hasExistingDefaultEmail = hasExistingDefaultConnection(existingApisConnected, resolveEmailConnection)
        Object.assign(
            updateData,
            buildEmailConnectionUpdate(legacyProjectId, EMAIL_PROVIDER_GOOGLE, userInfo.email, !hasExistingDefaultEmail)
        )
    }

    await userRef.update(updateData)

    // Clean up state
    await admin.firestore().collection('googleOAuthStates').doc(state).delete()

    return {
        userId,
        projectId,
        service,
        connectionId,
        email: userInfo.email,
        returnUrl,
    }
}

// An access token is refreshed this long before its real expiry, so a token cannot die
// underneath an in-flight API call. Mirrors google-auth-library's own eager-refresh
// threshold (and the Microsoft handler's buffer).
const TOKEN_EXPIRY_SKEW_MS = 5 * 60 * 1000

// Raised when the *refresh token* itself is dead (revoked, expired, consent withdrawn) —
// i.e. nothing server-side can recover the connection and the user must re-consent.
// `code` matches the typed error the email-line callables surface, so the client can render
// its reconnect state instead of a generic failure.
class GoogleAuthRevokedError extends Error {
    constructor(message = 'Google OAuth token is invalid or revoked. Please reconnect.') {
        super(message)
        this.name = 'GoogleAuthRevokedError'
        this.code = 'EMAIL_AUTH_EXPIRED'
        // Marks the error as "retrying cannot help" — the one-shot API retry checks this
        // so a dead connection can never spin.
        this.reconnectRequired = true
    }
}

// Only a genuine `invalid_grant` means the user's refresh token is dead. Every other
// refresh failure (invalid_client from a misconfigured secret, a 5xx, a network blip) is
// OUR problem, and must NOT wipe the user's credentials — otherwise one bad deploy would
// disconnect every account in the system.
function isInvalidGrantError(error) {
    const payload = error?.response?.data || {}
    if (payload.error === 'invalid_grant') return true
    const description = `${error?.message || ''} ${payload.error || ''} ${payload.error_description || ''}`
    const normalized = description.toLowerCase()
    return normalized.includes('invalid_grant') || normalized.includes('token has been expired or revoked')
}

// Firestore stores tokenExpiry as a Timestamp, but legacy documents were written with
// plain numbers/Dates. Normalize, and return null when there is no usable value.
function getStoredTokenExpiryMillis(tokenData) {
    const expiry = tokenData?.tokenExpiry
    if (!expiry) return null
    if (typeof expiry.toMillis === 'function') return expiry.toMillis()
    if (expiry instanceof Date) return expiry.getTime()
    if (typeof expiry === 'number' && Number.isFinite(expiry)) return expiry
    return null
}

// AT-2195 root cause. We used to hand the stored credentials to google-auth-library and
// let `oauth2Client.getAccessToken()` decide whether to refresh. That method refreshes only
// when `expiry_date` is set AND past:
//
//     isTokenExpiring() { return expiryDate ? expiryDate <= now + threshold : false }
//
// so a token document with no `tokenExpiry` (legacy `googleAuth` / `googleAuth_{projectId}`
// docs, or one whose last refresh response carried no expiry) reads as "never expires". The
// long-dead access token was handed to Gmail, Gmail answered 401, and the email line reported
// EMAIL_AUTH_EXPIRED forever — no refresh was ever attempted, so no `invalid_grant` ever
// surfaced to flag the connection either. We therefore decide expiry ourselves and treat an
// unknown expiry as expired: a needless refresh is cheap, a stale token is a dead feature.
function shouldRefreshStoredToken(tokenData, { forceRefresh = false } = {}) {
    if (forceRefresh) return true
    if (!tokenData?.accessToken) return true
    const expiryMillis = getStoredTokenExpiryMillis(tokenData)
    if (expiryMillis === null) return true
    return expiryMillis <= Date.now() + TOKEN_EXPIRY_SKEW_MS
}

// Flags a connection whose refresh token is dead. The token document is KEPT (it still
// carries the account email, scopes and connection id that the reconnect UI reads) but every
// secret is removed, so nothing usable is retained. `authInvalid` is what turns later calls
// into a typed reconnect error instead of the generic "User not authenticated with Google"
// that `isAuthError()` never matched.
//
// The legacy `apisConnected` flags are deliberately left alone: for users who predate the
// connection maps they are the ONLY record that the account exists, and clearing them would
// make the connection vanish from the UI entirely instead of showing "Reconnect".
async function markGoogleAuthInvalid(userId, { docRef, connectionId, service, userData }) {
    if (docRef) {
        await docRef
            .update({
                accessToken: FieldValue.delete(),
                refreshToken: FieldValue.delete(),
                tokenExpiry: FieldValue.delete(),
                authInvalid: true,
                authInvalidAt: Timestamp.now(),
            })
            .catch(error => {
                console.error('[oauth] Failed to flag invalid token document:', error?.message || error)
            })
    }

    if (!connectionId) return

    const connectionService = googleServiceToConnectionService(service)
    const mapField = getConnectionsMapField(connectionService)
    const resolvedUserData = userData || (await loadUserDataForConnections(userId).catch(() => ({})))
    const storedMap = resolvedUserData?.[mapField]
    const hasStoredMap = storedMap && typeof storedMap === 'object' && Object.keys(storedMap).length > 0

    // The connection map is what the client actually renders, so it carries the moment of
    // the breakage too — Settings > Integrations tells the user how long the account has
    // been dead, which is the difference between "reconnect whenever" and "you have missed
    // four days of email" (AT-2491).
    const invalidAt = Timestamp.now()

    let updateData = null
    if (hasStoredMap) {
        updateData = {
            [`${mapField}.${connectionId}.authInvalid`]: true,
            [`${mapField}.${connectionId}.authInvalidAt`]: invalidAt,
        }
    } else {
        // Pre-migration user: writing a single nested field would create a one-entry map
        // that shadows every connection which only exists in apisConnected (see
        // materializeConnectionsMap). Write the whole materialized map instead.
        const materialized = materializeConnectionsMap(connectionService, resolvedUserData || {})
        if (materialized[connectionId]) {
            materialized[connectionId].authInvalid = true
            materialized[connectionId].authInvalidAt = invalidAt
            updateData = { [mapField]: materialized }
        }
    }

    if (!updateData) return
    await admin
        .firestore()
        .collection('users')
        .doc(userId)
        .update(updateData)
        .catch(error => {
            console.error('[oauth] Failed to flag invalid connection:', error?.message || error)
        })
}

// A token document survives revocation now (it still carries the account email and scopes
// the reconnect UI needs), so `exists` alone no longer means "usable". Anything flagged
// authInvalid needs a fresh consent before it can be used again.
function isUsableTokenDoc(tokenDoc) {
    if (!tokenDoc || !tokenDoc.exists) return false
    return (tokenDoc.data() || {}).authInvalid !== true
}

/**
 * Resolve the stored Google token document for a user + connection/project.
 * Returns the document reference and data plus the resolved connection/project/service.
 */
async function resolveGoogleTokenDoc(userId, connectionIdOrProjectId, service) {
    let tokenDoc = null
    let docRef = null
    let connectionId = null
    let projectId = null

    const privateCollection = admin.firestore().collection('users').doc(userId).collection('private')

    if (isConnectionId(connectionIdOrProjectId)) {
        connectionId = connectionIdOrProjectId
        service = service || (connectionId.startsWith('calendar_') ? 'calendar' : 'gmail')
    } else {
        projectId = connectionIdOrProjectId
        // Resolve the account-level connection for this project so migrated users hit
        // the connection-keyed token doc even when callers still pass a projectId.
        if (projectId && service) {
            const userData = await loadUserDataForConnections(userId)
            const [match] = findConnectionsForProject(userData, googleServiceToConnectionService(service), projectId)
            if (match && match.provider === EMAIL_PROVIDER_GOOGLE) connectionId = match.connectionId
        }
    }

    // 0. Account-level connection token
    if (connectionId) {
        const connectionDocRef = privateCollection.doc(`googleAuth_${connectionId}`)
        const connectionDoc = await connectionDocRef.get()
        if (connectionDoc.exists) {
            tokenDoc = connectionDoc
            docRef = connectionDocRef
        } else if (!projectId) {
            // Connection-id callers may still need the legacy docs of the connection's
            // default project (pre-migration users).
            const userData = await loadUserDataForConnections(userId)
            const connection = getConnection(userData, googleServiceToConnectionService(service), connectionId)
            projectId = connection?.defaultProjectId || null
        }
    }

    // 1. Try service-specific token
    if ((!tokenDoc || !tokenDoc.exists) && projectId && service) {
        docRef = privateCollection.doc(`googleAuth_${projectId}_${service}`)
        tokenDoc = await docRef.get()
    }

    // 2. Fallback to legacy project-specific token (combined)
    if ((!tokenDoc || !tokenDoc.exists) && projectId) {
        // Only fallback if we are looking for a project-specific token
        // We check the legacy doc `googleAuth_${projectId}`
        const legacyDocRef = privateCollection.doc(`googleAuth_${projectId}`)
        const legacyDoc = await legacyDocRef.get()

        if (legacyDoc.exists) {
            tokenDoc = legacyDoc
            docRef = legacyDocRef
        }
    }

    // 3. Fallback to global token (legacy)
    if (!tokenDoc || !tokenDoc.exists) {
        const globalDocRef = privateCollection.doc('googleAuth')
        const globalDoc = await globalDocRef.get()

        if (globalDoc.exists) {
            tokenDoc = globalDoc
            docRef = globalDocRef
        }
    }

    if (!tokenDoc || !tokenDoc.exists) {
        throw new Error(`User not authenticated with Google for ${service || 'any service'}`)
    }

    return { docRef, tokenData: tokenDoc.data() || {}, connectionId, projectId, service }
}

/**
 * Returns a live access token for a resolved token document, refreshing it whenever the
 * stored one is missing, unknown-expiry, within the skew window, or when the caller forces
 * it (the one-shot recovery after a 401).
 */
async function ensureFreshAccessToken(userId, resolved, options = {}) {
    const { docRef, tokenData, connectionId, projectId, service } = resolved

    if (tokenData.authInvalid === true) {
        // Already known dead — fail fast and typed, never re-attempt the refresh.
        throw new GoogleAuthRevokedError()
    }

    if (!shouldRefreshStoredToken(tokenData, options)) {
        await docRef.update({ lastUsed: Timestamp.now() }).catch(() => null)
        return { token: tokenData.accessToken, tokenData }
    }

    if (!tokenData.refreshToken) {
        console.warn(
            `[oauth] ⚠️ No refresh token stored for user ${userId} (project: ${projectId}, service: ${service}, connection: ${connectionId}). Reconnect required.`
        )
        await markGoogleAuthInvalid(userId, { docRef, connectionId, service })
        throw new GoogleAuthRevokedError('Google OAuth refresh token is missing. Please reconnect.')
    }

    const oauth2Client = getOAuth2Client()
    // Deliberately set ONLY the refresh token: with no access_token present,
    // getAccessToken() always performs a real refresh instead of second-guessing expiry.
    oauth2Client.setCredentials({ refresh_token: tokenData.refreshToken })

    let credentials
    try {
        await oauth2Client.getAccessToken()
        credentials = oauth2Client.credentials || {}
    } catch (error) {
        if (isInvalidGrantError(error)) {
            console.warn(
                `[oauth] ⚠️ Invalid grant for user ${userId} (project: ${projectId}, service: ${service}, connection: ${connectionId}). Flagging connection for reconnect.`
            )
            await markGoogleAuthInvalid(userId, { docRef, connectionId, service })
            throw new GoogleAuthRevokedError()
        }
        // Transient/config failure: keep the credentials intact and let the caller fail.
        throw error
    }

    if (!credentials.access_token) {
        throw new Error('Google token refresh returned no access token')
    }

    const updateData = {
        accessToken: credentials.access_token,
        lastUsed: Timestamp.now(),
    }
    // Always persist an expiry. Storing none is what left the token permanently stale in the
    // first place, so fall back to Google's documented one-hour lifetime.
    updateData.tokenExpiry = Timestamp.fromMillis(
        credentials.expiry_date ? credentials.expiry_date : Date.now() + 60 * 60 * 1000
    )
    // Google can rotate the refresh token; dropping a rotated one would silently break the
    // next refresh.
    if (credentials.refresh_token && credentials.refresh_token !== tokenData.refreshToken) {
        updateData.refreshToken = credentials.refresh_token
    }
    if (tokenData.authInvalid) {
        updateData.authInvalid = false
        updateData.authInvalidAt = FieldValue.delete()
    }

    await docRef.update(updateData)

    return { token: credentials.access_token, tokenData: { ...tokenData, ...updateData } }
}

/**
 * Get a fresh access token for the user
 * Automatically refreshes if expired
 * @param {string} userId
 * @param {string} connectionIdOrProjectId - account-level connection id (preferred) or
 *   a legacy projectId
 * @param {string} service - 'calendar' or 'gmail' (legacy projectId form only)
 * @param {object} [options] - { forceRefresh: true } to bypass the stored token entirely
 */
async function getAccessToken(userId, connectionIdOrProjectId, service, options = {}) {
    const resolved = await resolveGoogleTokenDoc(userId, connectionIdOrProjectId, service)
    const { token } = await ensureFreshAccessToken(userId, resolved, options)
    return token
}

/**
 * An OAuth2 client wired for a user's connection, ready to hand to `google.gmail()` /
 * `google.calendar()`.
 *
 * Unlike the old `setCredentials({ access_token })` pattern this keeps the refresh token and
 * expiry on the client, so google-auth-library can also refresh mid-request on its own — and
 * the `tokens` event persists whatever it produces, so the refresh is not lost.
 */
async function getAuthorizedOAuth2Client(userId, connectionIdOrProjectId, service, options = {}) {
    const resolved = await resolveGoogleTokenDoc(userId, connectionIdOrProjectId, service)
    const { token, tokenData } = await ensureFreshAccessToken(userId, resolved, options)

    const oauth2Client = getOAuth2Client()
    const credentials = { access_token: token }
    if (tokenData.refreshToken) credentials.refresh_token = tokenData.refreshToken
    const expiryMillis = getStoredTokenExpiryMillis(tokenData)
    if (expiryMillis !== null) credentials.expiry_date = expiryMillis
    oauth2Client.setCredentials(credentials)

    oauth2Client.on('tokens', refreshed => {
        if (!refreshed?.access_token) return
        const update = { accessToken: refreshed.access_token, lastUsed: Timestamp.now() }
        update.tokenExpiry = Timestamp.fromMillis(
            refreshed.expiry_date ? refreshed.expiry_date : Date.now() + 60 * 60 * 1000
        )
        if (refreshed.refresh_token) update.refreshToken = refreshed.refresh_token
        // Fire-and-forget: the API call already holds the token it needs, this only keeps
        // the stored copy current for the next invocation.
        resolved.docRef.update(update).catch(() => null)
    })

    return oauth2Client
}

// Revoke an account-level connection: revoke with Google, delete its token doc(s),
// remove the connection map entry, and clear every legacy apisConnected entry that
// pointed at this account.
async function revokeConnectionAccess(userId, connectionId) {
    const connectionService = connectionId.startsWith('calendar_')
        ? CONNECTION_SERVICE_CALENDAR
        : CONNECTION_SERVICE_EMAIL
    const mapField = getConnectionsMapField(connectionService)
    const legacyService = connectionService === CONNECTION_SERVICE_CALENDAR ? 'calendar' : 'gmail'
    const userData = await loadUserDataForConnections(userId)
    const connection = getConnection(userData, connectionService, connectionId)

    const privateCollection = admin.firestore().collection('users').doc(userId).collection('private')
    const docRef = privateCollection.doc(`googleAuth_${connectionId}`)
    const tokenDoc = await docRef.get()

    let tokenData = tokenDoc.exists ? tokenDoc.data() : null
    let legacyDocRef = null
    if (!tokenData && connection?.defaultProjectId) {
        legacyDocRef = privateCollection.doc(`googleAuth_${connection.defaultProjectId}_${legacyService}`)
        const legacyDoc = await legacyDocRef.get()
        if (legacyDoc.exists) tokenData = legacyDoc.data()
        else legacyDocRef = null
    }

    if (tokenData?.refreshToken) {
        try {
            await getOAuth2Client().revokeToken(tokenData.refreshToken)
        } catch (error) {
            console.error('Error revoking token with Google:', error)
            // Continue anyway to clean up our stored tokens
        }
    }
    if (tokenDoc.exists) await docRef.delete()
    if (legacyDocRef) await legacyDocRef.delete()

    if (connectionService === CONNECTION_SERVICE_EMAIL) {
        const { removeEmailIdentityAttestation } = require('../Email/emailIdentityAttestation')
        await removeEmailIdentityAttestation({
            userId,
            email: tokenData?.email || connection?.emailAddress || '',
        })
    }

    const updateData = { [`${mapField}.${connectionId}`]: FieldValue.delete() }
    const resolver =
        connectionService === CONNECTION_SERVICE_CALENDAR ? resolveCalendarConnection : resolveEmailConnection
    const apisConnected = userData.apisConnected || {}
    Object.keys(apisConnected).forEach(legacyProjectId => {
        const resolved = resolver(apisConnected[legacyProjectId] || {})
        if (!resolved.connected || !resolved.emailAddress) return
        if (buildConnectionId(connectionService, resolved.provider, resolved.emailAddress) !== connectionId) return
        if (connectionService === CONNECTION_SERVICE_CALENDAR) {
            updateData[`apisConnected.${legacyProjectId}.calendar`] = false
            updateData[`apisConnected.${legacyProjectId}.calendarEmail`] = FieldValue.delete()
            updateData[`apisConnected.${legacyProjectId}.calendarProvider`] = FieldValue.delete()
            updateData[`apisConnected.${legacyProjectId}.calendarDefault`] = false
        } else {
            updateData[`apisConnected.${legacyProjectId}.gmail`] = false
            updateData[`apisConnected.${legacyProjectId}.gmailEmail`] = FieldValue.delete()
            updateData[`apisConnected.${legacyProjectId}.gmailDefault`] = false
            updateData[`apisConnected.${legacyProjectId}.email`] = false
            updateData[`apisConnected.${legacyProjectId}.emailProvider`] = FieldValue.delete()
            updateData[`apisConnected.${legacyProjectId}.emailAddress`] = FieldValue.delete()
            updateData[`apisConnected.${legacyProjectId}.emailDefault`] = false
        }
    })

    await admin.firestore().collection('users').doc(userId).update(updateData)
    return { success: true, message: 'Access revoked successfully' }
}

/**
 * Revoke Google OAuth access and delete stored tokens
 * Accepts an account-level connection id or a legacy (projectId, service) pair.
 */
async function revokeAccess(userId, projectId, service) {
    if (isConnectionId(projectId)) {
        return await revokeConnectionAccess(userId, projectId)
    }

    let tokenDoc = null
    let docRef = null

    // 1. Try service-specific token
    if (projectId && service) {
        docRef = admin
            .firestore()
            .collection('users')
            .doc(userId)
            .collection('private')
            .doc(`googleAuth_${projectId}_${service}`)
        tokenDoc = await docRef.get()
    }

    // If not found, check if we have a legacy token that covers this
    // Note: If we have a legacy token, revoking it will disconnect BOTH services if they share it.
    // This is a known limitation of migrating from combined to separate.
    // However, if the user connects separately, they get separate tokens.

    if (!tokenDoc || !tokenDoc.exists) {
        // Check legacy project token
        if (projectId) {
            const legacyDocRef = admin
                .firestore()
                .collection('users')
                .doc(userId)
                .collection('private')
                .doc(`googleAuth_${projectId}`)
            const legacyDoc = await legacyDocRef.get()
            if (legacyDoc.exists) {
                docRef = legacyDocRef
                tokenDoc = legacyDoc
            }
        }
    }

    if (!tokenDoc || !tokenDoc.exists) {
        // Just update the flag to false if no token found, to be safe
        const userRef = admin.firestore().collection('users').doc(userId)
        const updateData = {}
        if (service === 'calendar') {
            updateData[`apisConnected.${projectId}.calendar`] = false
            updateData[`apisConnected.${projectId}.calendarEmail`] = FieldValue.delete()
            updateData[`apisConnected.${projectId}.calendarProvider`] = FieldValue.delete()
            updateData[`apisConnected.${projectId}.calendarDefault`] = false
        } else if (service === 'gmail') {
            updateData[`apisConnected.${projectId}.gmail`] = false
            updateData[`apisConnected.${projectId}.gmailEmail`] = FieldValue.delete()
            updateData[`apisConnected.${projectId}.gmailDefault`] = false
            updateData[`apisConnected.${projectId}.email`] = false
            updateData[`apisConnected.${projectId}.emailProvider`] = FieldValue.delete()
            updateData[`apisConnected.${projectId}.emailAddress`] = FieldValue.delete()
            updateData[`apisConnected.${projectId}.emailDefault`] = false
        }
        if (Object.keys(updateData).length > 0) {
            await userRef.update(updateData)
        }
        return { success: true, message: 'No tokens found, but connection flags cleared' }
    }

    const tokenData = tokenDoc.data()
    const oauth2Client = getOAuth2Client()

    // Revoke the refresh token with Google
    try {
        if (tokenData.refreshToken) {
            await oauth2Client.revokeToken(tokenData.refreshToken)
        }
    } catch (error) {
        console.error('Error revoking token with Google:', error)
        // Continue anyway to clean up our stored tokens
    }

    // Delete stored tokens
    await docRef.delete()

    if (tokenData.email && service !== 'calendar') {
        const { removeEmailIdentityAttestation } = require('../Email/emailIdentityAttestation')
        await removeEmailIdentityAttestation({ userId, email: tokenData.email })
    }

    // Update user's apisConnected flags
    const userRef = admin.firestore().collection('users').doc(userId)
    const updateData = {}

    // If we deleted a legacy token, we must disconnect BOTH because we lost the token for both
    // If we deleted a service-specific token, we only disconnect that service

    const isLegacyToken = docRef.id === `googleAuth_${projectId}` || docRef.id === 'googleAuth'

    if (isLegacyToken) {
        // Disconnect both for this project
        updateData[`apisConnected.${projectId}.calendar`] = false
        updateData[`apisConnected.${projectId}.gmail`] = false
        updateData[`apisConnected.${projectId}.calendarEmail`] = FieldValue.delete()
        updateData[`apisConnected.${projectId}.calendarProvider`] = FieldValue.delete()
        updateData[`apisConnected.${projectId}.calendarDefault`] = false
        updateData[`apisConnected.${projectId}.gmailEmail`] = FieldValue.delete()
        updateData[`apisConnected.${projectId}.gmailDefault`] = false
        updateData[`apisConnected.${projectId}.email`] = false
        updateData[`apisConnected.${projectId}.emailProvider`] = FieldValue.delete()
        updateData[`apisConnected.${projectId}.emailAddress`] = FieldValue.delete()
        updateData[`apisConnected.${projectId}.emailDefault`] = false
    } else {
        // Service specific
        if (service === 'calendar') {
            updateData[`apisConnected.${projectId}.calendar`] = false
            updateData[`apisConnected.${projectId}.calendarEmail`] = FieldValue.delete()
            updateData[`apisConnected.${projectId}.calendarProvider`] = FieldValue.delete()
            updateData[`apisConnected.${projectId}.calendarDefault`] = false
        } else if (service === 'gmail') {
            updateData[`apisConnected.${projectId}.gmail`] = false
            updateData[`apisConnected.${projectId}.gmailEmail`] = FieldValue.delete()
            updateData[`apisConnected.${projectId}.gmailDefault`] = false
            updateData[`apisConnected.${projectId}.email`] = false
            updateData[`apisConnected.${projectId}.emailProvider`] = FieldValue.delete()
            updateData[`apisConnected.${projectId}.emailAddress`] = FieldValue.delete()
            updateData[`apisConnected.${projectId}.emailDefault`] = false
        }
    }

    if (Object.keys(updateData).length > 0) {
        await userRef.update(updateData)
    }

    return { success: true, message: 'Access revoked successfully' }
}

// Resolve the account-level token doc id for a (projectId, service) or connection-id
// argument; returns null when no connection matches.
async function resolveConnectionTokenDocId(userId, connectionIdOrProjectId, service) {
    if (isConnectionId(connectionIdOrProjectId)) {
        return `googleAuth_${connectionIdOrProjectId}`
    }
    if (!connectionIdOrProjectId || !service) return null
    const userData = await loadUserDataForConnections(userId)
    const [match] = findConnectionsForProject(
        userData,
        googleServiceToConnectionService(service),
        connectionIdOrProjectId
    )
    return match && match.provider === EMAIL_PROVIDER_GOOGLE ? `googleAuth_${match.connectionId}` : null
}

/**
 * Check if user has valid Google OAuth credentials
 * Accepts an account-level connection id or a legacy (projectId, service) pair.
 */
async function hasValidCredentials(userId, projectId, service) {
    let tokenDoc = null

    // 0. Check account-level connection token
    const connectionTokenDocId = await resolveConnectionTokenDocId(userId, projectId, service)
    if (connectionTokenDocId) {
        tokenDoc = await admin
            .firestore()
            .collection('users')
            .doc(userId)
            .collection('private')
            .doc(connectionTokenDocId)
            .get()
        if (isUsableTokenDoc(tokenDoc)) return true
    }
    if (isConnectionId(projectId)) {
        // Pre-migration connection-id callers fall through to the legacy docs of the
        // connection's default project.
        const userData = await loadUserDataForConnections(userId)
        const connectionService = projectId.startsWith('calendar_')
            ? CONNECTION_SERVICE_CALENDAR
            : CONNECTION_SERVICE_EMAIL
        const connection = getConnection(userData, connectionService, projectId)
        service = service || (connectionService === CONNECTION_SERVICE_CALENDAR ? 'calendar' : 'gmail')
        projectId = connection?.defaultProjectId || null
    }

    // 1. Check service specific
    if (projectId && service) {
        tokenDoc = await admin
            .firestore()
            .collection('users')
            .doc(userId)
            .collection('private')
            .doc(`googleAuth_${projectId}_${service}`)
            .get()
    }

    if (isUsableTokenDoc(tokenDoc)) return true

    // 2. Check legacy project
    if (projectId) {
        tokenDoc = await admin
            .firestore()
            .collection('users')
            .doc(userId)
            .collection('private')
            .doc(`googleAuth_${projectId}`)
            .get()
    }

    if (isUsableTokenDoc(tokenDoc)) return true

    // 3. Check global
    tokenDoc = await admin.firestore().collection('users').doc(userId).collection('private').doc('googleAuth').get()

    if (isUsableTokenDoc(tokenDoc)) return true

    return false
}

async function getCredentialStatus(userId, projectId, service) {
    let tokenDoc = null

    // 0. Check account-level connection token
    const connectionTokenDocId = await resolveConnectionTokenDocId(userId, projectId, service)
    if (connectionTokenDocId) {
        const connectionDoc = await admin
            .firestore()
            .collection('users')
            .doc(userId)
            .collection('private')
            .doc(connectionTokenDocId)
            .get()
        if (connectionDoc.exists) tokenDoc = connectionDoc
    }
    if (isConnectionId(projectId)) {
        const userData = await loadUserDataForConnections(userId)
        const connectionService = projectId.startsWith('calendar_')
            ? CONNECTION_SERVICE_CALENDAR
            : CONNECTION_SERVICE_EMAIL
        const connection = getConnection(userData, connectionService, projectId)
        service = service || (connectionService === CONNECTION_SERVICE_CALENDAR ? 'calendar' : 'gmail')
        projectId = connection?.defaultProjectId || null
    }

    if ((!tokenDoc || !tokenDoc.exists) && projectId && service) {
        tokenDoc = await admin
            .firestore()
            .collection('users')
            .doc(userId)
            .collection('private')
            .doc(`googleAuth_${projectId}_${service}`)
            .get()
    }

    if ((!tokenDoc || !tokenDoc.exists) && projectId) {
        tokenDoc = await admin
            .firestore()
            .collection('users')
            .doc(userId)
            .collection('private')
            .doc(`googleAuth_${projectId}`)
            .get()
    }

    if (!tokenDoc || !tokenDoc.exists) {
        tokenDoc = await admin.firestore().collection('users').doc(userId).collection('private').doc('googleAuth').get()
    }

    if (!isUsableTokenDoc(tokenDoc)) {
        return {
            hasCredentials: false,
            // Surface the account that needs reconnecting when we still know it.
            email: (tokenDoc && tokenDoc.exists && (tokenDoc.data() || {}).email) || null,
            scopes: [],
            hasModifyScope: false,
            authInvalid: !!(tokenDoc && tokenDoc.exists && (tokenDoc.data() || {}).authInvalid === true),
        }
    }

    const tokenData = tokenDoc.data() || {}
    const scopes = Array.isArray(tokenData.scopes) ? tokenData.scopes : []

    return {
        hasCredentials: true,
        email: tokenData.email || null,
        scopes,
        hasModifyScope: scopes.includes('https://www.googleapis.com/auth/gmail.modify'),
    }
}

module.exports = {
    initiateOAuth,
    handleOAuthCallback,
    getAccessToken,
    getAuthorizedOAuth2Client,
    runWithGoogleAuthRetry,
    GoogleAuthRevokedError,
    revokeAccess,
    hasValidCredentials,
    getCredentialStatus,
    getOAuth2Client,
    isConnectionId,
    __private__: {
        hasExistingDefaultConnection,
        ensureFreshAccessToken,
        isExpiredAccessTokenError,
        isInvalidGrantError,
        markGoogleAuthInvalid,
        shouldRefreshStoredToken,
        getStoredTokenExpiryMillis,
        TOKEN_EXPIRY_SKEW_MS,
    },
}
function hasExistingDefaultConnection(apisConnected = {}, defaultFieldOrResolver) {
    if (typeof defaultFieldOrResolver === 'function') {
        return hasExistingResolvedDefaultConnection(apisConnected, defaultFieldOrResolver)
    }
    return Object.values(apisConnected).some(connection => connection?.[defaultFieldOrResolver] === true)
}
