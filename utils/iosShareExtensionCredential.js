import {
    beginIosShareCredentialProvisioning,
    getIosShareExtensionPlugin,
    isCurrentIosShareCredentialProvisioning,
} from './CapacitorShell'
import { mintIosShareExtensionToken } from './backends/firestore'
import { createIosDeviceCredentialProvisioner, isTrustedIosDeviceEndpoint } from './iosDeviceCredential'

const FUNCTION_NAME = 'iosShareTask'
const provision = createIosDeviceCredentialProvisioner({
    functionName: FUNCTION_NAME,
    label: 'iOS share extension',
})

export const isTrustedIosShareEndpoint = (value, options) => isTrustedIosDeviceEndpoint(value, FUNCTION_NAME, options)

export const ensureIosShareExtensionCredential = (userId, deps = {}) =>
    provision(userId, {
        plugin: deps.plugin || getIosShareExtensionPlugin(),
        beginProvisioning: deps.beginProvisioning || beginIosShareCredentialProvisioning,
        isCurrentProvisioning: deps.isCurrentProvisioning || isCurrentIosShareCredentialProvisioning,
        mintToken: deps.mintToken || mintIosShareExtensionToken,
    })
