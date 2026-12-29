// A scoped token that the signed-in web app stores for a native part of the iOS app: the Share Extension
// (iosShareExtensionCredential.js), the Home Screen widget (iosWidgetCredential.js) and the Apple Watch
// (iosWatchCredential.js).

// security audit 2026-11 (NV-33): the native part sends its token to the stored endpoint. A stored
// endpoint that is not the expected Alldone function (planted through the native bridge, say) is never kept
// just because the user id matches: it is replaced by a freshly minted credential. Keep in step with
// IosShareEndpointPolicy and WidgetEndpointPolicy in the iOS shell.
const TRUSTED_ENDPOINT_HOSTS = new Set([
    'europe-west1-alldonealeph.cloudfunctions.net',
    'europe-west1-alldonestaging.cloudfunctions.net',
])

export function isTrustedIosDeviceEndpoint(
    value,
    functionName,
    { allowEmulator = typeof __DEV__ !== 'undefined' && !!__DEV__ } = {}
) {
    let url
    try {
        url = new URL(String(value || ''))
    } catch (_) {
        return false
    }
    if (url.username || url.password || url.search || url.hash) return false
    if (url.protocol === 'https:' && !url.port && TRUSTED_ENDPOINT_HOSTS.has(url.hostname)) {
        return url.pathname === `/${functionName}`
    }
    return (
        allowEmulator &&
        url.protocol === 'http:' &&
        (url.hostname === 'localhost' || url.hostname === '127.0.0.1') &&
        url.port === '5001' &&
        url.pathname.endsWith(`/europe-west1/${functionName}`)
    )
}

async function provision({ userId, plugin, generation, isCurrent, mintToken, functionName, label }) {
    if (!isCurrent(generation)) return false

    const current = await plugin.getCredential()
    if (!isCurrent(generation)) return false
    if (
        current?.userId === userId &&
        current?.token &&
        isTrustedIosDeviceEndpoint(current?.endpointUrl, functionName)
    ) {
        return true
    }

    const installationId = current?.installationId
    if (!installationId) throw new Error(`The ${label} installation ID is unavailable`)

    const credential = await mintToken(installationId)
    if (!credential?.token || !credential?.endpointUrl) throw new Error(`The ${label} credential was not returned`)
    if (!isTrustedIosDeviceEndpoint(credential.endpointUrl, functionName)) {
        throw new Error(`The ${label} endpoint is not an Alldone endpoint`)
    }
    if (!isCurrent(generation)) return false

    await plugin.setCredential({
        installationId,
        userId,
        token: credential.token,
        endpointUrl: credential.endpointUrl,
    })
    return true
}

/**
 * @param {string} functionName the only function the native part may send its token to
 * @param {string} label for error messages
 * @returns {(userId: string, options: object) => Promise<boolean>}
 */
export function createIosDeviceCredentialProvisioner({ functionName, label }) {
    let queue = Promise.resolve()
    return (userId, { plugin, beginProvisioning, isCurrentProvisioning, mintToken }) => {
        if (!userId || !plugin) return Promise.resolve(false)
        const generation = beginProvisioning()
        const run = () =>
            provision({
                userId,
                plugin,
                generation,
                isCurrent: isCurrentProvisioning,
                mintToken,
                functionName,
                label,
            })
        const result = queue.then(run, run)
        // Serialize token rotations for this installation. The backend revokes the previous token whenever
        // it mints a new one, so parallel rotations could otherwise leave the client holding the loser of
        // that race.
        queue = result.catch(() => false)
        return result
    }
}
