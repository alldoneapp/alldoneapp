const childProcess = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const mockSendWhatsAppMessageWithConversationLink = jest.fn()
const mockMirrorAssistantResultToWhatsAppDailyTopic = jest.fn(async () => ({ mirrored: true, reason: 'stored' }))
const originalCloudRunJob = process.env.CLOUD_RUN_JOB
process.env.CLOUD_RUN_JOB = 'vm-job-runner'
const mockDeductGold = jest.fn()
const mockRefundGold = jest.fn()
const mockGetObjectFollowersIds = jest.fn()
const mockCreateInitialStatusMessage = jest.fn()
const mockResolveWorkflowRunsForSettledVmJob = jest.fn(async () => 1)
const mockFirestore = jest.fn(() => ({
    doc: jest.fn(),
}))
mockFirestore.Timestamp = { now: jest.fn(() => ({ seconds: 123, nanoseconds: 0 })) }
mockFirestore.FieldValue = { increment: jest.fn(value => ({ __op: 'increment', value })) }

jest.mock('firebase-admin', () => ({
    firestore: mockFirestore,
}))

jest.mock('firebase-admin/firestore', () => ({
    FieldValue: mockFirestore.FieldValue,
    Timestamp: mockFirestore.Timestamp,
}))

jest.mock('../Feeds/globalFeedsHelper', () => ({
    getObjectFollowersIds: mockGetObjectFollowersIds,
}))

jest.mock('../Utils/HelperFunctionsCloud', () => ({
    ASSISTANT_LAST_COMMENT_ALL_PROJECTS_KEY: 'allProjects',
    OPEN_STEP: -1,
    DONE_STEP: -2,
    FEED_PUBLIC_FOR_ALL: 0,
    STAYWARD_COMMENT: 2,
    getBaseUrl: jest.fn(() => 'https://app.alldone.test'),
}))

jest.mock('../envFunctionsHelper', () => ({
    getEnvFunctions: jest.fn(() => ({})),
}))

jest.mock('./vmJob', () => ({
    VM_JOB_GOLD_SOURCE: 'vm_execution',
    VM_JOB_GOLD_REFUND_SOURCE: 'vm_execution_refund',
    VM_GOLD_PER_MINUTE: 10,
    VM_TOKENS_PER_GOLD: 100,
    getAgentLabel: jest.fn(agent => (agent === 'codex' ? 'Codex' : 'Claude')),
    formatAgentRunSuffix: (model, effort) => {
        const parts = []
        if (model) {
            const opusVersion = /^claude-opus-(\d+)(?:-(\d+))?/.exec(model)
            parts.push(
                model === 'opus'
                    ? 'Opus latest; resolving version…'
                    : opusVersion
                      ? `Opus ${opusVersion[1]}.${opusVersion[2] || '0'}`
                      : model
            )
        }
        if (effort) parts.push(`${effort} effort`)
        return parts.length ? ` (${parts.join(' · ')})` : ''
    },
    // Mirrors the real signature, including the credentialLabel override the OpenRouter BYOK route
    // depends on (AT-2230) — a stub that silently drops it would make this file's header tests lie.
    formatVmBillingStatus: (agentLabel, credentialMode, _agentModel = '', _tokensPerGold = 0, credentialLabel = '') => {
        const mode = typeof credentialMode === 'boolean' ? (credentialMode ? 'subscription' : 'api') : credentialMode
        if (mode === 'subscription') return `🔐 Using your ${agentLabel} subscription. VM tokens will not cost Gold.`
        if (mode === 'byok') return `🔐 Using your personal ${credentialLabel || agentLabel} API key.`
        return '🔑 Using Alldone API billing. VM tokens will cost Gold.'
    },
    DEFAULT_CLAUDE_MODEL: 'opus',
    DEFAULT_CODEX_MODEL: 'gpt-6.2-sol',
    DEFAULT_CLAUDE_EFFORT_LEVEL: 'high',
    DEFAULT_CODEX_REASONING_EFFORT: 'medium',
}))

jest.mock('../Services/TwilioWhatsAppService', () =>
    jest.fn().mockImplementation(() => ({
        sendWhatsAppMessageWithConversationLink: mockSendWhatsAppMessageWithConversationLink,
    }))
)

jest.mock('../WhatsApp/whatsAppResultMirror', () => ({
    mirrorAssistantResultToWhatsAppDailyTopic: (...args) => mockMirrorAssistantResultToWhatsAppDailyTopic(...args),
}))

jest.mock('../Gold/goldHelper', () => ({
    deductGold: mockDeductGold,
    refundGold: mockRefundGold,
}))

jest.mock('./assistantStatusHelper', () => ({
    createInitialStatusMessage: mockCreateInitialStatusMessage,
}))

jest.mock('../Tasks/workflowAiStep', () => ({
    resolveWorkflowRunsForSettledVmJob: mockResolveWorkflowRunsForSettledVmJob,
}))

const mockSendEmailResultNotice = jest.fn(async () => ({ success: true, messageId: '<out@x>' }))
jest.mock('../Email/emailResultNotice', () => ({
    ...jest.requireActual('../Email/emailResultNotice'),
    sendEmailResultNotice: (...args) => mockSendEmailResultNotice(...args),
}))

// AT-3074: Anna's summary for notices outside the task thread.
const mockSummarizeVmResultForChat = jest.fn(async () => '')
jest.mock('./vmResultSummary', () => ({
    summarizeVmResultForChat: (...args) => mockSummarizeVmResultForChat(...args),
}))

const { __private__ } = require('./vmJobRunner')

afterAll(() => {
    if (originalCloudRunJob === undefined) delete process.env.CLOUD_RUN_JOB
    else process.env.CLOUD_RUN_JOB = originalCloudRunJob
})

describe('VM workflow completion handoff', () => {
    beforeEach(() => {
        mockResolveWorkflowRunsForSettledVmJob.mockClear()
    })

    test('re-reads the terminal job and immediately resolves its parked workflow', async () => {
        const pendingRef = {
            get: jest.fn(async () => ({
                exists: true,
                data: () => ({
                    kind: 'vm_job',
                    projectId: 'mutable-project',
                    objectType: 'tasks',
                    objectId: 'mutable-task',
                    status: 'completed',
                }),
            })),
        }
        const immutableContext = {
            correlationId: 'vm-1',
            kind: 'vm_job',
            projectId: 'project-1',
            objectType: 'tasks',
            objectId: 'task-1',
            assistantId: 'assistant-1',
            callbackContext: {
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
            },
        }

        await expect(__private__.resolveWorkflowAfterVmJobSettlement(pendingRef, immutableContext)).resolves.toBe(1)
        expect(mockResolveWorkflowRunsForSettledVmJob).toHaveBeenCalledWith(
            expect.objectContaining({
                correlationId: 'vm-1',
                projectId: 'project-1',
                objectId: 'task-1',
                status: 'completed',
            })
        )
    })
})

describe('VM runner prompt', () => {
    const baseVmJob = {
        taskType: 'prototype',
        objective: 'Check whether the repo needs a code change.',
    }

    test('tells text-only jobs not to create an output artifact', () => {
        const prompt = __private__.buildAgentPrompt({
            ...baseVmJob,
            taskType: 'research',
            objective: 'Answer in chat.',
        })

        expect(prompt).toContain('Do not create an output file just to return a normal text/chat answer')
        expect(prompt).toContain('Put the answer directly in your final message unless the user asked for a file')
    })

    test('keeps task-thread delivery owned by the invoking assistant host', () => {
        const prompt = __private__.buildAgentPrompt(baseVmJob)

        expect(prompt).toContain('The VM host owns all task-thread delivery')
        expect(prompt).toContain(
            'Do not use an Alldone app, MCP tool, API, or task-update/comment tool to post your result'
        )
        expect(prompt).toContain('Return normal output in your final message')
        expect(prompt).toContain('ask through the native interaction mechanism')
    })

    test('only asks for a GitHub pull request when repository files changed', () => {
        const prompt = __private__.buildAgentPrompt(baseVmJob, {
            enabled: true,
            provider: 'github',
            baseBranch: 'main',
        })

        expect(prompt).toContain(
            'Only deliver the work as a GitHub Pull Request when you actually changed repository files'
        )
        expect(prompt).toContain('If there is no repository diff, do NOT commit, push, or open a Pull/Merge Request')
        expect(prompt).toContain(
            'If you made no repository changes, your final message MUST say that no Pull Request was opened'
        )
        expect(prompt).toContain('Repository dependencies may already be pre-installed at /home/user/repo/node_modules')
        expect(prompt).toContain(
            'if /home/user/repo/node_modules already exists and the lockfile is unchanged, skip installation entirely'
        )
        expect(prompt).toContain(
            'Only install when the requested change or a necessary lint/test/build verification actually requires it, and never for explanation-only work'
        )
        expect(prompt).toContain('use the INCREMENTAL installer (npm install / yarn install / pnpm install)')
        expect(prompt).toContain('do NOT run a clean install (npm ci')
        expect(prompt).not.toContain('runner has already performed a best-effort dependency install')
        expect(prompt).toContain('retry before reporting failure')
    })

    test('only asks for a GitLab merge request when repository files changed', () => {
        const prompt = __private__.buildAgentPrompt(baseVmJob, {
            enabled: true,
            provider: 'gitlab',
            baseBranch: 'main',
        })

        expect(prompt).toContain(
            'Only deliver the work as a GitLab Merge Request when you actually changed repository files'
        )
        expect(prompt).toContain('If there is no repository diff, do NOT commit, push, or open a Pull/Merge Request')
        expect(prompt).toContain(
            'If you made no repository changes, your final message MUST say that no Merge Request was opened'
        )
    })

    test('includes BigQuery and Cloud Monitoring read-only capabilities and REST recipes in the GCP prompt', () => {
        const prompt = __private__.buildAgentPrompt(baseVmJob, null, {
            enabled: true,
            gcpProjectId: 'alldonealeph',
            capabilities: ['firestore.read', 'logging.read', 'bigquery.read', 'monitoring.read'],
        })

        expect(prompt).toContain('BigQuery (datasets & read-only SQL queries)')
        expect(prompt).toContain('Cloud Monitoring (metric descriptors & time series)')
        expect(prompt).toContain('https://bigquery.googleapis.com/bigquery/v2/projects/$GOOGLE_CLOUD_PROJECT/queries')
        expect(prompt).toContain('https://monitoring.googleapis.com/v3/projects/$GOOGLE_CLOUD_PROJECT/timeSeries')
    })

    test('renders live activity with the selected VM agent', () => {
        expect(__private__.renderVmWorkingHeader('Codex')).toBe('🖥️ Working with Codex in a VM…')
        expect(__private__.renderActivityLog(['💻 npm run lint'], 'Claude')).toContain(
            '🖥️ Working with Claude in a VM…'
        )
    })

    // AT-2230 BYOK: the live header names the KEY SLOT, not the harness. An OpenRouter run is driven
    // by the Codex agent, so "your personal Codex API key" would point the user at the wrong
    // Settings card the moment the key stops working.
    test('the live header names the OpenRouter key slot for an OpenRouter run', () => {
        expect(
            __private__.renderVmWorkingHeader('Codex', { model: 'openrouter:deepseek/deepseek-chat' }, 'byok')
        ).toContain('your personal Codex API key')
        expect(
            __private__.renderVmWorkingHeader(
                'Codex',
                { model: 'openrouter:deepseek/deepseek-chat' },
                'byok',
                'OpenRouter'
            )
        ).toContain('your personal OpenRouter API key')
        expect(
            __private__.renderActivityLog(['💻 npm run lint'], 'Codex', { model: '' }, 'byok', 'OpenRouter')
        ).toContain('your personal OpenRouter API key')
    })

    test('an Alldone Gold header is unchanged and quotes no rate (the launch comment owns that)', () => {
        const header = __private__.renderVmWorkingHeader('Codex', { model: 'gpt-6.1-sol' }, 'api')
        expect(header).toContain('Using Alldone API billing')
        // Re-deriving a rate here could print a number different from the one frozen on the job.
        expect(header).not.toContain('Sol rate')
    })

    test('preserves complete multiline Claude progress updates', () => {
        const progressText = `First line\n\n${'Complete Claude update. '.repeat(20).trim()}`
        const state = { activity: [], finalResult: '', assistantText: '', usage: null }

        __private__.appendClaudeActivity(
            {
                type: 'assistant',
                message: { content: [{ type: 'text', text: `  ${progressText}  ` }] },
            },
            state
        )

        expect(state.activity).toEqual([`💬 ${progressText}`])
        expect(__private__.renderActivityLog(state.activity, 'Claude')).toContain(progressText)
    })

    test('preserves complete Codex progress and reasoning updates', () => {
        const progressText = `Codex update\n${'All details stay visible. '.repeat(20).trim()}`
        const reasoningText = `Reasoning summary\n${'No detail is removed. '.repeat(20).trim()}`
        const state = { activity: [], finalResult: '', assistantText: '', usage: null }

        __private__.appendCodexActivity(
            { type: 'item.completed', item: { type: 'agent_message', text: progressText } },
            state
        )
        __private__.appendCodexActivity(
            { type: 'item.completed', item: { type: 'reasoning', text: reasoningText } },
            state
        )

        expect(state.activity).toEqual([`💬 ${progressText}`, `💭 ${reasoningText}`])
        expect(__private__.renderActivityLog(state.activity, 'Codex')).toContain(progressText)
        expect(__private__.renderActivityLog(state.activity, 'Codex')).toContain(reasoningText)
    })

    test('header includes the model and effort the agent is running with', () => {
        expect(
            __private__.renderVmWorkingHeader('Claude', {
                model: 'opus',
                resolvedModel: 'claude-opus-5',
                effort: 'high',
            })
        ).toBe('🖥️ Working with Claude (Opus 5.0 · high effort) in a VM…')
        expect(
            __private__.renderActivityLog(['💻 npm run lint'], 'Codex', { model: 'gpt-5.5', effort: 'medium' })
        ).toBe('🖥️ Working with Codex (gpt-5.5 · medium effort) in a VM…\n\n💻 npm run lint')
    })

    test('header omits the suffix when neither model nor effort is known', () => {
        expect(__private__.renderVmWorkingHeader('Claude', { model: '', effort: '' })).toBe(
            '🖥️ Working with Claude in a VM…'
        )
    })

    test('header identifies personal API-key routing without exposing a key', () => {
        const header = __private__.renderVmWorkingHeader('Claude', { model: 'claude-opus-5', effort: 'high' }, 'byok')
        expect(header).toContain('Using your personal Claude API key')
        expect(header).not.toContain('sk-')
    })

    test('resolveAgentRunDetails falls back to per-agent defaults when the job omits them', () => {
        expect(__private__.resolveAgentRunDetails({ agent: 'claude' })).toEqual({ model: 'opus', effort: 'high' })
        expect(__private__.resolveAgentRunDetails({ agent: 'codex' })).toEqual({
            model: 'gpt-6.2-sol',
            effort: 'medium',
        })
    })

    test('resolveAgentRunDetails uses explicit job values when present', () => {
        expect(
            __private__.resolveAgentRunDetails({ agent: 'codex', agentModel: 'gpt-5.4', agentReasoningEffort: 'low' })
        ).toEqual({ model: 'gpt-5.4', effort: 'low' })
    })

    test('resolveAgentRunDetails preserves the moving Opus alias before execution', () => {
        expect(
            __private__.resolveAgentRunDetails({
                agent: 'claude',
                agentModel: 'opus',
                agentReasoningEffort: 'high',
            })
        ).toEqual({ model: 'opus', effort: 'high' })
    })

    test('passes the moving Opus alias unchanged to automatic Claude runs', () => {
        const command = __private__.buildClaudeRunCommand(false, 'opus', 'high')
        expect(command).toContain('--model opus')
        expect(command).not.toContain('claude-opus-5')
    })

    // A pending wakeup kept a finished run open (AT-3061): automatic runs must not schedule one.
    test.each([false, true])('blocks scheduling tools in automatic Claude runs (resume: %s)', isResume => {
        const command = __private__.buildClaudeRunCommand(isResume, 'opus', 'high')
        expect(command).toContain("--disallowedTools 'ScheduleWakeup,CronCreate,CronDelete,CronList,RemoteTrigger' -p ")
    })

    test('blocks scheduling tools for the Claude bridge but sends Codex no such list', () => {
        const base = {
            pendingWebhook: {},
            workdir: '/repo',
            prompt: 'Merge it',
            agentCredentials: { mode: 'subscription' },
        }
        const claude = __private__.buildVmAgentBridgeInput({
            ...base,
            vmJob: { agent: 'claude', executionMode: 'interactive' },
            runDetails: { model: 'opus', effort: 'high' },
        })
        const codex = __private__.buildVmAgentBridgeInput({
            ...base,
            vmJob: { agent: 'codex', executionMode: 'interactive' },
            runDetails: { model: 'gpt-6.1-sol', effort: 'medium' },
        })
        expect(claude.disallowedTools).toEqual([
            'ScheduleWakeup',
            'CronCreate',
            'CronDelete',
            'CronList',
            'RemoteTrigger',
        ])
        expect(codex).not.toHaveProperty('disallowedTools')
    })

    describe('project tools through vmMcpProxy (AM-1317)', () => {
        const mcpAccess = { serverName: 'project_tools', url: 'https://proxy.example/vmMcpProxy', token: 'vmpx_tok' }
        const bridgeBase = {
            pendingWebhook: {},
            workdir: '/home/user',
            prompt: 'Build the story',
            agentCredentials: { mode: 'proxy', baseUrl: 'https://proxy.example/vmLlmProxy' },
        }

        test('automatic Claude runs load the MCP config file only when the run has project tools', () => {
            expect(__private__.buildClaudeRunCommand(false, 'opus', 'high')).not.toContain('--mcp-config')
            const command = __private__.buildClaudeRunCommand(false, 'opus', 'high', __private__.VM_MCP_CONFIG_PATH)
            expect(command).toContain(`--mcp-config '/home/user/.alldone/mcp/claude-mcp.json' -p `)
        })

        test('the Claude config carries the per-job token in a header, never the real credentials', () => {
            expect(__private__.buildClaudeMcpServers(mcpAccess)).toEqual({
                project_tools: {
                    type: 'http',
                    url: 'https://proxy.example/vmMcpProxy',
                    headers: { Authorization: 'Bearer vmpx_tok' },
                },
            })
            expect(__private__.buildClaudeMcpServers(null)).toEqual({})
        })

        test('Codex reads the token from the environment, not from a config flag', () => {
            const overrides = __private__.buildCodexMcpConfigOverrides(mcpAccess)
            expect(overrides).toEqual([
                'mcp_servers.project_tools.url="https://proxy.example/vmMcpProxy"',
                'mcp_servers.project_tools.bearer_token_env_var="ALLDONE_VM_MCP_TOKEN"',
                'mcp_servers.project_tools.startup_timeout_sec=30',
                'mcp_servers.project_tools.tool_timeout_sec=540',
            ])
            expect(overrides.join(' ')).not.toContain('vmpx_tok')
            expect(__private__.buildVmMcpEnv(mcpAccess)).toMatchObject({ ALLDONE_VM_MCP_TOKEN: 'vmpx_tok' })
            expect(__private__.buildVmMcpEnv(null)).toBeNull()

            const command = __private__.buildCodexRunCommand(
                false,
                'gpt-6.1-sol',
                'medium',
                'https://proxy.example/vmLlmProxy',
                false,
                [],
                mcpAccess
            )
            expect(command).toContain(`-c 'mcp_servers.project_tools.url="https://proxy.example/vmMcpProxy"'`)
            expect(command).not.toContain('vmpx_tok')
            expect(
                __private__.buildCodexRunCommand(false, 'gpt-6.1-sol', 'medium', 'https://proxy.example/vmLlmProxy')
            ).not.toContain('mcp_servers')
        })

        test('interactive runs hand the server to the Claude bridge and to Codex app-server', () => {
            const claude = __private__.buildVmAgentBridgeInput({
                ...bridgeBase,
                vmJob: { agent: 'claude', executionMode: 'interactive' },
                runDetails: { model: 'opus', effort: 'high' },
                mcpAccess,
            })
            expect(claude.mcpServers).toEqual(__private__.buildClaudeMcpServers(mcpAccess))

            const codex = __private__.buildVmAgentBridgeInput({
                ...bridgeBase,
                vmJob: { agent: 'codex', executionMode: 'interactive' },
                runDetails: { model: 'gpt-6.1-sol', effort: 'medium' },
                mcpAccess,
            })
            expect(codex.codexArgs).toEqual(
                expect.arrayContaining(['-c', 'mcp_servers.project_tools.bearer_token_env_var="ALLDONE_VM_MCP_TOKEN"'])
            )

            const withoutTools = __private__.buildVmAgentBridgeInput({
                ...bridgeBase,
                vmJob: { agent: 'claude', executionMode: 'interactive' },
                runDetails: { model: 'opus', effort: 'high' },
            })
            expect(withoutTools).not.toHaveProperty('mcpServers')
        })

        test('the prompt names the apps and forbids reaching the services directly', () => {
            const vmJob = { taskType: 'research', objective: 'Build a LinkedIn story' }
            const projectTools = {
                enabled: true,
                serverName: 'project_tools',
                toolCount: 42,
                apps: [{ name: 'Story Builder', summary: 'Short videos', toolCount: 42 }],
            }
            const prompt = __private__.buildAgentPrompt(vmJob, null, null, null, projectTools)
            expect(prompt).toContain('# Project tools')
            expect(prompt).toContain('- Story Builder (42 tools): Short videos')
            expect(prompt).toContain('Never try to reach these services (for example alldone.team) directly')
            expect(__private__.buildAgentPrompt(vmJob)).not.toContain('# Project tools')
        })
    })

    describe('browsers and browser tests (AT-3141)', () => {
        const BROWSER_NAMES = [
            'browser_navigate',
            'browser_inspect',
            'browser_click',
            'browser_type',
            'browser_wait',
            'browser_screenshot',
        ]
        const taskJob = {
            taskType: 'prototype',
            objective: 'Check MR !934 in a browser',
            projectId: 'p1',
            objectType: 'tasks',
            objectId: 'task-1',
        }
        const withBrowser = {
            enabled: true,
            serverName: 'project_tools',
            toolCount: 7,
            apps: [{ name: 'Alldone', summary: '', toolCount: 7 }],
            sharedBrowser: { toolNames: BROWSER_NAMES },
        }
        const otherToolsOnly = {
            enabled: true,
            serverName: 'project_tools',
            toolCount: 6,
            apps: [{ name: 'Playwright', summary: '', toolCount: 6 }],
            sharedBrowser: null,
        }
        const sharedBrowserLine = 'happens only in the shared Alldone browser'
        const notAvailableLine = 'is not possible in this run'

        const expectLocalTestRules = prompt => {
            expect(prompt).toContain('# Browsers and browser tests')
            expect(prompt).toContain('Local browser tests are allowed')
            expect(prompt).toContain('on localhost, or against an isolated emulator or test environment')
            expect(prompt).toContain('using only synthetic test data')
            expect(prompt).toContain('no real credentials or user accounts, no production Firebase project')
            expect(prompt).toContain('A local app can still talk to real services')
            expect(prompt).toContain('Such tests are not risk-free')
            expect(prompt).not.toMatch(/tests are risk-free|without (any )?risk|harmless/i)
            expect(prompt).toContain('do not run it; say why')
            expect(prompt).toContain(
                'Reading public web pages is allowed with a headless browser in this VM only for reading'
            )
            expect(prompt).toContain('no signing in')
        }

        test('shared browser tools present: interactive real-web work goes through them with the taskId', () => {
            const prompt = __private__.buildAgentPrompt(taskJob, null, null, null, withBrowser)
            expectLocalTestRules(prompt)
            expect(prompt).toContain(sharedBrowserLine)
            expect(prompt).toContain(`the tools ${BROWSER_NAMES.join(', ')} of the MCP server "project_tools"`)
            expect(prompt).toContain(
                'Pass taskId task-1 on every call, so the user can see that session and take control of it'
            )
            expect(prompt).toContain('Do not do this work in a browser you start inside the VM')
            expect(prompt).not.toContain(notAvailableLine)
        })

        test('no MCP tools: no shared-browser instruction, the limitation is reported instead', () => {
            const prompt = __private__.buildAgentPrompt(taskJob)
            expectLocalTestRules(prompt)
            expect(prompt).not.toContain(sharedBrowserLine)
            expect(prompt).not.toContain('browser_navigate')
            expect(prompt).not.toContain('taskId')
            expect(prompt).toContain(notAvailableLine)
            expect(prompt).toContain(
                'the shared Alldone browser, which the user can watch and take over, is not connected to it'
            )
            expect(prompt).toContain(
                'Do not do it with a browser you start inside the VM, with another MCP or browser tool'
            )
            expect(prompt).toContain(
                'which step needed interactive browsing and that the shared browser was not available'
            )
        })

        test('only other MCP tools: still no shared browser, and no unshared fallback', () => {
            const prompt = __private__.buildAgentPrompt(taskJob, null, null, null, otherToolsOnly)
            expectLocalTestRules(prompt)
            expect(prompt).toContain('# Project tools')
            expect(prompt).not.toContain(sharedBrowserLine)
            expect(prompt).not.toContain('taskId')
            expect(prompt).toContain(notAvailableLine)
            expect(prompt).toContain('with another MCP or browser tool')
        })

        test('project tools the runner could not hand over do not count as a shared browser', () => {
            // runAgentInSandbox passes null when the proxy cannot be configured.
            const prompt = __private__.buildAgentPrompt(taskJob, null, null, null, null)
            expect(prompt).not.toContain(sharedBrowserLine)
            expect(prompt).toContain(notAvailableLine)
            expect(
                __private__.buildBrowsingPromptLines(taskJob, { ...withBrowser, enabled: false }).join('\n')
            ).toContain(notAvailableLine)
        })

        test('a run without a task gets the same rules but no shared browser, as there is no task to bind it to', () => {
            const chatJob = { ...taskJob, objectType: 'topics', objectId: 'chat-1' }
            const prompt = __private__.buildAgentPrompt(chatJob, null, null, null, withBrowser)
            expectLocalTestRules(prompt)
            expect(prompt).not.toContain(sharedBrowserLine)
            expect(prompt).toContain('it has no Alldone task to bind the shared Alldone browser to')
            const noHost = __private__.buildBrowsingPromptLines({ taskType: 'research', objective: 'x' }, withBrowser)
            expect(noHost.join('\n')).toContain('it has no Alldone task to bind the shared Alldone browser to')
        })

        test('the old blanket ban on any unshared browser is gone', () => {
            for (const context of [null, otherToolsOnly, withBrowser]) {
                const prompt = __private__.buildAgentPrompt(taskJob, null, null, null, context)
                expect(prompt).not.toContain('Do not start an unshared browser inside the VM for this purpose')
            }
        })
    })

    test('resolveAgentRunDetails restores a previously observed concrete model', () => {
        expect(
            __private__.resolveAgentRunDetails({
                agent: 'claude',
                agentModel: 'opus',
                resolvedAgentModel: 'claude-opus-4-8',
            })
        ).toEqual({ model: 'opus', effort: 'high', resolvedModel: 'claude-opus-4-8' })
    })

    test.each([
        [
            {
                type: 'system',
                subtype: 'init',
                model: 'claude-opus-4-8',
            },
            'claude-opus-4-8',
        ],
        [
            {
                type: 'assistant',
                parent_tool_use_id: null,
                message: { model: 'claude-opus-5' },
            },
            'claude-opus-5',
        ],
        [
            {
                type: 'assistant',
                parent_tool_use_id: 'tool-1',
                message: { model: 'claude-sonnet-5' },
            },
            null,
        ],
        [
            {
                type: 'assistant',
                parent_tool_use_id: null,
                message: { model: '<synthetic>' },
            },
            null,
        ],
    ])('extracts a safe concrete model from Claude runtime event %#', (event, expected) => {
        expect(__private__.resolveRuntimeAgentModel(event, 'claude')).toBe(expected)
        expect(__private__.resolveRuntimeAgentModel(event, 'codex')).toBeNull()
    })

    test('updates the live header after Claude resolves the moving alias', () => {
        const runDetails = { model: 'opus', effort: 'high' }
        const event = { type: 'system', subtype: 'init', model: 'claude-opus-4-8' }

        expect(__private__.applyRuntimeAgentModel(event, 'claude', runDetails)).toBe('claude-opus-4-8')
        expect(runDetails).toEqual({ model: 'opus', effort: 'high', resolvedModel: 'claude-opus-4-8' })
        expect(__private__.renderVmWorkingHeader('Claude', runDetails)).toBe(
            '🖥️ Working with Claude (Opus 4.8 · high effort) in a VM…'
        )
        expect(__private__.applyRuntimeAgentModel(event, 'claude', runDetails)).toBeNull()
    })
})

describe('VM interactive agent bridge', () => {
    test('keeps automatic execution off the bridge and gates interactive rollout explicitly', () => {
        expect(__private__.isInteractiveVmExecutionEnabled({})).toBe(false)
        expect(__private__.isInteractiveVmExecutionEnabled({ VM_INTERACTIVE_EXECUTION_ENABLED: 'true' })).toBe(true)
        expect(
            __private__.isInteractiveVmExecutionEnabled({ VM_INTERACTIVE_USER_IDS: 'user-1, user-2' }, 'user-2')
        ).toBe(true)
    })

    test('moves plan-first from planning to execution only after approval', () => {
        expect(__private__.resolveVmInteractionPhase('plan_first', {})).toBe('planning')
        expect(
            __private__.resolveVmInteractionPhase('plan_first', {
                interactionPhase: 'planning',
                answeredInteraction: { kind: 'plan_review' },
                interactionResponse: { action: 'approve' },
            })
        ).toBe('executing')
        expect(
            __private__.resolveVmInteractionPhase('plan_first', {
                answeredInteraction: { kind: 'plan_review' },
                interactionResponse: { action: 'revise' },
            })
        ).toBe('planning')
        expect(__private__.resolveVmInteractionPhase('interactive', {})).toBe('executing')
    })

    test('builds a provider continuation turn without repeating the original objective', () => {
        const prompt = __private__.buildVmBridgeTurnPrompt(
            'ORIGINAL OBJECTIVE',
            {
                interactionProviderState: { threadId: 'thread-1' },
                answeredInteraction: { kind: 'clarification' },
                interactionResponse: {
                    action: 'submit',
                    answers: { approach: ['Safe'], 'details:other': 'Keep the API compatible' },
                },
            },
            'planning'
        )
        expect(prompt).toContain('approach: Safe')
        expect(prompt).toContain('details:other: Keep the API compatible')
        expect(prompt).toContain('Continue planning without making changes')
        expect(prompt).not.toContain('ORIGINAL OBJECTIVE')
    })

    test('uses native plan mode and then autonomous execution for plan-first', () => {
        const planning = __private__.buildVmAgentBridgeInput({
            vmJob: { agent: 'claude', executionMode: 'plan_first' },
            pendingWebhook: {},
            workdir: '/repo',
            prompt: 'Plan this',
            runDetails: { model: 'opus', effort: 'high' },
            agentCredentials: { mode: 'subscription' },
            additionalWritableRoots: ['/home/user/git-metadata'],
        })
        expect(planning).toMatchObject({
            model: 'opus',
            effort: 'high',
            phase: 'planning',
            permissionMode: 'plan',
            additionalDirectories: ['/home/user/git-metadata'],
            settingSources: ['user', 'project', 'local'],
        })

        const executing = __private__.buildVmAgentBridgeInput({
            vmJob: { agent: 'claude', executionMode: 'plan_first' },
            pendingWebhook: {
                interactionProviderState: { sessionId: 'session-1' },
                answeredInteraction: { kind: 'plan_review' },
                interactionResponse: { action: 'approve' },
            },
            workdir: '/repo',
            prompt: 'Plan this',
            runDetails: { model: 'opus', effort: 'high' },
            agentCredentials: { mode: 'subscription' },
            additionalWritableRoots: ['/home/user/git-metadata'],
        })
        expect(executing).toMatchObject({
            phase: 'executing',
            permissionMode: 'bypassPermissions',
            additionalDirectories: ['/home/user/git-metadata'],
            settingSources: ['user', 'project', 'local'],
        })
        expect(executing.prompt).toContain('approved the plan')
    })

    test('uses Codex native auto-review for interactive execution', () => {
        const input = __private__.buildVmAgentBridgeInput({
            vmJob: { agent: 'codex', executionMode: 'interactive' },
            pendingWebhook: {},
            workdir: '/repo',
            prompt: 'Implement this',
            runDetails: { model: 'gpt-6.1-sol', effort: 'medium' },
            agentCredentials: { mode: 'subscription' },
            additionalWritableRoots: ['/home/user/git-metadata'],
        })

        expect(input).toMatchObject({
            phase: 'executing',
            approvalPolicy: 'on-request',
            approvalsReviewer: 'auto_review',
        })
        expect(input.codexArgs).toEqual(
            expect.arrayContaining([
                'features.apps=false',
                'sandbox_mode="workspace-write"',
                'sandbox_workspace_write.writable_roots=["/home/user/git-metadata"]',
                'sandbox_workspace_write.network_access=true',
            ])
        )
    })

    test.each([
        { agent: 'claude', executionMode: 'plan_first' },
        { agent: 'claude', executionMode: 'interactive' },
        { agent: 'codex', executionMode: 'plan_first' },
        { agent: 'codex', executionMode: 'interactive' },
    ])('keeps Git metadata writable for $agent in $executionMode mode', ({ agent, executionMode }) => {
        const pendingWebhook =
            executionMode === 'plan_first'
                ? {
                      answeredInteraction: { kind: 'plan_review' },
                      interactionResponse: { action: 'approve' },
                  }
                : {}
        const input = __private__.buildVmAgentBridgeInput({
            vmJob: { agent, executionMode },
            pendingWebhook,
            workdir: '/home/user/repo',
            prompt: 'Implement this',
            runDetails: { model: agent === 'claude' ? 'opus' : 'gpt-6.1-sol', effort: 'medium' },
            agentCredentials: { mode: 'subscription' },
            additionalWritableRoots: [' /home/user/git-metadata ', '/home/user/git-metadata', '', null],
        })

        expect(input.phase).toBe('executing')
        if (agent === 'claude') {
            expect(input.additionalDirectories).toEqual(['/home/user/git-metadata'])
            expect(input.settingSources).toEqual(['user', 'project', 'local'])
        } else {
            expect(input.codexArgs).toEqual(
                expect.arrayContaining([
                    'features.apps=false',
                    'sandbox_mode="workspace-write"',
                    'sandbox_workspace_write.writable_roots=["/home/user/git-metadata"]',
                    'sandbox_workspace_write.network_access=true',
                ])
            )
        }
    })

    test('adds disk-backed runtime storage only when a repo checkout needs an extra writable root', () => {
        expect(__private__.buildVmAdditionalWritableRoots({ enabled: true })).toEqual([
            '/home/user/git-metadata',
            '/home/user/.cache/alldone-vm',
        ])
        expect(__private__.buildVmAdditionalWritableRoots({ enabled: false })).toEqual([])
        expect(__private__.buildVmAdditionalWritableRoots(null)).toEqual([])
    })
})

describe('VM agent CLI bootstrap and proxy configuration', () => {
    let cliTestDir
    let prefix
    let npmLogPath

    function writeClaudeBinary(version, executable = true) {
        const binaryPath = path.join(prefix, 'bin', 'claude')
        fs.mkdirSync(path.dirname(binaryPath), { recursive: true })
        fs.writeFileSync(binaryPath, `#!/usr/bin/env bash\nprintf '%s (Claude Code)\\n' '${version}'\n`)
        fs.chmodSync(binaryPath, executable ? 0o755 : 0o644)
        return binaryPath
    }

    function installFakeNpm() {
        const fakeNpmPath = path.join(prefix, 'bin', 'npm')
        fs.mkdirSync(path.dirname(fakeNpmPath), { recursive: true })
        fs.writeFileSync(
            fakeNpmPath,
            [
                // Absolute interpreter path so the shim runs without needing `node` on the
                // hermetic PATH that runClaudeInstallGuard sets (host `node` lives next to the
                // real `claude`, which we deliberately keep off that PATH).
                `#!${process.execPath}`,
                "const fs = require('fs')",
                "const path = require('path')",
                'const args = process.argv.slice(2)',
                "fs.appendFileSync(process.env.FAKE_NPM_LOG, `${args.join(' ')}\\n`)",
                "if (args[0] === 'view') {",
                '    process.stdout.write(`${process.env.FAKE_NPM_LATEST}\\n`)',
                '    process.exit(0)',
                '}',
                "if (args[0] !== 'install') process.exit(2)",
                'const binaryPath = process.env.FAKE_CLI_PATH',
                'if (fs.existsSync(binaryPath)) {',
                '    process.stderr.write(`npm error code EEXIST\\nnpm error path ${binaryPath}\\n`)',
                '    process.exit(17)',
                '}',
                "if (process.env.FAKE_NPM_FAIL_INSTALL === '1') {",
                "    process.stderr.write('npm error simulated registry failure\\n')",
                '    process.exit(19)',
                '}',
                'fs.mkdirSync(path.dirname(binaryPath), { recursive: true })',
                'fs.writeFileSync(',
                '    binaryPath,',
                "    `#!/usr/bin/env bash\\nprintf '%s (Claude Code)\\\\n' '${process.env.FAKE_NPM_LATEST}'\\n`",
                ')',
                'fs.chmodSync(binaryPath, 0o755)',
            ].join('\n')
        )
        fs.chmodSync(fakeNpmPath, 0o755)
    }

    // The install guard hard-requires `flock` (a per-agent process lock). `flock` ships with
    // util-linux on the Linux CI image but is absent on macOS, so without this shim the guard
    // exits at its first line and these tests fail only on macOS dev machines. Shim it onto the
    // guard's prepended PATH — exactly like the fake npm above — so the lock acquires as a no-op
    // and the tests exercise the real install/upgrade/backup logic on any host. (The presence of
    // the lock in the emitted script itself is asserted separately via `buildCodexInstallGuard`.)
    function installFakeFlock() {
        const fakeFlockPath = path.join(prefix, 'bin', 'flock')
        fs.mkdirSync(path.dirname(fakeFlockPath), { recursive: true })
        fs.writeFileSync(fakeFlockPath, '#!/usr/bin/env bash\nexit 0\n')
        fs.chmodSync(fakeFlockPath, 0o755)
    }

    function runClaudeInstallGuard(latestVersion = '2.1.0', failInstall = false) {
        const command = __private__.buildClaudeInstallGuard({
            prefix,
            lockPath: path.join(cliTestDir, 'claude-install.lock'),
        })
        return childProcess.execFileSync('bash', ['--noprofile', '--norc', '-c', command], {
            encoding: 'utf8',
            env: {
                ...process.env,
                // Hermetic PATH: only the shimmed prefix/bin (fake npm, fake flock, and any
                // test-managed claude) plus system dirs. This keeps the host's real claude/npm
                // (installed in ~/.local/bin on dev machines) from leaking in via `command -v`,
                // which otherwise makes a "missing"/"stale" launcher resolve to the real CLI and
                // reports the wrong installed version. CI passed only because its PATH is clean.
                PATH: `${path.join(prefix, 'bin')}:/usr/bin:/bin`,
                FAKE_CLI_PATH: path.join(prefix, 'bin', 'claude'),
                FAKE_NPM_LATEST: latestVersion,
                FAKE_NPM_LOG: npmLogPath,
                FAKE_NPM_FAIL_INSTALL: failInstall ? '1' : '0',
            },
        })
    }

    beforeEach(() => {
        cliTestDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-cli-bootstrap-'))
        prefix = path.join(cliTestDir, 'prefix')
        npmLogPath = path.join(cliTestDir, 'npm.log')
        installFakeNpm()
        installFakeFlock()
    })

    afterEach(() => {
        fs.rmSync(cliTestDir, { recursive: true, force: true })
    })

    test('checks and installs the latest Codex CLI under a process lock', () => {
        const guard = __private__.buildCodexInstallGuard()

        expect(guard).toContain("export PATH='/home/user/.local/bin':$PATH")
        expect(guard).toContain('AGENT_CLI_INSTALLING')
        expect(guard).toContain("package_name='@openai/codex'")
        expect(guard).toContain("binary_name='codex'")
        expect(guard).toContain('npm view "$package_name" version --silent')
        expect(guard).toContain('npm install -g --prefix "$cli_prefix" "$package_name@$latest_version"')
        expect(guard).toContain('flock -w 300')
    })

    test('installs Claude Code into an empty prefix', () => {
        const output = runClaudeInstallGuard()

        expect(output).toContain('AGENT_CLI_INSTALLING from=missing-or-invalid to=2.1.0')
        expect(output).toContain('AGENT_CLI_READY installed 2.1.0')
        expect(fs.readFileSync(npmLogPath, 'utf8')).toContain(
            'install -g --prefix ' + prefix + ' @anthropic-ai/claude-code@2.1.0'
        )
    })

    test('accepts an already-current Claude CLI without running npm install', () => {
        writeClaudeBinary('2.1.0')

        const output = runClaudeInstallGuard()

        expect(output).toBe('AGENT_CLI_READY existing 2.1.0\n')
        expect(fs.readFileSync(npmLogPath, 'utf8').trim()).toBe('view @anthropic-ai/claude-code version --silent')
    })

    test('upgrades an older Claude CLI and removes its temporary backup', () => {
        const binaryPath = writeClaudeBinary('2.0.0')

        const output = runClaudeInstallGuard()

        expect(output).toContain('AGENT_CLI_INSTALLING from=2.0.0 to=2.1.0')
        expect(childProcess.execFileSync(binaryPath, ['--version'], { encoding: 'utf8' })).toBe('2.1.0 (Claude Code)\n')
        expect(fs.readdirSync(path.dirname(binaryPath)).filter(name => name.includes('.alldone-backup.'))).toEqual([])
    })

    test('moves a stale launcher aside so npm cannot fail with EEXIST', () => {
        const binaryPath = writeClaudeBinary('stale launcher', false)

        const output = runClaudeInstallGuard()

        expect(output).toContain('AGENT_CLI_INSTALLING from=missing-or-invalid to=2.1.0')
        expect(childProcess.execFileSync(binaryPath, ['--version'], { encoding: 'utf8' })).toBe('2.1.0 (Claude Code)\n')
        expect(fs.readdirSync(path.dirname(binaryPath)).filter(name => name.includes('.alldone-backup.'))).toEqual([])
    })

    test('restores the previous launcher when npm fails during an upgrade', () => {
        const binaryPath = writeClaudeBinary('2.0.0')

        expect(() => runClaudeInstallGuard('2.1.0', true)).toThrow()
        expect(childProcess.execFileSync(binaryPath, ['--version'], { encoding: 'utf8' })).toBe('2.0.0 (Claude Code)\n')
    })

    test('reports a fresh VM check before a separate installation stage', async () => {
        const onActivity = jest.fn()
        const sandbox = {
            commands: {
                run: jest.fn(async (_command, options) => {
                    options.onStdout(
                        'AGENT_CLI_INSTALLING from=missing-or-invalid to=2.1.0\nnpm notice package metadata\n'
                    )
                    options.onStderr('npm ERR! Authorization: Bearer secret-token\nregistry unavailable')
                    throw new Error('exit status 1')
                }),
            },
        }

        await expect(
            __private__.ensureAgentCliAvailable(
                sandbox,
                { installGuard: __private__.buildClaudeInstallGuard },
                'Claude',
                onActivity,
                'Working'
            )
        ).rejects.toThrow(
            'Claude installation failed. stdout: npm notice package metadata stderr: npm ERR! Authorization: Bearer [REDACTED] registry unavailable'
        )
        expect(onActivity).toHaveBeenNthCalledWith(1, 'Working\n\n🆕 Starting a fresh VM and checking Claude…')
        expect(onActivity).toHaveBeenCalledWith('Working\n\n📦 Installing Claude…')
        expect(sandbox.commands.run).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({
                envs: {
                    NPM_CONFIG_CACHE: '/home/user/.cache/alldone-vm/npm',
                    TMPDIR: '/home/user/.cache/alldone-vm/tmp',
                },
            })
        )
    })

    test('reports an update, rather than an install, when a resumed VM has an older CLI', async () => {
        const onActivity = jest.fn()
        const sandbox = {
            commands: {
                run: jest.fn(async (_command, options) => {
                    // Exercise markers split across command-stream chunks too.
                    options.onStdout('AGENT_CLI_INSTALLING from=1.9')
                    options.onStdout('.0 to=2.1.0\nAGENT_CLI_READY installed 2.1.0\n')
                }),
            },
        }

        await __private__.ensureAgentCliAvailable(
            sandbox,
            { installGuard: 'check-agent-cli' },
            'Codex',
            onActivity,
            'Working',
            { isResume: true }
        )

        expect(onActivity.mock.calls).toEqual([
            ['Working\n\n🔄 Resuming VM and checking Codex for updates…'],
            ['Working\n\n⬆️ Updating Codex from 1.9.0 to 2.1.0…'],
        ])
    })

    test('only reports the update check when a resumed VM already has the latest CLI', async () => {
        const onActivity = jest.fn()
        const sandbox = {
            commands: {
                run: jest.fn(async (_command, options) => {
                    options.onStdout('AGENT_CLI_READY existing 2.1.0\n')
                }),
            },
        }

        await __private__.ensureAgentCliAvailable(
            sandbox,
            { installGuard: 'check-agent-cli' },
            'Claude',
            onActivity,
            'Working',
            { isResume: true }
        )

        expect(onActivity).toHaveBeenCalledTimes(1)
        expect(onActivity).toHaveBeenCalledWith('Working\n\n🔄 Resuming VM and checking Claude for updates…')
    })

    test('reports Node ENOSPC exit status 228 as exhausted VM temporary storage', () => {
        const error = new Error('exit status 228')
        error.exitCode = 228

        expect(__private__.buildStageError('Claude bootstrap', error).message).toBe(
            'Claude bootstrap failed. The VM ran out of temporary storage (ENOSPC).'
        )
    })

    test('prepares disk-backed runtime directories and migrates the legacy tmpfs npm cache', async () => {
        const sandbox = { commands: { run: jest.fn(async () => ({})) } }
        const setupCommand = __private__.buildVmRuntimeSetupCommand()

        await __private__.prepareVmRuntimeDirectories(sandbox)

        expect(sandbox.commands.run).toHaveBeenCalledWith(expect.any(String), { timeoutMs: 5 * 60 * 1000 })
        expect(setupCommand).toContain("mv '/tmp/alldone-npm-cache' '/home/user/.cache/alldone-vm/npm'")
        expect(setupCommand).toContain("ln -s '/home/user/.cache/alldone-vm/npm' '/tmp/alldone-npm-cache'")
        expect(setupCommand).toContain("mkdir -p '/home/user/.cache/alldone-vm'")
    })

    test('preserves a structured Claude error on a non-zero exit and redacts secrets', () => {
        const error = __private__.buildAgentExitError(
            'Claude',
            { exitCode: 1 },
            { finalResult: 'Authentication failed for sk-ant-super-secret', assistantText: '' },
            'request aborted'
        )

        expect(error.message).toBe(
            'Claude exited with exit status 1. Authentication failed for [REDACTED] request aborted'
        )
        expect(error.message).not.toContain('super-secret')
    })

    test('keeps the transport cause ahead of long partial agent output', () => {
        const partialOutput = `Work completed before disconnect ${'x'.repeat(2000)}`
        const error = __private__.buildAgentExitError(
            'Claude',
            null,
            { finalResult: partialOutput, assistantText: '', bridgeError: null },
            '',
            new Error('command channel closed unexpectedly')
        )

        expect(error.message).toBe('Claude exited. command channel closed unexpectedly')
        expect(error.vmTransportError).toBe('command channel closed unexpectedly')
        expect(error.vmPartialOutput).toContain('Work completed before disconnect')
        expect(error.message).not.toContain('Work completed before disconnect')
    })

    test('only treats explicit durable terminal events as recoverable', () => {
        expect(__private__.hasRecoverableVmAgentTerminalState({ bridgeCompleted: true })).toBe(true)
        expect(__private__.hasRecoverableVmAgentTerminalState({ providerCompleted: true })).toBe(true)
        expect(__private__.hasRecoverableVmAgentTerminalState({ interaction: { kind: 'clarification' } })).toBe(true)
        expect(
            __private__.hasRecoverableVmAgentTerminalState({ bridgeCompleted: true, bridgeError: 'provider failed' })
        ).toBe(false)
        expect(__private__.hasRecoverableVmAgentTerminalState({ assistantText: 'partial response' })).toBe(false)
    })

    test('recognizes provider-specific subscription authentication failures', () => {
        expect(
            __private__.isVmSubscriptionAuthError(
                new Error('401 Unauthorized: {"code":"refresh_token_reused"}'),
                'codex'
            )
        ).toBe(true)
        expect(
            __private__.isVmSubscriptionAuthError(
                new Error('401 Unauthorized: {"code":"invalid_refresh_token"}'),
                'codex'
            )
        ).toBe(true)
        expect(
            __private__.isVmSubscriptionAuthError(new Error('OAuth token has expired. Please log in again.'), 'claude')
        ).toBe(true)
        expect(
            __private__.isVmSubscriptionAuthError(new Error('Invalid OAuth token. Please run /login.'), 'claude')
        ).toBe(true)
        expect(__private__.isVmSubscriptionAuthError(new Error('Repository returned 401'), 'codex')).toBe(false)
    })

    test('only marks a pre-work subscription auth failure as safe to retry', () => {
        const preWorkError = __private__.markSafeVmSubscriptionAuthRetry(
            new Error('refresh token was already used'),
            'codex',
            { activity: ['Failed to refresh token: refresh token was already used'] }
        )
        const warningOnlyError = __private__.markSafeVmSubscriptionAuthRetry(
            new Error('401 Unauthorized: {"code":"refresh_token_reused"}'),
            'codex',
            {
                activity: ['⚠️ Unexpected status 401 Unauthorized'],
                usage: {
                    inputTokens: 0,
                    outputTokens: 0,
                    cacheTokens: 0,
                    totalTokens: 0,
                    costUsd: null,
                },
            }
        )
        const afterWorkError = __private__.markSafeVmSubscriptionAuthRetry(
            new Error('OAuth token has expired'),
            'claude',
            { activity: ['💻 Created a pull request'] }
        )
        const afterUsageError = __private__.markSafeVmSubscriptionAuthRetry(
            new Error('refresh token was already used'),
            'codex',
            { activity: [], usage: { totalTokens: 1 } }
        )

        expect(preWorkError.vmAuthRetrySafe).toBe(true)
        expect(warningOnlyError.vmAuthRetrySafe).toBe(true)
        expect(afterWorkError.vmAuthRetrySafe).toBe(false)
        expect(afterUsageError.vmAuthRetrySafe).toBe(false)
    })

    test('marks the exact failed subscription credential version for Settings', async () => {
        const markInvalid = jest.fn(async () => true)

        await expect(
            __private__.markRejectedVmSubscriptionAuth(
                'user-1',
                { provider: 'codex', credentialVersion: 'credential-version-1' },
                'correlation-1',
                { markInvalid }
            )
        ).resolves.toBe(true)
        expect(markInvalid).toHaveBeenCalledWith('user-1', 'codex', 'credential-version-1')
    })

    test('marks a zero-exit no-output subscription auth failure as safe to retry', () => {
        const state = {
            activity: ['Failed to refresh token: refresh token was already used'],
            finalResult: '',
            assistantText: '',
            usage: null,
        }
        const error = __private__.buildAgentExitErrorWithAuthRetry(
            'Codex',
            { exitCode: 0 },
            state,
            '401 Unauthorized: {"code":"refresh_token_reused"}',
            'codex',
            new Error('Agent produced no output.')
        )

        expect(error.message).toContain('Codex exited with exit status 0.')
        expect(error.message).toContain('refresh_token_reused')
        expect(error.vmAuthRetrySafe).toBe(true)
    })

    test('waits for a newer subscription credential before retrying', async () => {
        let clock = 0
        const loadAuth = jest
            .fn()
            .mockResolvedValueOnce({ credentialVersion: 'old-version' })
            .mockResolvedValueOnce({ credentialVersion: 'new-version', credential: 'new-token' })
        const wait = jest.fn(async ms => {
            clock += ms
        })

        await expect(
            __private__.waitForVmSubscriptionAuthChange('user-1', 'claude', 'old-version', {
                timeoutMs: 100,
                pollMs: 10,
                loadAuth,
                wait,
                now: () => clock,
            })
        ).resolves.toEqual({ credentialVersion: 'new-version', credential: 'new-token' })
        expect(loadAuth).toHaveBeenLastCalledWith('user-1', 'claude', { markUsed: false })
        expect(wait).toHaveBeenCalledTimes(1)
    })

    test('stops auth recovery without blindly retrying the same credential', async () => {
        let clock = 0
        const wait = jest.fn(async ms => {
            clock += ms
        })

        await expect(
            __private__.waitForVmSubscriptionAuthChange('user-1', 'codex', 'same-version', {
                timeoutMs: 20,
                pollMs: 10,
                loadAuth: jest.fn(async () => ({ credentialVersion: 'same-version' })),
                wait,
                now: () => clock,
            })
        ).resolves.toBeNull()
        expect(wait).toHaveBeenCalledTimes(2)
    })

    test('routes Codex through the HTTP proxy and disables Responses WebSockets', () => {
        const overrides = __private__.buildCodexProxyConfigOverrides('https://vm-proxy.example/functions/vmLlmProxy/')

        expect(overrides).toEqual(
            expect.arrayContaining([
                'model_provider="alldone_vm_proxy"',
                'model_providers.alldone_vm_proxy.base_url="https://vm-proxy.example/functions/vmLlmProxy/openai/v1"',
                'model_providers.alldone_vm_proxy.env_key="OPENAI_API_KEY"',
                'model_providers.alldone_vm_proxy.wire_api="responses"',
                'model_providers.alldone_vm_proxy.supports_websockets=false',
            ])
        )
    })

    test('includes the HTTP-only provider on fresh and resumed Codex runs', () => {
        for (const isResume of [false, true]) {
            const command = __private__.buildCodexRunCommand(
                isResume,
                'gpt-5.5',
                'high',
                'https://vm-proxy.example/vmLlmProxy',
                false,
                ['/home/user/git-metadata']
            )

            expect(command).toContain(`-c 'model_provider="alldone_vm_proxy"'`)
            expect(command).toContain(
                `-c 'model_providers.alldone_vm_proxy.base_url="https://vm-proxy.example/vmLlmProxy/openai/v1"'`
            )
            expect(command).toContain(`-c 'model_providers.alldone_vm_proxy.supports_websockets=false'`)
            expect(command).toContain(`-c 'features.apps=false'`)
            expect(command).toContain(`-c 'sandbox_mode="workspace-write"'`)
            expect(command).toContain(`-c 'sandbox_workspace_write.writable_roots=["/home/user/git-metadata"]'`)
            expect(command).not.toContain('--sandbox')
        }
    })

    test('omits the Git metadata writable root when the run has no connected repository', () => {
        const command = __private__.buildCodexRunCommand(
            false,
            'gpt-5.5',
            'high',
            'https://vm-proxy.example/vmLlmProxy'
        )

        expect(command).toContain(`-c 'sandbox_workspace_write.writable_roots=[]'`)
        expect(command).not.toContain('/home/user/git-metadata')
    })

    test('uses the native ChatGPT login without the API proxy for subscription runs', () => {
        const command = __private__.buildCodexRunCommand(false, 'gpt-6.1-sol', 'medium', undefined, true)

        // Shell-quoted since AT-2230: an OpenRouter id carries `/` and may carry `:`.
        expect(command).toContain(`--model 'gpt-6.1-sol'`)
        expect(command).toContain('-c model_reasoning_effort=medium')
        expect(command).toContain(`-c 'features.apps=false'`)
        expect(command).not.toContain('alldone_vm_proxy')
    })

    test('rejects malformed proxy URLs instead of allowing a direct Codex request', () => {
        expect(() => __private__.buildCodexProxyConfigOverrides('')).toThrow('Codex VM proxy base URL is invalid.')
        expect(() => __private__.buildCodexProxyConfigOverrides('file:///tmp/proxy')).toThrow(
            'Codex VM proxy base URL must use HTTP or HTTPS.'
        )
    })
})

describe('VM Git checkout setup', () => {
    test('refreshes cold golden checkouts while preserving resumed branches', () => {
        const childProcess = require('child_process')
        const fs = require('fs')
        const os = require('os')
        const path = require('path')
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alldone-vm-git-'))
        const seed = path.join(root, 'seed')
        const origin = path.join(root, 'origin.git')
        const workTree = path.join(root, 'checkout')
        const gitDir = path.join(root, 'metadata', 'repo')
        const home = path.join(root, 'home')
        fs.mkdirSync(seed)
        fs.mkdirSync(home)

        // A hosted VM may keep its checkout metadata outside the worktree. The
        // fixture owns an independent repository, so discard those host pointers.
        const fixtureEnv = { ...process.env }
        delete fixtureEnv.GIT_DIR
        delete fixtureEnv.GIT_WORK_TREE
        const run = (command, options = {}) =>
            childProcess.execFileSync('bash', ['-c', command], {
                cwd: options.cwd || root,
                env: { ...fixtureEnv, HOME: home, ...(options.env || {}) },
                stdio: 'pipe',
            })

        run('git init -b main', { cwd: seed })
        fs.writeFileSync(path.join(seed, 'README.md'), 'seed\n')
        run('git add README.md && git -c user.name=Test -c user.email=test@example.com commit -m seed', { cwd: seed })
        run(`git clone --bare ${JSON.stringify(seed)} ${JSON.stringify(origin)}`)

        const setupEnv = {
            GIT_TOKEN: 'test-token',
            GIT_CRED_USERNAME: 'oauth2',
            GIT_REPO_URL: origin,
            GIT_BASE_BRANCH: 'main',
            GIT_USER_NAME: 'Alldone Test',
            GIT_USER_EMAIL: 'test@alldone.app',
            GIT_DIR: gitDir,
            GIT_WORK_TREE: workTree,
        }

        run(__private__.GIT_SETUP_SCRIPT, { env: setupEnv })
        expect(fs.existsSync(path.join(workTree, '.git'))).toBe(false)
        expect(fs.existsSync(gitDir)).toBe(true)

        run(`git remote add origin ${JSON.stringify(origin)}`, { cwd: seed })
        fs.writeFileSync(path.join(seed, 'LATEST.md'), 'latest\n')
        run('git add LATEST.md && git -c user.name=Test -c user.email=test@example.com commit -m latest', {
            cwd: seed,
        })
        run('git push origin main', { cwd: seed })

        // A cold sandbox seeded from a golden snapshot has an existing checkout, but must still
        // start from the latest remote base rather than the commit baked into the snapshot.
        run(__private__.GIT_SETUP_SCRIPT, { env: { ...setupEnv, GIT_PRESERVE_WORKTREE: 'false' } })
        expect(run('git rev-parse HEAD', { cwd: workTree, env: setupEnv }).toString().trim()).toBe(
            run('git rev-parse origin/main', { cwd: workTree, env: setupEnv }).toString().trim()
        )
        expect(fs.readFileSync(path.join(workTree, 'LATEST.md'), 'utf8')).toBe('latest\n')

        run('git checkout -b ai/sandbox-safe-branch', { cwd: workTree, env: setupEnv })
        fs.writeFileSync(path.join(workTree, 'README.md'), 'in-progress work\n')
        run(__private__.GIT_SETUP_SCRIPT, { env: { ...setupEnv, GIT_PRESERVE_WORKTREE: 'true' } })
        expect(run('git rev-parse --abbrev-ref HEAD', { cwd: workTree, env: setupEnv }).toString().trim()).toBe(
            'ai/sandbox-safe-branch'
        )
        expect(fs.readFileSync(path.join(workTree, 'README.md'), 'utf8')).toBe('in-progress work\n')

        // A paused sandbox created before this fix resumes with conventional .git metadata.
        // The setup step must migrate it without losing the agent's current branch.
        fs.renameSync(gitDir, path.join(workTree, '.git'))
        run(__private__.GIT_SETUP_SCRIPT, { env: { ...setupEnv, GIT_PRESERVE_WORKTREE: 'true' } })
        expect(fs.existsSync(path.join(workTree, '.git'))).toBe(false)
        expect(run('git rev-parse --abbrev-ref HEAD', { cwd: workTree, env: setupEnv }).toString().trim()).toBe(
            'ai/sandbox-safe-branch'
        )
    })

    test('injects only the dedicated metadata location into agent git commands', () => {
        const env = __private__.buildGitEnv({
            token: 'secret',
            repoUrl: 'https://gitlab.example/repo',
            baseBranch: 'main',
            identityName: 'Assistant',
            identityEmail: 'assistant@example.com',
        })

        expect(env.GIT_DIR).toBe('/home/user/git-metadata/repo')
        expect(env.GIT_WORK_TREE).toBe('/home/user/repo')
    })

    describe('unrelated history after switching repositories', () => {
        const childProcess = require('child_process')
        const fs = require('fs')
        const os = require('os')
        const path = require('path')
        let root
        let setupEnv

        const run = (command, options = {}) => {
            const env = { ...process.env, HOME: path.join(root, 'home'), ...(options.env || {}) }
            if (!options.env?.GIT_DIR) {
                delete env.GIT_DIR
                delete env.GIT_WORK_TREE
            }
            return childProcess
                .execFileSync('bash', ['-c', command], { cwd: options.cwd || root, env, stdio: 'pipe' })
                .toString()
                .trim()
        }
        // Git as the agent runs it: in the worktree, with the separated metadata directory.
        const inCheckout = command => run(command, { cwd: setupEnv.GIT_WORK_TREE, env: setupEnv })
        const failure = action => {
            try {
                action()
            } catch (error) {
                return { status: error.status, stderr: String(error.stderr) }
            }
            return null
        }
        const commit = (cwd, file, content) => {
            fs.writeFileSync(path.join(cwd, file), content)
            run(`git add -A && git commit -m ${JSON.stringify(`change ${file}`)}`, { cwd })
        }
        const createRepository = name => {
            const seed = path.join(root, `${name}-seed`)
            fs.mkdirSync(seed)
            run('git init -b main', { cwd: seed })
            commit(seed, 'README.md', `${name}\n`)
            commit(seed, `${name}.txt`, `${name}\n`)
            const origin = path.join(root, `${name}.git`)
            run(`git clone --bare "${seed}" "${origin}"`)
            return origin
        }
        const setup = ({ repository, preserve = false }) => {
            setupEnv.GIT_REPO_URL = repository
            return run(__private__.GIT_SETUP_SCRIPT, {
                env: { ...setupEnv, GIT_PRESERVE_WORKTREE: String(preserve) },
            })
        }
        const branchesOf = repository => run('git for-each-ref --format="%(refname)"', { cwd: repository }).split('\n')
        const writeHook = (file, name) => {
            fs.mkdirSync(path.dirname(file), { recursive: true })
            fs.writeFileSync(file, `#!/bin/sh\ncat > "${path.join(root, name)}"\n`, { mode: 0o755 })
        }

        let previous
        let connected

        beforeEach(() => {
            root = fs.mkdtempSync(path.join(os.tmpdir(), 'alldone-vm-history-'))
            fs.mkdirSync(path.join(root, 'home'))
            run('git config --global user.name Test && git config --global user.email test@example.com')
            previous = createRepository('previous')
            connected = createRepository('connected')
            setupEnv = {
                GIT_TOKEN: 'test-token',
                GIT_CRED_USERNAME: 'x-access-token',
                GIT_BASE_BRANCH: 'main',
                GIT_USER_NAME: 'Alldone Test',
                GIT_USER_EMAIL: 'test@alldone.app',
                GIT_DIR: path.join(root, 'metadata', 'repo'),
                GIT_WORK_TREE: path.join(root, 'checkout'),
            }
        })

        afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

        test('a fresh clone can push its work, and delete a remote branch', () => {
            expect(setup({ repository: connected })).toContain('GIT_SETUP_OK branch=main')
            inCheckout('git checkout -b ai/change')
            commitInCheckout('change.txt')
            inCheckout('git push -u origin HEAD')
            expect(branchesOf(connected)).toContain('refs/heads/ai/change')
            inCheckout('git push origin --delete ai/change')
            expect(branchesOf(connected)).toEqual(['refs/heads/main'])
        })

        test('a normal resume keeps its branch and can push after the base branch moved on', () => {
            setup({ repository: connected })
            inCheckout('git checkout -b ai/change')
            commitInCheckout('change.txt')
            const seed = path.join(root, 'connected-seed')
            commit(seed, 'later.txt', 'later\n')
            run(`git push "${connected}" main`, { cwd: seed })

            expect(setup({ repository: connected, preserve: true })).toContain('GIT_SETUP_OK branch=ai/change')
            inCheckout('git push -u origin HEAD')
            expect(branchesOf(connected)).toContain('refs/heads/ai/change')
        })

        test('a resume on another repository fails, keeps all work and cannot push', () => {
            setup({ repository: previous })
            inCheckout('git checkout -b ai/change')
            commitInCheckout('change.txt')
            fs.writeFileSync(path.join(setupEnv.GIT_WORK_TREE, 'README.md'), 'uncommitted\n')
            fs.writeFileSync(path.join(setupEnv.GIT_WORK_TREE, 'untracked.txt'), 'untracked\n')
            const head = inCheckout('git rev-parse HEAD')

            const failed = failure(() => setup({ repository: connected, preserve: true }))
            expect(failed.status).toBe(4)
            expect(failed.stderr).toContain('GIT_SETUP_UNRELATED_HISTORY')

            expect(inCheckout('git rev-parse HEAD')).toBe(head)
            expect(inCheckout('git rev-parse --abbrev-ref HEAD')).toBe('ai/change')
            expect(fs.readFileSync(path.join(setupEnv.GIT_WORK_TREE, 'README.md'), 'utf8')).toBe('uncommitted\n')
            expect(fs.existsSync(path.join(setupEnv.GIT_WORK_TREE, 'untracked.txt'))).toBe(true)

            expect(failure(() => inCheckout('git push -u origin HEAD')).stderr).toContain('Push refused')
            expect(branchesOf(connected)).toEqual(['refs/heads/main'])
        })

        test('a failed fetch is not reported as unrelated history', () => {
            setup({ repository: previous })
            const failed = failure(() => setup({ repository: path.join(root, 'missing.git'), preserve: true }))
            expect(failed.status).not.toBe(4)
            expect(failed.stderr).not.toContain('GIT_SETUP_UNRELATED_HISTORY')
        })

        test('a shallow clone is completed before its history is judged', () => {
            const seed = path.join(root, 'connected-seed')
            run('git checkout -b side HEAD~1', { cwd: seed })
            commit(seed, 'side.txt', 'side\n')
            run(`git push "${connected}" side`, { cwd: seed })
            run(`git clone --depth 1 --no-single-branch "file://${connected}" "${setupEnv.GIT_WORK_TREE}"`)
            run('git checkout side', { cwd: setupEnv.GIT_WORK_TREE })
            expect(failure(() => run('git merge-base HEAD origin/main', { cwd: setupEnv.GIT_WORK_TREE })).status).toBe(
                1
            )

            expect(setup({ repository: `file://${connected}`, preserve: true })).toContain('GIT_SETUP_OK branch=side')

            // The same for a shallow checkout of the previous repository: completed, then refused.
            fs.rmSync(setupEnv.GIT_WORK_TREE, { recursive: true })
            fs.rmSync(setupEnv.GIT_DIR, { recursive: true })
            run(`git clone --depth 1 "file://${previous}" "${setupEnv.GIT_WORK_TREE}"`)
            expect(failure(() => setup({ repository: `file://${connected}`, preserve: true })).status).toBe(4)
        })

        test('a golden snapshot of another repository starts on the connected one and keeps the rest local', () => {
            setup({ repository: previous })
            inCheckout('git branch leftover && git tag light && git tag -a annotated -m annotated')

            expect(setup({ repository: connected })).toContain('GIT_SETUP_OK branch=main')
            expect(inCheckout('git rev-parse HEAD')).toBe(run('git rev-parse main', { cwd: connected }))
            expect(fs.existsSync(path.join(setupEnv.GIT_WORK_TREE, 'previous.txt'))).toBe(false)

            for (const command of [
                'git push origin leftover',
                'git push --tags origin',
                'git push origin annotated',
                'git push --all origin',
                `git push "${connected}" leftover:refs/heads/renamed`,
            ]) {
                expect(failure(() => inCheckout(command)).stderr).toContain('unrelated to origin/main')
            }
            // Merging the histories creates a common ancestor but still carries the other history.
            inCheckout('git checkout -b ai/merged && git merge --allow-unrelated-histories -X ours -m merged leftover')
            expect(failure(() => inCheckout('git push origin HEAD')).stderr).toContain('unrelated to origin/main')
            expect(branchesOf(connected)).toEqual(['refs/heads/main'])

            inCheckout('git checkout -b ai/change origin/main')
            commitInCheckout('change.txt')
            inCheckout('git push -u origin HEAD')
            expect(branchesOf(connected)).toEqual(['refs/heads/ai/change', 'refs/heads/main'])
        })

        test("keeps the repository's own hooks, also those from core.hooksPath", () => {
            setup({ repository: connected })
            writeHook(path.join(setupEnv.GIT_DIR, 'hooks', 'pre-push'), 'default-pre-push')
            setup({ repository: connected, preserve: true })
            setup({ repository: connected, preserve: true })
            inCheckout('git checkout -b ai/first')
            commitInCheckout('first.txt')
            inCheckout('git push origin HEAD')
            expect(fs.readFileSync(path.join(root, 'default-pre-push'), 'utf8')).toContain('refs/heads/ai/first')

            const hooksPath = path.join(setupEnv.GIT_WORK_TREE, '.githooks')
            writeHook(path.join(hooksPath, 'pre-push'), 'configured-pre-push')
            writeHook(path.join(hooksPath, 'post-commit'), 'configured-post-commit')
            inCheckout('git config core.hooksPath .githooks')
            setup({ repository: connected, preserve: true })
            commitInCheckout('second.txt')
            inCheckout('git push origin HEAD')
            expect(fs.readFileSync(path.join(root, 'configured-pre-push'), 'utf8')).toContain('refs/heads/ai/first')
            expect(fs.existsSync(path.join(root, 'configured-post-commit'))).toBe(true)

            inCheckout(`git fetch "${previous}" main:leftover`)
            expect(failure(() => inCheckout('git push origin leftover')).stderr).toContain('Push refused')
        })

        function commitInCheckout(file) {
            fs.writeFileSync(path.join(setupEnv.GIT_WORK_TREE, file), `${file}\n`)
            inCheckout(`git add ${file} && git commit -m ${file}`)
        }
    })

    test.each([
        ['github', 'GitHub'],
        ['gitlab', 'GitLab'],
    ])('a setup failure names the provider (%s)', async (provider, name) => {
        const failWith = stderr => ({
            files: { write: jest.fn(async () => {}) },
            commands: {
                run: jest.fn(async (command, { onStderr }) => {
                    onStderr(stderr)
                    throw new Error('exit status 4')
                }),
            },
        })
        const gitContext = { provider, baseBranch: 'main', repoUrl: 'https://example.com/acme/app' }

        await expect(__private__.setupGitRepo(failWith('fatal: no access'), gitContext, 'c1')).rejects.toThrow(
            `Could not prepare the connected ${name} repository. fatal: no access`
        )
        const unrelated = __private__.setupGitRepo(
            failWith(`From origin\n${'x'.repeat(400)}\nGIT_SETUP_UNRELATED_HISTORY\n`),
            gitContext,
            'c1',
            { preserveWorktree: true }
        )
        await expect(unrelated).rejects.toThrow(/start a new thread/)
        await expect(unrelated).rejects.toThrow(`in the ${name} repository that is connected now`)
    })
})

// AM-1304: a non-coding VM run used to get no repo token at all, so "check the pipeline" runs
// answered that they could not see anything. They now get read access to a bound GitHub
// repository through its REST API, without a checkout or push credentials.
describe('GitHub API access for non-coding runs (AM-1304)', () => {
    const boundGithubContext = {
        enabled: true,
        provider: 'github',
        repoUrl: 'https://github.com/acme/app',
        credentialOrigin: 'https://github.com',
        baseBranch: 'develop',
        token: 'secret-token',
        credentialUsername: 'x-access-token',
        identityName: 'octo',
        identityEmail: 'octo@users.noreply.github.com',
        apiBase: 'https://api.github.com',
        repoSlug: 'acme/app',
        vmGolden: { status: 'ready' },
    }

    test('keeps only the API fields of a bound GitHub context', () => {
        expect(__private__.buildRepoApiContext(boundGithubContext)).toEqual({
            enabled: true,
            provider: 'github',
            token: 'secret-token',
            apiBase: 'https://api.github.com',
            repoSlug: 'acme/app',
            repoUrl: 'https://github.com/acme/app',
            baseBranch: 'develop',
        })
    })

    test('gives nothing for a missing token, an unbound GitLab context, a mismatch or no repository', () => {
        // A GitLab context without the binding's API base and project path cannot be used.
        expect(__private__.buildRepoApiContext({ ...boundGithubContext, provider: 'gitlab' })).toBeNull()
        expect(__private__.buildRepoApiContext({ ...boundGithubContext, token: '' })).toBeNull()
        expect(__private__.buildRepoApiContext({ enabled: false, repoTokenMismatch: true })).toBeNull()
        expect(__private__.buildRepoApiContext({ enabled: false, repoConnectedButNoToken: true })).toBeNull()
        expect(__private__.buildRepoApiContext(null)).toBeNull()
    })

    test('the API env carries no git push credentials', () => {
        const env = __private__.buildGithubApiEnv(__private__.buildRepoApiContext(boundGithubContext))
        expect(env).toEqual({
            GH_TOKEN: 'secret-token',
            GITHUB_TOKEN: 'secret-token',
            GH_API: 'https://api.github.com',
            GH_REPO: 'acme/app',
        })
        expect(
            __private__.buildGithubApiEnv({ token: 't', apiBase: 'https://ghe.example/api/v3', repoSlug: 'a/b' })
                .GH_HOST
        ).toBe('ghe.example')
    })

    test('the coding env still carries the same GitHub API variables', () => {
        const env = __private__.buildGitEnv(boundGithubContext)
        expect(env).toEqual(
            expect.objectContaining({ GH_TOKEN: 'secret-token', GH_REPO: 'acme/app', GIT_TOKEN: 'secret-token' })
        )
    })

    test('a research run is told it can read the repository and its CI, read-only', () => {
        const prompt = __private__.buildAgentPrompt(
            { taskType: 'research', objective: 'Is the pipeline green?' },
            null,
            null,
            __private__.buildRepoApiContext(boundGithubContext)
        )

        expect(prompt).toContain('# Connected GitHub repository (API access, no checkout)')
        expect(prompt).toContain('acme/app')
        expect(prompt).toContain('Do NOT change anything in the repository')
        expect(prompt).toContain('$GH_API/repos/$GH_REPO/actions/runs?per_page=10')
        expect(prompt).toContain('$GH_API/repos/$GH_REPO/commits/<sha or branch>/status')
        expect(prompt).toContain('Actions: read for runs, jobs and logs')
        expect(prompt).not.toContain('# Connected Git repository\n')
        expect(prompt).not.toContain('git push -u origin HEAD')
        expect(prompt).not.toContain('secret-token')
    })

    test('a coding run also learns how to read CI, without the API-only section', () => {
        const prompt = __private__.buildAgentPrompt(
            { taskType: 'prototype', objective: 'Fix the failing build.' },
            boundGithubContext
        )

        expect(prompt).toContain('## Reading CI / pipeline status')
        expect(prompt).not.toContain('API access, no checkout')
    })

    test('GitLab coding runs get no GitHub CI instructions', () => {
        const prompt = __private__.buildAgentPrompt(
            { taskType: 'prototype', objective: 'Fix it.' },
            { enabled: true, provider: 'gitlab', baseBranch: 'main' }
        )
        expect(prompt).not.toContain('## Reading CI / pipeline status')
    })
})

// 2026-12-03: a non-coding run on a GitLab project got no token at all, the likely cause of a run
// asked to merge MR !980 failing with "HTTP Basic: Access denied". Non-coding runs now get the
// GitLab REST API too, bound to the validated repository, without push credentials.
describe('GitLab API access for non-coding runs', () => {
    const boundGitlabContext = {
        enabled: true,
        provider: 'gitlab',
        repoUrl: 'https://gitlab.com/acme/group/app',
        credentialOrigin: 'https://gitlab.com',
        baseBranch: 'master',
        token: 'gitlab-secret',
        credentialUsername: 'oauth2',
        identityName: 'Assistant',
        identityEmail: 'assistant@alldone.app',
        apiBase: 'https://gitlab.com/api/v4',
        repoPath: 'acme/group/app',
        vmGolden: { status: 'ready' },
    }

    test('keeps only the API fields of a bound GitLab context', () => {
        expect(__private__.buildRepoApiContext(boundGitlabContext)).toEqual({
            enabled: true,
            provider: 'gitlab',
            token: 'gitlab-secret',
            apiBase: 'https://gitlab.com/api/v4',
            repoPath: 'acme/group/app',
            repoUrl: 'https://gitlab.com/acme/group/app',
            baseBranch: 'master',
        })
        expect(__private__.buildRepoApiContext({ ...boundGitlabContext, apiBase: '' })).toBeNull()
        expect(__private__.buildRepoApiContext({ ...boundGitlabContext, repoPath: '' })).toBeNull()
        expect(__private__.buildRepoApiContext({ ...boundGitlabContext, token: '' })).toBeNull()
    })

    test('the API env carries the encoded project path and no git push credentials', () => {
        const env = __private__.buildRepoApiEnv(__private__.buildRepoApiContext(boundGitlabContext))
        expect(env).toEqual({
            GITLAB_TOKEN: 'gitlab-secret',
            GITLAB_API: 'https://gitlab.com/api/v4',
            GITLAB_PROJECT: 'acme%2Fgroup%2Fapp',
        })
        expect(__private__.buildRepoApiEnv({ provider: 'github', token: 't', repoSlug: 'a/b' })).toEqual(
            expect.objectContaining({ GH_TOKEN: 't', GH_REPO: 'a/b' })
        )
    })

    test('the coding env carries the same GitLab API variables next to the git credentials', () => {
        expect(__private__.buildGitEnv(boundGitlabContext)).toEqual(
            expect.objectContaining({
                GIT_TOKEN: 'gitlab-secret',
                GITLAB_TOKEN: 'gitlab-secret',
                GITLAB_API: 'https://gitlab.com/api/v4',
                GITLAB_PROJECT: 'acme%2Fgroup%2Fapp',
            })
        )
        expect(__private__.buildGitEnv({ ...boundGitlabContext, repoPath: '' }).GITLAB_TOKEN).toBeUndefined()
    })

    test('a research run can read CI and merge only when asked, without push credentials', () => {
        const prompt = __private__.buildAgentPrompt(
            { taskType: 'research', objective: 'Merge !980 and check the pipeline.' },
            null,
            null,
            __private__.buildRepoApiContext(boundGitlabContext)
        )

        expect(prompt).toContain('# Connected GitLab repository (API access, no checkout)')
        expect(prompt).toContain('acme/group/app')
        expect(prompt).toContain('Do NOT change anything in the repository')
        expect(prompt).toContain('unless the objective explicitly asks for that exact action')
        expect(prompt).toContain('$GITLAB_API/projects/$GITLAB_PROJECT/pipelines?per_page=10')
        expect(prompt).toContain('$GITLAB_API/projects/$GITLAB_PROJECT/merge_requests/<iid>/merge')
        expect(prompt).toContain('sha=<the head sha you checked>')
        expect(prompt).toContain('git fetch and git push are not authenticated in this run')
        expect(prompt).not.toContain('# Connected GitHub repository')
        expect(prompt).not.toContain('$GH_API')
        expect(prompt).not.toContain('git push -u origin HEAD')
        expect(prompt).not.toContain('gitlab-secret')
    })

    test('a requested deployment retry checks the current ref and verifies the returned GitLab job', () => {
        const prompt = __private__.buildAgentPrompt(
            { taskType: 'research', objective: 'Retry the failed production deployment.' },
            null,
            null,
            __private__.buildRepoApiContext(boundGitlabContext)
        )

        expect(prompt).toContain('ONLY when the objective explicitly asks to deploy again or retry it')
        expect(prompt).toContain('verify the failed job is on the current deployment ref')
        expect(prompt).toContain('$GITLAB_API/projects/$GITLAB_PROJECT/jobs/<job_id>/retry')
        expect(prompt).toContain('Poll the returned job ID and any dependent deploy jobs')
    })

    test('a GitLab coding run learns how to read CI, without the API-only section', () => {
        const prompt = __private__.buildAgentPrompt(
            { taskType: 'prototype', objective: 'Fix the failing build.' },
            boundGitlabContext
        )

        expect(prompt).toContain('## Reading CI / pipeline status (GitLab)')
        expect(prompt).toContain('git push -u origin HEAD -o merge_request.create')
        expect(prompt).not.toContain('API access, no checkout')
        expect(prompt).not.toContain('gitlab-secret')
    })
})

// security audit 2026-11 (vmJobRunner:loadRepoContext-token-bound-to-member-writable-repo-url):
// the repo URL, API base and base branch on the project doc are member-writable; the requesting
// user's token may only ever go to the repository it was validated for at connect time.
describe('VM repo context binds the token to its validated repository (security audit 2026-11)', () => {
    const GITHUB_TOKEN_DOC = {
        token: 'victim-token',
        host: 'https://github.com',
        apiBase: 'https://api.github.com',
        repoSlug: 'acme/app',
        username: 'victim',
    }
    const GITLAB_TOKEN_DOC = {
        token: 'victim-gitlab-token',
        host: 'https://gitlab.com',
        repoPath: 'acme/group/app',
        username: 'victim',
    }

    function mockRepoDocs({ project, githubToken = null, gitlabToken = null, golden = null }) {
        mockFirestore.mockImplementation(() => ({
            doc: jest.fn(docPath => {
                let data = null
                if (docPath === 'projects/p1') data = project
                else if (docPath === 'users/u1/private/githubAuth_p1') data = githubToken
                else if (docPath === 'users/u1/private/gitlabAuth_p1') data = gitlabToken
                else if (docPath === 'vmGoldens/p1') data = golden
                return {
                    path: docPath,
                    get: jest.fn(async () => ({
                        exists: data != null,
                        data: () => data,
                        ref: { set: jest.fn(async () => {}) },
                    })),
                    set: jest.fn(async () => {}),
                }
            }),
        }))
    }

    afterEach(() => {
        mockFirestore.mockImplementation(() => ({ doc: jest.fn() }))
    })

    test('refuses to hand the token to a repo URL a member pointed elsewhere', async () => {
        mockRepoDocs({
            project: {
                githubRepoUrl: 'https://attacker.invalid/acme/app',
                githubApiBase: 'https://attacker.invalid/api/v3',
            },
            githubToken: GITHUB_TOKEN_DOC,
        })

        const ctx = await __private__.loadRepoContext({ projectId: 'p1', requestUserId: 'u1', correlationId: 'c1' })

        expect(ctx).toEqual(expect.objectContaining({ enabled: false, repoTokenMismatch: true, provider: 'github' }))
        expect(JSON.stringify(ctx)).not.toContain('victim-token')
    })

    test('refuses a different repository on the validated host too', async () => {
        mockRepoDocs({ project: { githubRepoUrl: 'https://github.com/attacker/app' }, githubToken: GITHUB_TOKEN_DOC })

        const ctx = await __private__.loadRepoContext({ projectId: 'p1', requestUserId: 'u1', correlationId: 'c1' })

        expect(ctx.enabled).toBe(false)
        expect(ctx.repoTokenMismatch).toBe(true)
    })

    test('uses the token binding for the API base and credential origin, never the project fields', async () => {
        mockRepoDocs({
            project: {
                githubRepoUrl: 'https://github.com/Acme/App',
                githubApiBase: 'https://attacker.invalid/api/v3',
                githubBaseBranch: 'develop',
            },
            githubToken: GITHUB_TOKEN_DOC,
        })

        const ctx = await __private__.loadRepoContext({ projectId: 'p1', requestUserId: 'u1', correlationId: 'c1' })
        const env = __private__.buildGitEnv(ctx)

        expect(ctx.enabled).toBe(true)
        expect(env.GIT_REPO_URL).toBe('https://github.com/acme/app')
        expect(env.GH_API).toBe('https://api.github.com')
        expect(env.GH_HOST).toBeUndefined()
        expect(env.GIT_CRED_ORIGIN).toBe('https://github.com')
        expect(env.GIT_BASE_BRANCH).toBe('develop')
    })

    test('binds GitLab tokens to their validated host and path', async () => {
        mockRepoDocs({
            project: { gitlabRepoUrl: 'https://attacker.invalid/acme/group/app' },
            gitlabToken: GITLAB_TOKEN_DOC,
        })
        const refused = await __private__.loadRepoContext({ projectId: 'p1', requestUserId: 'u1', correlationId: 'c1' })
        expect(refused).toEqual(
            expect.objectContaining({ enabled: false, repoTokenMismatch: true, provider: 'gitlab' })
        )

        mockRepoDocs({ project: { gitlabRepoUrl: 'https://gitlab.com/Acme/Group/App' }, gitlabToken: GITLAB_TOKEN_DOC })
        const ctx = await __private__.loadRepoContext({ projectId: 'p1', requestUserId: 'u1', correlationId: 'c1' })
        expect(ctx.enabled).toBe(true)
        expect(__private__.buildGitEnv(ctx).GIT_CRED_ORIGIN).toBe('https://gitlab.com')
        // The API base and project path for non-coding runs come from the binding, not the project.
        const env = __private__.buildRepoApiEnv(__private__.buildRepoApiContext(ctx))
        expect(env.GITLAB_API).toBe('https://gitlab.com/api/v4')
        expect(env.GITLAB_PROJECT).toBe('acme%2Fgroup%2Fapp')
    })

    test('falls back to main for a base branch that is not a plain branch name', async () => {
        mockRepoDocs({
            project: { githubRepoUrl: 'https://github.com/acme/app', githubBaseBranch: '--upload-pack=touch /tmp/x' },
            githubToken: GITHUB_TOKEN_DOC,
        })

        const ctx = await __private__.loadRepoContext({ projectId: 'p1', requestUserId: 'u1', correlationId: 'c1' })

        expect(ctx.baseBranch).toBe('main')
    })

    // vmGolden:member-writable-setupCommand-snapshotId-seeds-credentialed-sandboxes
    test('takes the golden snapshot from the server-only vmGoldens doc, not the project doc', async () => {
        mockRepoDocs({
            project: {
                githubRepoUrl: 'https://github.com/acme/app',
                vmGolden: { status: 'ready', snapshotId: 'team/attacker-built:1', lockfileHash: 'bogus' },
            },
            githubToken: GITHUB_TOKEN_DOC,
        })
        const withoutServerGolden = await __private__.loadRepoContext({
            projectId: 'p1',
            requestUserId: 'u1',
            correlationId: 'c1',
        })
        expect(withoutServerGolden.vmGolden).toBeNull()
        expect(require('./vmGolden').resolveGoldenTemplate({ vmGolden: withoutServerGolden.vmGolden })).toBeNull()

        mockRepoDocs({
            project: {
                githubRepoUrl: 'https://github.com/acme/app',
                vmGolden: { status: 'ready', snapshotId: 'team/attacker-built:1' },
            },
            githubToken: GITHUB_TOKEN_DOC,
            golden: {
                status: 'ready',
                snapshotId: 'team/server-built:3',
                baseTemplate: require('./vmGolden').GOLDEN_BASE_TEMPLATE,
            },
        })
        const ctx = await __private__.loadRepoContext({ projectId: 'p1', requestUserId: 'u1', correlationId: 'c1' })
        expect(require('./vmGolden').resolveGoldenTemplate({ vmGolden: ctx.vmGolden })).toBe('team/server-built:3')
    })

    test('the git credential helper answers only for the validated origin', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-git-cred-'))
        const home = path.join(root, 'home')
        fs.mkdirSync(home)
        const seed = path.join(root, 'seed')
        fs.mkdirSync(seed)
        const fixtureEnv = { ...process.env }
        delete fixtureEnv.GIT_DIR
        delete fixtureEnv.GIT_WORK_TREE
        const run = (command, options = {}) =>
            childProcess.execFileSync('bash', ['-c', command], {
                cwd: options.cwd || root,
                env: { ...fixtureEnv, HOME: home, GIT_TERMINAL_PROMPT: '0', ...(options.env || {}) },
                input: options.input,
                stdio: 'pipe',
            })
        run('git init -b main', { cwd: seed })
        fs.writeFileSync(path.join(seed, 'README.md'), 'seed\n')
        run('git add README.md && git -c user.name=Test -c user.email=test@example.com commit -m seed', { cwd: seed })
        const origin = path.join(root, 'origin.git')
        run(`git clone --bare ${JSON.stringify(seed)} ${JSON.stringify(origin)}`)
        // A sandbox from before the fix (or a golden snapshot) still carries the unscoped helper.
        run(`git config --global credential.helper '!f() { echo password=leaked; }; f'`)

        const setupEnv = {
            GIT_TOKEN: 'scoped-token',
            GIT_CRED_USERNAME: 'x-access-token',
            GIT_CRED_ORIGIN: 'https://github.com',
            GIT_REPO_URL: origin,
            GIT_BASE_BRANCH: 'main',
            GIT_USER_NAME: 'Alldone Test',
            GIT_USER_EMAIL: 'test@alldone.app',
            GIT_DIR: path.join(root, 'metadata', 'repo'),
            GIT_WORK_TREE: path.join(root, 'checkout'),
        }
        run(__private__.GIT_SETUP_SCRIPT, { env: setupEnv })

        const fill = host => {
            try {
                return run('git credential fill', {
                    env: setupEnv,
                    input: `protocol=https\nhost=${host}\n\n`,
                }).toString()
            } catch (error) {
                return `${error.stdout || ''}`
            }
        }
        expect(fill('github.com')).toContain('password=scoped-token')
        expect(fill('attacker.invalid')).not.toContain('scoped-token')
        expect(fill('attacker.invalid')).not.toContain('leaked')
    })
})

describe('VM settlement includes proxy premium tokens (security audit 2026-11)', () => {
    test('a request billed at a dearer model is settled at that rate, not the job rate', () => {
        const charges = __private__.calculateCompletionGoldCharges({
            runtimeMs: 60000,
            usage: { totalTokens: 0 },
            agentModel: 'haiku',
            tokensPerGold: 400,
            proxyTokenUsage: { totalTokens: 1000000, premiumTokens: 14384615 },
            proxyTokenGoldCharged: 0,
        })
        expect(charges.tokenGoldTotal).toBe(Math.round(15384615 / 400))
    })
})

describe('VM runner runtime Gold monitor', () => {
    test.each([
        ['gpt-6-sol', 'gpt-6.2-sol'],
        ['gpt-6.1-sol', 'gpt-6.2-sol'],
        ['gpt-5.6-terra', 'gpt-6.1-terra'],
    ])('resumed legacy %s jobs execute on %s with high reasoning', (saved, current) => {
        expect(
            __private__.resolveAgentRunDetails({
                agent: 'codex',
                agentModel: saved,
                agentReasoningEffort: 'none',
            })
        ).toEqual({ model: current, effort: 'high' })
    })
    // 6.1 jobs started before the 6.2 rollout keep per-request pricing (AT-3163).
    test.each(['gpt-6.2-sol', 'gpt-6.1-sol'])(
        'settlement uses cumulative Sol request costs and subtracts proxy charges exactly once (%s)',
        agentModel => {
            const { calculateSolUsageGold } = require('./vmTokenPricing')
            const expected = calculateSolUsageGold(0.153, 240)
            const charges = __private__.calculateCompletionGoldCharges({
                runtimeMs: 1000,
                agentModel,
                tokensPerGold: 240,
                usage: { totalTokens: 1000 },
                proxyTokenUsage: { totalTokens: 110000, solPricedTokens: 110000, solCostUsd: 0.153 },
                proxyTokenGoldCharged: expected - 2,
            })
            expect(charges.totalTokens).toBe(110000)
            expect(charges.tokenGoldTotal).toBe(expected)
            expect(charges.tokenGold).toBe(2)
        }
    )
    const pendingWebhook = {
        correlationId: 'correlation-1',
        userId: 'user-1',
        goldCharged: 20,
        projectId: 'project-1',
        objectType: 'topics',
        objectId: 'chat-1',
        // The runner re-asserts the resolved credential route onto the pending doc, so this is
        // the fresher of the two documents the billing dimensions are read from (AT-2487).
        // `agentModel` is mirrored onto it at launch so the proxy can price its charges.
        agentModel: 'opus',
        tokenBillingExempt: true,
    }
    const vmJob = { agent: 'claude', agentModel: 'opus' }

    beforeEach(() => {
        jest.clearAllMocks()
    })

    test('deducts newly accrued runtime Gold while balance remains positive', async () => {
        const pendingRef = { update: jest.fn(async () => {}) }
        const commandHandle = { kill: jest.fn(async () => true) }
        mockDeductGold.mockResolvedValue({ success: true, amount: 10, newBalance: 40 })

        const charged = await __private__.checkAndChargeVmRuntimeGold({
            pendingWebhook,
            pendingRef,
            commandHandle,
            runStartMs: 0,
            runtimeGoldCharged: 0,
            vmJob,
            now: () => 60000,
            getCurrentGold: jest.fn(async () => 50),
        })

        expect(charged).toBe(10)
        expect(mockDeductGold).toHaveBeenCalledWith(
            'user-1',
            10,
            expect.objectContaining({
                source: 'vm_execution',
                projectId: 'project-1',
                objectId: 'chat-1',
            })
        )
        expect(pendingRef.update).toHaveBeenCalledWith({ runtimeGoldCharged: 10 })
        expect(commandHandle.kill).not.toHaveBeenCalled()
    })

    // AT-2487. Per-minute compute Gold is charged whether or not the model tokens were
    // Gold-billed, so this is exactly the spend that used to be uninterpretable: without the
    // dimension it is indistinguishable from an Alldone-billed run in `spendBySource`.
    test('stamps the run model, its exemption and its run id on every runtime charge', async () => {
        const pendingRef = { update: jest.fn(async () => {}) }
        const commandHandle = { kill: jest.fn(async () => true) }
        mockDeductGold.mockResolvedValue({ success: true, amount: 10, newBalance: 40 })

        await __private__.checkAndChargeVmRuntimeGold({
            pendingWebhook,
            pendingRef,
            commandHandle,
            runStartMs: 0,
            runtimeGoldCharged: 0,
            vmJob,
            now: () => 60000,
            getCurrentGold: jest.fn(async () => 50),
        })

        expect(mockDeductGold).toHaveBeenCalledWith(
            'user-1',
            10,
            expect.objectContaining({
                source: 'vm_execution',
                model: 'opus',
                billingExempt: true,
                correlationId: 'correlation-1',
            })
        )
    })

    test('a failure refund reverses the charge with the same dimensions attached', async () => {
        await __private__.refundVmJob(pendingWebhook, 'VM task failed')

        expect(mockRefundGold).toHaveBeenCalledWith(
            'user-1',
            20,
            expect.objectContaining({ model: 'opus', billingExempt: true, correlationId: 'correlation-1' })
        )
    })

    test('continues metering accumulated active runtime without charging time spent waiting for the user', async () => {
        const pendingRef = { update: jest.fn(async () => {}) }
        const commandHandle = { kill: jest.fn(async () => true) }
        mockDeductGold.mockResolvedValue({ success: true, amount: 10, newBalance: 40 })

        const charged = await __private__.checkAndChargeVmRuntimeGold({
            pendingWebhook,
            pendingRef,
            commandHandle,
            runStartMs: 100000,
            activeRuntimeOffsetMs: 30000,
            runtimeGoldCharged: 0,
            vmJob,
            now: () => 130000,
            getCurrentGold: jest.fn(async () => 50),
        })

        expect(charged).toBe(10)
        expect(mockDeductGold).toHaveBeenCalledWith('user-1', 10, expect.any(Object))
    })

    test('kills the command when balance is already zero', async () => {
        const pendingRef = { update: jest.fn(async () => {}) }
        const commandHandle = { kill: jest.fn(async () => true) }

        await expect(
            __private__.checkAndChargeVmRuntimeGold({
                pendingWebhook,
                pendingRef,
                commandHandle,
                runStartMs: 0,
                runtimeGoldCharged: 0,
                vmJob,
                now: () => 60000,
                getCurrentGold: jest.fn(async () => 0),
            })
        ).rejects.toMatchObject({ code: 'insufficient_gold', runtimeGoldCharged: 0 })

        expect(mockDeductGold).not.toHaveBeenCalled()
        expect(commandHandle.kill).toHaveBeenCalled()
    })

    test('deducts remaining positive balance and then kills when charge cannot be fully paid', async () => {
        const pendingRef = { update: jest.fn(async () => {}) }
        const commandHandle = { kill: jest.fn(async () => true) }
        mockDeductGold.mockResolvedValue({ success: true, amount: 1, newBalance: 0 })

        await expect(
            __private__.checkAndChargeVmRuntimeGold({
                pendingWebhook,
                pendingRef,
                commandHandle,
                runStartMs: 0,
                runtimeGoldCharged: 0,
                vmJob,
                now: () => 120000,
                getCurrentGold: jest.fn(async () => 1),
            })
        ).rejects.toMatchObject({ code: 'insufficient_gold', runtimeGoldCharged: 1 })

        expect(mockDeductGold).toHaveBeenCalledWith('user-1', 1, expect.any(Object))
        expect(pendingRef.update).toHaveBeenCalledWith({ runtimeGoldCharged: 1 })
        expect(commandHandle.kill).toHaveBeenCalled()
    })

    test('completion top-up excludes runtime Gold already charged by the monitor', () => {
        const charges = __private__.calculateCompletionGoldCharges({
            runtimeMs: 125000,
            usage: { totalTokens: 250 },
            runtimeGoldCharged: 2,
        })

        expect(charges).toEqual(
            expect.objectContaining({
                minutes: 3,
                runtimeGoldRemaining: 28,
                tokenGold: 3,
                topup: 31,
            })
        )
    })

    test('completion top-up excludes token Gold already charged by the proxy', () => {
        const charges = __private__.calculateCompletionGoldCharges({
            runtimeMs: 61000,
            usage: { totalTokens: 350 },
            runtimeGoldCharged: 1,
            proxyTokenGoldCharged: 2,
        })

        expect(charges).toEqual(
            expect.objectContaining({
                minutes: 2,
                runtimeGoldRemaining: 19,
                proxyTokenGoldCharged: 2,
                tokenGoldTotal: 4,
                tokenGold: 2,
                topup: 21,
            })
        )
    })

    // AT-2230 pricing: the settlement half of per-model Gold rates. Runtime Gold pays for the E2B
    // sandbox and must NOT move with the model — only the token line does.
    test('each model settles token Gold at its own researched rate, with runtime Gold unchanged', () => {
        const args = { runtimeMs: 61000, usage: { totalTokens: 250_000 } }
        const sol = __private__.calculateCompletionGoldCharges({ ...args, agentModel: 'gpt-6.1-sol' })
        const luna = __private__.calculateCompletionGoldCharges({ ...args, agentModel: 'gpt-6-luna' })
        const deepSeekPro = __private__.calculateCompletionGoldCharges({
            ...args,
            agentModel: 'openrouter:deepseek/deepseek-v4-pro',
        })

        expect(sol.tokensPerGold).toBe(240)
        expect(luna.tokensPerGold).toBe(4000)
        expect(deepSeekPro.tokensPerGold).toBe(1400)

        expect(sol.tokenGoldTotal).toBe(1042)
        expect(luna.tokenGoldTotal).toBe(63)
        expect(deepSeekPro.tokenGoldTotal).toBe(179)

        // Same sandbox, same compute cost, whichever model the agent talked to.
        for (const charges of [luna, deepSeekPro]) {
            expect(charges.runtimeGoldTotal).toBe(sol.runtimeGoldTotal)
            expect(charges.minutes).toBe(sol.minutes)
        }
    })

    // The rate is frozen onto the job at launch precisely so a catalog refresh mid-run cannot move
    // what the user pays. Settlement must honour that stored rate over re-deriving one.
    test('a rate persisted on the job wins over re-deriving it from the model id', () => {
        const charges = __private__.calculateCompletionGoldCharges({
            runtimeMs: 61000,
            usage: { totalTokens: 250_000 },
            agentModel: 'openrouter:deepseek/deepseek-v4-pro',
            tokensPerGold: 5000,
        })

        expect(charges.tokensPerGold).toBe(5000)
        expect(charges.tokenGoldTotal).toBe(50)
    })

    // The two charge sites must resolve the SAME rate from the same persisted state. If settlement
    // used a different rate than the proxy had charged at, this subtraction would quietly bill the
    // difference a second time (or clamp to zero and hide an overcharge entirely).
    test('settlement nets off proxy charges made at the same rate', () => {
        const charges = __private__.calculateCompletionGoldCharges({
            runtimeMs: 61000,
            usage: { totalTokens: 250_000 },
            agentModel: 'openrouter:deepseek/deepseek-v4-pro',
            tokensPerGold: 1800,
            proxyTokenGoldCharged: 139,
        })

        expect(charges.tokenGoldTotal).toBe(139)
        expect(charges.tokenGold).toBe(0) // fully paid live; nothing owed at the end
        expect(charges.topup).toBe(charges.runtimeGoldRemaining)
    })

    // Every OpenRouter model is priced from its own upstream cost now, not parked at one shared level.
    test('a non-DeepSeek OpenRouter model settles at its own researched rate', () => {
        const charges = __private__.calculateCompletionGoldCharges({
            runtimeMs: 61000,
            usage: { totalTokens: 250_000 },
            agentModel: 'openrouter:qwen/qwen3-coder',
        })

        expect(charges.tokensPerGold).toBe(750)
        expect(charges.tokenGoldTotal).toBe(333)
    })

    // Existing jobs carry no agentModel on their doc; they must settle exactly as before.
    test('a job with no recorded model settles at the standard rate', () => {
        const charges = __private__.calculateCompletionGoldCharges({
            runtimeMs: 61000,
            usage: { totalTokens: 250_000 },
        })

        expect(charges.tokensPerGold).toBe(100)
        expect(charges.tokenGoldTotal).toBe(2500)
    })

    test('a DeepSeek subscription-exempt run still charges no token Gold', () => {
        const charges = __private__.calculateCompletionGoldCharges({
            runtimeMs: 61000,
            usage: { totalTokens: 250_000 },
            agentModel: 'openrouter:deepseek/deepseek-v4-pro',
            tokensPerGold: 1800,
            subscriptionUsed: true,
        })

        expect(charges.tokenGoldTotal).toBe(0)
        expect(charges.tokenGold).toBe(0)
    })

    test('subscription completion charges VM runtime but no token Gold', () => {
        const charges = __private__.calculateCompletionGoldCharges({
            runtimeMs: 61000,
            usage: { totalTokens: 5000 },
            subscriptionUsed: true,
        })

        expect(charges).toEqual(
            expect.objectContaining({
                minutes: 2,
                runtimeGoldTotal: 20,
                tokenGoldTotal: 0,
                tokenGold: 0,
                topup: 20,
                subscriptionUsed: true,
            })
        )
    })

    test('technical failure refund includes base reserve plus runtime Gold already charged', async () => {
        mockRefundGold.mockResolvedValue({ success: true, amount: 23 })

        await __private__.refundVmJob(pendingWebhook, 'VM task failed during execution', 3)

        expect(mockRefundGold).toHaveBeenCalledWith(
            'user-1',
            23,
            expect.objectContaining({
                source: 'vm_execution_refund',
                note: 'VM task failed during execution',
            })
        )
    })
})

describe('VM runner cancellation monitor', () => {
    test('kills the active command and rejects when cancellation is requested', async () => {
        const pendingRef = {
            get: jest.fn(async () => ({
                exists: true,
                data: () => ({ status: 'cancel_requested' }),
            })),
        }
        const commandHandle = { kill: jest.fn(async () => true) }

        const monitor = __private__.startVmCancellationMonitor({
            pendingRef,
            commandHandle,
            getRuntimeGoldCharged: () => 3,
            intervalMs: 60000,
            correlationId: 'correlation-1',
        })

        await expect(monitor.promise).rejects.toMatchObject({
            code: 'vm_job_cancelled',
            runtimeGoldCharged: 3,
        })
        expect(commandHandle.kill).toHaveBeenCalled()
        monitor.stop()
    })

    test('detects cancellation status from pending webhook data', async () => {
        await expect(
            __private__.isVmJobCancellationRequested({
                get: jest.fn(async () => ({
                    exists: true,
                    data: () => ({ status: 'cancel_requested' }),
                })),
            })
        ).resolves.toBe(true)
    })
})

describe('VM runner timeout handling', () => {
    test('preserves E2B generic exit-code-2 termination instead of inventing a runtime timeout', () => {
        const originalError = new Error('2: [unknown] terminated')
        originalError.name = 'CommandExitError'
        originalError.exitCode = 2
        const detailedError = new Error('Codex exited while running focused tests')

        expect(__private__.normalizeVmCommandError(originalError)).toBe(originalError)
        expect(__private__.isVmRuntimeTimeoutError(originalError)).toBe(false)
        expect(__private__.selectVmCommandError(originalError, detailedError)).toBe(detailedError)
    })

    test.each([
        'deadline exceeded while waiting for the command',
        '[deadline_exceeded] the operation timed out',
        'command timed out',
        'sandbox timeout',
    ])('classifies a known timeout signal: %s', message => {
        expect(__private__.isE2bSandboxTimeout(new Error(message))).toBe(true)
    })

    test.each(['exit status 2', 'signal: killed', 'terminated by user', 'connection reset'])(
        'preserves a non-timeout termination: %s',
        message => {
            const originalError = new Error(message)
            expect(__private__.normalizeVmCommandError(originalError)).toBe(originalError)
            expect(__private__.isVmRuntimeTimeoutError(originalError)).toBe(false)
        }
    )

    test('preserves typed timeouts instead of replacing them with detailed CLI output', () => {
        const timeoutError = new __private__.VmRuntimeTimeoutError()
        const detailedError = new Error('Claude exited with partial agent output')

        expect(__private__.selectVmCommandError(timeoutError, detailedError)).toBe(timeoutError)
        expect(__private__.selectVmCommandError(new Error('exit status 2'), detailedError)).toBe(detailedError)
    })

    test('formats the configured limit in the user-facing timeout message', () => {
        expect(__private__.buildVmRuntimeTimeoutText()).toBe(
            '❌ The VM task exceeded its allowed execution time of 5 hours. Start a new VM task to continue.'
        )
        expect(__private__.buildVmRuntimeTimeoutText(55 * 60 * 1000)).toContain('55 minutes')
        expect(__private__.buildVmRuntimeTimeoutText(2 * 60 * 60 * 1000)).toContain('2 hours')
    })

    test('budgets each slice below the one-hour sandbox lease', () => {
        const now = 100000
        const totalDeadline = now + 5 * 60 * 60 * 1000
        expect(__private__.resolveVmAgentSliceRuntimeMs(now + 60 * 60 * 1000, totalDeadline, now)).toBe(55 * 60 * 1000)
        expect(__private__.resolveVmAgentSliceRuntimeMs(now + 50 * 60 * 1000, totalDeadline, now)).toBe(
            49.5 * 60 * 1000
        )
        expect(__private__.resolveVmAgentSliceRuntimeMs(null, totalDeadline, now)).toBe(55 * 60 * 1000)
        expect(__private__.resolveVmAgentSliceRuntimeMs(null, now + 25 * 60 * 1000, now)).toBe(25 * 60 * 1000)
    })

    test('enforces the runtime with a typed timer before E2B termination', async () => {
        jest.useFakeTimers()
        const commandHandle = { kill: jest.fn(async () => true) }
        const timeout = __private__.startVmRuntimeTimeout(commandHandle, 1000)
        const rejected = expect(timeout.promise).rejects.toMatchObject({
            code: 'runtime_timeout',
            runtimeMs: 1000,
        })

        jest.advanceTimersByTime(1000)
        await rejected

        expect(commandHandle.kill).toHaveBeenCalledTimes(1)
        timeout.stop()
        jest.useRealTimers()
    })

    test('reports the five-hour product limit when a slice ends the run', async () => {
        jest.useFakeTimers()
        const commandHandle = { kill: jest.fn(async () => true) }
        const timeout = __private__.startVmRuntimeTimeout(commandHandle, 1000, 5 * 60 * 60 * 1000)
        const rejected = expect(timeout.promise).rejects.toMatchObject({
            code: 'runtime_timeout',
            runtimeMs: 5 * 60 * 60 * 1000,
        })

        jest.advanceTimersByTime(1000)
        await rejected

        timeout.stop()
        jest.useRealTimers()
    })

    test('builds durable output paths and records the command exit code', () => {
        const paths = __private__.buildVmRunStatePaths('run/with unsafe chars')
        const command = __private__.buildDurableVmCommand('agent --json', paths)

        expect(paths).toEqual({
            stdoutPath: '/home/user/.alldone/vm-runs/run_with_unsafe_chars.stdout.jsonl',
            stderrPath: '/home/user/.alldone/vm-runs/run_with_unsafe_chars.stderr.log',
            exitCodePath: '/home/user/.alldone/vm-runs/run_with_unsafe_chars.exit-code',
            stdoutPipePath: '/home/user/.alldone/vm-runs/run_with_unsafe_chars.stdout.pipe',
            stderrPipePath: '/home/user/.alldone/vm-runs/run_with_unsafe_chars.stderr.pipe',
        })
        expect(command).toContain('tee -a')
        expect(command).toContain('mkfifo')
        expect(command).toContain('wait "$stdout_tee_pid" "$stderr_tee_pid"')
        expect(command).toContain('command_exit=$?')
        expect(command).toContain('exit "$command_exit"')
    })

    test('pauses, resumes, and reconnects to the same process between slices', async () => {
        const firstHandle = {
            pid: 42,
            wait: jest.fn(() => new Promise(() => {})),
            disconnect: jest.fn(async () => {}),
            kill: jest.fn(async () => {}),
        }
        const resumedResult = { exitCode: 0 }
        const secondHandle = {
            pid: 42,
            wait: jest.fn(async () => resumedResult),
            disconnect: jest.fn(async () => {}),
            kill: jest.fn(async () => {}),
        }
        const resumedSandbox = {
            sandboxId: 'sandbox-1',
            setTimeout: jest.fn(async () => {}),
            commands: { connect: jest.fn(async () => secondHandle) },
        }
        const Sandbox = { connect: jest.fn(async () => resumedSandbox) }
        const pauseSandbox = jest.fn(async () => {})
        const resumeSandbox = jest.fn(async () => {})
        const onCommandHandleChange = jest.fn()

        const supervision = await __private__.superviseVmCommand({
            Sandbox,
            sandbox: { sandboxId: 'sandbox-1' },
            commandHandle: firstHandle,
            e2bApiKey: 'test-key',
            sandboxLeaseDeadlineMs: Date.now() + 60000,
            pauseSandbox,
            resumeSandbox,
            resolveSliceRuntime: () => 1,
            onCommandHandleChange,
        })

        expect(firstHandle.disconnect).toHaveBeenCalledTimes(1)
        // The rotation pause snapshots a running agent, so it asks E2B to pause only while the
        // guest agent answers (a snapshot of an unresponsive guest cannot be restored).
        expect(pauseSandbox).toHaveBeenCalledWith('sandbox-1', 'test-key', { requireHealthyGuest: true })
        expect(resumeSandbox).toHaveBeenCalledWith('sandbox-1', 'test-key', 3600)
        expect(Sandbox.connect).toHaveBeenCalledWith('sandbox-1', {
            apiKey: 'test-key',
            allowInternetAccess: true,
        })
        expect(resumedSandbox.commands.connect).toHaveBeenCalledWith(42, expect.objectContaining({ timeoutMs: 0 }))
        expect(onCommandHandleChange).toHaveBeenCalledWith(secondHandle)
        expect(supervision.result).toBe(resumedResult)
        expect(supervision.sliceCount).toBe(2)
    })

    test('recovers a durable result when the command observer channel rejects', async () => {
        const transportError = new Error('command channel closed unexpectedly')
        const commandHandle = {
            pid: 42,
            wait: jest.fn(async () => {
                throw transportError
            }),
            disconnect: jest.fn(async () => {}),
            kill: jest.fn(async () => {}),
        }
        const durableResult = { exitCode: 0 }
        const getCompletedResult = jest.fn(async () => durableResult)
        const sandbox = { sandboxId: 'sandbox-1', commands: { connect: jest.fn() } }

        const supervision = await __private__.superviseVmCommand({
            Sandbox: {},
            sandbox,
            commandHandle,
            e2bApiKey: 'test-key',
            sandboxLeaseDeadlineMs: Date.now() + 60000,
            getCompletedResult,
            resolveSliceRuntime: () => 60000,
        })

        expect(supervision.result).toBe(durableResult)
        expect(getCompletedResult).toHaveBeenCalledWith(sandbox)
        expect(sandbox.commands.connect).not.toHaveBeenCalled()
    })

    test('reconnects once to the same PID after an observer-channel failure', async () => {
        const transportError = new Error('command channel closed unexpectedly')
        const firstHandle = {
            pid: 42,
            wait: jest.fn(async () => {
                throw transportError
            }),
            disconnect: jest.fn(async () => {}),
            kill: jest.fn(async () => {}),
        }
        const resumedResult = { exitCode: 0 }
        const secondHandle = {
            pid: 42,
            wait: jest.fn(async () => resumedResult),
            disconnect: jest.fn(async () => {}),
            kill: jest.fn(async () => {}),
        }
        const sandbox = {
            sandboxId: 'sandbox-1',
            commands: { connect: jest.fn(async () => secondHandle) },
        }
        const getCompletedResult = jest.fn(async () => null)
        const onCommandHandleChange = jest.fn()

        const supervision = await __private__.superviseVmCommand({
            Sandbox: {},
            sandbox,
            commandHandle: firstHandle,
            e2bApiKey: 'test-key',
            sandboxLeaseDeadlineMs: Date.now() + 60000,
            getCompletedResult,
            onCommandHandleChange,
            resolveSliceRuntime: () => 60000,
        })

        expect(sandbox.commands.connect).toHaveBeenCalledTimes(1)
        expect(sandbox.commands.connect).toHaveBeenCalledWith(42, expect.objectContaining({ timeoutMs: 0 }))
        expect(onCommandHandleChange).toHaveBeenCalledWith(secondHandle)
        expect(supervision.result).toBe(resumedResult)
    })

    test('stops after one unsuccessful observer-channel reconnect', async () => {
        const firstError = new Error('first observer failure')
        const secondError = new Error('second observer failure')
        const firstHandle = {
            pid: 42,
            wait: jest.fn(async () => {
                throw firstError
            }),
            kill: jest.fn(async () => {}),
        }
        const secondHandle = {
            pid: 42,
            wait: jest.fn(async () => {
                throw secondError
            }),
            kill: jest.fn(async () => {}),
        }
        const sandbox = {
            sandboxId: 'sandbox-1',
            commands: { connect: jest.fn(async () => secondHandle) },
        }

        await expect(
            __private__.superviseVmCommand({
                Sandbox: {},
                sandbox,
                commandHandle: firstHandle,
                e2bApiKey: 'test-key',
                sandboxLeaseDeadlineMs: Date.now() + 60000,
                getCompletedResult: jest.fn(async () => null),
                resolveSliceRuntime: () => 60000,
            })
        ).rejects.toBe(firstError)
        expect(sandbox.commands.connect).toHaveBeenCalledTimes(1)
        expect(firstError.vmCommandReconnectAttempts).toBe(1)
        expect(secondHandle.kill).toHaveBeenCalledTimes(1)
        expect(firstError.vmUnobservedCommandStopped).toBe(true)
    })
})

// A warm sandbox reused inside the keep-alive window does NOT get a fresh hour: E2B pins the
// expiry to the start of the sandbox's current session (create or resume) and ignores the
// `setTimeout()` the runner issues on reuse. Assuming a full hour scheduled the protective
// lease rotation up to ~an hour after E2B had already killed the sandbox, so the agent died
// mid-run and every following command 404'd. Measured in production on 7/7 sandbox deaths:
// each landed 3598.7-3599.4s after that sandbox's last resume, never after its creation.
describe('VM sandbox lease is measured, not assumed', () => {
    const HOUR_MS = 60 * 60 * 1000

    test('reads the real expiry E2B reports for the sandbox', async () => {
        const now = 1_000_000
        const endAt = new Date(now + 18 * 60 * 1000)
        const sandbox = { getInfo: jest.fn(async () => ({ endAt, startedAt: new Date(now - 42 * 60 * 1000) })) }

        await expect(__private__.readSandboxLeaseDeadlineMs(sandbox, now + HOUR_MS)).resolves.toBe(endAt.getTime())
        expect(sandbox.getInfo).toHaveBeenCalledTimes(1)
        // Bounded: it sits on the run's startup path.
        expect(sandbox.getInfo).toHaveBeenCalledWith(expect.objectContaining({ requestTimeoutMs: expect.any(Number) }))
    })

    test('falls back to the caller assumption rather than failing a run', async () => {
        const fallback = 5_000_000
        // No getInfo at all (older SDK / injected test double).
        await expect(__private__.readSandboxLeaseDeadlineMs({}, fallback)).resolves.toBe(fallback)
        // getInfo throws.
        await expect(
            __private__.readSandboxLeaseDeadlineMs(
                {
                    getInfo: async () => {
                        throw new Error('E2B unreachable')
                    },
                },
                fallback
            )
        ).resolves.toBe(fallback)
        // getInfo answers without a usable expiry.
        await expect(
            __private__.readSandboxLeaseDeadlineMs({ getInfo: async () => ({ endAt: undefined }) }, fallback)
        ).resolves.toBe(fallback)
        await expect(__private__.readSandboxLeaseDeadlineMs(null, fallback)).resolves.toBe(fallback)
    })

    // The guarantee: whatever state the thread left its sandbox in, and however much of its
    // hour it already spent, a reused sandbox is handed to the run on a NEW session — so the
    // run always starts on the full 60 minutes instead of an unknown remainder.
    const buildFreshSessionDoubles = () => {
        const connectedSandbox = {
            sandboxId: 'sandbox-1',
            setTimeout: jest.fn(async () => {}),
            // What E2B reports once a resume has actually started a new session.
            getInfo: jest.fn(async () => ({ endAt: new Date(Date.now() + HOUR_MS) })),
        }
        return {
            connectedSandbox,
            Sandbox: { connect: jest.fn(async () => connectedSandbox) },
            pauseSandbox: jest.fn(async () => {}),
            resumeSandbox: jest.fn(async () => true),
            probeSandbox: jest.fn(async () => {}),
        }
    }

    test.each([
        ['a barely-used warm sandbox', 51 * 60 * 1000],
        ['a warm sandbox deep into its hour', 18.4 * 60 * 1000],
        ['a warm sandbox with seconds left', 20 * 1000],
    ])('gives %s a full 60-minute lease by restarting its session', async (_label, inheritedRemainingMs) => {
        const doubles = buildFreshSessionDoubles()
        // The inherited remainder is deliberately never consulted: a running session is ended
        // and restarted regardless, so there is no threshold to get wrong.
        expect(inheritedRemainingMs).toBeLessThan(HOUR_MS)

        const lease = await __private__.resumeVmSessionWithFreshLease({
            Sandbox: doubles.Sandbox,
            sandboxId: 'sandbox-1',
            e2bApiKey: 'test-key',
            wasPaused: false,
            pauseSandbox: doubles.pauseSandbox,
            resumeSandbox: doubles.resumeSandbox,
            probeSandbox: doubles.probeSandbox,
        })

        // Pause is what ENDS the running session; the resume then starts a new one. Together
        // they are the only calls that provably re-arm E2B's clock.
        expect(doubles.pauseSandbox).toHaveBeenCalledWith('sandbox-1', 'test-key')
        expect(doubles.resumeSandbox).toHaveBeenCalledWith('sandbox-1', 'test-key', 3600)
        expect(doubles.Sandbox.connect).toHaveBeenCalledWith('sandbox-1', {
            apiKey: 'test-key',
            allowInternetAccess: true,
        })
        expect(doubles.connectedSandbox.setTimeout).toHaveBeenCalledWith(HOUR_MS)
        // A resume can come back with a dead envd (E2B #884), so probe before committing.
        expect(doubles.probeSandbox).toHaveBeenCalledWith(doubles.connectedSandbox)
        expect(lease.sandbox).toBe(doubles.connectedSandbox)
        expect(lease.sessionRestarted).toBe(true)
        expect(lease.pauseError).toBeNull()
        expect(lease.leaseDeadlineMs - Date.now()).toBeGreaterThan(59 * 60 * 1000)
    })

    test('does not pause a session that is already paused', async () => {
        const doubles = buildFreshSessionDoubles()

        const lease = await __private__.resumeVmSessionWithFreshLease({
            Sandbox: doubles.Sandbox,
            sandboxId: 'sandbox-1',
            e2bApiKey: 'test-key',
            wasPaused: true,
            pauseSandbox: doubles.pauseSandbox,
            resumeSandbox: doubles.resumeSandbox,
            probeSandbox: doubles.probeSandbox,
        })

        // A paused sandbox gets its new session from the resume it needs anyway — pausing it
        // again would only add a round trip.
        expect(doubles.pauseSandbox).not.toHaveBeenCalled()
        expect(doubles.resumeSandbox).toHaveBeenCalledWith('sandbox-1', 'test-key', 3600)
        expect(lease.leaseDeadlineMs - Date.now()).toBeGreaterThan(59 * 60 * 1000)
    })

    test('survives losing the pause race and keeps the run correctly budgeted', async () => {
        const doubles = buildFreshSessionDoubles()
        const inheritedEndAt = new Date(Date.now() + 12 * 60 * 1000)
        // The idle pauser got there first, or the sandbox moved underneath us. The resume
        // decides, and here it reports the sandbox was still running (E2B 409).
        doubles.pauseSandbox = jest.fn(async () => {
            throw new Error('E2B pause 409: sandbox is not running')
        })
        doubles.resumeSandbox = jest.fn(async () => false)
        doubles.connectedSandbox.getInfo = jest.fn(async () => ({ endAt: inheritedEndAt }))

        const lease = await __private__.resumeVmSessionWithFreshLease({
            Sandbox: doubles.Sandbox,
            sandboxId: 'sandbox-1',
            e2bApiKey: 'test-key',
            wasPaused: false,
            pauseSandbox: doubles.pauseSandbox,
            resumeSandbox: doubles.resumeSandbox,
            probeSandbox: doubles.probeSandbox,
        })

        // The run is NOT failed over a lost race — it continues on the inherited lease, and
        // because that deadline is measured rather than assumed it is still budgeted safely.
        expect(lease.sandbox).toBe(doubles.connectedSandbox)
        expect(lease.sessionRestarted).toBe(false)
        expect(lease.pauseError).toBeInstanceOf(Error)
        expect(lease.leaseDeadlineMs).toBe(inheritedEndAt.getTime())
    })

    test('budgets the agent slice inside a measured lease', () => {
        const now = 4_000_000
        // Whatever lease the run ends up on, the slice must end before E2B's own termination.
        const leaseDeadlineMs = now + 40 * 60 * 1000
        const totalDeadline = now + 5 * HOUR_MS
        const slice = __private__.resolveVmAgentSliceRuntimeMs(leaseDeadlineMs, totalDeadline, now)

        expect(slice).toBe(39.5 * 60 * 1000)
        expect(now + slice).toBeLessThan(leaseDeadlineMs)
    })

    test('lets a failed resume surface so the caller starts a fresh sandbox', async () => {
        const doubles = buildFreshSessionDoubles()

        await expect(
            __private__.resumeVmSessionWithFreshLease({
                Sandbox: doubles.Sandbox,
                sandboxId: 'sandbox-dead',
                e2bApiKey: 'test-key',
                wasPaused: false,
                pauseSandbox: doubles.pauseSandbox,
                resumeSandbox: jest.fn(async () => {
                    throw new Error(`E2B resume 404: Sandbox "sandbox-dead" doesn't exist`)
                }),
                probeSandbox: doubles.probeSandbox,
            })
        ).rejects.toThrow(/resume 404/)
        expect(doubles.Sandbox.connect).not.toHaveBeenCalled()
    })

    test('re-reads the lease after a mid-run slice rotation', async () => {
        const rotatedDeadline = 9_999_999_999
        const readLeaseDeadline = jest.fn(async () => rotatedDeadline)
        const resolveSliceRuntime = jest.fn(() => 1)
        const firstHandle = {
            pid: 7,
            wait: jest.fn(() => new Promise(() => {})),
            disconnect: jest.fn(async () => {}),
            kill: jest.fn(async () => {}),
        }
        const secondHandle = { pid: 7, wait: jest.fn(async () => ({ exitCode: 0 })), disconnect: jest.fn() }
        const resumedSandbox = {
            sandboxId: 'sandbox-1',
            setTimeout: jest.fn(async () => {}),
            commands: { connect: jest.fn(async () => secondHandle) },
        }

        await __private__.superviseVmCommand({
            Sandbox: { connect: jest.fn(async () => resumedSandbox) },
            sandbox: { sandboxId: 'sandbox-1' },
            commandHandle: firstHandle,
            e2bApiKey: 'test-key',
            sandboxLeaseDeadlineMs: Date.now() + 60000,
            pauseSandbox: jest.fn(async () => {}),
            resumeSandbox: jest.fn(async () => {}),
            resolveSliceRuntime,
            readLeaseDeadline,
        })

        expect(readLeaseDeadline).toHaveBeenCalledWith(resumedSandbox, expect.any(Number))
        // The slice after the rotation is budgeted against E2B's reported expiry, not against
        // the deadline the runner asked for.
        expect(resolveSliceRuntime).toHaveBeenCalledTimes(2)
        expect(resolveSliceRuntime.mock.calls[1][0]).toBe(rotatedDeadline)
    })

    test('treats a vanished sandbox as an unhealthy session', () => {
        // Verbatim from the production incidents.
        const vanished = new Error(`404: Sandbox "ixc8oy056mnc074n3gmyv" doesn't exist or you don't have access to it`)

        expect(__private__.isE2bSandboxMissing(vanished)).toBe(true)
        expect(__private__.isUnhealthyVmSessionError(vanished)).toBe(true)
        // A sandbox that is gone can never be kept alive, so it must not take the keep-alive
        // branch and rely on the pause/kill cascade to discover that.
        expect(__private__.isUnhealthyVmSessionError(new Error('Claude exited with exit status 1'))).toBe(false)
        expect(__private__.isE2bSandboxMissing(new Error('repository not found'))).toBe(false)
        expect(__private__.isE2bSandboxMissing(null)).toBe(false)
        // An agent-exit error carries the assistant's own narration; the model writing about a
        // sandbox must never cost the session.
        expect(
            __private__.isE2bSandboxMissing(
                new Error('Claude exited. I checked whether the sandbox was not found and it is fine.')
            )
        ).toBe(false)
        // Our own pause/resume wrapper surfaces the E2B body behind a status prefix.
        expect(
            __private__.isE2bSandboxMissing(
                new Error(`E2B pause 404: Sandbox "iqx76qos2eb5xq2xjaq53" doesn't exist or you don't have access to it`)
            )
        ).toBe(true)
    })
})

describe('VM session isolation', () => {
    test('only reuses explicitly paused or safely idle leased sessions', () => {
        expect(__private__.isReusableVmSession({ status: 'paused' })).toBe(true)
        expect(__private__.isReusableVmSession({ status: 'idle_running' })).toBe(true)
        expect(__private__.isReusableVmSession({ status: 'busy' })).toBe(false)
        expect(__private__.isReusableVmSession({ status: 'running' })).toBe(false)
    })

    test('resumes only paused sessions and connects directly to warm idle sessions', () => {
        expect(__private__.shouldResumeVmSession({ status: 'paused' })).toBe(true)
        expect(__private__.shouldResumeVmSession({})).toBe(true)
        expect(__private__.shouldResumeVmSession({ status: 'idle_running' })).toBe(false)
    })

    test('treats E2B already-running resume conflicts as safe to connect', async () => {
        const originalFetch = global.fetch
        global.fetch = jest.fn(async () => ({
            ok: false,
            status: 409,
            text: async () => '{"code":409,"message":"Sandbox sandbox-1 is already running"}',
        }))

        try {
            await expect(__private__.resumeE2bSandbox('sandbox-1', 'test-key', 3600)).resolves.toBe(false)
        } finally {
            global.fetch = originalFetch
        }
    })

    test('does not swallow unrelated E2B resume conflicts', async () => {
        const originalFetch = global.fetch
        global.fetch = jest.fn(async () => ({
            ok: false,
            status: 409,
            text: async () => '{"code":409,"message":"Sandbox transition is already in progress"}',
        }))

        try {
            await expect(__private__.resumeE2bSandbox('sandbox-1', 'test-key', 3600)).rejects.toThrow('E2B resume 409')
        } finally {
            global.fetch = originalFetch
        }
    })

    test('treats command-channel timeouts and forced agent termination as unhealthy', () => {
        expect(__private__.isUnhealthyVmSessionError(new Error('deadline exceeded while running git fetch'))).toBe(true)
        expect(__private__.isUnhealthyVmSessionError(new Error('Claude exited with exit status -1.'))).toBe(true)
        expect(__private__.isUnhealthyVmSessionError({ vmCommandTerminationUncertain: true })).toBe(true)
        expect(__private__.isUnhealthyVmSessionError(new Error('Claude exited with exit status 2.'))).toBe(false)
    })

    test('probes a resumed sandbox with a trivial command under the short health-check timeout', async () => {
        const sandbox = { commands: { run: jest.fn(async () => ({ exitCode: 0 })) } }

        await expect(__private__.probeResumedVmSandbox(sandbox)).resolves.toBeUndefined()
        expect(sandbox.commands.run).toHaveBeenCalledWith('true', {
            timeoutMs: __private__.RESUME_HEALTHCHECK_TIMEOUT_MS,
        })
        // Must be far shorter than the multi-minute per-command budgets so a dead resume is caught
        // in seconds instead of hanging the first real command for minutes.
        expect(__private__.RESUME_HEALTHCHECK_TIMEOUT_MS).toBeLessThanOrEqual(30 * 1000)
    })

    test('propagates the timeout when a resumed sandbox comes back with a dead command channel', async () => {
        const deadline = new Error(
            "[deadline_exceeded] the operation timed out: This error is likely due to exceeding 'timeoutMs'"
        )
        const sandbox = {
            commands: {
                run: jest.fn(async () => {
                    throw deadline
                }),
            },
        }

        // The rejection is what lets the resume block's catch discard the zombie and fall through
        // to a fresh sandbox instead of committing to it.
        await expect(__private__.probeResumedVmSandbox(sandbox)).rejects.toBe(deadline)
        expect(__private__.isUnhealthyVmSessionError(deadline)).toBe(true)
    })

    test('does not claim a sandbox leased by another active execution', async () => {
        const session = {
            status: 'busy',
            activeLeaseOwner: 'other-execution',
            activeLeaseExpiresAt: Date.now() + 60000,
        }
        const transaction = {
            get: jest.fn(async () => ({ exists: true, data: () => session })),
            set: jest.fn(),
        }
        mockFirestore.mockReturnValueOnce({
            runTransaction: jest.fn(async callback => callback(transaction)),
        })

        await expect(__private__.claimVmSessionLease({}, 'this-execution')).resolves.toEqual({
            claimed: false,
            session,
        })
        expect(transaction.set).not.toHaveBeenCalled()
    })

    test('claims an idle sandbox atomically before it is resumed', async () => {
        const session = { status: 'idle_running', sandboxId: 'sandbox-1' }
        const transaction = {
            get: jest.fn(async () => ({ exists: true, data: () => session })),
            set: jest.fn(),
        }
        mockFirestore.mockReturnValueOnce({
            runTransaction: jest.fn(async callback => callback(transaction)),
        })

        await expect(
            __private__.claimVmSessionLease({}, 'this-execution', 'correlation-1', {
                projectId: 'project-1',
                objectId: 'task-1',
                objectType: 'tasks',
            })
        ).resolves.toEqual({
            claimed: true,
            session,
        })
        expect(transaction.set).toHaveBeenCalledWith(
            {},
            expect.objectContaining({
                status: 'busy',
                lastRunStatus: null,
                projectId: 'project-1',
                objectId: 'task-1',
                objectType: 'tasks',
                activeLeaseOwner: 'this-execution',
                activeCorrelationId: 'correlation-1',
                activeLeaseExpiresAt: expect.any(Number),
            }),
            { merge: true }
        )
    })

    test('records a preserved failed run on its resumable VM session', async () => {
        const transaction = {
            get: jest.fn(async () => ({
                exists: true,
                data: () => ({ activeLeaseOwner: 'this-execution' }),
            })),
            set: jest.fn(),
        }
        mockFirestore.mockReturnValueOnce({
            runTransaction: jest.fn(async callback => callback(transaction)),
        })
        const sessionRef = {}
        const sandbox = {
            sandboxId: 'sandbox-1',
            setTimeout: jest.fn(async () => {}),
            kill: jest.fn(async () => {}),
        }

        await expect(
            __private__.keepVmSessionAlive(
                sessionRef,
                sandbox,
                {
                    agent: 'codex',
                    vmTemplate: 'codex-template',
                    projectId: 'project-1',
                    objectId: 'task-1',
                    objectType: 'tasks',
                },
                'test-key',
                'this-execution',
                'failed'
            )
        ).resolves.toBe(true)
        expect(transaction.set).toHaveBeenCalledWith(
            sessionRef,
            expect.objectContaining({
                status: 'idle_running',
                lastRunStatus: 'failed',
                lastRunAt: expect.any(Number),
                projectId: 'project-1',
                objectId: 'task-1',
            }),
            { merge: true }
        )
    })

    test('preserves the thread queue when both keep-alive and pause fail', async () => {
        const transaction = {
            get: jest.fn(async () => ({
                exists: true,
                data: () => ({
                    sandboxId: 'sandbox-1',
                    activeLeaseOwner: 'this-execution',
                    queue: ['queued-job'],
                    queueLength: 1,
                }),
            })),
            set: jest.fn(),
        }
        mockFirestore.mockReturnValueOnce({
            runTransaction: jest.fn(async callback => callback(transaction)),
        })
        const sessionRef = { delete: jest.fn() }
        const sandbox = {
            sandboxId: 'sandbox-1',
            setTimeout: jest.fn(async () => {
                throw new Error('sandbox disappeared')
            }),
            kill: jest.fn(async () => {}),
        }
        const originalFetch = global.fetch
        global.fetch = jest.fn(async () => ({
            ok: false,
            status: 404,
            text: async () => 'sandbox not found',
        }))

        try {
            await expect(
                __private__.keepVmSessionAlive(
                    sessionRef,
                    sandbox,
                    {
                        agent: 'claude',
                        vmTemplate: 'claude-template',
                        projectId: 'project-1',
                        objectId: 'task-1',
                        objectType: 'tasks',
                        correlationId: 'failed-job',
                    },
                    'test-key',
                    'this-execution',
                    'failed'
                )
            ).resolves.toBe(false)
        } finally {
            global.fetch = originalFetch
        }

        expect(sessionRef.delete).not.toHaveBeenCalled()
        expect(transaction.set).toHaveBeenCalledWith(
            sessionRef,
            expect.objectContaining({
                sandboxId: null,
                status: 'failed',
                activeLeaseOwner: null,
                activeCorrelationId: null,
                lastRunStatus: 'failed',
            }),
            { merge: true }
        )
    })

    test('does not clean up an old session while it still owns queued work', async () => {
        const transaction = {
            get: jest.fn(async () => ({
                exists: true,
                data: () => ({ lastUsedAt: 1000, queue: ['queued-job'], queueLength: 1 }),
            })),
            delete: jest.fn(),
        }
        mockFirestore.mockReturnValueOnce({
            runTransaction: jest.fn(async callback => callback(transaction)),
        })

        await expect(__private__.deleteIdleVmSessionIfUnoccupied({}, 2000, 3000)).resolves.toBeNull()
        expect(transaction.delete).not.toHaveBeenCalled()
    })
})

describe('VM runner artifact presentation', () => {
    test('places generated artifact links before the VM answer', () => {
        const finalText = __private__.buildVmFinalCommentText('Here is the summary.', [
            {
                fileName: 'report draft.pdf',
                storageUrl: 'https://storage.example/report.pdf',
            },
        ])

        expect(finalText).toBe(
            'EbDsQTD14ahtSR5https://storage.example/report.pdfEbDsQTD14ahtSR5report_draft.pdfEbDsQTD14ahtSR5false\n\nHere is the summary.'
        )
    })

    test('leaves text-only VM answers unchanged', () => {
        expect(__private__.buildVmFinalCommentText('Here is the summary.', [])).toBe('Here is the summary.')
    })
})

describe('VM outputs as project artifacts', () => {
    const OUT = '/home/user/output'
    const RUN_START = 1_800_000_000_000
    const file = (relativePath, text, { old = false } = {}) => ({
        type: 'file',
        name: relativePath.split('/').pop(),
        path: `${OUT}/${relativePath}`,
        size: Buffer.byteLength(text),
        modifiedTime: new Date(old ? RUN_START - 3600000 : RUN_START + 1000).toISOString(),
        text,
    })
    const sandboxWith = files => ({
        files: {
            list: jest.fn(async () => files),
            read: jest.fn(async path => Buffer.from(files.find(entry => entry.path === path).text)),
        },
    })

    test('publishes a touched bundle whole and reuses what was read for the chat attachments', async () => {
        const files = [
            file('dashboard/index.html', '<h1>v2</h1>'),
            file('dashboard/style.css', 'h1{}', { old: true }),
            file('old.pdf', '%PDF', { old: true }),
        ]
        const sandbox = sandboxWith(files)
        const collected = await __private__.collectArtifacts(sandbox, 'job-1', RUN_START)
        expect(collected.map(entry => entry.relativePath)).toEqual(['dashboard/index.html'])
        sandbox.files.read.mockClear()

        const groups = await __private__.collectOutputArtifactGroups(sandbox, 'job-1', RUN_START, collected)

        expect(groups).toHaveLength(1)
        expect(groups[0].outputPath).toBe('dashboard/')
        expect(groups[0].files.map(entry => [entry.path, entry.bytes.toString()])).toEqual([
            ['index.html', '<h1>v2</h1>'],
            ['style.css', 'h1{}'],
        ])
        // Only the unchanged bundle file had to be read again.
        expect(sandbox.files.read).toHaveBeenCalledTimes(1)
        expect(sandbox.files.read).toHaveBeenCalledWith(`${OUT}/dashboard/style.css`, { format: 'bytes' })
    })

    test('never fails the run when the output cannot be listed or published', async () => {
        const sandbox = { files: { list: jest.fn(async () => Promise.reject(new Error('gone'))) } }
        await expect(__private__.collectOutputArtifactGroups(sandbox, 'job-1', RUN_START, [])).resolves.toEqual([])
        await expect(
            __private__.publishVmOutputs({ correlationId: 'job-1' }, {}, [
                { outputPath: 'a.md', files: [{ relativePath: 'a.md', path: 'a.md', bytes: Buffer.from('#') }] },
            ])
        ).resolves.toEqual([])
    })

    test('tells the agent how its outputs become artifacts', () => {
        const prompt = __private__.buildAgentPrompt({ objective: 'Build a dashboard', taskType: 'prototype' })
        expect(prompt).toContain('containing index.html becomes one web artifact')
        expect(prompt).toContain('write to the same output path')
        expect(prompt).toContain('host publishes each deliverable once')
        expect(prompt).toContain('unchanged output is reused')
        expect(prompt).toContain('Do not repeat file links')
    })
})

describe('VM completion chat metadata', () => {
    const createFirestoreMock = ({
        commentData = {},
        chatData = {},
        taskData = { commentsData: { amount: 1 } },
        projectUserIds = ['user-1', 'user-2'],
    } = {}) => {
        const refs = new Map()
        const doc = jest.fn(path => {
            if (!refs.has(path)) {
                refs.set(path, { path, set: jest.fn(async () => {}), update: jest.fn(async () => {}) })
            }
            return refs.get(path)
        })
        const transaction = {
            get: jest.fn(async ref => {
                if (ref.path.includes('/comments/comment-1')) {
                    return { exists: true, data: () => commentData }
                }
                if (ref.path === 'chatObjects/project-1/chats/task-1') {
                    return { exists: true, data: () => ({ title: 'Important task', members: ['user-2'], ...chatData }) }
                }
                if (ref.path === 'items/project-1/tasks/task-1') {
                    return { exists: true, data: () => taskData }
                }
                if (ref.path === 'projects/project-1') {
                    return { exists: true, data: () => ({ name: 'Product', userIds: projectUserIds }) }
                }
                if (ref.path === 'assistants/project-1/items/assistant-1') {
                    return { exists: true, data: () => ({ displayName: 'Anna' }) }
                }
                return { exists: false, data: () => ({}) }
            }),
            set: jest.fn(),
            update: jest.fn(),
        }
        const runTransaction = jest.fn(async callback => callback(transaction))
        mockFirestore.mockReturnValue({ doc, runTransaction })
        return { doc, runTransaction, transaction, refs }
    }

    beforeEach(() => {
        jest.clearAllMocks()
        mockFirestore.FieldValue.increment.mockImplementation(value => ({ __op: 'increment', value }))
        mockGetObjectFollowersIds.mockResolvedValue(['user-1', 'user-2'])
    })

    // Security audit 2026-11 (#11): follower lists and userIdsToNotify are member-writable and
    // outlive membership; a VM result reaches only current project members.
    test('notifies only current project members', async () => {
        mockGetObjectFollowersIds.mockResolvedValue(['user-1', 'user-2', 'removed-member'])
        const { transaction } = createFirestoreMock({ projectUserIds: ['user-1', 'user-2'] })

        const result = await __private__.applyVmCompletionMetadata(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                userIdsToNotify: ['user-1', 'stranger'],
                isPublicFor: [0],
            },
            'comment-1',
            'Finished VM result'
        )

        expect(result.followerIds).toEqual(['user-1', 'user-2'])
        expect(result.userIdsToNotify).toEqual(['user-1'])
        const writtenPaths = transaction.set.mock.calls.map(([ref]) => ref.path)
        expect(writtenPaths.some(path => path.includes('removed-member') || path.includes('stranger'))).toBe(false)
        const push = transaction.set.mock.calls.find(([ref]) => ref.path === 'pushNotifications/comment-1')[1]
        expect(push.userIds).toEqual(['user-1', 'user-2'])
    })

    test('writes no unread marker or pointer when the task left the project during the run', async () => {
        const { transaction } = createFirestoreMock()
        const baseGet = transaction.get.getMockImplementation()
        transaction.get.mockImplementation(async ref =>
            ref.path === 'items/project-1/tasks/task-1' || ref.path === 'chatObjects/project-1/chats/task-1'
                ? { exists: false, data: () => ({}) }
                : baseGet(ref)
        )
        jest.spyOn(console, 'warn').mockImplementation(() => {})

        const result = await __private__.applyVmCompletionMetadata(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                userIdsToNotify: ['user-1'],
                isPublicFor: [0],
            },
            'comment-1',
            'Finished VM result'
        )

        expect(result).toEqual({ applied: false, reason: 'thread-left-project' })
        expect(transaction.set).not.toHaveBeenCalled()
        expect(transaction.update).not.toHaveBeenCalled()
        console.warn.mockRestore()
    })

    test('applies the same unread and task metadata as a normal assistant message', async () => {
        const { transaction, refs } = createFirestoreMock()

        const result = await __private__.applyVmCompletionMetadata(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                userIdsToNotify: ['user-1'],
                isPublicFor: [0],
            },
            'comment-1',
            'Finished VM result'
        )

        expect(result.applied).toBe(true)
        expect(transaction.set).toHaveBeenCalledWith(
            refs.get('chatObjects/project-1/chats/task-1'),
            expect.objectContaining({
                members: ['user-2', 'user-1', 'assistant-1'],
                lastEditorId: 'assistant-1',
                lastAssistantComment: expect.any(Number),
                commentsData: {
                    lastCommentOwnerId: 'assistant-1',
                    lastComment: 'Finished VM result',
                    lastCommentType: 2,
                    amount: { __op: 'increment', value: 1 },
                },
            }),
            { merge: true }
        )
        expect(transaction.update).toHaveBeenCalledWith(
            refs.get('items/project-1/tasks/task-1'),
            expect.objectContaining({
                'commentsData.lastComment': expect.any(String),
                'commentsData.lastCommentType': 2,
                'commentsData.amount': { __op: 'increment', value: 1 },
            })
        )
        expect(transaction.set).toHaveBeenCalledWith(
            refs.get('chatNotifications/project-1/user-1/comment-1'),
            expect.objectContaining({
                chatId: 'task-1',
                chatType: 'tasks',
                followed: true,
                creatorId: 'assistant-1',
                creatorType: 'assistant',
            })
        )
        expect(transaction.set).toHaveBeenCalledWith(
            refs.get('users/user-1'),
            expect.objectContaining({
                lastAssistantCommentData: {
                    'project-1': expect.objectContaining({
                        objectType: 'tasks',
                        objectId: 'task-1',
                        creatorId: 'assistant-1',
                        creatorType: 'assistant',
                    }),
                    allProjects: expect.objectContaining({ projectId: 'project-1', objectId: 'task-1' }),
                },
                lastAssistantCommentDataByAssistant: {
                    'assistant-1': expect.objectContaining({
                        allProjects: expect.objectContaining({ projectId: 'project-1', objectId: 'task-1' }),
                    }),
                },
            }),
            { merge: true }
        )
        expect(transaction.set).toHaveBeenCalledWith(
            refs.get('pushNotifications/comment-1'),
            expect.objectContaining({
                userIds: ['user-1', 'user-2'],
                chatId: 'task-1',
                projectId: 'project-1',
                type: 'Chat Notification',
            })
        )

        // Exercise Firestore's real set(merge) serializer: a mock accepting dotted
        // keys hid this bug. No credentials or network/commit are needed.
        const { Firestore } = require('@google-cloud/firestore')
        const db = new Firestore({ projectId: 'demo-preview' })
        const batch = db.batch()
        const [, data, options] = transaction.set.mock.calls.find(([ref]) => ref.path === 'users/user-1')
        batch.set(db.doc('users/user-1'), data, options)
        const write = batch._ops[0].op()
        expect(Object.keys(write.update.fields).sort()).toEqual([
            'lastAssistantCommentData',
            'lastAssistantCommentDataByAssistant',
        ])
        expect(
            write.update.fields.lastAssistantCommentData.mapValue.fields.allProjects.mapValue.fields.objectId
        ).toEqual({ stringValue: 'task-1' })
        // Leaf masks preserve pointers for other projects and other assistants.
        expect(write.updateMask.fieldPaths).toContain('lastAssistantCommentData.allProjects.objectId')
        expect(write.updateMask.fieldPaths).toContain(
            'lastAssistantCommentDataByAssistant.`assistant-1`.allProjects.objectId'
        )
    })

    test('activates the selected assistant after a task VM completes successfully', async () => {
        const { transaction, refs } = createFirestoreMock()

        await __private__.writeStatusComment(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                userIdsToNotify: ['user-1'],
                isPublicFor: [0],
                statusCommentId: 'comment-1',
            },
            'Finished VM result',
            { isFinal: true, output: 'Finished VM result' }
        )

        expect(refs.get('chatComments/project-1/tasks/task-1/comments/comment-1').set).toHaveBeenCalledWith(
            expect.objectContaining({
                creatorId: 'assistant-1',
                fromAssistant: true,
                commentText: 'Finished VM result',
            }),
            { merge: true }
        )
        expect(transaction.update).toHaveBeenCalledWith(
            refs.get('items/project-1/tasks/task-1'),
            expect.objectContaining({
                assistantId: 'assistant-1',
                isAssistantEnabled: true,
            })
        )
    })

    test('restores callback routing from the immutable VM job snapshot', () => {
        expect(
            __private__.resolveVmCallbackContext(
                {
                    projectId: 'changed-project',
                    objectType: 'tasks',
                    objectId: 'changed-task',
                    assistantId: 'default-assistant',
                },
                {
                    callbackContext: {
                        projectId: 'origin-project',
                        objectType: 'tasks',
                        objectId: 'origin-task',
                        assistantId: 'origin-assistant',
                    },
                }
            )
        ).toMatchObject({
            projectId: 'origin-project',
            objectType: 'tasks',
            objectId: 'origin-task',
            assistantId: 'origin-assistant',
        })
    })

    test('recovers legacy callback routing from VM job top-level fields without guessing missing assistants', () => {
        expect(
            __private__.resolveVmCallbackContext(
                { correlationId: 'legacy-correlation' },
                {
                    projectId: 'legacy-project',
                    objectId: 'legacy-task',
                    assistantId: 'legacy-assistant',
                }
            )
        ).toMatchObject({
            projectId: 'legacy-project',
            objectType: 'tasks',
            objectId: 'legacy-task',
            assistantId: 'legacy-assistant',
        })

        expect(
            __private__.resolveVmCallbackContext(
                { correlationId: 'incomplete-correlation' },
                { projectId: 'legacy-project', objectId: 'legacy-task' }
            )
        ).not.toHaveProperty('assistantId')
    })

    test('finalizes an existing legacy status comment without guessing a missing assistant', async () => {
        const { refs, transaction } = createFirestoreMock()

        await __private__.writeStatusComment(
            {
                correlationId: 'incomplete-correlation',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                userId: 'user-1',
                statusCommentId: 'comment-1',
            },
            'Finished legacy VM result',
            { isFinal: true, output: 'Finished legacy VM result' }
        )

        expect(refs.get('chatComments/project-1/tasks/task-1/comments/comment-1').set).toHaveBeenCalledWith(
            expect.not.objectContaining({ creatorId: expect.anything() }),
            { merge: true }
        )
        expect(transaction.set).not.toHaveBeenCalled()
        expect(transaction.update).not.toHaveBeenCalled()
    })

    test('does not double-apply metadata when the VM finalizer is retried', async () => {
        const { transaction } = createFirestoreMock({
            commentData: { vmCompletionMetadataAppliedAt: 123 },
        })

        const result = await __private__.applyVmCompletionMetadata(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                userIdsToNotify: ['user-1'],
                isPublicFor: [0],
            },
            'comment-1',
            'Finished VM result'
        )

        expect(result).toEqual({ applied: false, reason: 'already-applied' })
        expect(transaction.set).not.toHaveBeenCalled()
        expect(transaction.update).not.toHaveBeenCalled()
    })

    test('updates task-list comment metadata when a VM run fails', async () => {
        const { transaction, refs } = createFirestoreMock()
        const failureText = '❌ The VM task could not be completed: exit status 1'

        await __private__.writeStatusComment(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                userIdsToNotify: ['user-1'],
                isPublicFor: [0],
                statusCommentId: 'comment-1',
            },
            failureText,
            { assistantRunStatus: 'failed' }
        )

        expect(refs.get('chatComments/project-1/tasks/task-1/comments/comment-1').set).toHaveBeenCalledWith(
            expect.objectContaining({
                commentText: failureText,
                isLoading: false,
                assistantRun: expect.objectContaining({ status: 'failed' }),
            }),
            { merge: true }
        )
        expect(transaction.update).toHaveBeenCalledWith(
            refs.get('items/project-1/tasks/task-1'),
            expect.objectContaining({
                'commentsData.lastComment': expect.stringContaining('The VM task could not b'),
                'commentsData.lastCommentType': 2,
                'commentsData.amount': { __op: 'increment', value: 1 },
            })
        )
        expect(transaction.set).toHaveBeenCalledWith(
            refs.get('chatObjects/project-1/chats/task-1'),
            expect.objectContaining({
                commentsData: expect.objectContaining({
                    lastComment: failureText,
                    amount: { __op: 'increment', value: 1 },
                }),
            }),
            { merge: true }
        )
        expect(transaction.update).toHaveBeenCalledWith(
            refs.get('items/project-1/tasks/task-1'),
            expect.not.objectContaining({
                isAssistantEnabled: true,
            })
        )
    })

    test('does not activate the task assistant when a VM run is cancelled', async () => {
        const { transaction, refs } = createFirestoreMock()

        await __private__.writeStatusComment(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                userIdsToNotify: ['user-1'],
                isPublicFor: [0],
                statusCommentId: 'comment-1',
            },
            'VM task stopped.',
            { assistantRunStatus: 'cancelled' }
        )

        expect(transaction.update).toHaveBeenCalledWith(
            refs.get('items/project-1/tasks/task-1'),
            expect.not.objectContaining({
                isAssistantEnabled: true,
            })
        )
    })

    // AT-2196: a run that ends without doing the work must land back on a human. The workflow step
    // is deliberately untouched — only the reviewer moves, exactly like an agent question.
    describe('failure hands the task to the requesting user (AT-2196)', () => {
        const workflowTask = {
            commentsData: { amount: 1 },
            currentReviewerId: 'assistant-1',
            stepHistory: [-1, 'ai-step'],
            userIds: ['user-1', 'assistant-1'],
        }
        const pendingWebhook = {
            correlationId: 'correlation-1',
            projectId: 'project-1',
            objectType: 'tasks',
            objectId: 'task-1',
            assistantId: 'assistant-1',
            userId: 'user-1',
            userIdsToNotify: ['user-1'],
            isPublicFor: [0],
            statusCommentId: 'comment-1',
        }
        const taskUpdate = (transaction, refs) =>
            transaction.update.mock.calls.find(call => call[0] === refs.get('items/project-1/tasks/task-1'))?.[1]

        test('assigns the failed task to the user while preserving its workflow step', async () => {
            const { transaction, refs } = createFirestoreMock({ taskData: workflowTask })

            await __private__.writeStatusComment(pendingWebhook, '❌ The VM task could not be completed: boom', {
                assistantRunStatus: 'failed',
                failureReason: 'runtime_timeout',
            })

            const update = taskUpdate(transaction, refs)
            expect(update).toMatchObject({
                currentReviewerId: 'user-1',
                vmInteractionWorkflowStep: expect.objectContaining({
                    reason: 'failure',
                    failureReason: 'runtime_timeout',
                    reviewerId: 'user-1',
                    previousReviewerId: 'assistant-1',
                    workflowStepId: 'ai-step',
                }),
            })
            // The step itself never moves: no stepHistory rewrite, no done/completed flags.
            expect(update).toEqual(expect.not.objectContaining({ stepHistory: expect.anything() }))
            expect(update).toEqual(expect.not.objectContaining({ done: expect.anything() }))
            expect(update).toEqual(expect.not.objectContaining({ inDone: expect.anything() }))
            expect(update).toEqual(expect.not.objectContaining({ completed: expect.anything() }))
        })

        test('also assigns a cancelled run back to the user', async () => {
            const { transaction, refs } = createFirestoreMock({ taskData: workflowTask })

            await __private__.writeStatusComment(pendingWebhook, 'Stopped.', { assistantRunStatus: 'cancelled' })

            expect(taskUpdate(transaction, refs)).toMatchObject({
                currentReviewerId: 'user-1',
                vmInteractionWorkflowStep: expect.objectContaining({ reason: 'failure', failureReason: 'cancelled' }),
            })
        })

        test('also assigns an interrupted run back to the user with its distinct reason', async () => {
            const { transaction, refs } = createFirestoreMock({ taskData: workflowTask })

            await __private__.writeStatusComment(pendingWebhook, '⚠️ The VM connection was interrupted.', {
                assistantRunStatus: 'interrupted',
                failureReason: 'execution_interrupted',
            })

            expect(taskUpdate(transaction, refs)).toMatchObject({
                currentReviewerId: 'user-1',
                vmInteractionWorkflowStep: expect.objectContaining({
                    reason: 'failure',
                    failureReason: 'execution_interrupted',
                }),
            })
            expect(refs.get('chatComments/project-1/tasks/task-1/comments/comment-1').set).toHaveBeenCalledWith(
                expect.objectContaining({
                    assistantRun: expect.objectContaining({
                        status: 'interrupted',
                        interruptedAt: expect.any(Number),
                    }),
                }),
                { merge: true }
            )
        })

        test('leaves the reviewer alone when the run succeeds', async () => {
            const { transaction, refs } = createFirestoreMock({ taskData: workflowTask })

            await __private__.writeStatusComment(pendingWebhook, 'All done.', { isFinal: true, output: 'All done.' })

            const update = taskUpdate(transaction, refs)
            expect(update).toMatchObject({ isAssistantEnabled: true })
            expect(update).toEqual(expect.not.objectContaining({ currentReviewerId: expect.anything() }))
            expect(update).toEqual(expect.not.objectContaining({ vmInteractionWorkflowStep: expect.anything() }))
        })

        // A merge run that ended cleanly with "not merged: conflict" keeps its workflow step, so the
        // task must not stay with the assistant, where nobody sees it.
        test('assigns a run that missed its goal to the user, as a finished answer', async () => {
            const { transaction, refs } = createFirestoreMock({ taskData: workflowTask })

            await __private__.writeStatusComment(pendingWebhook, 'Not merged: conflict.', {
                isFinal: true,
                output: 'Not merged: conflict.',
                goalNotReached: true,
            })

            const update = taskUpdate(transaction, refs)
            expect(update).toMatchObject({
                isAssistantEnabled: true,
                currentReviewerId: 'user-1',
                vmInteractionWorkflowStep: expect.objectContaining({
                    reason: 'failure',
                    failureReason: 'goal_not_reached',
                    workflowStepId: 'ai-step',
                }),
            })
            expect(update).toEqual(expect.not.objectContaining({ stepHistory: expect.anything() }))
            expect(refs.get('chatComments/project-1/tasks/task-1/comments/comment-1').set).toHaveBeenCalledWith(
                expect.objectContaining({ assistantRun: expect.objectContaining({ status: 'completed' }) }),
                { merge: true }
            )
        })

        test('a missed goal never takes the task from another member who reviews it', async () => {
            const { transaction, refs } = createFirestoreMock({
                taskData: { ...workflowTask, currentReviewerId: 'user-2' },
            })

            await __private__.writeStatusComment(
                { ...pendingWebhook, taskReviewerAtRunStart: 'user-2' },
                'Not merged: conflict.',
                { isFinal: true, output: 'Not merged: conflict.', goalNotReached: true }
            )

            expect(taskUpdate(transaction, refs)).toEqual(
                expect.not.objectContaining({ currentReviewerId: expect.anything() })
            )
        })

        test('leaves the reviewer alone while a run is still in progress', async () => {
            const { transaction, refs } = createFirestoreMock({ taskData: workflowTask })

            await __private__.writeStatusComment(pendingWebhook, '⏳ Working…', { assistantRunStatus: 'running' })

            expect(taskUpdate(transaction, refs)).toBeUndefined()
        })

        test('does not touch the reviewer of a non-task thread', async () => {
            const { transaction, refs } = createFirestoreMock({ taskData: workflowTask })

            await __private__.writeStatusComment(
                { ...pendingWebhook, objectType: 'topics' },
                '❌ The VM task could not be completed: boom',
                { assistantRunStatus: 'failed' }
            )

            expect(
                transaction.update.mock.calls.every(call => !call[1] || call[1].currentReviewerId === undefined)
            ).toBe(true)
            expect(refs.has('items/project-1/tasks/task-1')).toBe(false)
        })

        test('leaves a task alone when a human took it over while the VM was running', async () => {
            const { transaction, refs } = createFirestoreMock({
                taskData: { ...workflowTask, currentReviewerId: 'bob' },
            })

            await __private__.writeStatusComment(pendingWebhook, '❌ The VM task could not be completed: boom', {
                assistantRunStatus: 'failed',
            })

            const update = taskUpdate(transaction, refs)
            expect(update).toEqual(expect.not.objectContaining({ currentReviewerId: expect.anything() }))
        })

        test('still hands the task over when the comment metadata was already applied', async () => {
            // A run can post its final answer and then throw while billing. It settles as failed, and
            // that failure has to reach a human even though the one-shot metadata guard has fired.
            const { transaction, refs } = createFirestoreMock({
                taskData: workflowTask,
                commentData: { vmCompletionMetadataAppliedAt: 123 },
            })

            await __private__.writeStatusComment(pendingWebhook, '❌ The VM task could not be completed: boom', {
                assistantRunStatus: 'failed',
            })

            expect(taskUpdate(transaction, refs)).toEqual({
                currentReviewerId: 'user-1',
                vmInteractionWorkflowStep: expect.objectContaining({ reason: 'failure' }),
            })
        })

        test('does not steal a task another VM job is holding', async () => {
            const { transaction, refs } = createFirestoreMock({
                taskData: {
                    ...workflowTask,
                    currentReviewerId: 'user-2',
                    vmInteractionWorkflowStep: {
                        correlationId: 'other-run',
                        requestId: 'request-9',
                        reviewerId: 'user-2',
                        previousReviewerId: 'assistant-1',
                        reason: 'interaction',
                    },
                },
            })

            await __private__.writeStatusComment(pendingWebhook, '❌ The VM task could not be completed: boom', {
                assistantRunStatus: 'failed',
            })

            const update = taskUpdate(transaction, refs)
            expect(update).toEqual(expect.not.objectContaining({ currentReviewerId: expect.anything() }))
            expect(update).toEqual(expect.not.objectContaining({ vmInteractionWorkflowStep: expect.anything() }))
        })
    })

    test('does not change assistant activation for a successful topic VM run', async () => {
        const { transaction, refs } = createFirestoreMock()

        await __private__.writeStatusComment(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'topics',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                userIdsToNotify: ['user-1'],
                isPublicFor: [0],
                statusCommentId: 'comment-1',
            },
            'Finished VM result',
            { isFinal: true, output: 'Finished VM result' }
        )

        expect(transaction.set).toHaveBeenCalledWith(
            refs.get('chatObjects/project-1/chats/task-1'),
            expect.not.objectContaining({
                isAssistantEnabled: true,
            }),
            { merge: true }
        )
        expect(transaction.update).not.toHaveBeenCalled()
    })

    test('keeps task-list and chat previews in sync with live VM progress without incrementing counts', async () => {
        const { refs, transaction } = createFirestoreMock()
        const progressText = '⏳ Reading the task-list listeners'

        await __private__.writeStatusComment(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                isPublicFor: [0],
                statusCommentId: 'comment-1',
            },
            progressText
        )

        expect(refs.get('chatObjects/project-1/chats/task-1').update).toHaveBeenCalledWith(
            expect.objectContaining({
                lastEditorId: 'assistant-1',
                'commentsData.lastCommentOwnerId': 'assistant-1',
                'commentsData.lastComment': progressText,
                'commentsData.lastCommentType': 2,
            })
        )
        expect(refs.get('items/project-1/tasks/task-1').update).toHaveBeenCalledWith({
            'commentsData.lastComment': expect.stringContaining('Reading the task-list'),
            'commentsData.lastCommentType': 2,
        })
        expect(refs.get('chatObjects/project-1/chats/task-1').update.mock.calls[0][0]).not.toHaveProperty(
            'commentsData.amount'
        )
        expect(refs.get('items/project-1/tasks/task-1').update.mock.calls[0][0]).not.toHaveProperty(
            'commentsData.amount'
        )
        for (const userId of ['user-1', 'user-2']) {
            const [pointer, options] = refs.get(`users/${userId}`).set.mock.calls[0]
            expect(options).toEqual({ merge: true })
            expect(pointer.lastAssistantCommentData['project-1']).toMatchObject({
                objectId: 'task-1',
                objectType: 'tasks',
                creatorId: 'assistant-1',
                creatorType: 'assistant',
            })
            expect(pointer.lastAssistantCommentData.allProjects.projectId).toBe('project-1')
            expect(pointer.lastAssistantCommentDataByAssistant['assistant-1']).toEqual(pointer.lastAssistantCommentData)
        }
        // Progress edits must not reorder the conversation or create more comments.
        expect(
            refs.get('chatComments/project-1/tasks/task-1/comments/comment-1').set.mock.calls[0][0]
        ).not.toHaveProperty('created')
        expect(transaction.set).not.toHaveBeenCalled()
        expect(transaction.update).not.toHaveBeenCalled()
    })

    // AT-3240: the question card is the live status comment, created when the VM started. It must be
    // re-dated to the moment the question was asked, or it shows up among older messages.
    describe('dating the status comment when the VM asks the user', () => {
        const pendingWebhook = {
            correlationId: 'correlation-1',
            projectId: 'project-1',
            objectType: 'tasks',
            objectId: 'task-1',
            assistantId: 'assistant-1',
            userId: 'user-1',
            isPublicFor: [0],
            statusCommentId: 'comment-1',
        }
        const commentWrite = refs => refs.get('chatComments/project-1/tasks/task-1/comments/comment-1').set.mock.calls

        test.each([
            ['a question', { kind: 'clarification', requestId: 'request-1', createdAt: 1796760000000 }],
            ['a plan review', { kind: 'plan_review', requestId: 'request-2', createdAt: 1796760000000 }],
            ['a tool approval', { kind: 'tool_approval', requestId: 'request-3', createdAt: 1796760000000 }],
        ])('moves %s to the time it was asked', async (_label, interaction) => {
            const { refs } = createFirestoreMock()

            await __private__.writeStatusComment(pendingWebhook, '💬 Claude needs your input before continuing.', {
                assistantRunStatus: 'awaiting_user',
                interaction,
            })

            const [[payload, options]] = commentWrite(refs)
            expect(options).toEqual({ merge: true })
            expect(payload.created).toBe(1796760000000)
            expect(payload.assistantRun).toMatchObject({ status: 'awaiting_user', interaction })
        })

        test('falls back to the write time when the interaction has no timestamp', async () => {
            const { refs } = createFirestoreMock()
            const before = Date.now()

            await __private__.writeStatusComment(pendingWebhook, '💬 Claude needs your input before continuing.', {
                assistantRunStatus: 'awaiting_user',
                interaction: { kind: 'clarification', requestId: 'request-1' },
            })

            const created = commentWrite(refs)[0][0].created
            expect(created).toBeGreaterThanOrEqual(before)
            expect(created).toBeLessThanOrEqual(Date.now())
        })

        test('a progress write after the answer keeps the question date', async () => {
            const { refs } = createFirestoreMock()

            await __private__.writeStatusComment(pendingWebhook, '💬 Claude needs your input before continuing.', {
                assistantRunStatus: 'awaiting_user',
                interaction: { kind: 'clarification', requestId: 'request-1', createdAt: 1796760000000 },
            })
            await __private__.writeStatusComment(pendingWebhook, '🖥️ Working with Claude in a VM…', {
                assistantRunStatus: 'running',
            })

            const calls = commentWrite(refs)
            expect(calls).toHaveLength(2)
            expect(calls[1][0]).not.toHaveProperty('created')
        })
    })

    test('limits live preview pointers to visible followers and excludes the assistant', async () => {
        mockGetObjectFollowersIds.mockResolvedValue(['user-1', 'user-2', 'assistant-1'])
        const { refs } = createFirestoreMock()
        await __private__.writeStatusComment(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                isPublicFor: ['user-1'],
                statusCommentId: 'comment-1',
            },
            'Reading a private task'
        )
        expect(refs.get('users/user-1').set).toHaveBeenCalledTimes(1)
        expect(refs.has('users/user-2')).toBe(false)
        expect(refs.has('users/assistant-1')).toBe(false)
    })

    // The live thinking/working log is rewritten into the same comment many times per run. None of
    // those rewrites may create an unread marker: the red badge has to mean "there is something to
    // read", not "the VM is still typing". Settled runs — including the unsuccessful ones — and
    // questions the VM asks (written by vmInteraction, not here) are the only red-worthy events.
    const chatNotificationWrites = transaction =>
        transaction.set.mock.calls
            .map(([ref]) => (ref && ref.path) || '')
            .filter(path => path.startsWith('chatNotifications/'))

    test.each([
        ['a live progress update', {}],
        ['a run waiting for the user to answer', { assistantRunStatus: 'awaiting_user' }],
        ['a run whose cancellation was requested', { assistantRunStatus: 'cancel_requested' }],
    ])('writes no unread notification for %s', async (_label, options) => {
        const { transaction } = createFirestoreMock()

        await __private__.writeStatusComment(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                userIdsToNotify: ['user-1'],
                isPublicFor: [0],
                statusCommentId: 'comment-1',
            },
            '🖥️ Working with Claude in a VM…\n\n💻 npm test',
            options
        )

        expect(chatNotificationWrites(transaction)).toEqual([])
        expect(transaction.set).not.toHaveBeenCalled()
    })

    test.each([
        ['the final result', { isFinal: true, output: 'Finished VM result' }],
        ['a failed run', { assistantRunStatus: 'failed' }],
        ['a cancelled run', { assistantRunStatus: 'cancelled' }],
        ['an interrupted run', { assistantRunStatus: 'interrupted' }],
    ])('writes the unread notification for %s', async (_label, options) => {
        const { transaction } = createFirestoreMock()

        await __private__.writeStatusComment(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                userIdsToNotify: ['user-1'],
                isPublicFor: [0],
                statusCommentId: 'comment-1',
            },
            'Settled VM run',
            options
        )

        expect(chatNotificationWrites(transaction)).toEqual(['chatNotifications/project-1/user-1/comment-1'])
        expect(transaction.set).toHaveBeenCalledWith(
            expect.objectContaining({ path: 'chatNotifications/project-1/user-1/comment-1' }),
            // followed: true is what makes the badge red rather than grey.
            expect.objectContaining({ followed: true, creatorType: 'assistant' })
        )
    })

    test('does not treat the assistant as a user when it appears in the follower list', async () => {
        mockGetObjectFollowersIds.mockResolvedValue(['assistant-1', 'user-1', 'user-2'])
        const { transaction, refs } = createFirestoreMock()

        const result = await __private__.applyVmCompletionMetadata(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                assistantId: 'assistant-1',
                userId: 'user-1',
                userIdsToNotify: ['user-1'],
                isPublicFor: [0],
            },
            'comment-1',
            'Finished VM result'
        )

        expect(result.followerIds).toEqual(['user-1', 'user-2'])
        expect(transaction.set).not.toHaveBeenCalledWith(
            refs.get('users/assistant-1'),
            expect.anything(),
            expect.anything()
        )
        expect(transaction.set).toHaveBeenCalledWith(
            refs.get('emailNotifications/task-1'),
            expect.objectContaining({ userIds: ['user-1', 'user-2'] }),
            { merge: true }
        )
    })
})

describe('VM runner WhatsApp notifications', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockSendWhatsAppMessageWithConversationLink.mockResolvedValue({
            success: true,
            sid: 'SM123',
            status: 'queued',
        })
    })

    test('sends the prepared notice for WhatsApp-originated VM jobs', async () => {
        const pendingRef = { update: jest.fn(async () => {}) }

        const result = await __private__.sendWhatsAppVmResultNotification(
            {
                correlationId: 'correlation-1',
                triggerChannel: 'whatsapp',
                whatsappTo: 'whatsapp:+123',
                projectId: 'project-1',
                objectType: 'topics',
                objectId: 'chat-1',
            },
            '✅ The VM task you requested finished.\n\nThe report is ready.\n\nhttps://app.alldone.test/x',
            { pendingRef }
        )

        expect(result.success).toBe(true)
        expect(mockSendWhatsAppMessageWithConversationLink).toHaveBeenCalledWith(
            'whatsapp:+123',
            '✅ The VM task you requested finished.\n\nThe report is ready.\n\nhttps://app.alldone.test/x',
            {
                projectId: 'project-1',
                objectId: 'chat-1',
                objectType: 'topics',
            }
        )
        expect(pendingRef.update).toHaveBeenCalledWith(
            expect.objectContaining({
                whatsappNotification: expect.objectContaining({
                    type: 'completed',
                    success: true,
                    sid: 'SM123',
                }),
            })
        )
    })

    test('does not send for app-originated VM jobs', async () => {
        const pendingRef = { update: jest.fn(async () => {}) }

        const result = await __private__.sendWhatsAppVmResultNotification(
            {
                correlationId: 'correlation-1',
                projectId: 'project-1',
                objectType: 'topics',
                objectId: 'chat-1',
            },
            'Final VM result',
            { pendingRef }
        )

        expect(result).toBeNull()
        expect(mockSendWhatsAppMessageWithConversationLink).not.toHaveBeenCalled()
        expect(pendingRef.update).not.toHaveBeenCalled()
    })

    test('sends failure text for WhatsApp-originated VM jobs', async () => {
        await __private__.sendWhatsAppVmResultNotification(
            {
                correlationId: 'correlation-1',
                triggerChannel: 'whatsapp',
                whatsappTo: 'whatsapp:+123',
                projectId: 'project-1',
                objectType: 'topics',
                objectId: 'chat-1',
            },
            '❌ The VM task could not be completed: timeout',
            { notificationType: 'failed' }
        )

        expect(mockSendWhatsAppMessageWithConversationLink).toHaveBeenCalledWith(
            'whatsapp:+123',
            '❌ The VM task could not be completed: timeout',
            expect.any(Object)
        )
    })

    test('records Twilio failure without throwing', async () => {
        const pendingRef = { update: jest.fn(async () => {}) }
        mockSendWhatsAppMessageWithConversationLink.mockResolvedValueOnce({
            success: false,
            error: 'Twilio rejected the message',
        })

        const result = await __private__.sendWhatsAppVmResultNotification(
            {
                correlationId: 'correlation-1',
                triggerChannel: 'whatsapp',
                whatsappTo: 'whatsapp:+123',
                projectId: 'project-1',
                objectType: 'topics',
                objectId: 'chat-1',
            },
            'Final VM result',
            { pendingRef }
        )

        expect(result.success).toBe(false)
        expect(result.error).toBe('Twilio rejected the message')
        expect(pendingRef.update).toHaveBeenCalledWith(
            expect.objectContaining({
                whatsappNotification: expect.objectContaining({
                    success: false,
                    error: 'Twilio rejected the message',
                }),
            })
        )
    })
})

describe('VM runner origin-conversation completion note', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockCreateInitialStatusMessage.mockResolvedValue('origin-comment-1')
    })

    test('posts the prepared notice into the delegated-from conversation', async () => {
        const result = await __private__.postVmOriginConversationNote(
            {
                correlationId: 'correlation-1',
                userId: 'user-1',
                projectId: 'project-X',
                objectType: 'tasks',
                objectId: 'host-task-1',
                originProjectId: 'project-anna',
                originObjectType: 'topics',
                originObjectId: 'whatsapp-topic-1',
                originAssistantId: 'anna-assistant',
            },
            '✅ The VM task you requested finished.\n\nThe research is done.\n\nhttps://app.alldone.test/host-task-1'
        )

        expect(result).toBe(true)
        expect(mockCreateInitialStatusMessage).toHaveBeenCalledTimes(1)
        const [projectId, objectType, objectId, assistantId, note, userIdsToNotify, , followerIds] =
            mockCreateInitialStatusMessage.mock.calls[0]
        expect(projectId).toBe('project-anna')
        expect(objectType).toBe('topics')
        expect(objectId).toBe('whatsapp-topic-1')
        expect(assistantId).toBe('anna-assistant')
        expect(userIdsToNotify).toEqual(['user-1'])
        expect(followerIds).toEqual(['user-1'])
        expect(note).toBe(
            '✅ The VM task you requested finished.\n\nThe research is done.\n\nhttps://app.alldone.test/host-task-1'
        )
    })

    test('is a no-op when there is no origin conversation', async () => {
        const result = await __private__.postVmOriginConversationNote(
            { userId: 'user-1', projectId: 'project-X', objectId: 'host-task-1' },
            'done',
            {}
        )
        expect(result).toBeNull()
        expect(mockCreateInitialStatusMessage).not.toHaveBeenCalled()
    })

    test('is a no-op when the origin conversation is the host thread itself', async () => {
        const result = await __private__.postVmOriginConversationNote(
            {
                userId: 'user-1',
                projectId: 'project-X',
                objectId: 'host-task-1',
                originProjectId: 'project-X',
                originObjectId: 'host-task-1',
                originAssistantId: 'cto-assistant',
            },
            'done',
            {}
        )
        expect(result).toBeNull()
        expect(mockCreateInitialStatusMessage).not.toHaveBeenCalled()
    })

    // AT-2387: the result lands in the host task thread, but a WhatsApp follow-up is
    // answered out of the daily WhatsApp topic — mirror it there too.
    test('mirrors the delivered result into the daily WhatsApp topic', async () => {
        await __private__.sendWhatsAppVmResultNotification(
            {
                correlationId: 'correlation-1',
                userId: 'user-1',
                assistantId: 'assistant-1',
                triggerChannel: 'whatsapp',
                whatsappTo: 'whatsapp:+123',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'host-task-1',
            },
            'Final VM result',
            { notificationType: 'completed' }
        )

        expect(mockMirrorAssistantResultToWhatsAppDailyTopic).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'user-1',
                assistantId: 'assistant-1',
                // The exact text that went out over WhatsApp, artifact links included.
                resultText: 'Final VM result',
                sourceProjectId: 'project-1',
                sourceObjectId: 'host-task-1',
                sourceObjectType: 'tasks',
                sourceLabel: 'From your VM task',
                // Stable across runner retries and the reconciliation pass.
                sourceCommentId: 'vmJob:correlation-1:completed',
            })
        )
    })

    test('does not mirror when the WhatsApp send failed', async () => {
        mockSendWhatsAppMessageWithConversationLink.mockResolvedValueOnce({ success: false, error: 'twilio down' })

        await __private__.sendWhatsAppVmResultNotification(
            {
                correlationId: 'correlation-1',
                userId: 'user-1',
                triggerChannel: 'whatsapp',
                whatsappTo: 'whatsapp:+123',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'host-task-1',
            },
            'Final VM result',
            {}
        )

        expect(mockMirrorAssistantResultToWhatsAppDailyTopic).not.toHaveBeenCalled()
    })

    test('lets the mirror stand down where the origin note already posts the outcome', async () => {
        await __private__.sendWhatsAppVmResultNotification(
            {
                correlationId: 'correlation-1',
                userId: 'user-1',
                triggerChannel: 'whatsapp',
                whatsappTo: 'whatsapp:+123',
                projectId: 'project-X',
                objectType: 'tasks',
                objectId: 'host-task-1',
                originProjectId: 'project-anna',
                originObjectType: 'topics',
                originObjectId: 'BotChat20260820user-1',
                originAssistantId: 'anna-assistant',
            },
            'All done.',
            { notificationType: 'completed' }
        )

        expect(mockMirrorAssistantResultToWhatsAppDailyTopic).toHaveBeenCalledWith(
            expect.objectContaining({
                alreadyDeliveredTo: [{ projectId: 'project-anna', objectId: 'BotChat20260820user-1' }],
            })
        )
    })

    test('a failing mirror never fails the notification that already went out', async () => {
        mockMirrorAssistantResultToWhatsAppDailyTopic.mockRejectedValueOnce(new Error('firestore down'))

        const result = await __private__.sendWhatsAppVmResultNotification(
            {
                correlationId: 'correlation-1',
                userId: 'user-1',
                triggerChannel: 'whatsapp',
                whatsappTo: 'whatsapp:+123',
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'host-task-1',
            },
            'Final VM result',
            {}
        )

        expect(result.success).toBe(true)
    })

    test('notifyVmResultChannels fans out to both WhatsApp and the origin note', async () => {
        mockSendWhatsAppMessageWithConversationLink.mockResolvedValue({ success: true, sid: 'SM1', status: 'queued' })

        await __private__.notifyVmResultChannels(
            {
                correlationId: 'correlation-1',
                userId: 'user-1',
                triggerChannel: 'whatsapp',
                whatsappTo: 'whatsapp:+123',
                projectId: 'project-X',
                objectType: 'tasks',
                objectId: 'host-task-1',
                originProjectId: 'project-anna',
                originObjectType: 'topics',
                originObjectId: 'whatsapp-topic-1',
                originAssistantId: 'anna-assistant',
            },
            'All done.',
            { notificationType: 'completed' }
        )

        expect(mockSendWhatsAppMessageWithConversationLink).toHaveBeenCalledTimes(1)
        expect(mockCreateInitialStatusMessage).toHaveBeenCalledTimes(1)
        // AT-3395: the note names the task it is about, so the origin chat can show its project.
        expect(mockCreateInitialStatusMessage.mock.calls[0][8]).toEqual({
            sourceObject: { projectId: 'project-X', objectType: 'tasks', objectId: 'host-task-1' },
        })
    })
})

// ---------------------------------------------------------------------------
// AT-3074: the VM report stays in its task thread; elsewhere only Anna's summary + the link
// ---------------------------------------------------------------------------

describe('VM result notices keep the report in the task thread (AT-3074)', () => {
    const OWNER = 'user-1'
    const CTO = 'cto-assistant'
    const HOST_LINK = 'https://app.alldone.test/projects/project-X/tasks/host-task-1/chat'
    const SUMMARY = 'AT-3073 is merged and live on production; please check the new button order.'
    // Shaped like the AT-3073 merge report that was copied into the daily Anna chat.
    const FULL_REPORT = [
        'Der Merge hat geklappt und die Änderung ist auf Production.',
        '',
        '| Schritt | Status |',
        '|---|---|',
        '| Gemergt | ✅ MR !883, Merge-Commit `f3e34e033beee8c0294f373aaa909038418e60ba` |',
        'Was sich geändert hat: `components/Anna/AnnaViewSwitch.js` ordnet die Buttons neu.',
        '',
        'Artifacts:',
        '- report.html: https://my.alldone.app/artifacts/a1',
    ].join('\n')

    const job = (overrides = {}) => ({
        correlationId: 'vm-1',
        userId: OWNER,
        projectId: 'project-X',
        objectType: 'tasks',
        objectId: 'host-task-1',
        originProjectId: 'project-anna',
        originObjectType: 'topics',
        originObjectId: 'AnnaChat20261117user-1',
        originAssistantId: 'anna',
        ...overrides,
    })

    const plainTask = { userId: OWNER, name: 'Reorder top-bar buttons', humanReadableId: 'AT-3073', stepHistory: [-1] }
    const delegatedTask = (stepHistory = [-1, '-A-build']) => ({
        ...plainTask,
        stepHistory,
        done: false,
        taskMetadata: { delegation: { ownerId: OWNER, assistantId: CTO, requiresReview: true } },
    })
    const ownerWorkflow = (steps = {}) => ({
        workflow: {
            'project-X': {
                '-A-build': {
                    description: 'AI: please build',
                    reviewerUid: CTO,
                    reviewerType: 'assistant',
                    sortIndex: 0,
                },
                '-B-check': {
                    description: 'Check what AI did',
                    reviewerUid: OWNER,
                    reviewerType: 'user',
                    sortIndex: 1,
                },
                ...steps,
            },
        },
    })
    const receipt = (overrides = {}) => ({
        ownerId: OWNER,
        originProjectId: 'project-anna',
        originObjectType: 'topics',
        originObjectId: 'AnnaChat20261117user-1',
        originAssistantId: 'anna',
        ...overrides,
    })

    let docs
    const useDocs = entries => {
        docs = new Map(Object.entries(entries))
    }

    beforeEach(() => {
        jest.clearAllMocks()
        useDocs({ 'items/project-X/tasks/host-task-1': plainTask })
        mockFirestore.mockImplementation(() => ({
            doc: path => ({ get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }) }),
        }))
        mockCreateInitialStatusMessage.mockResolvedValue('origin-comment-1')
        mockSendWhatsAppMessageWithConversationLink.mockResolvedValue({ success: true, sid: 'SM1', status: 'queued' })
        mockSummarizeVmResultForChat.mockResolvedValue(SUMMARY)
    })

    afterAll(() => {
        mockFirestore.mockImplementation(() => ({ doc: jest.fn() }))
        mockSummarizeVmResultForChat.mockResolvedValue('')
    })

    const expectNoReport = text => {
        expect(text).not.toContain('Der Merge hat geklappt')
        expect(text).not.toContain('| Schritt | Status |')
        expect(text).not.toContain('f3e34e033beee8c0294f373aaa909038418e60ba')
        expect(text).not.toContain('AnnaViewSwitch.js')
        expect(text).not.toContain('https://my.alldone.app/artifacts/a1')
    }

    test('the daily Anna chat gets Anna’s summary and the task link, never the report', async () => {
        await __private__.notifyVmResultChannels(job(), FULL_REPORT, { notificationType: 'completed' })

        expect(mockSummarizeVmResultForChat).toHaveBeenCalledWith(
            expect.objectContaining({
                resultText: FULL_REPORT,
                userId: OWNER,
                projectId: 'project-X',
                objectId: 'host-task-1',
                objectType: 'tasks',
                taskLabel: 'AT-3073 “Reorder top-bar buttons”',
            })
        )
        expect(mockCreateInitialStatusMessage).toHaveBeenCalledTimes(1)
        const [projectId, objectType, objectId, assistantId, note] = mockCreateInitialStatusMessage.mock.calls[0]
        expect([projectId, objectType, objectId, assistantId]).toEqual([
            'project-anna',
            'topics',
            'AnnaChat20261117user-1',
            'anna',
        ])
        expect(note).toBe(`✅ The VM task AT-3073 “Reorder top-bar buttons” finished.\n\n${SUMMARY}\n\n${HOST_LINK}`)
        expectNoReport(note)
    })

    test('without a summary the note is the status line and the link, not a report excerpt', async () => {
        mockSummarizeVmResultForChat.mockResolvedValueOnce('')

        await __private__.notifyVmResultChannels(job(), FULL_REPORT, { notificationType: 'completed' })

        const note = mockCreateInitialStatusMessage.mock.calls[0][4]
        expect(note).toBe(`✅ The VM task AT-3073 “Reorder top-bar buttons” finished.\n\n${HOST_LINK}`)
    })

    test('the status line is in the requesting user’s app language (AT-3082)', async () => {
        useDocs({ 'items/project-X/tasks/host-task-1': plainTask, [`users/${OWNER}`]: { language: 'de' } })

        await __private__.notifyVmResultChannels(job(), FULL_REPORT, { notificationType: 'completed' })

        expect(mockSummarizeVmResultForChat).toHaveBeenCalledWith(
            expect.objectContaining({ taskLabel: 'AT-3073 „Reorder top-bar buttons“' })
        )
        expect(mockCreateInitialStatusMessage.mock.calls[0][4]).toBe(
            `✅ Die VM-Aufgabe AT-3073 „Reorder top-bar buttons“ ist abgeschlossen.\n\n${SUMMARY}\n\n${HOST_LINK}`
        )
    })

    test('every VM outcome has a German status line', () => {
        const line = (notificationType, taskLabel = '') =>
            __private__.buildVmResultNoticeText({ notificationType, taskLabel, language: 'de' })
        expect(line('completed')).toBe('✅ Die angeforderte VM-Aufgabe ist abgeschlossen.')
        expect(line('cancelled', 'AT-1 „X“')).toBe('🛑 Die VM-Aufgabe AT-1 „X“ wurde abgebrochen.')
        expect(line('failed')).toBe('❌ Die angeforderte VM-Aufgabe ist fehlgeschlagen.')
        expect(__private__.buildVmResultNoticeText({ notificationType: 'completed' })).toBe(
            '✅ The VM task you requested finished.'
        )
    })

    test('WhatsApp and its daily-topic mirror get the same short notice, without the report or file links', async () => {
        useDocs({ 'items/project-X/tasks/host-task-1': plainTask })

        await __private__.notifyVmResultChannels(
            job({ triggerChannel: 'whatsapp', whatsappTo: 'whatsapp:+49123', originProjectId: '' }),
            FULL_REPORT,
            { notificationType: 'completed' }
        )

        expect(mockSummarizeVmResultForChat).toHaveBeenCalledTimes(1)
        const message = mockSendWhatsAppMessageWithConversationLink.mock.calls[0][1]
        expect(message).toBe(`✅ The VM task AT-3073 “Reorder top-bar buttons” finished.\n\n${SUMMARY}\n\n${HOST_LINK}`)
        expectNoReport(message)
        expect(mockMirrorAssistantResultToWhatsAppDailyTopic).toHaveBeenCalledWith(
            expect.objectContaining({ resultText: message })
        )
        // No origin conversation on this job.
        expect(mockCreateInitialStatusMessage).not.toHaveBeenCalled()
    })

    test('WhatsApp and the origin chat share one summary', async () => {
        await __private__.notifyVmResultChannels(
            job({ triggerChannel: 'whatsapp', whatsappTo: 'whatsapp:+49123' }),
            FULL_REPORT,
            { notificationType: 'completed' }
        )

        expect(mockSummarizeVmResultForChat).toHaveBeenCalledTimes(1)
        expect(mockSendWhatsAppMessageWithConversationLink.mock.calls[0][1]).toBe(
            mockCreateInitialStatusMessage.mock.calls[0][4]
        )
    })

    test('a run that ends a delegated task’s AI step leaves the one message to the review notice', async () => {
        useDocs({
            'items/project-X/tasks/host-task-1': delegatedTask(),
            'users/user-1': ownerWorkflow(),
            'delegatedTaskOrigins/project-X__host-task-1': receipt(),
        })

        await __private__.notifyVmResultChannels(job(), FULL_REPORT, { notificationType: 'completed' })

        expect(mockCreateInitialStatusMessage).not.toHaveBeenCalled()
        // Nothing else needs the summary, so none is written (and none is paid for).
        expect(mockSummarizeVmResultForChat).not.toHaveBeenCalled()
    })

    test('a delegated run that missed its goal reports itself: the task stays, so no review notice follows', async () => {
        useDocs({
            'items/project-X/tasks/host-task-1': delegatedTask(),
            'users/user-1': ownerWorkflow(),
            'delegatedTaskOrigins/project-X__host-task-1': receipt(),
        })

        await __private__.notifyVmResultChannels(job(), FULL_REPORT, {
            notificationType: 'completed',
            goalNotReached: true,
        })

        expect(mockCreateInitialStatusMessage).toHaveBeenCalledTimes(1)
    })

    test('the delegated task still texts its WhatsApp requester, who gets no review notice', async () => {
        useDocs({
            'items/project-X/tasks/host-task-1': delegatedTask(),
            'users/user-1': ownerWorkflow(),
            'delegatedTaskOrigins/project-X__host-task-1': receipt(),
        })

        await __private__.notifyVmResultChannels(
            job({ triggerChannel: 'whatsapp', whatsappTo: 'whatsapp:+49123' }),
            FULL_REPORT,
            { notificationType: 'completed' }
        )

        expect(mockCreateInitialStatusMessage).not.toHaveBeenCalled()
        expect(mockSendWhatsAppMessageWithConversationLink).toHaveBeenCalledTimes(1)
    })

    test('a delegated task whose next step is another AI step still gets the note', async () => {
        useDocs({
            'items/project-X/tasks/host-task-1': delegatedTask(),
            'users/user-1': ownerWorkflow({
                '-B-check': { description: 'AI: review', reviewerUid: CTO, reviewerType: 'assistant', sortIndex: 1 },
                '-C-test': { description: 'Test', reviewerUid: OWNER, reviewerType: 'user', sortIndex: 2 },
            }),
            'delegatedTaskOrigins/project-X__host-task-1': receipt(),
        })

        await __private__.notifyVmResultChannels(job(), FULL_REPORT, { notificationType: 'completed' })

        expect(mockCreateInitialStatusMessage).toHaveBeenCalledTimes(1)
    })

    test('a review notice bound for another conversation does not silence this one', async () => {
        useDocs({
            'items/project-X/tasks/host-task-1': delegatedTask(),
            'users/user-1': ownerWorkflow(),
            'delegatedTaskOrigins/project-X__host-task-1': receipt({ originObjectId: 'another-chat' }),
        })

        await __private__.notifyVmResultChannels(job(), FULL_REPORT, { notificationType: 'completed' })

        expect(mockCreateInitialStatusMessage).toHaveBeenCalledTimes(1)
    })

    test('a VM run on a delegated task already waiting for the owner still reports', async () => {
        useDocs({
            'items/project-X/tasks/host-task-1': delegatedTask([-1, '-A-build', '-B-check']),
            'users/user-1': ownerWorkflow(),
            'delegatedTaskOrigins/project-X__host-task-1': receipt(),
        })

        await __private__.notifyVmResultChannels(job(), FULL_REPORT, { notificationType: 'completed' })

        expect(mockCreateInitialStatusMessage).toHaveBeenCalledTimes(1)
    })

    test('a failed run on a delegated task reports its reason without a model call (no review follows)', async () => {
        useDocs({
            'items/project-X/tasks/host-task-1': delegatedTask(),
            'users/user-1': ownerWorkflow(),
            'delegatedTaskOrigins/project-X__host-task-1': receipt(),
        })

        await __private__.notifyVmResultChannels(job(), '❌ The VM task could not be completed: sandbox died', {
            notificationType: 'failed',
        })

        expect(mockSummarizeVmResultForChat).not.toHaveBeenCalled()
        expect(mockCreateInitialStatusMessage.mock.calls[0][4]).toBe(
            `❌ The VM task AT-3073 “Reorder top-bar buttons” failed.\n\nThe VM task could not be completed: sandbox died\n\n${HOST_LINK}`
        )
    })

    test('a cancelled run says so without repeating “Stopped.”', async () => {
        await __private__.notifyVmResultChannels(job(), 'Stopped.', { notificationType: 'cancelled' })

        expect(mockCreateInitialStatusMessage.mock.calls[0][4]).toBe(
            `🛑 The VM task AT-3073 “Reorder top-bar buttons” was cancelled.\n\n${HOST_LINK}`
        )
    })

    test('an unreadable host task keeps the generic subject and still links the thread', async () => {
        mockFirestore.mockImplementation(() => ({
            doc: () => ({
                get: async () => {
                    throw new Error('unavailable')
                },
            }),
        }))

        await __private__.notifyVmResultChannels(job(), FULL_REPORT, { notificationType: 'completed' })

        expect(mockCreateInitialStatusMessage.mock.calls[0][4]).toBe(
            `✅ The VM task you requested finished.\n\n${SUMMARY}\n\n${HOST_LINK}`
        )
    })

    describe('work asked for by email', () => {
        const emailReply = {
            toEmail: 'owner@example.com',
            projectId: 'project-anna',
            chatId: 'EmailTopic1',
            assistantId: 'anna',
            fromEmail: 'anna@alldoneapp.com',
            subject: 'Re: Artefakt',
            inReplyTo: '<in@x>',
            references: '<in@x>',
        }

        test('mails the short notice to the sender and records it on the job', async () => {
            const pendingRef = { update: jest.fn(async () => {}) }
            await __private__.notifyVmResultChannels(
                job({ originProjectId: '', triggerChannel: 'email', emailReply }),
                FULL_REPORT,
                { notificationType: 'completed', pendingRef }
            )

            expect(mockSendEmailResultNotice).toHaveBeenCalledTimes(1)
            const mail = mockSendEmailResultNotice.mock.calls[0][0]
            expect(mail).toMatchObject({
                userId: OWNER,
                route: emailReply,
                heldBy: [{ projectId: 'project-X', objectId: 'host-task-1' }],
            })
            expect(mail.text).toContain(SUMMARY)
            expect(mail.text).toContain(HOST_LINK)
            expectNoReport(mail.text)
            expect(mockCreateInitialStatusMessage).not.toHaveBeenCalled()
            expect(pendingRef.update).toHaveBeenCalledWith({
                emailNotification: expect.objectContaining({ success: true, error: null }),
            })
        })

        test('names the origin conversation as already told when the note was posted there', async () => {
            await __private__.notifyVmResultChannels(job({ emailReply }), FULL_REPORT, {
                notificationType: 'completed',
            })

            expect(mockCreateInitialStatusMessage).toHaveBeenCalledTimes(1)
            expect(mockSendEmailResultNotice.mock.calls[0][0].heldBy).toContainEqual({
                projectId: 'project-anna',
                objectId: 'AnnaChat20261117user-1',
            })
        })

        test('a delegated run mails only when it ended without a result; the review notice mails the rest', async () => {
            useDocs({
                'items/project-X/tasks/host-task-1': delegatedTask(),
                'users/user-1': ownerWorkflow(),
                'delegatedTaskOrigins/project-X__host-task-1': receipt({ originObjectId: '', emailReply }),
            })
            const delegated = job({ originProjectId: '' })

            await __private__.notifyVmResultChannels(delegated, FULL_REPORT, { notificationType: 'completed' })
            await __private__.notifyVmResultChannels(delegated, 'Cancelled', { notificationType: 'cancelled' })
            expect(mockSendEmailResultNotice).not.toHaveBeenCalled()

            await __private__.notifyVmResultChannels(delegated, 'Failed', { notificationType: 'failed' })
            expect(mockSendEmailResultNotice).toHaveBeenCalledTimes(1)
            expect(mockSendEmailResultNotice.mock.calls[0][0].route).toEqual(emailReply)
        })
    })

    test('a job with neither WhatsApp nor an origin conversation sends nothing and writes no summary', async () => {
        await __private__.notifyVmResultChannels(job({ originProjectId: '' }), FULL_REPORT, {
            notificationType: 'completed',
        })

        expect(mockSummarizeVmResultForChat).not.toHaveBeenCalled()
        expect(mockCreateInitialStatusMessage).not.toHaveBeenCalled()
        expect(mockSendWhatsAppMessageWithConversationLink).not.toHaveBeenCalled()
    })
})

// ---------------------------------------------------------------------------
// OpenRouter routing for the Codex harness (AT-2230)
// ---------------------------------------------------------------------------

describe('Codex OpenRouter routing', () => {
    const PROXY = 'https://proxy.example/vmLlmProxy'

    test('points Codex at the OpenRouter proxy route with the Responses wire API', () => {
        const overrides = __private__.buildCodexProxyConfigOverrides(PROXY, { openRouter: true })

        expect(overrides).toContain(
            `model_providers.alldone_vm_proxy.base_url="https://proxy.example/vmLlmProxy/openrouter/v1"`
        )
        // The Codex CLI removed `wire_api = "chat"` in Feb 2026 (a current CLI exits 13 on it at
        // config load), and OpenRouter's Responses API is GA — so this route speaks `responses`
        // like the OpenAI one. See buildCodexProxyConfigOverrides.
        expect(overrides).toContain(`model_providers.alldone_vm_proxy.wire_api="responses"`)
        expect(overrides).not.toContain(`model_providers.alldone_vm_proxy.wire_api="chat"`)
        expect(overrides).toContain('model_providers.alldone_vm_proxy.supports_websockets=false')
    })

    test('leaves the OpenAI route exactly as it was', () => {
        const overrides = __private__.buildCodexProxyConfigOverrides(PROXY)

        expect(overrides).toContain(
            `model_providers.alldone_vm_proxy.base_url="https://proxy.example/vmLlmProxy/openai/v1"`
        )
        expect(overrides).toContain(`model_providers.alldone_vm_proxy.wire_api="responses"`)
    })

    // The `openrouter:` prefix is Alldone's routing marker. Handing it to the CLI would make Codex
    // ask OpenRouter for a model called "openrouter:deepseek/deepseek-chat", which does not exist.
    test('strips the routing marker before the model reaches the CLI, and quotes the id', () => {
        const command = __private__.buildCodexRunCommand(false, 'openrouter:deepseek/deepseek-chat', 'medium', PROXY)

        expect(command).toContain(`--model 'deepseek/deepseek-chat'`)
        expect(command).not.toContain('openrouter:deepseek')
        expect(command).toContain('/openrouter/v1')
        expect(command).toContain(`model_providers.alldone_vm_proxy.wire_api="responses"`)
    })

    test('an OpenAI model still routes to the OpenAI upstream', () => {
        const command = __private__.buildCodexRunCommand(false, 'gpt-6.1-sol', 'medium', PROXY)

        expect(command).toContain(`--model 'gpt-6.1-sol'`)
        expect(command).toContain('/openai/v1')
        expect(command).not.toContain('/openrouter/v1')
    })

    test('the sandbox env base URL follows the same route as the provider config', () => {
        const openRouterEnv = __private__.AGENT_CONFIGS.codex.sandboxEnv({
            apiKey: 'vmpx_token',
            baseUrl: PROXY,
            mode: 'proxy',
            agentModel: 'openrouter:deepseek/deepseek-chat',
        })
        const openAiEnv = __private__.AGENT_CONFIGS.codex.sandboxEnv({
            apiKey: 'vmpx_token',
            baseUrl: PROXY,
            mode: 'proxy',
            agentModel: 'gpt-6.1-sol',
        })

        expect(openRouterEnv.OPENAI_BASE_URL).toBe('https://proxy.example/vmLlmProxy/openrouter/v1')
        expect(openAiEnv.OPENAI_BASE_URL).toBe('https://proxy.example/vmLlmProxy/openai/v1')
        // The real OpenRouter key never reaches the sandbox — only the per-job proxy token.
        expect(openRouterEnv.OPENAI_API_KEY).toBe('vmpx_token')
    })
})

describe('VM lifecycle cleanup regressions (AT-2962)', () => {
    const originalFetch = global.fetch
    const { pauseIdleVmSessions, cleanupIdleVmSessions } = require('./vmJobRunner')
    const { getEnvFunctions } = require('../envFunctionsHelper')

    afterEach(() => {
        global.fetch = originalFetch
        getEnvFunctions.mockReturnValue({})
        mockFirestore.mockReset()
        mockFirestore.mockReturnValue({ doc: jest.fn() })
    })

    function sessionDb(session) {
        const ref = { id: 'thread' }
        const transaction = {
            get: jest.fn(async () => ({ exists: true, data: () => session })),
            set: jest.fn(),
            delete: jest.fn(),
        }
        const db = {
            doc: jest.fn(path => ({ path })),
            collection: jest.fn(() => ({
                where: () => ({ get: async () => ({ docs: [{ ref, data: () => session }] }) }),
            })),
            runTransaction: jest.fn(async cb => cb(transaction)),
        }
        mockFirestore.mockReturnValue(db)
        getEnvFunctions.mockReturnValue({ E2B_API_KEY: 'test-key' })
        return { ref, db, transaction }
    }

    test('keeps the sandbox reference when E2B says it is already paused', async () => {
        const f = sessionDb({ sandboxId: 'sandbox-1', status: 'idle_running', lastUsedAt: 1 })
        global.fetch = jest.fn(async () => ({
            ok: false,
            status: 409,
            text: async () => 'Error pausing sandbox: already paused',
        }))
        await pauseIdleVmSessions()
        expect(f.transaction.set).toHaveBeenCalledWith(f.ref, expect.objectContaining({ status: 'paused' }), {
            merge: true,
        })
        expect(f.transaction.set.mock.calls.some(([, data]) => data.sandboxId === null)).toBe(false)
    })

    test.each([401, 409, 429, 500, 503])('retains a retryable session on HTTP %i', async status => {
        const f = sessionDb({ sandboxId: 'sandbox-1', status: 'idle_running', lastUsedAt: 1 })
        global.fetch = jest.fn(async () => ({ ok: false, status, text: async () => 'provider error' }))
        await pauseIdleVmSessions()
        expect(f.transaction.set).not.toHaveBeenCalled()
    })

    test('only clears the sandbox after a confirmed 404, preserving the thread queue', async () => {
        const f = sessionDb({ sandboxId: 'sandbox-1', status: 'idle_running', lastUsedAt: 1, queue: ['follow-up'] })
        global.fetch = jest.fn(async () => ({ ok: false, status: 404, text: async () => 'missing' }))
        await pauseIdleVmSessions()
        expect(f.transaction.set).toHaveBeenCalledWith(f.ref, expect.objectContaining({ sandboxId: null }), {
            merge: true,
        })
        expect(f.transaction.delete).not.toHaveBeenCalled()
    })

    test('does not overwrite a run that acquired the session during the pause request', async () => {
        const session = {
            sandboxId: 'sandbox-1',
            lastUsedAt: 1,
            activeLeaseOwner: 'new-run',
            activeLeaseExpiresAt: 4000,
        }
        const f = sessionDb(session)
        expect(await __private__.markVmSessionPausedIfIdle(f.ref, 'sandbox-1', 2000, 3000)).toBe(false)
        expect(f.transaction.set).not.toHaveBeenCalled()
    })

    test.each([
        { queue: ['queued'] },
        { queueLength: 1 },
        { blockedByCorrelationId: 'interaction' },
        { activeLeaseOwner: 'run', activeLeaseExpiresAt: 4000 },
        { lastUsedAt: 2500 },
    ])('preserves occupied or recently reused sessions: %j', async overrides => {
        const f = sessionDb({ sandboxId: 'sandbox-1', lastUsedAt: 1, ...overrides })
        expect(await __private__.deleteIdleVmSessionIfUnoccupied(f.ref, 2000, 3000)).toBeNull()
        expect(f.transaction.delete).not.toHaveBeenCalled()
        expect(f.transaction.set).not.toHaveBeenCalled()
    })

    test('atomically detaches an expired idle session and retains its sandbox deletion target', async () => {
        const f = sessionDb({ sandboxId: 'sandbox-1', lastUsedAt: 1 })
        await __private__.deleteIdleVmSessionIfUnoccupied(f.ref, 2000, 3000)
        expect(f.transaction.delete).toHaveBeenCalledWith(f.ref)
        expect(f.transaction.set).toHaveBeenCalledWith(
            { path: 'vmSandboxDeletions/sandbox-1' },
            expect.objectContaining({ sandboxId: 'sandbox-1' }),
            { merge: true }
        )
    })

    test('preserves the current runner lease while replacing an incompatible sandbox', async () => {
        const f = sessionDb({ sandboxId: 'sandbox-1', activeLeaseOwner: 'run', activeLeaseExpiresAt: 4000 })
        await __private__.clearDeadVmSessionSandbox(f.ref, {
            sandboxId: 'sandbox-1',
            leaseOwner: 'run',
            releaseLease: false,
            now: 3000,
        })
        const payload = f.transaction.set.mock.calls.find(([ref]) => ref === f.ref)[1]
        expect(payload.sandboxId).toBeNull()
        expect(payload).not.toHaveProperty('activeLeaseOwner')
        expect(payload).not.toHaveProperty('activeCorrelationId')
    })

    test('never detaches a session if recording its deletion target fails', async () => {
        const f = sessionDb({ sandboxId: 'sandbox-1', lastUsedAt: 1 })
        f.transaction.set.mockImplementation(() => {
            throw new Error('outbox write failed')
        })
        await expect(__private__.deleteIdleVmSessionIfUnoccupied(f.ref, 2000, 3000)).rejects.toThrow(
            'outbox write failed'
        )
        expect(f.transaction.delete).not.toHaveBeenCalled()
    })

    test('fails closed before deleting session records when the E2B key is missing', async () => {
        getEnvFunctions.mockReturnValue({})
        await expect(cleanupIdleVmSessions()).rejects.toThrow('E2B_API_KEY is required')
        expect(mockFirestore).not.toHaveBeenCalled()
    })
})

// Production 2026-11-11: the 55-minute slice pause snapshotted a busy sandbox while E2B's guest
// agent was not answering. E2B then refused the plain resume with 409
// sandbox_snapshot_guest_agent_unresponsive, the runner treated that as fatal, killed the sandbox
// and lost an hour of agent work. E2B allows such a snapshot to be resumed without memory.
describe('VM slice rotation with an unresponsive sandbox guest', () => {
    const guestUnresponsiveBody = JSON.stringify({
        code: 409,
        error_code: 'sandbox_snapshot_guest_agent_unresponsive',
        message: "Sandbox 'sandbox-1' cannot be resumed with its memory",
    })

    const withFetch = async (impl, run) => {
        const originalFetch = global.fetch
        global.fetch = jest.fn(impl)
        try {
            await run(global.fetch)
        } finally {
            global.fetch = originalFetch
        }
    }

    test('resumes an unresponsive-guest snapshot from disk instead of failing', async () => {
        const responses = [
            { ok: false, status: 409, text: async () => guestUnresponsiveBody },
            { ok: true, status: 201, text: async () => '{}' },
        ]
        await withFetch(
            async () => responses.shift(),
            async fetchMock => {
                await expect(__private__.resumeE2bSandbox('sandbox-1', 'test-key', 3600)).resolves.toBe('rebooted')
                expect(fetchMock).toHaveBeenCalledTimes(2)
                expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ timeout: 3600, autoPause: false })
                expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
                    timeout: 3600,
                    autoPause: false,
                    memory: false,
                })
            }
        )
    })

    test('surfaces a failed reboot with its status and E2B error code', async () => {
        const responses = [
            { ok: false, status: 409, text: async () => guestUnresponsiveBody },
            { ok: false, status: 400, text: async () => '{"code":400,"message":"memory:false is not enabled"}' },
        ]
        await withFetch(
            async () => responses.shift(),
            async () => {
                const error = await __private__.resumeE2bSandbox('sandbox-1', 'test-key', 3600).catch(e => e)
                expect(error.message).toMatch(/^E2B resume 400/)
                expect(error.status).toBe(400)
                expect(error.e2bErrorCode).toBe('sandbox_snapshot_guest_agent_unresponsive')
            }
        )
    })

    test('asks E2B for a healthy-guest pause only when requested', async () => {
        await withFetch(
            async () => ({ ok: true, status: 204, text: async () => '' }),
            async fetchMock => {
                await __private__.pauseE2bSandbox('sandbox-1', 'test-key')
                expect(fetchMock.mock.calls[0][1].body).toBeUndefined()
                await __private__.pauseE2bSandbox('sandbox-1', 'test-key', { requireHealthyGuest: true })
                expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ requireHealthyGuest: true })
            }
        )
    })

    const buildRotationDoubles = ({ resumeOutcome = true, secondResult = { exitCode: 0 } } = {}) => {
        const firstHandle = {
            pid: 42,
            wait: jest.fn(() => new Promise(() => {})),
            disconnect: jest.fn(async () => {}),
            kill: jest.fn(async () => {}),
        }
        const secondHandle = {
            pid: 42,
            wait: jest.fn(async () => secondResult),
            disconnect: jest.fn(async () => {}),
            kill: jest.fn(async () => {}),
        }
        const resumedSandbox = {
            sandboxId: 'sandbox-1',
            setTimeout: jest.fn(async () => {}),
            commands: { connect: jest.fn(async () => secondHandle) },
        }
        const runningSandbox = {
            sandboxId: 'sandbox-1',
            commands: { run: jest.fn(async () => ({ exitCode: 0 })) },
        }
        return {
            firstHandle,
            secondHandle,
            resumedSandbox,
            runningSandbox,
            Sandbox: { connect: jest.fn(async () => resumedSandbox) },
            resumeSandbox: jest.fn(async () => resumeOutcome),
            sleep: jest.fn(async () => {}),
        }
    }

    const supervise = (doubles, extra = {}) =>
        __private__.superviseVmCommand({
            Sandbox: doubles.Sandbox,
            sandbox: doubles.runningSandbox,
            commandHandle: doubles.firstHandle,
            e2bApiKey: 'test-key',
            sandboxLeaseDeadlineMs: Date.now() + 60000,
            resumeSandbox: doubles.resumeSandbox,
            resolveSliceRuntime: () => 1,
            sleep: doubles.sleep,
            ...extra,
        })

    test('flushes the disk and retries the pause while E2B reports the guest busy', async () => {
        const doubles = buildRotationDoubles()
        const busy = Object.assign(new Error('E2B pause 503: guest agent not responding'), { status: 503 })
        const pauseSandbox = jest
            .fn()
            .mockRejectedValueOnce(busy)
            .mockRejectedValueOnce(busy)
            .mockResolvedValueOnce(undefined)

        const supervision = await supervise(doubles, { pauseSandbox })

        expect(doubles.runningSandbox.commands.run).toHaveBeenCalledWith('sync', expect.any(Object))
        expect(pauseSandbox).toHaveBeenCalledTimes(3)
        for (const call of pauseSandbox.mock.calls) {
            expect(call).toEqual(['sandbox-1', 'test-key', { requireHealthyGuest: true }])
        }
        expect(doubles.sleep).toHaveBeenCalledTimes(2)
        expect(supervision.sliceCount).toBe(2)
    })

    test('falls back to a plain pause when the guest never answers', async () => {
        const doubles = buildRotationDoubles()
        const busy = Object.assign(new Error('E2B pause 503: guest agent not responding'), { status: 503 })
        const pauseSandbox = jest.fn(async (_id, _key, options) => {
            if (options?.requireHealthyGuest) throw busy
        })
        jest.spyOn(console, 'warn').mockImplementation(() => {})

        await supervise(doubles, { pauseSandbox })

        const plainPauses = pauseSandbox.mock.calls.filter(call => call.length === 2)
        expect(plainPauses).toEqual([['sandbox-1', 'test-key']])
        expect(pauseSandbox.mock.calls.length).toBeGreaterThan(2)
        console.warn.mockRestore()
    })

    test('does not retry a pause that failed for a reason other than a busy guest', async () => {
        const doubles = buildRotationDoubles()
        const gone = Object.assign(new Error('E2B pause 404: missing'), { status: 404 })
        const pauseSandbox = jest.fn(async () => {
            throw gone
        })

        await expect(supervise(doubles, { pauseSandbox })).rejects.toBe(gone)
        expect(pauseSandbox).toHaveBeenCalledTimes(1)
        expect(doubles.resumeSandbox).not.toHaveBeenCalled()
    })

    test('reports a cold-booted sandbox as a reboot that keeps the session', async () => {
        const doubles = buildRotationDoubles({ resumeOutcome: 'rebooted' })
        const pauseSandbox = jest.fn(async () => {})
        const getCompletedResult = jest.fn(async () => null)

        const error = await supervise(doubles, { pauseSandbox, getCompletedResult }).catch(e => e)

        expect(error.vmSandboxRebooted).toBe(true)
        expect(error.vmActiveSandbox).toBe(doubles.resumedSandbox)
        expect(getCompletedResult).toHaveBeenCalledWith(doubles.resumedSandbox)
        // The process did not survive the reboot, so the runner must not try to attach to it.
        expect(doubles.resumedSandbox.commands.connect).not.toHaveBeenCalled()
        // The disk holds the agent's work: this must not be classified as a dead session.
        expect(__private__.isUnhealthyVmSessionError(error)).toBe(false)
        const agentError = __private__.buildAgentExitError('Claude', null, {}, '', error)
        expect(__private__.isUnhealthyVmSessionError(agentError)).toBe(false)
    })

    test('returns a result the agent finished before the reboot', async () => {
        const doubles = buildRotationDoubles({ resumeOutcome: 'rebooted' })
        const durableResult = { exitCode: 0 }

        const supervision = await supervise(doubles, {
            pauseSandbox: jest.fn(async () => {}),
            // Not finished when the slice ended; finished by the time the snapshot was taken.
            getCompletedResult: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(durableResult),
        })

        expect(supervision.result).toBe(durableResult)
        expect(supervision.sandbox).toBe(doubles.resumedSandbox)
    })

    test('reports a run-start resume that had to reboot from disk', async () => {
        const connectedSandbox = {
            sandboxId: 'sandbox-1',
            setTimeout: jest.fn(async () => {}),
            getInfo: jest.fn(async () => ({ endAt: new Date(Date.now() + 60 * 60 * 1000) })),
        }
        const lease = await __private__.resumeVmSessionWithFreshLease({
            Sandbox: { connect: jest.fn(async () => connectedSandbox) },
            sandboxId: 'sandbox-1',
            e2bApiKey: 'test-key',
            wasPaused: true,
            resumeSandbox: jest.fn(async () => 'rebooted'),
            probeSandbox: jest.fn(async () => {}),
        })

        expect(lease.sessionRestarted).toBe(true)
        expect(lease.rebootedFromDisk).toBe(true)
        expect(lease.sandbox).toBe(connectedSandbox)
    })

    test('keeps Node process warnings out of agent failure messages', () => {
        const stderr = [
            "(node:3722) [CLAUDE_SDK_CAN_USE_TOOL_SHADOWED] Warning: canUseTool will not be invoked: permissionMode 'bypassPermissions' auto-approves every tool call.",
            '(Use `node --trace-warnings ...` to show where the warning was created)',
            'fatal: the real problem',
        ].join('\n')

        const error = __private__.buildAgentExitError('Claude', { exitCode: 1 }, {}, stderr)

        expect(error.message).toBe('Claude exited with exit status 1. fatal: the real problem')
    })
})
