const { getToolSchemas, toolSchemas } = require('./toolSchemas')

describe('Calendar assistant tool schemas', () => {
    test('exposes all calendar tool schemas when allowed', () => {
        const schemas = getToolSchemas([
            'find_calendar_availability',
            'search_calendar_events',
            'create_calendar_event',
            'update_calendar_event',
            'delete_calendar_event',
        ])

        expect(schemas.map(schema => schema.function.name)).toEqual([
            'find_calendar_availability',
            'search_calendar_events',
            'create_calendar_event',
            'update_calendar_event',
            'delete_calendar_event',
        ])
    })

    test('exposes the optional daily free-time guardrail on availability searches (AT-2278)', () => {
        const property = toolSchemas.find_calendar_availability.function.parameters.properties.minFreeHoursPerDay

        expect(property.type).toBe('number')
        // The saved setting is the default; the argument only exists for an explicit
        // per-request override, and the model must be told that.
        expect(property.description).toMatch(/saved setting/i)
        expect(toolSchemas.find_calendar_availability.function.parameters.required).not.toContain('minFreeHoursPerDay')
    })

    test('allows an explicit current-request override of the saved no-same-day setting', () => {
        const property = toolSchemas.find_calendar_availability.function.parameters.properties.allowSameDayBooking

        expect(property.type).toBe('boolean')
        expect(property.description).toMatch(/current user message explicitly asks/i)
        expect(toolSchemas.find_calendar_availability.function.parameters.required).not.toContain('allowSameDayBooking')
    })

    test('defines required fields for calendar event writes', () => {
        expect(toolSchemas.find_calendar_availability.function.parameters.required).toEqual(['timeMin', 'timeMax'])
        expect(toolSchemas.create_calendar_event.function.parameters.required).toEqual(['summary', 'start', 'end'])
        expect(toolSchemas.update_calendar_event.function.parameters.required).toEqual(['eventId'])
        expect(toolSchemas.delete_calendar_event.function.parameters.required).toEqual(['eventId'])
    })

    test('exposes recurrence and occurrence-or-series scope without changing single-event required fields', () => {
        const create = toolSchemas.create_calendar_event.function.parameters.properties
        const update = toolSchemas.update_calendar_event.function.parameters.properties
        const remove = toolSchemas.delete_calendar_event.function.parameters.properties
        expect(create.recurrence.properties.frequency.enum).toEqual(['daily', 'weekly', 'monthly', 'yearly'])
        expect(update.recurrence).toBe(create.recurrence)
        expect(update.scope.enum).toEqual(['occurrence', 'series'])
        expect(remove.scope.enum).toEqual(['occurrence', 'series'])
    })

    test('tells calendar writes to omit primary and use the saved default account', () => {
        const calendarWriteToolNames = ['create_calendar_event', 'update_calendar_event', 'delete_calendar_event']
        calendarWriteToolNames.forEach(toolName => {
            const description = toolSchemas[toolName].function.parameters.properties.calendarId.description
            expect(description).toMatch(/omit this field/i)
            expect(description).toMatch(/saved default/i)
            expect(description).toMatch(/do not pass "primary"/i)
        })
    })
})

describe('Gmail assistant tool schemas', () => {
    test('exposes Gmail search, attachment, draft, and update tools when allowed', () => {
        const schemas = getToolSchemas([
            'search_gmail',
            'get_gmail_attachment',
            'create_gmail_reply_draft',
            'create_gmail_draft',
            'update_gmail_draft',
            'update_gmail_email',
        ])

        expect(schemas.map(schema => schema.function.name)).toEqual([
            'search_gmail',
            'get_gmail_attachment',
            'create_gmail_reply_draft',
            'create_gmail_draft',
            'update_gmail_draft',
            'update_gmail_email',
        ])
    })

    test('defines required fields for new Gmail drafts', () => {
        expect(toolSchemas.create_gmail_draft.function.parameters.required).toEqual(['to', 'subject', 'body'])
        expect(toolSchemas.create_gmail_reply_draft.function.parameters.required).toEqual([])
        expect(toolSchemas.update_gmail_draft.function.parameters.required).toEqual(['draftId'])
        expect(toolSchemas.update_gmail_email.function.parameters.required).toEqual(['messageId'])
        expect(toolSchemas.create_gmail_draft.function.parameters.properties.attachments.items.oneOf).toEqual([
            { required: ['fileName', 'base64'] },
            { required: ['artifactId'] },
        ])
        expect(toolSchemas.update_gmail_draft.function.parameters.properties.removeAttachmentFileNames).toBeDefined()
        expect(toolSchemas.update_gmail_draft.function.parameters.properties.replaceAttachments.type).toBe('boolean')
    })

    test('defines required fields for Gmail attachment fetch', () => {
        expect(toolSchemas.get_gmail_attachment.function.parameters.required).toEqual(['messageId', 'fileName'])
        expect(toolSchemas.get_chat_attachment.function.parameters.required).toEqual([])
    })
})

describe('Chat assistant tool schemas', () => {
    test('existing chat attachment grants expose both document tools exactly once', () => {
        const names = getToolSchemas(['get_chat_attachment', 'read_chat_document']).map(schema => schema.function.name)
        expect(names.sort()).toEqual([
            'get_chat_attachment',
            'list_recent_chat_media',
            'read_chat_document',
            'search_chat_document',
        ])
        expect(toolSchemas.search_chat_document.function.parameters.required).toEqual(['query'])
        expect(getToolSchemas(['list_recent_chat_media']).map(s => s.function.name)).toEqual(['list_recent_chat_media'])
    })

    test('exposes add_chat_comment only when allowed', () => {
        expect(getToolSchemas(['add_chat_comment']).map(schema => schema.function.name)).toEqual(['add_chat_comment'])
        expect(getToolSchemas(['create_task']).map(schema => schema.function.name)).toEqual(['create_task'])
    })

    test('defines topic comment fields', () => {
        const properties = toolSchemas.add_chat_comment.function.parameters.properties

        expect(toolSchemas.add_chat_comment.function.parameters.required).toEqual(['comment'])
        expect(properties.chatTitle.type).toBe('string')
        expect(properties.chatId.type).toBe('string')
        expect(properties.chatType.enum).toEqual(['topics'])
        expect(properties.createIfMissing.type).toBe('boolean')
        expect(toolSchemas.add_chat_comment.function.description).toContain('creates a topic chat')
    })

    // AT-3209: an optional card under the comment, checked by show_ui's code. Kept short for
    // assistants; MCP clients get the full component schema (CHAT_CARD_INPUT_SCHEMA).
    test('takes an optional card in the show_ui format', () => {
        const { ui } = toolSchemas.add_chat_comment.function.parameters.properties
        expect(ui.type).toBe('object')
        expect(ui.required).toEqual(['fallbackText', 'components'])
        expect(ui.properties.components.type).toBe('array')
        expect(ui.description).toMatch(/show_ui format/)
        expect(JSON.stringify(ui).length).toBeLessThan(700)
    })
})

describe('User memory assistant tool schemas', () => {
    test('exposes update_user_memory only when allowed', () => {
        expect(getToolSchemas(['update_user_memory']).map(schema => schema.function.name)).toEqual([
            'update_user_memory',
        ])
        expect(getToolSchemas(['create_task']).map(schema => schema.function.name)).toEqual(['create_task'])
    })

    test('exposes update_heartbeat_settings only when allowed', () => {
        expect(getToolSchemas(['update_heartbeat_settings']).map(schema => schema.function.name)).toEqual([
            'update_heartbeat_settings',
        ])
        expect(getToolSchemas(['create_task']).map(schema => schema.function.name)).toEqual(['create_task'])
    })

    test('exposes update_project_description only when allowed', () => {
        expect(getToolSchemas(['update_project_description']).map(schema => schema.function.name)).toEqual([
            'update_project_description',
        ])
        expect(getToolSchemas(['create_task']).map(schema => schema.function.name)).toEqual(['create_task'])
    })

    test('exposes update_user_description only when allowed', () => {
        expect(getToolSchemas(['update_user_description']).map(schema => schema.function.name)).toEqual([
            'update_user_description',
        ])
        expect(getToolSchemas(['create_task']).map(schema => schema.function.name)).toEqual(['create_task'])
    })

    test('exposes update_assistant_settings only when allowed', () => {
        expect(getToolSchemas(['update_assistant_settings']).map(schema => schema.function.name)).toEqual([
            'update_assistant_settings',
        ])
        expect(getToolSchemas(['create_task']).map(schema => schema.function.name)).toEqual(['create_task'])
    })

    test('documents all supported realtime call voices for assistant settings', () => {
        expect(toolSchemas.update_assistant_settings.function.parameters.properties.realtimeVoice.enum).toEqual([
            'alloy',
            'ash',
            'ballad',
            'coral',
            'echo',
            'sage',
            'shimmer',
            'verse',
            'marin',
            'cedar',
        ])
    })

    test('exposes compact_thread_context only when allowed', () => {
        expect(getToolSchemas(['compact_thread_context']).map(schema => schema.function.name)).toEqual([
            'compact_thread_context',
        ])
        expect(getToolSchemas(['create_task']).map(schema => schema.function.name)).toEqual(['create_task'])
    })

    test('defines required fields for update_user_memory', () => {
        expect(toolSchemas.update_user_memory.function.parameters.required).toEqual(['fact'])
        expect(toolSchemas.update_user_memory.function.parameters.properties.category.type).toBe('string')
        expect(toolSchemas.update_user_memory.function.parameters.properties.reason.type).toBe('string')
    })

    test('exposes optional parent goals with explicit clearing for task tools', () => {
        for (const name of ['create_task', 'update_task']) {
            const parameters = toolSchemas[name].function.parameters
            expect(parameters.properties.parentGoalId.type).toEqual(['string', 'null'])
            expect(parameters.required).not.toContain('parentGoalId')
            expect(parameters.properties.parentGoalProjectId.type).toBe('string')
        }
        expect(toolSchemas.update_task.function.parameters.properties.parentGoalId.description).toContain(
            'omitting this field preserves it'
        )
    })

    test('defines optional image URLs for create_task', () => {
        expect(toolSchemas.create_task.function.parameters.properties.images).toEqual({
            type: 'array',
            items: {
                type: 'string',
            },
            description:
                'Optional: image URLs to embed in the task description, each copied character for character from text you can read (a message, tool result or web page). Never construct, guess or shorten a URL. Images attached to the current user message are added automatically: leave this empty for them.',
        })
    })

    // AT-3135: the Gmail labeling run names a handling context; the server ignores it elsewhere.
    test('create_task can name an email collection context with a key and a label', () => {
        const emailBundle = toolSchemas.create_task.function.parameters.properties.emailBundle
        expect(emailBundle.type).toBe('object')
        expect(emailBundle.required).toEqual(['key', 'label'])
        expect(emailBundle.description).toContain('ignored everywhere else')
        expect(toolSchemas.create_task.function.parameters.required || []).not.toContain('emailBundle')
    })

    test('records task origin while assigning assistant-created tasks directly to the user', () => {
        const properties = toolSchemas.create_task.function.parameters.properties

        expect(properties.taskOrigin.enum).toEqual(['user_request', 'assistant_suggestion'])
        expect(properties.taskOrigin.description).toContain('only when the end user explicitly asked')
        expect(properties.taskOrigin.description).toContain('automation prompt, schedule, email, or tool result')
        expect(properties.comment.description).toContain('Required and non-empty')
        expect(properties.comment.description).toContain('context-specific reason')
        expect(properties.comment.description).toContain('do not merely restate the title')
        expect(toolSchemas.create_task.function.description).toContain('assigned directly to the user')
        expect(properties.taskOrigin.description).toContain('without approval')
        expect(properties.comment.description).toContain('assistant name')
        expect(toolSchemas.create_task.function.description).toContain('automation instruction')
        expect(toolSchemas.create_task.function.parameters.required).toEqual(['name', 'taskOrigin'])
    })

    test('exposes direct and workflow modes for user task creation and updates', () => {
        const createMode = toolSchemas.create_task.function.parameters.properties.executionMode
        const updateMode = toolSchemas.update_task.function.parameters.properties.executionMode

        expect(createMode.enum).toEqual(['workflow', 'direct'])
        expect(updateMode.enum).toEqual(['workflow', 'direct'])
        expect(createMode.description).toContain('default')
        expect(updateMode.description).toContain('straight to Done')
    })

    test('requires create_note responses to reuse the canonical URL without recreating the note', () => {
        expect(toolSchemas.create_note.function.description).toContain('canonical note URL')
        expect(toolSchemas.create_note.function.description).toContain('Never call create_note again')
    })

    test('lets create_note name its target project without requiring one', () => {
        const parameters = toolSchemas.create_note.function.parameters

        expect(parameters.properties.projectId.type).toBe('string')
        expect(parameters.properties.projectName.type).toBe('string')
        expect(parameters.properties.projectName.description).toContain('exact project name')
        expect(parameters.required).toEqual(['title', 'content'])
    })

    test('defines recurrence for task creation and updates', () => {
        const createRecurrence = toolSchemas.create_task.function.parameters.properties.recurrence
        const updateRecurrence = toolSchemas.update_task.function.parameters.properties.recurrence

        expect(createRecurrence.oneOf).toEqual(updateRecurrence.oneOf)
        expect(createRecurrence.oneOf[0].enum).toEqual([
            'never',
            'daily',
            'everyWorkday',
            'weekly',
            'every2Weeks',
            'every3Weeks',
            'monthly',
            'every3Months',
            'every6Months',
            'annually',
        ])
        expect(createRecurrence.oneOf[1].pattern).toBe('^custom:[1-9]\\d*$')
    })

    test('defines task priority and general comments for update_task', () => {
        const properties = toolSchemas.update_task.function.parameters.properties
        expect(properties.priority.enum).toEqual(['must_do', 'should_do', 'could_do', 'do_later', 'none'])
        expect(properties.comment).toEqual(
            expect.objectContaining({
                type: 'string',
                maxLength: 5000,
            })
        )
        expect(toolSchemas.update_task.function.description).toContain('visible comment')
        expect(toolSchemas.update_task.function.description).toContain('requires a non-empty comment')
    })

    test('documents heartbeat settings update fields', () => {
        expect(toolSchemas.update_heartbeat_settings.function.parameters.required).toEqual([])
        expect(toolSchemas.update_heartbeat_settings.function.parameters.properties.model.enum).toEqual([
            'MODEL_GPT6_ASTRA',
            'MODEL_GEMINI4_NEON',
            'MODEL_GPT6_SOL',
            'MODEL_GPT5_6_TERRA',
            'MODEL_GPT6_LUNA',
            'MODEL_DEEPSEEK_V4_FLASH',
        ])
        expect(toolSchemas.update_heartbeat_settings.function.parameters.properties.reasoningEffort.enum).toEqual([
            'model_default',
            'none',
            'low',
            'medium',
            'high',
            'xhigh',
            'max',
        ])
        expect(toolSchemas.update_heartbeat_settings.function.parameters.properties.intervalMinutes.type).toBe('number')
        expect(toolSchemas.update_heartbeat_settings.function.parameters.properties.chancePercent.type).toBe('number')
        expect(
            toolSchemas.update_heartbeat_settings.function.parameters.properties.chancePercent.description
        ).toContain('Each new visible heartbeat resets to chanceNoReplyPercent')
        expect(
            toolSchemas.update_heartbeat_settings.function.parameters.properties.chanceNoReplyPercent.description
        ).toContain('in-app Heartbeat chat or WhatsApp daily chat')
        expect(
            toolSchemas.update_heartbeat_settings.function.parameters.properties.chanceNoReplyPercent.description
        ).toContain('Messages before the latest heartbeat do not count')
        expect(toolSchemas.update_heartbeat_settings.function.description).toContain(
            'HEARTBEAT_OK does not reset reply state because it posts no message'
        )
        expect(toolSchemas.update_heartbeat_settings.function.parameters.properties.awakeStartTime.type).toBe('string')
        expect(toolSchemas.update_heartbeat_settings.function.parameters.properties.awakeEndTime.type).toBe('string')
        expect(toolSchemas.update_heartbeat_settings.function.parameters.properties.sendWhatsApp.type).toBe('boolean')
        expect(toolSchemas.update_heartbeat_settings.function.parameters.properties.prompt.type).toBe('string')
    })

    test('documents compact note list limits and single-note full-content retrieval', () => {
        const getNotes = toolSchemas.get_notes.function

        expect(getNotes.description).toContain('short contentPreview, which is an excerpt, not the note content')
        expect(getNotes.description).toContain(
            'To read a note completely, call get_notes again with its noteId and projectId after listing'
        )
        expect(getNotes.description).toContain('truncated: true and a nextCursor')
        expect(getNotes.description).toContain('keep going until truncated is false')
        expect(getNotes.parameters.properties.limit.description).toContain('Default is 20, maximum is 50')
        // A single read needs no full-text switch: noteId + projectId always return content.
        expect(Object.keys(getNotes.parameters.properties).sort()).toEqual(
            ['allProjects', 'cursor', 'date', 'limit', 'noteId', 'offset', 'projectId', 'projectName', 'query'].sort()
        )
        expect(getNotes.parameters.properties.cursor.type).toBe('string')
        expect(getNotes.parameters.properties.cursor.description).toContain('nextCursor')
        expect(getNotes.parameters.required).toEqual([])
    })

    test('documents project description update fields', () => {
        expect(toolSchemas.update_project_description.function.parameters.required).toEqual(['description'])
        expect(toolSchemas.update_project_description.function.description).toContain('shared context')
        // A stable profile that routing reads, not a status report.
        expect(toolSchemas.update_project_description.function.description).toContain("the project's stable profile")
        expect(toolSchemas.update_project_description.function.description).toContain(
            'Leave current status, recent activity, dated progress and weekly summaries out of it unless the user explicitly asks for them'
        )
        expect(toolSchemas.update_project_description.function.parameters.properties.description.type).toBe('string')
        expect(toolSchemas.update_project_description.function.parameters.properties.projectId.type).toBe('string')
        expect(toolSchemas.update_project_description.function.parameters.properties.projectName.type).toBe('string')
    })

    test('documents user description update fields', () => {
        expect(toolSchemas.update_user_description.function.parameters.required).toEqual(['description'])
        expect(toolSchemas.update_user_description.function.description).toContain('global settings description')
        expect(toolSchemas.update_user_description.function.description).toContain('added on top')
        expect(toolSchemas.update_user_description.function.description).not.toContain('syncs it across')
        expect(toolSchemas.update_user_description.function.parameters.properties.description.type).toBe('string')
        expect(toolSchemas.update_user_description.function.parameters.properties.projectId.type).toBe('string')
        expect(toolSchemas.update_user_description.function.parameters.properties.projectName.type).toBe('string')
    })

    test('documents assistant settings update fields', () => {
        expect(toolSchemas.update_assistant_settings.function.parameters.required).toEqual([])
        expect(toolSchemas.update_assistant_settings.function.description).toContain('instructions')
        expect(toolSchemas.update_assistant_settings.function.description).toContain('instructionsHistory')
        expect(toolSchemas.update_assistant_settings.function.description).toContain('latest 10')
        expect(toolSchemas.update_assistant_settings.function.description).toContain('allowedTools')
        const properties = toolSchemas.update_assistant_settings.function.parameters.properties
        expect(properties.instructions.type).toBe('string')
        expect(properties.displayName.type).toBe('string')
        expect(properties.description.type).toBe('string')
        expect(properties.delegationToolDescriptionManual.type).toBe('string')
        expect(properties.assistantId.type).toBe('string')
        expect(properties.assistantName.type).toBe('string')
        expect(properties.projectId.type).toBe('string')
        expect(properties.model.enum).toContain('MODEL_GPT6_SOL')
        expect(properties.model.enum).toContain('MODEL_GPT5_5')
        expect(properties.temperature.enum).toContain('TEMPERATURE_NORMAL')
        expect(Object.keys(properties)).not.toContain('allowedTools')
        expect(Object.keys(properties)).not.toContain('isDefault')
    })

    test('documents heartbeat prompt versioning', () => {
        expect(toolSchemas.update_heartbeat_settings.function.description).toContain('heartbeatPromptHistory')
        expect(toolSchemas.update_heartbeat_settings.function.description).toContain('latest 10')
        expect(toolSchemas.update_heartbeat_settings.function.parameters.properties.prompt.description).toContain(
            'heartbeatPromptHistory'
        )
    })

    test('documents compact thread context fields', () => {
        expect(toolSchemas.compact_thread_context.function.parameters.required).toEqual([
            'summary',
            'progressCompleted',
            'progressTotal',
            'currentProjectId',
            'currentProjectName',
            'nextProjectId',
            'nextProjectName',
            'projectIds',
        ])
        expect(toolSchemas.compact_thread_context.function.strict).toBe(true)
        expect(toolSchemas.compact_thread_context.function.parameters.additionalProperties).toBe(false)
        expect(toolSchemas.compact_thread_context.function.description).toContain('long-running')
        expect(toolSchemas.compact_thread_context.function.parameters.properties.summary.type).toBe('string')
        expect(toolSchemas.compact_thread_context.function.parameters.properties.summary.description).toContain(
            'User intent and current objective'
        )
        expect(toolSchemas.compact_thread_context.function.parameters.properties.progressCompleted.type).toBe('integer')
        expect(toolSchemas.compact_thread_context.function.parameters.properties.progressTotal.type).toBe('integer')
        expect(toolSchemas.compact_thread_context.function.parameters.properties.currentProjectId.type).toEqual([
            'string',
            'null',
        ])
        expect(toolSchemas.compact_thread_context.function.parameters.properties.currentProjectName.type).toEqual([
            'string',
            'null',
        ])
        expect(toolSchemas.compact_thread_context.function.parameters.properties.nextProjectId.type).toEqual([
            'string',
            'null',
        ])
        expect(toolSchemas.compact_thread_context.function.parameters.properties.nextProjectName.type).toEqual([
            'string',
            'null',
        ])
    })
})

describe('OKR assistant tool schemas', () => {
    test('exposes project OKR read tool when allowed', () => {
        expect(getToolSchemas(['get_project_okrs']).map(schema => schema.function.name)).toEqual(['get_project_okrs'])
    })

    test('defines optional filters for project OKRs', () => {
        const properties = toolSchemas.get_project_okrs.function.parameters.properties
        expect(properties.status.enum).toEqual(['active', 'closed', 'all'])
        expect(properties.projectId.type).toBe('string')
        expect(properties.projectName.type).toBe('string')
        expect(properties.ownerId.type).toBe('string')
        expect(properties.periodStart.type).toBe('number')
        expect(properties.periodEnd.type).toBe('number')
    })
})

describe('Local recommendations assistant tool schema', () => {
    test('exposes get_local_recommendations only when allowed', () => {
        expect(getToolSchemas(['get_local_recommendations']).map(schema => schema.function.name)).toEqual([
            'get_local_recommendations',
        ])
        expect(getToolSchemas(['create_task']).map(schema => schema.function.name)).toEqual(['create_task'])
    })

    test('requires only latitude and longitude', () => {
        expect(toolSchemas.get_local_recommendations.function.parameters.required).toEqual(['latitude', 'longitude'])
    })

    test('documents the optional search filters', () => {
        const properties = toolSchemas.get_local_recommendations.function.parameters.properties
        expect(properties.latitude.type).toBe('number')
        expect(properties.longitude.type).toBe('number')
        expect(properties.query.type).toBe('string')
        expect(properties.type.type).toBe('string')
        expect(properties.radius.type).toBe('number')
        expect(properties.open_now.type).toBe('boolean')
        expect(properties.limit.type).toBe('integer')
        expect(toolSchemas.get_local_recommendations.function.description).toContain('Google Places')
    })

    test('documents the optional review-enrichment fields', () => {
        const properties = toolSchemas.get_local_recommendations.function.parameters.properties
        expect(properties.include_reviews.type).toBe('boolean')
        expect(properties.include_review_summary.type).toBe('boolean')
        expect(properties.max_reviews.type).toBe('integer')
        // Review enrichment must stay opt-in (not required) so the default call stays cheap.
        expect(toolSchemas.get_local_recommendations.function.parameters.required).not.toContain('include_reviews')
        expect(toolSchemas.get_local_recommendations.function.parameters.required).not.toContain(
            'include_review_summary'
        )
        expect(properties.include_reviews.description).toContain('Defaults to false')
        expect(properties.max_reviews.description).toContain('Maximum 5')
    })
})

describe('VM assistant tool schema', () => {
    test('directs coding work to the VM tool', () => {
        expect(toolSchemas.execute_task_in_vm.function.description).toContain(
            'Always use this when the user wants coding work done'
        )
        expect(toolSchemas.execute_task_in_vm.function.description).toContain('single-file HTML/CSS/JS page')
        expect(toolSchemas.execute_task_in_vm.function.description).toContain('pass target_task_id')
        expect(toolSchemas.execute_task_in_vm.function.parameters.properties.task_type.description).toContain(
            'Always use "prototype" for coding tasks'
        )
        const properties = toolSchemas.execute_task_in_vm.function.parameters.properties
        expect(properties.agent.description).toContain("user's own default VM agent")
        // AT-2224: the schema must not steer the model toward an agent by the kind of work, and must
        // say plainly that the argument is only for an agent the user actually named.
        expect(properties.agent.description).toContain('ONLY set this when the user explicitly named an agent')
        expect(properties.agent.description).toContain('Never infer it from the kind of work')
        expect(properties.agent.description).not.toMatch(/consider "codex"/i)
        expect(properties.agent.description).not.toMatch(/for heavy coding/i)
        expect(properties.agentModel.type).toBe('string')
        expect(properties.agentModel.description).toContain('moving "opus" alias')
        expect(properties.agentModel.description).toContain('runtime-resolved concrete Claude model')
        expect(properties.agentReasoningEffort.enum).toEqual(['low', 'medium', 'high', 'xhigh'])
        expect(properties.agentReasoningEffort.description).toContain("user's default VM effort")
        expect(properties.agent.description).toContain('falling back to "codex"')
        expect(properties.agentReasoningEffort.description).toContain('falling back to "medium"')
        expect(properties.agentReasoningEffort.description).toContain('ONLY set this when the user explicitly asked')
        expect(properties.agentModel.description).toContain('ONLY set this when the user explicitly named a model')
        expect(properties.approvalPolicy.description).toContain('ONLY set this when the user explicitly asked')
        expect(properties.executionMode.enum).toEqual(['automatic', 'plan_first', 'interactive'])
        expect(properties.executionMode.description).toContain('existing non-interactive runner')
        expect(properties.executionMode.description).toContain('never silently downgrade')
        expect(properties.target_task_id.type).toBe('string')
        expect(properties.target_project_id.type).toBe('string')
        expect(properties.target_project_id.description).toContain("task's project")
        expect(properties.target_task_id.description).toContain('existing task')
        expect(properties.target_task_id.description).toContain('instead of creating a duplicate host task')
        expect(properties.target_task_id.description).toContain('Never pass both')
        expect(properties.continue_in_object_id.description).toContain('do not use "latest" there')
        expect(properties.continue_in_object_id.description).toContain('contextless/project-level conversation')
    })
})

describe('Project happiness assistant tool schema', () => {
    test('exposes project happiness read tool when allowed', () => {
        expect(getToolSchemas(['get_project_happiness']).map(schema => schema.function.name)).toEqual([
            'get_project_happiness',
        ])
    })

    test('documents project happiness read filters', () => {
        const properties = toolSchemas.get_project_happiness.function.parameters.properties

        expect(toolSchemas.get_project_happiness.function.description).toContain('ratings and comments')
        expect(properties.allProjects.type).toBe('boolean')
        expect(properties.projectId.type).toBe('string')
        expect(properties.projectName.type).toBe('string')
        expect(properties.date.type).toBe('string')
        expect(properties.limit.type).toBe('number')
        expect(toolSchemas.get_project_happiness.function.parameters.required).toEqual([])
    })
})

describe('Inbox days assistant tool schema', () => {
    test('exposes the inbox days read tool when allowed', () => {
        expect(getToolSchemas(['get_inbox_days']).map(schema => schema.function.name)).toEqual(['get_inbox_days'])
    })

    test('documents the range and the detail levels', () => {
        const { description, parameters } = toolSchemas.get_inbox_days.function
        expect(description).toContain('Today list at the start of the day')
        expect(parameters.properties.startDate.type).toBe('string')
        expect(parameters.properties.endDate.type).toBe('string')
        expect(parameters.properties.detail.enum).toEqual(['summary', 'tasks', 'all'])
        expect(parameters.required).toEqual([])
    })
})

describe('Day plan assistant tool schemas (AT-3354)', () => {
    test('exposes each tool only when it is allowed', () => {
        expect(getToolSchemas(['get_day_plan']).map(schema => schema.function.name)).toEqual(['get_day_plan'])
        expect(getToolSchemas(['show_day_plan_card']).map(schema => schema.function.name)).toEqual([
            'show_day_plan_card',
        ])
    })

    test('no argument names a user or claims a confirmation', () => {
        for (const name of ['get_day_plan', 'show_day_plan_card']) {
            const { properties } = toolSchemas[name].function.parameters
            expect(Object.keys(properties).filter(key => /user|confirm|approv|apply/i.test(key))).toEqual([])
        }
        expect(toolSchemas.show_day_plan_card.function.parameters.required).toEqual(['step'])
        expect(toolSchemas.show_day_plan_card.function.description).toContain('This tool changes no task')
    })
})

describe('Get tasks assistant tool schema', () => {
    test('documents personal task scope as the default', () => {
        const properties = toolSchemas.get_tasks.function.parameters.properties

        expect(properties.scope).toEqual({
            type: 'string',
            enum: ['mine', 'visible'],
            description:
                'Task ownership scope. Defaults to "mine", returning only tasks whose owner/assignee is the requesting user. Use "visible" only for explicit project/team/shared-task requests; visible tasks can belong to other users, so use ownerUserId/isOwnedByRequestingUser when wording results.',
        })
        expect(toolSchemas.get_tasks.function.description).toContain('only tasks owned by the requesting user')
    })

    test('documents hour-based recency filters for done tasks', () => {
        expect(toolSchemas.get_tasks.function.parameters.properties.recentHours).toEqual({
            type: 'number',
            description:
                'Optional: for done tasks only, return tasks completed within the last N hours. Use this for questions like "what did I finish in the last 2 hours?". When this is provided, prefer it over a day-based date filter.',
        })

        expect(toolSchemas.get_tasks.function.description).toContain('recentHours')
        expect(toolSchemas.get_tasks.function.description).toContain('completedAt')
    })

    test('documents date-filter behavior for status all', () => {
        expect(toolSchemas.get_tasks.function.parameters.properties.status.description).toContain(
            'status "all" returns open tasks filtered by due date plus done tasks filtered by completion date'
        )
    })
})

describe('Get chats assistant tool schema', () => {
    test('exposes get_chats only when allowed', () => {
        expect(getToolSchemas(['get_chats']).map(schema => schema.function.name)).toEqual(['get_chats'])
        expect(getToolSchemas(['create_task']).map(schema => schema.function.name)).toEqual(['create_task'])
    })

    test('documents chat type, date, limit, and project filters', () => {
        expect(toolSchemas.get_chats.function.parameters.properties.types).toEqual({
            type: 'array',
            items: {
                type: 'string',
                enum: ['topics', 'tasks', 'notes', 'contacts', 'goals', 'skills', 'assistants', 'artifacts'],
            },
            description:
                'Optional: chat types to include when listing threads. Defaults to ["topics"]. Use this to include task chats, artifact chats or other object chat types.',
        })
        expect(toolSchemas.get_chats.function.parameters.properties.chatId.type).toBe('string')
        expect(toolSchemas.get_chats.function.parameters.properties.chatType.enum).toEqual([
            'topics',
            'tasks',
            'notes',
            'contacts',
            'goals',
            'skills',
            'assistants',
            'artifacts',
        ])

        expect(toolSchemas.get_chats.function.parameters.properties.date.type).toBe('string')
        expect(toolSchemas.get_chats.function.parameters.properties.limit.type).toBe('number')
        expect(toolSchemas.get_chats.function.parameters.properties.projectId.type).toBe('string')
        expect(toolSchemas.get_chats.function.parameters.properties.projectName.type).toBe('string')
        expect(toolSchemas.get_chats.function.description).toContain('topic chats only')
    })
})

describe('Get updates assistant tool schema', () => {
    test('exposes get_updates only when allowed', () => {
        expect(getToolSchemas(['get_updates']).map(schema => schema.function.name)).toEqual(['get_updates'])
        expect(getToolSchemas(['create_task']).map(schema => schema.function.name)).toEqual(['create_task'])
    })

    test('documents update timeframe, scope, object type, and limit filters', () => {
        const properties = toolSchemas.get_updates.function.parameters.properties

        expect(properties.date.type).toBe('string')
        expect(properties.recentHours.type).toBe('number')
        expect(properties.actor).toEqual({
            type: 'string',
            enum: ['all', 'current_user'],
            description:
                'Actor filter. Defaults to "all" for project recaps. Use "current_user" for personal accomplishment/activity questions so only updates created by the requesting user are returned.',
        })
        expect(properties.projectId.type).toBe('string')
        expect(properties.projectName.type).toBe('string')
        expect(properties.allProjects.type).toBe('boolean')
        expect(properties.includeArchived.type).toBe('boolean')
        expect(properties.includeCommunity.type).toBe('boolean')
        expect(properties.limit.type).toBe('number')
        expect(properties.objectTypes).toEqual({
            type: 'array',
            items: {
                type: 'string',
                enum: ['tasks', 'notes', 'goals', 'contacts', 'projects', 'users', 'skills', 'assistants', 'artifacts'],
            },
            description:
                'Optional: object types to include in the update feed. Unknown event types are still returned without object title enrichment.',
        })
        expect(toolSchemas.get_updates.function.description).toContain('activity feed')
        expect(toolSchemas.get_updates.function.description).toContain('creatorIsRequestingUser')
        expect(toolSchemas.get_updates.function.description).toContain('use get_chats')
        // An overview is one call (2026-12-30: about 50 calls, per project and with ever smaller limits).
        expect(toolSchemas.get_updates.function.description).toContain('do not repeat it per project')
        expect(toolSchemas.get_updates.function.description).toContain('lower bound')
    })
})

describe('Get contacts assistant tool schema', () => {
    test('exposes get_contacts only when allowed', () => {
        expect(getToolSchemas(['get_contacts']).map(schema => schema.function.name)).toEqual(['get_contacts'])
        expect(getToolSchemas(['create_task']).map(schema => schema.function.name)).toEqual(['create_task'])
    })

    test('documents project, date, and limit filters with cross-project default', () => {
        expect(toolSchemas.get_contacts.function.parameters.properties.projectId.type).toBe('string')
        expect(toolSchemas.get_contacts.function.parameters.properties.projectName.type).toBe('string')
        expect(toolSchemas.get_contacts.function.parameters.properties.date.type).toBe('string')
        expect(toolSchemas.get_contacts.function.parameters.properties.limit.type).toBe('number')
        expect(toolSchemas.get_contacts.function.description).toContain('across all accessible active projects')
        expect(toolSchemas.get_contacts.function.description).toContain('last edit time')
    })
})

describe('Get goals assistant tool schema', () => {
    test('exposes get_goals only when allowed', () => {
        expect(getToolSchemas(['get_goals']).map(schema => schema.function.name)).toEqual(['get_goals'])
        expect(getToolSchemas(['create_task']).map(schema => schema.function.name)).toEqual(['create_task'])
    })

    test('documents goal status, project scope, and milestone filters', () => {
        expect(toolSchemas.get_goals.function.parameters.properties.status).toEqual({
            type: 'string',
            enum: ['active', 'done', 'all'],
            description:
                'Filter goals by status. Defaults to "active". Use "all" to return one goal-centric result list that merges active and done metadata.',
        })

        expect(toolSchemas.get_goals.function.parameters.properties.allProjects.type).toBe('boolean')
        expect(toolSchemas.get_goals.function.parameters.properties.projectId.type).toBe('string')
        expect(toolSchemas.get_goals.function.parameters.properties.projectName.type).toBe('string')
        expect(toolSchemas.get_goals.function.parameters.properties.currentMilestoneOnly.type).toBe('boolean')
        expect(toolSchemas.get_goals.function.parameters.properties.limit.type).toBe('number')
        expect(toolSchemas.get_goals.function.description).toContain('active goals across all projects')
        expect(toolSchemas.get_goals.function.description).toContain('currentMilestoneOnly')
    })
})

describe('Update note assistant tool schema', () => {
    test('supports contact-targeted note updates', () => {
        expect(toolSchemas.update_note.function.parameters.properties.contactId.type).toBe('string')
        expect(toolSchemas.update_note.function.parameters.properties.contactName.type).toBe('string')
        expect(toolSchemas.update_note.function.parameters.properties.contactEmail.type).toBe('string')
        expect(toolSchemas.update_note.function.parameters.properties.createIfMissing.type).toBe('boolean')
    })

    test('supports safe patch mode note updates', () => {
        const properties = toolSchemas.update_note.function.parameters.properties

        expect(properties.mode.enum).toEqual(['prepend', 'patch'])
        expect(properties.edits.type).toBe('array')
        expect(properties.edits.items.properties.type.enum).toEqual([
            'replace_text',
            'replace_section',
            'insert_before',
            'insert_after',
        ])
        expect(properties.edits.items.properties.occurrence.type).toBe('number')
    })

    test('directs additive summaries to prepend mode and reserves patch mode for small edits', () => {
        const tool = toolSchemas.update_note.function
        const properties = tool.parameters.properties

        expect(tool.description).toContain('note summary')
        expect(tool.description).toContain('use the default prepend mode')
        expect(tool.description).toContain('Reserve mode "patch" for small, specific edits')
        expect(properties.content.description).toContain('note summaries')
        expect(properties.mode.description).toContain('Use "patch" only for small, exact edits')
        expect(properties.edits.description).toContain('not for adding a summary')
    })
})

describe('Update contact assistant tool schema', () => {
    test('supports contact-targeted updates with email writes', () => {
        // Since profile enrichment, an email is one of several optional fields; the executor
        // rejects a call that changes nothing at all.
        expect(toolSchemas.update_contact.function.parameters.required).toEqual([])
        expect(toolSchemas.update_contact.function.parameters.properties.contactId.type).toBe('string')
        expect(toolSchemas.update_contact.function.parameters.properties.contactName.type).toBe('string')
        expect(toolSchemas.update_contact.function.parameters.properties.contactEmail.type).toBe('string')
        expect(toolSchemas.update_contact.function.parameters.properties.email.type).toBe('string')
    })
})

describe('Contact research tool schemas (profile enrichment)', () => {
    test('exposes fetch_url and find_profile_photo when allowed', () => {
        expect(getToolSchemas(['fetch_url', 'find_profile_photo']).map(schema => schema.function.name)).toEqual([
            'fetch_url',
            'find_profile_photo',
        ])
    })

    test('fetch_url requires only the url and warns the model off LinkedIn', () => {
        const schema = toolSchemas.fetch_url.function
        expect(schema.parameters.required).toEqual(['url'])
        expect(schema.description).toMatch(/LinkedIn pages cannot be read/)
    })

    test('find_profile_photo takes any combination of email, GitHub and page URLs', () => {
        const { properties, required } = toolSchemas.find_profile_photo.function.parameters
        expect(Object.keys(properties)).toEqual(['email', 'githubUsername', 'pageUrls'])
        expect(properties.pageUrls.type).toBe('array')
        expect(required).toEqual([])
    })

    test('update_contact accepts the enrichment fields and no longer forces an email', () => {
        const { properties, required } = toolSchemas.update_contact.function.parameters
        for (const field of [
            'email',
            'displayName',
            'company',
            'role',
            'phone',
            'linkedInUrl',
            'description',
            'photoUrl',
            'contactStatusId',
            'contactStatusName',
        ]) {
            expect(properties[field]).toBeDefined()
        }
        expect(required).toEqual([])
        expect(properties.photoUrl.description).toMatch(/find_profile_photo/)
    })
})

describe('Booking-link assistant tool schemas (AT-3161)', () => {
    test('one Tools Access key offers all three booking-link tools', () => {
        expect(getToolSchemas(['public_booking']).map(schema => schema.function.name)).toEqual([
            'get_public_booking_page',
            'find_public_booking_times',
            'book_public_meeting',
        ])
        expect(getToolSchemas(['find_calendar_availability']).map(schema => schema.function.name)).toEqual([
            'find_calendar_availability',
        ])
    })
})

describe('Artifact assistant tool schemas', () => {
    test('one Tools Access key offers all four artifact tools', () => {
        expect(getToolSchemas(['artifacts']).map(schema => schema.function.name)).toEqual([
            'get_artifacts',
            'read_artifact',
            'create_artifact',
            'update_artifact',
        ])
        expect(getToolSchemas(['create_note']).map(schema => schema.function.name)).toEqual(['create_note'])
    })

    test('create and update take text files, and update can send only the change', () => {
        const create = toolSchemas.create_artifact.function.parameters
        expect(create.required).toEqual(['title', 'files'])
        expect(create.properties.files.items.required).toEqual(['path', 'content'])

        const update = toolSchemas.update_artifact.function.parameters
        expect(update.required).toEqual(['artifactId'])
        expect(update.properties.edits.items.required).toEqual(['path', 'find', 'replace'])
        expect(Object.keys(update.properties)).toEqual(
            expect.arrayContaining(['files', 'removePaths', 'title', 'description', 'changeSummary'])
        )
    })

    test('read_artifact exposes pagination/document options, get_artifacts exposes includeLinkedUploads, and search includes artifacts', () => {
        expect(Object.keys(toolSchemas.read_artifact.function.parameters.properties)).toEqual(
            expect.arrayContaining(['offset', 'mode', 'page', 'endPage'])
        )
        expect(toolSchemas.get_artifacts.function.parameters.properties.includeLinkedUploads.type).toBe('boolean')
        expect(toolSchemas.search.function.parameters.properties.type.enum).toContain('artifacts')
    })
})

describe('VM job status capability', () => {
    test('offers status and wait with the VM capability, and no extra tools without it', () => {
        expect(getToolSchemas(['execute_task_in_vm']).map(schema => schema.function.name)).toEqual([
            'execute_task_in_vm',
            'get_vm_job',
        ])
        expect(getToolSchemas(['get_tasks']).map(schema => schema.function.name)).not.toContain('get_vm_job')
        expect(toolSchemas.get_vm_job.function.parameters.required).toEqual(['correlationId'])
        expect(toolSchemas.get_vm_job.function.parameters.properties.waitSeconds.maximum).toBe(30)
    })
})
