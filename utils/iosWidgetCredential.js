import {
    beginIosWidgetCredentialProvisioning,
    getIosWidgetPlugin,
    isCurrentIosWidgetCredentialProvisioning,
} from './CapacitorShell'
import { mintIosWidgetToken } from './backends/firestore'
import { createIosDeviceCredentialProvisioner } from './iosDeviceCredential'

// PT-5866: the Home Screen widget's token can only read today's tasks and the latest chat messages
// (functions/IosWidget/iosWidget.js). It is not the share extension's token, which creates tasks.
const provision = createIosDeviceCredentialProvisioner({ functionName: 'iosWidgetTasks', label: 'iOS widget' })

export const ensureIosWidgetCredential = (userId, deps = {}) =>
    provision(userId, {
        plugin: deps.plugin || getIosWidgetPlugin(),
        beginProvisioning: deps.beginProvisioning || beginIosWidgetCredentialProvisioning,
        isCurrentProvisioning: deps.isCurrentProvisioning || isCurrentIosWidgetCredentialProvisioning,
        mintToken: deps.mintToken || mintIosWidgetToken,
    })
