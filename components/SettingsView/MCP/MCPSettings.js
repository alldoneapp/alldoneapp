import React, { useEffect, useState } from 'react'
import { StyleSheet, View, Text } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import global, { colors } from '../../styles/global'
import Button from '../../UIControls/Button'
import Switch from '../../UIControls/Switch'
import URLsSettings, { URL_SETTINGS_MCP } from '../../../URLSystem/Settings/URLsSettings'
import { translate, useTranslator } from '../../../i18n/TranslationService'
import { copyTextToClipboard } from '../../../utils/HelperFunctions'
import { setUserBrowserAgentToolsEnabled, setUserMCPSettings } from '../../../utils/backends/Users/usersFirestore'
import { storeLoggedUser } from '../../../redux/actions'
import { TOOL_LABEL_BY_KEY } from '../../AssistantDetailedView/Customizations/ToolsAccess/toolOptions'

import { themed } from '../../../Themes/colorMode'

// Tools exposed over MCP, in display order. Keep in sync with
// MCP_DELEGATED_ASSISTANT_TOOLS in functions/MCP/mcpServerSimple.js — that constant
// is the server-side source of truth for what the MCP server actually serves.
const MCP_TOOL_KEYS = [
    'create_task',
    'update_task',
    'move_task_workflow_step',
    'get_tasks',
    'get_focus_task',
    'create_note',
    'update_note',
    'get_notes',
    'get_artifacts',
    'read_artifact',
    'create_artifact',
    'update_artifact',
    'delete_artifact',
    'read_knowledge_page',
    'search_knowledge',
    'correct_knowledge_page',
    'undo_knowledge_correction',
    'save_knowledge_contribution',
    'remove_knowledge_contribution',
    'add_knowledge_document',
    'remove_knowledge_document',
    'load_skill',
    'update_contact',
    'delete_contact',
    'get_contacts',
    'search',
    'get_chats',
    'get_user_projects',
    'get_updates',
    'add_chat_comment',
    'update_project_description',
    'update_user_description',
    'update_heartbeat_settings',
    'get_goals',
    'create_goal',
    'update_goal',
    'update_milestone',
    'get_project_okrs',
    'create_okr',
    'update_okr',
    'get_project_happiness',
    'get_inbox_days',
    'get_day_plan',
    'show_day_plan_card',
    'update_user_memory',
    'web_search',
    'fetch_url',
    'find_profile_photo',
    'get_route_info',
    'get_local_recommendations',
    'get_weather',
    'browser_navigate',
    'browser_inspect',
    'browser_click',
    'browser_type',
    'browser_wait',
    'browser_screenshot',
    'execute_task_in_vm',
    'get_vm_job',
    'ask_assistant',
    'get_chat_attachment',
    'read_chat_document',
    'search_chat_document',
    'list_recent_chat_media',
    'search_gmail',
    'get_gmail_attachment',
    'create_gmail_draft',
    'create_gmail_reply_draft',
    'update_gmail_draft',
    'update_gmail_email',
    'correct_email_classification',
    'find_calendar_availability',
    'search_calendar_events',
    'create_calendar_event',
    'update_calendar_event',
    'delete_calendar_event',
    'get_public_booking_page',
    'find_public_booking_times',
    'book_public_meeting',
    'create_project',
    'add_contact_statuses',
    'create_assistant',
    'update_assistant',
    'create_assistant_task',
    'get_assistant_tasks',
    'update_assistant_task',
]

// MCP lists the artifact and browser tools one by one; in an assistant's Tools Access each family is
// a single permission, so they have no label of their own there, and so is the scheduled-task family
// (`assistant_tasks`). The wiki tools have no Tools Access entry at all (an assistant gets them with
// the wiki), and neither do the remaining workspace setup tools (create_project, add_contact_statuses,
// create_assistant, update_assistant), which only MCP clients get so far
// (functions/MCP/mcpWorkspaceSetupTools.js). The three booking-link tools are one Tools Access key
// for assistants (`public_booking`) and one switch each here.
const MCP_TOOL_LABELS = {
    read_chat_document: 'Read chat document',
    search_chat_document: 'Search chat document',
    move_task_workflow_step: 'Move task through workflow',
    browser_navigate: 'Open a web page',
    browser_inspect: 'Look at a web page',
    browser_click: 'Click on a web page',
    browser_type: 'Type on a web page',
    browser_wait: 'Wait for a web page',
    browser_screenshot: 'Take a screenshot of a web page',
    get_artifacts: 'List artifacts',
    read_artifact: 'Read artifact',
    create_artifact: 'Create artifact',
    update_artifact: 'Update artifact',
    read_knowledge_page: 'Read wiki page',
    correct_knowledge_page: 'Correct wiki page',
    undo_knowledge_correction: 'Undo wiki correction',
    search_knowledge: 'Search the project wiki',
    save_knowledge_contribution: 'Save knowledge to the wiki',
    remove_knowledge_contribution: 'Remove saved knowledge from the wiki',
    create_project: 'Create project',
    add_contact_statuses: 'Add contact statuses',
    create_assistant: 'Create assistant',
    update_assistant: 'Update assistant',
    create_assistant_task: 'Create scheduled assistant task',
    get_assistant_tasks: 'List scheduled assistant tasks',
    update_assistant_task: 'Update scheduled assistant task',
    get_vm_job: 'Check a VM job',
    ask_assistant: 'Ask an assistant',
    add_knowledge_document: 'Add a document to the wiki',
    remove_knowledge_document: 'Remove a document from the wiki',
    load_skill: 'Load an assistant skill',
    get_public_booking_page: 'Read a booking link',
    find_public_booking_times: 'Find times on a booking link',
    book_public_meeting: 'Book a meeting on a booking link',
}

// What a user can paste into a browser agent that runs JavaScript but has no WebMCP support.
export const BROWSER_AGENT_EXAMPLE = "await alldone.listTools()\nawait alldone.callTool('get_tasks', {})"

// Derive the MCP server URL from the host the user is currently on so it is
// always correct for the environment (my.alldone.app, mystaging.alldone.app, …).
// The server itself is exposed at the /mcpServer path (see firebase.json rewrites).
const getMcpServerUrl = () => {
    try {
        if (typeof window !== 'undefined' && window.location && window.location.origin) {
            return `${window.location.origin}/mcpServer`
        }
    } catch (e) {}
    return 'https://my.alldone.app/mcpServer'
}

export default function MCPSettings() {
    useTranslator()
    const dispatch = useDispatch()
    const mobile = useSelector(state => state.isMiddleScreen)
    const loggedUser = useSelector(state => state.loggedUser)
    const [copied, setCopied] = useState(false)
    const serverUrl = getMcpServerUrl()

    const mcpEnabled = loggedUser.mcpEnabled !== false
    const disabledTools = Array.isArray(loggedUser.mcpDisabledTools) ? loggedUser.mcpDisabledTools : []
    const disabledSet = new Set(disabledTools)
    const browserAgentEnabled = loggedUser.browserAgentToolsEnabled !== false

    useEffect(() => {
        URLsSettings.push(URL_SETTINGS_MCP)
    }, [])

    const onCopy = () => {
        copyTextToClipboard(serverUrl)
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
    }

    // Optimistically update redux so the UI reflects the change immediately, then
    // persist to the user doc (which the MCP server reads on its next request).
    const persistMcpSettings = (enabled, nextDisabledTools) => {
        dispatch(storeLoggedUser({ ...loggedUser, mcpEnabled: enabled, mcpDisabledTools: nextDisabledTools }))
        setUserMCPSettings(loggedUser.uid, enabled, nextDisabledTools)
    }

    const setMcpEnabled = enabled => persistMcpSettings(enabled, disabledTools)

    const setBrowserAgentEnabled = enabled => {
        dispatch(storeLoggedUser({ ...loggedUser, browserAgentToolsEnabled: enabled }))
        setUserBrowserAgentToolsEnabled(loggedUser.uid, enabled)
    }

    const setToolEnabled = (toolKey, enabled) => {
        const next = new Set(disabledTools)
        if (enabled) next.delete(toolKey)
        else next.add(toolKey)
        persistMcpSettings(mcpEnabled, Array.from(next))
    }

    const setAllToolsEnabled = enabled => persistMcpSettings(mcpEnabled, enabled ? [] : [...MCP_TOOL_KEYS])

    const renderStep = (index, text) => (
        <View style={localStyles.step} key={`step-${index}`}>
            <Text style={localStyles.stepNumber}>{index}</Text>
            <Text style={localStyles.stepText}>{translate(text)}</Text>
        </View>
    )

    const renderBullet = text => (
        <View style={localStyles.bullet} key={text}>
            <View style={localStyles.bulletDot} />
            <Text style={localStyles.stepText}>{translate(text)}</Text>
        </View>
    )

    return (
        <View style={localStyles.container}>
            <Text style={localStyles.headerText}>{translate('Connect Alldone via MCP')}</Text>
            <Text style={localStyles.intro}>
                {translate(
                    'Use Alldone from Claude, Codex, and other AI assistants that speak the Model Context Protocol (MCP). Connect once, then your assistant can create and update your tasks, notes, goals and contacts, search your projects, and work with your Gmail and Calendar — all inside your Alldone account.'
                )}
            </Text>

            <View style={localStyles.card}>
                <Text style={localStyles.cardLabel}>{translate('MCP server URL')}</Text>
                <View style={[localStyles.urlRow, mobile && localStyles.urlRowMobile]}>
                    <View style={[localStyles.urlBox, mobile && localStyles.urlBoxMobile]}>
                        <Text style={localStyles.urlText} selectable>
                            {serverUrl}
                        </Text>
                    </View>
                    <Button
                        type={copied ? 'secondary' : 'primary'}
                        title={translate(copied ? 'Copied' : 'Copy')}
                        onPress={onCopy}
                        buttonStyle={mobile ? localStyles.copyButtonMobile : localStyles.copyButton}
                    />
                </View>
                <Text style={localStyles.cardHelp}>
                    {translate(
                        'Add this URL as a remote MCP server in your client, then sign in with your Alldone account to authorize access.'
                    )}
                </Text>
            </View>

            <Text style={localStyles.sectionTitle}>{translate('MCP access')}</Text>
            <View style={localStyles.card}>
                <View style={localStyles.switchRow}>
                    <Text style={localStyles.switchLabel}>{translate('Enable MCP access')}</Text>
                    <Switch
                        active={mcpEnabled}
                        activeSwitch={() => setMcpEnabled(true)}
                        deactiveSwitch={() => setMcpEnabled(false)}
                    />
                </View>
                <Text style={localStyles.cardHelp}>
                    {translate(
                        'When this is off, no MCP client can use Alldone tools with your account — even one that is already connected.'
                    )}
                </Text>
            </View>

            <View style={[localStyles.card, !mcpEnabled && localStyles.cardDisabled]} testID="mcp-browser-agents">
                <View style={localStyles.switchRow}>
                    <Text style={localStyles.switchLabel}>{translate('Browser agents (WebMCP & JavaScript)')}</Text>
                    <Switch
                        active={mcpEnabled && browserAgentEnabled}
                        activeSwitch={() => setBrowserAgentEnabled(true)}
                        deactiveSwitch={() => setBrowserAgentEnabled(false)}
                        disabled={!mcpEnabled}
                    />
                </View>
                <Text style={localStyles.cardHelp}>
                    {translate(
                        'AI assistants that operate your browser (for example Gemini in Chrome, Claude in Chrome or ChatGPT agent) can use the same tools in this tab without a connector. Browsers with WebMCP discover them automatically; other agents can call window.alldone from JavaScript. They act as the account signed in to this tab, and only with the tools allowed below.'
                    )}
                </Text>
                <View style={[localStyles.urlBox, localStyles.codeBox]}>
                    <Text style={localStyles.urlText} selectable>
                        {BROWSER_AGENT_EXAMPLE}
                    </Text>
                </View>
            </View>

            <View style={[localStyles.card, !mcpEnabled && localStyles.cardDisabled]}>
                <View style={localStyles.toolsHeader}>
                    <Text style={localStyles.clientTitle}>{translate('Allowed tools')}</Text>
                    <View style={localStyles.toolsHeaderActions}>
                        <Button
                            type={'ghost'}
                            title={translate('Enable all')}
                            onPress={() => setAllToolsEnabled(true)}
                            disabled={!mcpEnabled}
                        />
                        <Button
                            type={'ghost'}
                            title={translate('Disable all')}
                            onPress={() => setAllToolsEnabled(false)}
                            disabled={!mcpEnabled}
                        />
                    </View>
                </View>
                <Text style={localStyles.cardHelp}>
                    {translate('Choose which tools your connected MCP clients are allowed to use.')}
                </Text>
                <View style={localStyles.toolsList}>
                    {MCP_TOOL_KEYS.map(toolKey => (
                        <View style={localStyles.toolRow} key={toolKey}>
                            <Text style={localStyles.toolLabel} numberOfLines={1}>
                                {translate(TOOL_LABEL_BY_KEY[toolKey] || MCP_TOOL_LABELS[toolKey] || toolKey)}
                            </Text>
                            <Switch
                                active={mcpEnabled && !disabledSet.has(toolKey)}
                                activeSwitch={() => setToolEnabled(toolKey, true)}
                                deactiveSwitch={() => setToolEnabled(toolKey, false)}
                                disabled={!mcpEnabled}
                            />
                        </View>
                    ))}
                </View>
            </View>

            <Text style={localStyles.sectionTitle}>{translate('How to connect')}</Text>

            <View style={localStyles.card}>
                <Text style={localStyles.clientTitle}>{translate('Claude')}</Text>
                {renderStep(1, 'Open Settings and go to Connectors (Claude web or desktop).')}
                {renderStep(2, 'Choose “Add custom connector”.')}
                {renderStep(3, 'Paste the server URL above and confirm.')}
                {renderStep(4, 'Sign in with your Alldone account in the browser window that opens.')}
            </View>

            <View style={localStyles.card}>
                <Text style={localStyles.clientTitle}>{translate('Codex')}</Text>
                {renderStep(
                    1,
                    'Add Alldone as a remote MCP server in your Codex configuration, using the server URL above.'
                )}
                {renderStep(
                    2,
                    'Run a command that uses a tool (for example, “add a task”). Codex opens a browser to authorize with your Alldone account on first use.'
                )}
            </View>

            <View style={localStyles.card}>
                <Text style={localStyles.clientTitle}>{translate('Other MCP clients')}</Text>
                {renderStep(1, 'Any client that supports remote MCP servers over HTTP with OAuth can connect.')}
                {renderStep(
                    2,
                    'Add a new remote (custom) MCP server with the URL above and authorize with your Alldone account.'
                )}
            </View>

            <Text style={localStyles.sectionTitle}>{translate('What your assistant can do')}</Text>
            <View style={localStyles.card}>
                {renderBullet('Create and manage tasks, notes, goals, OKRs and project happiness')}
                {renderBullet('Find and update contacts and search across all your projects')}
                {renderBullet('Draft and send Gmail, and manage Google Calendar events and availability')}
                {renderBullet('Search the web, look up routes, set your focus task and remember key facts')}
            </View>

            <View style={[localStyles.card, localStyles.securityCard]}>
                <Text style={localStyles.clientTitle}>{translate('Security')}</Text>
                <Text style={localStyles.cardHelp}>
                    {translate(
                        'Access uses OAuth 2.0 and acts as you — it can only see and change what your Alldone account already can. You can revoke access at any time from your MCP client.'
                    )}
                </Text>
            </View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flex: 1,
        maxWidth: 760,
        paddingBottom: 40,
    },
    headerText: {
        ...global.title6,
        marginTop: 32,
        marginBottom: 12,
    },
    intro: {
        ...global.body1,
        color: colors.Text02,
        marginBottom: 24,
    },
    sectionTitle: {
        ...global.subtitle1,
        color: colors.Text01,
        marginTop: 12,
        marginBottom: 12,
    },
    card: {
        backgroundColor: colors.Surface,
        borderRadius: 16,
        padding: 24,
        borderWidth: 1,
        borderColor: colors.Text03,
        marginBottom: 16,
    },
    securityCard: {
        marginTop: 12,
    },
    cardDisabled: {
        opacity: 0.5,
    },
    switchRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    switchLabel: {
        ...global.subtitle2,
        color: colors.Text01,
        flex: 1,
        marginRight: 16,
    },
    toolsHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    toolsHeaderActions: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    toolsList: {
        marginTop: 16,
    },
    toolRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 8,
        borderTopWidth: 1,
        borderTopColor: colors.Grey300,
    },
    toolLabel: {
        ...global.body1,
        color: colors.Text02,
        flex: 1,
        marginRight: 16,
    },
    cardLabel: {
        ...global.subtitle2,
        color: colors.Text01,
        marginBottom: 12,
    },
    clientTitle: {
        ...global.subtitle2,
        color: colors.Text01,
        marginBottom: 16,
    },
    urlRow: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    urlRowMobile: {
        flexDirection: 'column',
        alignItems: 'stretch',
    },
    urlBox: {
        flex: 1,
        backgroundColor: themed.Surface,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.Grey400,
        paddingHorizontal: 12,
        paddingVertical: 10,
        marginRight: 12,
    },
    codeBox: {
        flex: 0,
        marginRight: 0,
        marginTop: 12,
    },
    urlBoxMobile: {
        marginRight: 0,
        marginBottom: 12,
    },
    urlText: {
        ...global.body1,
        color: colors.Primary400,
        fontFamily: 'monospace',
    },
    copyButton: {
        minWidth: 96,
    },
    copyButtonMobile: {
        alignSelf: 'flex-start',
        minWidth: 96,
    },
    cardHelp: {
        ...global.caption,
        color: colors.Text02,
        marginTop: 12,
    },
    step: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        marginBottom: 10,
    },
    stepNumber: {
        ...global.caption,
        color: 'white',
        backgroundColor: colors.Primary400,
        width: 20,
        height: 20,
        borderRadius: 10,
        textAlign: 'center',
        lineHeight: 20,
        marginRight: 12,
        overflow: 'hidden',
    },
    bullet: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        marginBottom: 10,
    },
    bulletDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: colors.Primary400,
        marginTop: 7,
        marginRight: 14,
        marginLeft: 7,
    },
    stepText: {
        ...global.body2,
        color: colors.Text02,
        flex: 1,
    },
})
