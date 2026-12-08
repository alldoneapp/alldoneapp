import { writeBrowserHistory } from '../browserHistory'
import URLSystem from '../URLSystem'

/**
 * /settings/customizations
 */
export const URL_CUSTOMIZATIONS = 'SETTINGS_CUSTOMIZATIONS'

/**
 * /settings/profile
 */
export const URL_SETTINGS_PROFILE = 'SETTINGS_PROFILE'

/**
 * /settings/projects
 */
export const URL_SETTINGS_PROJECTS = 'SETTINGS_PROJECTS'

/**
 * /settings/projects/archived
 */
export const URL_SETTINGS_PROJECTS_ARCHIVED = 'SETTINGS_PROJECTS_ARCHIVED'

/**
 * /settings/projects/community
 */
export const URL_SETTINGS_PROJECTS_GUIDE = 'SETTINGS_PROJECTS_GUIDE'

/**
 * /settings/projects/following
 */
export const URL_SETTINGS_PROJECTS_FOLLOWING = 'SETTINGS_PROJECTS_FOLLOWING'

/**
 * /settings/invitations
 */
export const URL_SETTINGS_INVITATIONS = 'SETTINGS_INVITATIONS'

/**
 * /settings/statistics
 */
export const URL_SETTINGS_STATISTICS = 'SETTINGS_STATISTICS'

/**
 * /settings/happiness
 */
export const URL_SETTINGS_HAPPINESS = 'SETTINGS_HAPPINESS'

/**
 * /settings/meeting-time (AT-3137)
 */
export const URL_SETTINGS_MEETING_TIME = 'SETTINGS_MEETING_TIME'

/**
 * /settings/okrs
 */
export const URL_SETTINGS_OKRS = 'SETTINGS_OKRS'

/**
 * /settings/shortcuts
 */
export const URL_SETTINGS_SHORTCUTS = 'SETTINGS_SHORTCUTS'

/**
 * /settings/premium
 */
export const URL_SETTINGS_PREMIUM = 'SETTINGS_PREMIUM'

/**
 * /settings/export
 */
export const URL_SETTINGS_EXPORT = 'SETTINGS_EXPORT'

/**
 * /settings/mcp
 */
export const URL_SETTINGS_MCP = 'SETTINGS_MCP'

/**
 * /settings/integrations
 */
export const URL_SETTINGS_INTEGRATIONS = 'SETTINGS_INTEGRATIONS'

/**
 * /settings/skills
 */
export const URL_SETTINGS_SKILLS = 'SETTINGS_SKILLS'

/**
 * URL System for Settings
 */
class URLsSettings {
    /**
     * Replace the history url
     * @param urlConstant
     * @param data
     * @param params
     */
    static replace = (urlConstant, data = null, ...params) => {
        let urlPath = URLsSettings.getPath(urlConstant, ...params)

        URLSystem.setLastNavigationScreen(urlPath, true)

        writeBrowserHistory('replace', data, urlPath, () => URLsSettings.setTitle(urlConstant, false))
    }

    /**
     * Push a new state into the history url
     * @param urlConstant
     * @param data
     * @param params
     */
    static push = (urlConstant, data = null, ...params) => {
        let urlPath = URLsSettings.getPath(urlConstant, ...params)

        URLSystem.setLastNavigationScreen(urlPath)

        writeBrowserHistory('push', data, urlPath, () => URLsSettings.setTitle(urlConstant, false))
    }

    static getPath = (urlConstant, ...params) => {
        switch (urlConstant) {
            case URL_CUSTOMIZATIONS:
                return `settings/customizations`
            case URL_SETTINGS_PROFILE:
                return `settings/profile`
            case URL_SETTINGS_PROJECTS:
                return `settings/projects`
            case URL_SETTINGS_PROJECTS_ARCHIVED:
                return `settings/projects/archived`
            case URL_SETTINGS_PROJECTS_GUIDE:
                return `settings/projects/community`
            case URL_SETTINGS_PROJECTS_FOLLOWING:
                return `settings/projects/following`
            case URL_SETTINGS_INVITATIONS:
                return `settings/invitations`
            case URL_SETTINGS_STATISTICS:
                return `settings/statistics`
            case URL_SETTINGS_HAPPINESS:
                return `settings/happiness`
            case URL_SETTINGS_MEETING_TIME:
                return `settings/meeting-time`
            case URL_SETTINGS_OKRS:
                return `settings/okrs`
            case URL_SETTINGS_SHORTCUTS:
                return `settings/shortcuts`
            case URL_SETTINGS_PREMIUM:
                return `settings/premium`
            case URL_SETTINGS_EXPORT:
                return `settings/export`
            case URL_SETTINGS_MCP:
                return `settings/mcp`
            case URL_SETTINGS_INTEGRATIONS:
                return `settings/integrations`
            case URL_SETTINGS_SKILLS:
                return `settings/skills`
        }
    }

    static setTitle = (urlConstant, internal = false) => {
        const prefix = internal ? '' : 'Alldone.app - '
        let title = ''

        switch (urlConstant) {
            case URL_CUSTOMIZATIONS:
                title = `${prefix}User customizations`
                break
            case URL_SETTINGS_PROFILE:
                title = `${prefix}Settings - Profile`
                break
            case URL_SETTINGS_PROJECTS:
                title = `${prefix}Settings - Project list`
                break
            case URL_SETTINGS_PROJECTS_ARCHIVED:
                title = `${prefix}Settings - Archived Projects`
                break
            case URL_SETTINGS_PROJECTS_GUIDE:
                title = `${prefix}Settings - Communities`
                break
            case URL_SETTINGS_PROJECTS_FOLLOWING:
                title = `${prefix}Settings - Following Projects`
                break
            case URL_SETTINGS_INVITATIONS:
                title = `${prefix}Settings - Invitations`
                break
            case URL_SETTINGS_STATISTICS:
                title = `${prefix}Settings - Statistics`
                break
            case URL_SETTINGS_HAPPINESS:
                title = `${prefix}Settings - Happiness`
                break
            case URL_SETTINGS_MEETING_TIME:
                title = `${prefix}Settings - Meeting time`
                break
            case URL_SETTINGS_OKRS:
                title = `${prefix}Settings - OKRs`
                break
            case URL_SETTINGS_SHORTCUTS:
                title = `${prefix}Settings - Shortcuts`
                break
            case URL_SETTINGS_PREMIUM:
                title = `${prefix}Settings - Premium`
                break
            case URL_SETTINGS_EXPORT:
                title = `${prefix}Settings - Export`
                break
            case URL_SETTINGS_MCP:
                title = `${prefix}Settings - MCP`
                break
            case URL_SETTINGS_INTEGRATIONS:
                title = `${prefix}Settings - Integrations`
                break
            case URL_SETTINGS_SKILLS:
                title = `${prefix}Settings - AI Skills`
                break
        }

        if (internal) {
            return title
        } else if (title) {
            document.title = title
        }
    }
}

export default URLsSettings
