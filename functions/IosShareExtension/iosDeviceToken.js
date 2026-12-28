'use strict'

const crypto = require('crypto')
const admin = require('firebase-admin')

// Scoped, revocable tokens for the native extensions of the iOS shell (Share Extension, widget).
// An extension cannot use the web app's Firebase session, so the signed-in app mints it a token that
// opens exactly one endpoint. Every kind has its own prefix, `appId` and collections: the widget's
// token cannot create tasks, and the Share Extension's token cannot read any.

function hashValue(value) {
    return crypto.createHash('sha256').update(String(value)).digest('hex')
}

function normalizeInstallationId(value) {
    const id = String(value || '').trim()
    return /^[A-Za-z0-9._-]{16,128}$/.test(id) ? id : ''
}

function resolveRuntimeProjectId() {
    if (process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT) {
        return process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT
    }
    try {
        const config = process.env.FIREBASE_CONFIG ? JSON.parse(process.env.FIREBASE_CONFIG) : null
        if (config?.projectId) return config.projectId
    } catch (error) {
        // Fall through to the initialized Admin app when FIREBASE_CONFIG is malformed.
    }
    try {
        return admin.app().options.projectId || ''
    } catch (error) {
        return ''
    }
}

function buildEndpointUrl(functionName, projectId = resolveRuntimeProjectId()) {
    if (process.env.FUNCTIONS_EMULATOR) {
        return `http://localhost:5001/${projectId || 'alldonestaging'}/europe-west1/${functionName}`
    }
    return projectId ? `https://europe-west1-${projectId}.cloudfunctions.net/${functionName}` : ''
}

const rateBuckets = new Map()

function isRateLimited(key, limit, windowMs, now = Date.now()) {
    const windowStart = Math.floor(now / windowMs)
    const bucketKey = `${key}:${windowStart}`
    const count = (rateBuckets.get(bucketKey) || 0) + 1
    rateBuckets.set(bucketKey, count)

    if (rateBuckets.size > 10000) {
        for (const existingKey of rateBuckets.keys()) {
            if (!existingKey.endsWith(`:${windowStart}`)) rateBuckets.delete(existingKey)
        }
    }
    return count > limit
}

function getRequestIp(req) {
    const forwarded = req.headers?.['x-forwarded-for']
    if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim()
    return req.ip || req.connection?.remoteAddress || 'unknown'
}

function createIosDeviceTokens({ prefix, appId, tokensCollection, installationsCollection, functionName }) {
    async function mint(userId, rawInstallationId, deps = {}) {
        const installationId = normalizeInstallationId(rawInstallationId)
        if (!userId || !installationId) throw new Error('A valid installation ID is required')

        const db = deps.db || admin.firestore()
        const now = deps.now || Date.now()
        const userDoc = await db.doc(`users/${userId}`).get()
        if (!userDoc.exists) throw new Error('User not found')

        const token = `${prefix}${(deps.randomBytes || crypto.randomBytes)(32).toString('hex')}`
        const tokenHash = hashValue(token)
        const installationHash = hashValue(installationId)
        const installationRef = db.doc(`${installationsCollection}/${installationHash}`)
        const tokenRef = db.doc(`${tokensCollection}/${tokenHash}`)

        await db.runTransaction(async transaction => {
            const installationDoc = await transaction.get(installationRef)
            const previousTokenHash = installationDoc.exists ? installationDoc.data()?.tokenHash : null

            if (previousTokenHash && previousTokenHash !== tokenHash) {
                transaction.set(
                    db.doc(`${tokensCollection}/${previousTokenHash}`),
                    { revoked: true, revokedAt: now },
                    { merge: true }
                )
            }

            transaction.set(tokenRef, {
                userId,
                installationHash,
                appId,
                tokenSuffix: token.slice(-4),
                revoked: false,
                createdAt: now,
                lastUsedAt: null,
            })
            transaction.set(installationRef, { userId, tokenHash, updatedAt: now })
        })

        return { token, endpointUrl: buildEndpointUrl(functionName, deps.projectId) }
    }

    async function revoke(userId, rawInstallationId, deps = {}) {
        const installationId = normalizeInstallationId(rawInstallationId)
        if (!userId || !installationId) return { success: false }

        const db = deps.db || admin.firestore()
        const now = deps.now || Date.now()
        const installationRef = db.doc(`${installationsCollection}/${hashValue(installationId)}`)

        return db.runTransaction(async transaction => {
            const installationDoc = await transaction.get(installationRef)
            if (!installationDoc.exists || installationDoc.data()?.userId !== userId) return { success: false }

            const tokenHash = installationDoc.data()?.tokenHash
            if (tokenHash) {
                transaction.set(
                    db.doc(`${tokensCollection}/${tokenHash}`),
                    { revoked: true, revokedAt: now },
                    { merge: true }
                )
            }
            transaction.delete(installationRef)
            return { success: true }
        })
    }

    async function resolve(token, deps = {}) {
        if (typeof token !== 'string' || !token.startsWith(prefix) || token.length > 200) return null

        const db = deps.db || admin.firestore()
        const tokenRef = db.doc(`${tokensCollection}/${hashValue(token)}`)
        const tokenDoc = await tokenRef.get()
        if (!tokenDoc.exists) return null

        const tokenData = tokenDoc.data() || {}
        if (tokenData.revoked || tokenData.appId !== appId || !tokenData.userId) return null

        const userDoc = await db.doc(`users/${tokenData.userId}`).get()
        if (!userDoc.exists) return null

        const now = deps.now || Date.now()
        if (!tokenData.lastUsedAt || now - tokenData.lastUsedAt > 5 * 60 * 1000) {
            tokenRef.set({ lastUsedAt: now }, { merge: true }).catch(() => null)
        }

        return { userId: tokenData.userId, userData: userDoc.data() || {}, tokenRef, tokenData }
    }

    return { mint, revoke, resolve }
}

module.exports = {
    buildEndpointUrl,
    createIosDeviceTokens,
    getRequestIp,
    hashValue,
    isRateLimited,
    normalizeInstallationId,
}
