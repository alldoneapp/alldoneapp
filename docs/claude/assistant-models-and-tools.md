# Assistant models, tool search, MCP app views and embed windows

Moved out of the root `CLAUDE.md` (2026-11-09); the index there says when to read this file.

## In-app assistant models (chat, heartbeat, labeling)

`functions/Assistant/selectableAssistantModels.js` is the **one** product menu of assistant models,
and adding an entry there surfaces it in every picker at once: assistant model, heartbeat model,
inbound email, per-task override, Gmail labeling and calendar routing. Each selectable entry also
carries its actual in-app `tokensPerGold`; `getTokensPerGold` (`assistantModelRuntime.js`) reads that shared value
for billing, while `components/UIComponents/AssistantModelGoldRate.js` renders the same translated
`1 Gold = N tokens` line in every picker. Do not reuse the separate VM-agent divisor: the two product
paths can intentionally pass through different amounts of an upstream saving. Everything else is a per-capability
allowlist keyed on the product key (`MODEL_GPT5_6_SOL`, `MODEL_DEEPSEEK_V4_FLASH`), never on the
upstream id. Adding a model means setting `tokensPerGold` in the shared entry, then touching
`getModel` and the model key in `assistantModelRuntime.js`, `assistantHelper.js`'s `getMaxTokensForModel` and each `modelSupports*` gate, plus the label chains in `ModelWrapper.js` /
`assistantUpdates.js` / `UpdateFromTemplate.js` and the `i18n` label. **A model missing from
`getTokensPerGold` is billed nothing at all** — it returns `undefined` and
`calculateGoldCostFromTokens` turns that into `0`, silently.

**The menu as of AT-3163 (2026-11-26)**, keys unchanged so every saved choice follows the new release
without a migration: `MODEL_GPT6_SOL` → `gpt-6.2-sol` ("GPT 6.2 Sol", 200 tokens/Gold),
`MODEL_GPT5_6_TERRA` → `gpt-6.1-terra` ("GPT 6.1 Terra", **400**: half of Sol's list price),
`MODEL_GPT6_LUNA` → `gpt-6-luna` (still OpenAI's newest Luna, 1000) and `MODEL_DEEPSEEK_V4_FLASH` →
`~deepseek/deepseek-flash-latest` ("DeepSeek V4.1 Flash", 2000, image-capable; switched on
2026-12-15 from the pinned `deepseek/deepseek-v4.1-flash-1017` snapshot so DeepSeek Flash follows
new releases automatically, currently resolving to `deepseek/deepseek-v4.1-flash-1214`). A key name is
not a version: `MODEL_GPT5_6_TERRA` runs 6.1 Terra and `MODEL_DEEPSEEK_V4_FLASH` runs V4.1. To bump a
tier, change its upstream id in `getModel`, both classifier mappers, `growthCostModel.js` and
`performanceConfig.js` (or the OpenRouter table), the label key in the menu, `ModelWrapper.js`,
`assistantUpdates.js`, `UpdateFromTemplate.js`, `workspaceChangeFeeds.js` and the three translation
files. Keep the old translation keys: Updates entries store the label text they were written with.
`selectableAssistantModels.test.js` pins the whole menu. Sources, prices and the VM side are in
`docs/assistant-models-2026-11-upgrade.md`.

**GPT 6.3 Astra joined the menu on 2026-12-14** as a new key, `MODEL_GPT6_ASTRA` → `gpt-6.3-astra`
("GPT 6.3 Astra", first in the menu, **50 tokens/Gold**). It lists at exactly four times Sol ($8 / $0.40
cached / $10 cache write / $40 output per 1M, long context in the same ratio), so it gets a quarter
of Sol's rate, the same 1:1 rule Terra got. Like Sol it rejects reasoning effort `none`
(`isAstraModel` / `modelRejectsNoReasoning` in `selectableAssistantReasoningEfforts.js`, and
`AISettingsArea`). The default stays Sol: the two settings rows that fell back to the first menu
entry (`InboundEmailModelProperty`, `HeartbeatModelProperty`) now use `ASSISTANT_FALLBACK_MODEL`, so
moving an entry to the top never changes what an unset assistant shows. Sol's description became
"Strong default for everyday work"; "Most capable" moved to Astra.

**Gemini 4 Neon joined the menu on 2026-12-14** as the second OpenRouter model, `MODEL_GEMINI4_NEON` →
`google/gemini-4-neon` ("Gemini 4 Neon", second in the menu, **133 tokens/Gold**: it lists at exactly
1.5 times Sol, $3 / $15 per 1M, $0.15 cached; prompts above 200K tokens list at $5.40 / $27). It rides
the DeepSeek transport unchanged (`assistantModelRouting.js` table, image support `true`, no tool
search, no reasoning effort, no explicit caching), with three Gemini-specific rules:

- **Thought signatures must go back.** Gemini returns its reasoning, including encrypted thought
  signatures, in `reasoning_details`, and rejects the next tool round with a 400 when they are missing
  from the assistant message that made the calls. `convertChatCompletionsStream` collects them
  (fragments joined by `index`, order kept) onto the tool-call chunk as
  `additional_kwargs.reasoning_details`; both tool loops (`collectAssistantTextWithToolCalls` and the
  comment stream loop) hand them to `buildConversationAfterToolExecution(s)`, which puts them on that
  assistant message; `toChatCompletionsMessages` sends them. The Responses path rebuilds messages field
  by field and never sees them.
- **No custom temperature.** Google recommends Gemini's default 1.0 (lower values can make its
  reasoning loop), so `modelSupportsCustomTemperature` is false for Neon and both classifiers list it in
  `GPT5_REASONING_MODEL_KEYS`, which only controls skipping the 0.1 temperature.
- **No dated snapshot exists yet**, so the plain release id is pinned; `~google/gemini-neon-latest` is
  avoided like DeepSeek's floating alias. VM tasks could already pick `openrouter:google/gemini-4-neon`
  from the live catalog; `vmTokenPricing.js` now has a reference price for it.

**Code that only needs a model client, the environment, a model id or a Gold rate imports
`functions/Assistant/assistantModelRuntime.js`, never `assistantHelper.js` (2026-11-18).** That
module holds the model keys, `getCachedEnvFunctions`, `getOpenAIClient`, `normalizeModelKey`,
`getModel`, `getTokensPerGold`, `calculateGoldCostFromTokens`, `buildOpenAiPromptCacheKey`,
`getOpenAiCacheUsage` and `logOpenAiCacheUsage`, and requires only modules that require nothing
local. `assistantHelper.js` takes them from there and exports them again under the old names, so
there is one copy of each (one client cache, one environment cache). The reason is the deploy
selection: `assistantHelper.js` sits in an import cycle of 30 modules (the menubar app, the Gmail
sync, `workflowAiStep.js`, the knowledge base, MCP), so a function that reaches it loads all of
them and is redeployed on every change to any of them. Fifteen modules imported it for one of
these helpers alone, which put 89 functions in that block, among them the Firestore triggers for
notes, tasks, goals, contacts, chats and artifacts and the WhatsApp and phone webhooks. With the
helpers moved, 70 are left. `assistantModelRuntime.test.js` holds both ends: the module stays free
of local dependencies, and a list of those triggers and webhooks must not load `assistantHelper.js`
in the graph `ci/selectFunctionsDeployment.js` deploys by. A test that stubs these helpers on its
`assistantHelper` mock keeps working with
`jest.mock('<path>/assistantModelRuntime', () => jest.requireMock('<path>/assistantHelper'))`.
The next two bridges into the block are `MenubarApp/menubarApp.js` (16 functions run through it,
token and project endpoints included) and `assistantNormalTalk_optimized.js` (19).

**This is a separate system from the VM agent catalog** (`vmAgentModelCatalog.js` /
`vmModelRouting.js`). The VM harness encodes its provider into the model string
(`openrouter:vendor/model`) because the user picks from a live catalog of hundreds. The in-app
assistant does the opposite — a short curated list whose keys are already persisted on assistant
docs, Gmail configs and calendar configs — so the key stays opaque and the upstream id lives in a
table (`assistantModelRouting.js`). That is what lets the pinned DeepSeek release be bumped on one
line without a data migration.

**DeepSeek Flash via OpenRouter (AT-2238)** is the first non-OpenAI, non-Perplexity assistant
model. Originally pinned to dated releases (`deepseek/deepseek-v4-flash-0731` until AT-3163, then
`deepseek/deepseek-v4.1-flash-1017`), it was switched on 2026-12-15 to OpenRouter's auto-following
`~deepseek/deepseek-flash-latest` alias (currently resolving to `deepseek/deepseek-v4.1-flash-1214`)
so in-app DeepSeek assistants pick up new Flash updates automatically. `growthCostModel.js` anchors
its cost estimate to the current concrete target (`openrouter:deepseek/deepseek-v4.1-flash-1214`)
because `vmModelRouting.js` keeps its strict `vendor/model` pattern without `~` for the VM Codex
shell/TOML path. The load-bearing constraint is the **wire protocol**: chat and
heartbeats run on OpenAI's **Responses** API (`openai.responses.create`), and OpenRouter serves only
the OpenAI-_compatible_ **Chat Completions** surface — the same split `vmJobRunner` already handles
for Codex with `wire_api = "chat"`. So OpenRouter chat takes a second transport,
`openRouterChatClient.js`, which terminates at the _same_ stream contract
(`{content, additional_kwargs}` plus a trailing `tool_calls` event) so the tool loop, Gold metering
and progress status are untouched. Three consequences worth knowing: hosted **tool-search is
Responses-only**, so OpenRouter runs always send full function schemas (Flash's 1M window absorbs
it); `prompt_cache_key` / `prompt_cache_options` / `prompt_cache_breakpoint` are **OpenAI
extensions** and are omitted rather than sent hopefully; and V4 Flash 0731 was **text-only**
(`input_modalities: ['text']`), so image parts were replaced with a readable placeholder instead of
failing the whole request. V4.1 Flash 1017 reports `['text', 'image']`, so its images are sent; the
placeholder path remains for any text-only OpenRouter model. Modality is answered per model by
`assistantModelSupportsImageInput` in `assistantModelRouting.js` — it sits next to the pinned
upstream id because it is a fact about that release, and an unlisted OpenRouter model is assumed
text-only (a stripped image degrades to a note the model can explain; an image sent to a text-only
model takes the whole request down). The transport counts the replacements and warns, because a
dropped image is otherwise invisible: the request succeeds and the only symptom is an answer that
ignores the attachment the user is looking at.

**A `create_task` image URL written by the model is a guess** (2026-11). The model sees an
attached image as pixels, never as an address, yet the `images` schema told it to copy "exact URLs
from the current user message", and model-supplied URLs used to win over the real upload. One run
wrote `https://storage.googleapis.com/alldonealeph.appspot.com/...` (a literal `...`); it was
embedded in the task and its request comment, and every later run of that task, the workflow AI
step included, failed with OpenAI `400 Error while downloading file. Upstream status code: 403`.
`injectCurrentMessageImagesIntoCreateTaskArgs` (`createTaskImageHelper.js`) now drops abbreviated
URLs and, while the message carries images, any Storage URL that is not one of them, and puts the
real images in their place; the schema says to leave the field empty for attached images. Separately,
`interactWithChatStream` retries a Responses request once with every `input_image` replaced by a
note when the provider cannot download an image (`imageDownloadFallback.js`), so one broken link no
longer blocks a whole thread. The OpenRouter transport has no such retry.

**Image reserves must not block the image fallback (2026-11-19).** The email-pill task's next
retry failed before dispatch with an estimate of 231,953 tokens on a 145,749-byte request. The
preflight reserves 50K tokens per image, so repeated screenshot references can exhaust the 200K
limit without a large conversation. `normalizeResponsesImageInput` (`imageDownloadFallback.js`)
now removes visibly abbreviated URLs and retains only the latest copy of an identical image at
the same detail level in the outgoing Responses input; saved comments and descriptions stay intact.
If the image reserve still takes an otherwise smaller prompt over the limit,
`enforceOpenAiResponsesInputTokenPreflight` verifies the same model, input and tools through
`responses.inputTokens.count` before generation. A real count at/above 200K still blocks; unavailable,
failed or invalid counts retain the conservative guard. Counting has no retries, a 20s timeout and
the run's abort signal. Image-download errors from counting and generation share the existing
one-time text fallback, which is checked again before dispatch. Ordinary smaller requests make no
counting call. Coverage: `imageDownloadFallback.test.js` and the Responses compatibility cases in
`assistantHelper.test.js` (including workflow-style full tools, the exact 231,953 estimate,
the 200K boundary, failed counting, cancellation and a 403 during counting).

**Deferred tools count by name and description only (2026-12-23).** A one-message task chat was
blocked at an estimated 201,481 tokens: the assistant had 243 tools, about 185 of them from MCP
servers (mostly Linear), and 199 were deferred behind tool search. The preflight counted every
deferred parameter schema, although the model gets a schema only when it loads the tool.
`buildTokenCountingTools` now strips the parameters of `defer_loading` tools in the counting copy;
the request itself is unchanged, and direct tools (also the `fallbackTools` of the retry without tool
search) count in full. A local text count between the limit and 1.25 times the limit is also verified
with `responses.inputTokens.count`, with the same fail-closed rules as above; text beyond that is
blocked without a counting call.

**A request over the limit is made smaller, not given up (2026-12-23, Karsten).** On a preflight block
`createResponsesStream` retries in this order: (1) put the function schemas behind tool search if they
were sent directly, which also applies to unattended runs although they normally switch it off;
(2) shorten the longest messages (`oversizedRequest.js`), at most two passes. Nothing under 8,000 bytes
is cut, the newest user message only when nothing else is left, and each cut leaves a marker telling
the model that text is missing. Tool results are not cut there (they are JSON); the research recovery
still shrinks them by structure. A request that stays too large, for example because of very many
images or messages, still fails, and the chat says so. The log line is `request over the input limit;
retrying smaller` with its `step`. An MCP server with more than 30 tools never reaches an unattended run
whole: `open_mcp_app` (below) already covers that.

**A chat image is fetchable, and `get_chat_attachment` used to say otherwise.** The tool and its
fallback filtered `media.kind === 'file'`, while WhatsApp and web uploads store a photo as
`kind: 'image'` — and `list_recent_chat_media` advertises those images together with their
messageIds. So the discovery tool named an image the fetch tool then denied existed
(`No file attachment was found on the requested chat message`), which is exactly the loop a
text-only model falls into when it cannot see an attached photo: it asked three times and burned a
minute of wall clock before answering. The bytes come from the same `storageUrl` whatever the kind,
so `isFetchableChatAttachment` now accepts `file`/`image`/`video`. The one thing widening the kinds
must not break is a message carrying an image **next to** a document: that used to resolve to the
document, so `selectRequestedChatAttachments` keeps that preference rather than turning a working
call into an ambiguity error, and an explicit `expectedFileName` outranks it. Base64 never enters
the conversation either way — `buildConversationSafeToolResult` redacts it. Labeling was the cheap half — the Gmail and calendar classifiers already
call `chat.completions.create`, so only the client swaps (`classifierModelClient.js`). Both
classifiers resolve their **two passes independently**, because a DeepSeek first pass with the
default OpenAI auditor is the normal configuration. Chat Gold rate is **2000 tokens/Gold** (at AT-2238:
Sol 100, Terra 200, Luna 500; now Sol 200, Terra 400, Luna 1000) — a deliberate fraction of the
upstream cost advantage, matching how Luna's 20x is priced at 5x. V4.1 Flash kept 2000 by product
decision (AT-3163) although its headline price is higher than 0731's; see the upgrade note. Requires `OPENROUTER_API_KEY`, which **had never been whitelisted in
`envFunctionsHelper.js`** — that file builds explicit key objects rather than spreading the env
blob, so the key was `undefined` at runtime even when present in `GOOGLE_FUNCTIONS_ENV_DEV/_PROD`;
adding a secret to the blob is not enough, it must be listed there too.

Calendar routing additionally gained the model picker and the server-side allowlist it never had.
It previously accepted **any** string and defaulted client-side to `MODEL_GPT5_4_NANO`, a key
outside the selectable set that the classifier's mapper did not know — so it fell through to
`gpt-5.2`, and calendar labeling ran on a model that was neither stored nor chosen.

## Hosted tool search hides tools, and an unattended run cannot ask again

`buildResponsesTools` (`functions/Assistant/assistantHelper.js`) uses OpenAI's hosted **tool
search**: once a request carries `TOOL_SEARCH_MIN_FUNCTIONS` (10) or more function schemas on a
tool-search-capable model, **every** function is marked `defer_loading: true` and packed into
namespaces, and the model is sent only `{type: 'tool_search'}` plus the namespace descriptors. A
typical assistant therefore starts a turn with **zero directly callable functions** — 48 deferred
behind 10 namespaces is the ordinary case for the dogfooding account — and has to search for each
tool by name before it can call it.

That is a token optimization whose failure mode is a **silently wrong answer, not an error**. A
daily recurring task ("update my global user description") did every step of its work — eight model
rounds, `get_tasks` twice, `get_goals`, `get_notes`, `get_updates`, `get_contacts`, `get_chats`,
three minutes, 23 Gold — produced a correct new description, and then wrote _"I couldn't persist the
update because the available tools in this thread do not expose `update_user_description`."_ The
tool was in the assistant's `allowedTools` and in the assembled schema list for that exact request;
it sat in the `people_and_projects` namespace, the same one the run had already pulled `get_contacts`
out of. The model simply never searched for it, and a model that concludes a tool is missing does
not retry. Nothing failed, nothing was logged as an error, the task was marked done and the Gold was
spent. The same task on the same model succeeded on each of the three preceding days.

Three rules come out of that, and they are independent:

**A tool the prompt names in writing is never deferred.** `addBaseInstructions` injects lines like
_"use `update_user_description`"_, and an assistant's own `instructions` name their tools too — so
the model is told by name that a tool exists while the schema for it is hidden. `interactWithChatStream`
runs `collectPromptReferencedToolNames` over the **system** messages and passes the hits to
`buildResponsesTools` as `alwaysDirectToolNames`; those go out as ordinary direct tools and the rest
still defer. Scanning is deliberately limited to system messages — they hold our base instructions
and the assistant's configured instructions, whereas a tool name in a user turn or a tool result is
conversational noise that would pin schemas for the whole thread. Matching is longest-name-first, so
`web_search` is never reported as a bare `search`.

**`execute_task_in_vm` is never deferred either, named or not (AT-2842).** No system message names
it, so the rule above never pinned it, and the namespace it landed in (`tasks_and_goals`) mentions
only "execution jobs". Asked in a task thread to check a deploy and run a migration, the Alldone CTO
(tool enabled, GitLab repo connected) answered in one round, without a tool search, that it had no
access to a VM, GitLab or a deployment console, and told the user to use "the VM-capable session of
this task", which did not exist. It never saw the tool's own description, which says to use it for any
coding or repository work. The thread made it worse: the status comments a coding agent had posted
through MCP sit in the context as **user** turns and talk about "the other session". So
`NEVER_DEFERRED_TOOL_NAMES` in `assistantHelper.js` is merged into `alwaysDirectToolNames` inside
`buildResponsesTools` for every caller. It changes nothing for an assistant without the tool, since
only schemas already in the request can be sent directly. Add a tool there only when its absence
makes the model explain instead of search; every entry costs a full schema in every request that
carries it. Pinned by the `execute_task_in_vm is never deferred` block in `assistantHelper.test.js`.

**An unattended run turns tool search off entirely.** Tool search trades a retry for a smaller
prompt, and an interactive user simply asks again — but nobody is watching a recurring task, a
heartbeat or a workflow AI step, so there the trade is all cost. `generatePreConfigTaskResult` takes
`options.disableToolSearch`, and all four unattended call sites set it: `assistantRecurringTasks`,
both `assistantHeartbeat` sites, and `workflowAiStep`. The workflow step is the worst of them to get
wrong — it **hands the task to the next reviewer when it finishes**, so a step that reported a tool
as unavailable would advance the task anyway and carry the non-answer down the chain. The two
interactive entry points (`generatePreConfigTaskResultSecondGen`) keep tool search.

**Prefixed tool families are namespaced BEFORE the keyword rules.** `getToolSearchNamespaceName`'s
keyword tests used to run first, and `talk_to_assistant_*` / `external_tool_*` / `mcp_*` names are
built out of user-authored project and assistant names — so `/assistant/` swallowed every delegation
tool into `assistant_settings` ("Manage assistant settings, memory, heartbeat behavior, skills, and
thread context"), a delegate in a project called _MediAgents_ matched `/media/` and landed in
`chats_and_media`, and the `integrations` namespace was unreachable dead code. Advertising a
delegation tool under "assistant settings" is exactly what makes tool search miss it, and the
overflow also pushed the real settings tools into an `assistant_settings_2` chunk. The prefix test
now runs first.

**The stored tool list is compressed JSON and expires after an hour with MCP tools (2026-12-23).**
`getDynamicToolSchemasWithCache` keeps the list in memory (5 minutes) and in
`runtimeCaches/dynamicToolSchemas/items`. It used to be stored as a map, which Firestore rejects beyond
20 levels: with Linear's tools every write failed (`PERSISTED_WRITE_FAILED`) and each cold start asked
the MCP servers again (1.8 s). It is now one gzip field, `dataGzip`. An entry without MCP tools still
lives 30 days, because our own changes bump the cache version. A remote server's changes do not, so an
entry with MCP tools is rebuilt after an hour, and a list built while a server did not respond is not
stored at all.

**MCP tools are grouped by app, and only what a run needs reaches the model (`Assistant/mcpAppGroups.js`).**
`getReachableMcpTools` used to keep the first 60 tools of all MCP servers together and drop the rest
silently. alldone.team/mcp serves Story Builder (66 tools), Judy (50) and Property Screener (17) over
one connection, ~40k tokens of schemas, so Judy and Property never reached the assistant. Each tool now
carries its app: a server may name it in `_meta['team.alldone/app'] = { id, name, summary }`, and a tool
without it belongs to its server. With hosted tool search every app is a namespace of its own
(`mcp_judy_job`, described by the app's summary) instead of all MCP tools sharing `integrations`. Without
tool search (OpenRouter models, unattended runs) a server with up to `MCP_DIRECT_TOOL_LIMIT` (30) tools is
still sent whole; above that the model only gets `open_mcp_app`, which lists the apps, and opening one
adds its tools from the next step of the same run on (`openedMcpAppKeys` on the run's tool runtime
context). `open_mcp_app` is allowed by the `mcp_servers` toggle. The dynamic tool cache stores the apps
next to the schemas (`mcpApps`); an entry without them is rebuilt. Pinned by
`Assistant/mcpAppGroups.test.js` and the `MCP tools grouped by app` block of `assistantHelper.test.js`.

**MCP Apps views appear under the assistant's answer (`MCP/mcpAppViews.js`, `McpAppViews.js`).**
A tool may declare a view (`_meta.ui.resourceUri = 'ui://…'`, MCP Apps / SEP-1865); alldone.team's
`judy_show` does. When a run calls such a tool, the run records `mcpAppViews/{viewId}` (server-written,
readable only by `userId`, the person the run acted for) under `assistantCommentId`. The view id is
derived from the tool call (`viewIdFor`, with `currentToolCallId`, which `storeChunks` sets for every
call that runs alone; MCP tools never run in parallel), so the view written while the arguments
stream and the one written with the result are the same document. The frame never holds a token: its
`tools/call` and the resource itself go through `mcpAppSecondGen` with the view id, which re-checks
the person, current project membership, that the server is still on the assistant, and that the tool
lets the app call it (`visibility` includes `app`); the call uses the same `resolveMcpSecret` as the
run, so a view can do no more than that person's own assistant. A tool whose `visibility` leaves out
`model` (e.g. `judy_view_get`) is never offered to or run for the model. A view recorded in the last
two minutes shows by itself once (on a phone without leaving the chat); an older one, met by scrolling
back, is a one-line card that shows it on a tap and opens nothing by itself. Pane views stay mounted
while hidden, up to five, so switching panes keeps their state. Three rules came from one run on
2026-11-03 that left Judy closed with two cards under the answer. **The views are watched while the
answer is still being written** (`MessageItemBody` renders `McpAppViews` outside its loading branch,
one element in both states): the freshness clock starts at the tool call, and the run kept working for
five minutes, so cards that mounted only once the answer was done found every view stale. **One place
per app** (`mcpAppKey`: same server, same `ui://` resource): `judy_show` ran twice in that run and each
call records its own view; the newest supersedes the others. **An open app view is protected like a
VM view**: the reveal of a saved object waits, `show_workspace` becomes the "would like to show you"
notice, and the browser is not followed. In that run the assistant created a task to track its own
work and showed it, which would have replaced Judy two minutes after it opened. Pinned by
`MCP/mcpAppViews.test.js`, `mcpAppHost.test.js`, `McpAppViews.test.js`, the view-only case in
`assistantHelper.test.js` and the `MCP Apps views` block of the rules emulator suite.

**Inline or in the pane: decided by what the view declares and does (AT-3209,
`mcpAppPlacement.js`).** Until 2026-12-03 a view was never inline. Now a view that declares `inline` in
`appCapabilities.availableDisplayModes` (or declares nothing: inline is the spec's default) shows under
its answer, as tall as it reports (`ui/notifications/size-changed`) up to 480 px, with Expand (to
Anna's right pane, or the embed window `McpAppModal` outside the shell) and Hide (back to the card).
It goes to the pane when it declares `fullscreen` but not `inline`, or when it asks for `fullscreen`
within `START_PHASE_MS` (3 s) of its handshake: that is a stateful workspace that wants room from the
start. Judy does exactly that (`JudyApp.tsx` asks once on start where the host offers fullscreen).
This device then remembers the app (`localStorage['alldone.mcpApps.startsFullscreen']`, by
`mcpAppKey`), so its next views open in the pane directly; the first Judy view on a new device shows
inline for a moment. A later request for fullscreen, or Expand, moves any view to the pane without
remembering. In the pane, a request for `inline` (Judy's "Show in chat") moves it back under its
answer (`onShowInline`: the pane's copy is removed, `hostedViewIds` on the pane context keeps the
chat from mounting a second frame); there it stays inline (`stayInline`: its start-phase request for
fullscreen is answered `inline`) until the person expands it. A view in a container without a place
in the chat still closes it and stays fullscreen, as before. A mode the view did not declare is never
granted, and the response is always the resulting mode (spec). Every move sends
`ui/resource-teardown` and waits up to 1 s for the answer before the frame goes; a plain close sends
it best-effort from a layout cleanup, while the frame is still in the page. Moving reloads the frame
(the resource is cached for 10 minutes, so its server is not asked again). Pinned by the AT-3209
blocks of `McpAppViews.test.js` and `AnnaShell.test.js`.

**Tool arguments stream to the view while the model writes them (`MCP/mcpAppPartialInput.js`).**
The stream converters (`convertResponsesStream` for OpenAI Responses: `output_item.added`,
`function_call_arguments.delta`, `.done`; `convertChatCompletionsStream` for OpenRouter, keyed per
stream so a retried stream never continues another's call) report tool-call fragments to
`usageContext.onToolCallEvent`, only in runs whose channel has a person in the app
(`runChannelShowsViews`: no WhatsApp, phone, email or MCP run, no buffered run). The run's recorder
creates the view document at the call's first fragment (`status: 'streaming'`) but only for an MCP
tool that declares a view and the model may run, and only with an answer comment to hang it under.
Partial arguments are parsed best-effort (open strings, arrays and objects closed, a key or literal
still being written dropped; `parsePartialJson`) and written at most every 600 ms, never twice the
same, at most 20 times per view, and not at all above the stored-arguments cap. Complete arguments
make it `running`; the executor waits for every queued write (`finishPartialInputForCall`) before it
writes the whole view with its result, so a late partial can never overwrite it. A call that failed,
or never ran because the run ended, becomes `cancelled` (`cancelMcpAppView` changes only a view still
waiting), so the view hears `ui/notifications/tool-cancelled`. The browser follows the document
live (`watchMcpAppView`) and the host sends `tool-input-partial` (only before `tool-input`),
`tool-input` once, `tool-result` once, or `tool-cancelled`, never before the view's `initialized`.
The limit: a view only gets partials if it is mounted while the model writes, i.e. inline or already
in the pane; one that is still loading its resource starts from the newest state. A parallel batch
of tool calls shares the runtime context and gets random view ids (no partials), which only matters
if an MCP view tool ever becomes parallel. Pinned by `MCP/mcpAppPartialInput.test.js`, the AT-3209
converter cases in `assistantHelper.test.js` and `openRouterChatClient.test.js`, and the tool-data
block of `mcpAppHost.test.js`.

**The sandbox proxy: views leave the app's origin (AT-3209, `hosting/mcp-sandbox/`,
`mcpAppSandbox.js`).** Until now the view ran in an `srcdoc` frame without `allow-same-origin`, on an
opaque origin inside the app page, and the reasoning was that no sandbox domain was needed. That
holds for storage and the session, but not for the spec (a web host MUST use a sandbox proxy on
another origin) or for process isolation: an opaque srcdoc frame stays in the app's site process,
next to the Firebase session, and every server's views share it. The proxy is a static page on a
Firebase Hosting site of its own (`alldone-mcp-sandbox.web.app`; web.app is on the Public Suffix List,
so the site is its own site, apart from my.alldone.app and from every other web.app site). It says
`ui/notifications/sandbox-proxy-ready`, takes the view's HTML from the host's `sandbox-resource-ready`
once, renders it in a nested srcdoc frame under the same CSP the app builds (`proxy.js#buildViewCsp`
equals `buildMcpAppCsp`, pinned), and relays JSON-RPC between the app (its parent window only, origin
fixed at the first message, `frame-ancestors` limits the parent to the app's origins) and the view
(the nested frame's window only), dropping the reserved `ui/notifications/sandbox-*` methods. The
host checks the frame's window AND the proxy's origin and posts only to that origin. **Isolation
between servers:** on the shared origin the view stays opaque (the proxy refuses `allow-same-origin`
on any host that is not a server label), so no view has storage and none can reach another. Per
server, `perServerOrigin` (`https://{hash}.<sandbox domain>`, `{hash}` = first 32 hex of the SHA-256
of the server URL's origin, `mcpSandboxOriginHash`, sent with the resource) gives each server's views
their own origin and their own storage; a server's `_meta.ui.domain` is honoured only when it names
exactly that host. That needs a wildcard domain Firebase Hosting cannot serve; see
`hosting/mcp-sandbox/README.md` for both setups. The proxy is ON on staging and production since
3 Dec 2026 (`MCP_SANDBOX_SETTINGS.*.enabled`), but only where the app runs on one of its deployment's
`appOrigins`, which equal the site's `frame-ancestors` (pinned): my./anna.alldone.app and the web.app
hosts in production, mystaging.alldone.app, the web.app hosts and localhost:19006 on staging.
Anywhere else, notably the iOS shell (`capacitor://localhost`, not tried with the proxy), the view
keeps the srcdoc frame instead of one the site refuses. Outside production a browser can set the
proxy for itself (`localStorage['alldone.mcpSandbox']`, not held to `appOrigins`). An origin under alldone.app is refused
outright (cookie tossing). Permissions: only `clipboardWrite` is granted (inner frame `allow`);
camera, microphone and location would need a consent prompt per app. Pinned by
`mcpAppSandbox.test.js` and, in real Chromium, `browser-tests/mcp-sandbox/run.js` (view on the
sandbox origin, no access to the app's or another server's storage, foreign messages ignored by
host and proxy, frame-ancestors).

**A view follows the app's light/dark mode (AT-3209).** Until 2026-12-03 `hostContext.theme` was
hard-coded `'light'` and no style variables went out, so Judy stayed light in dark mode. The host
now sends the resolved mode (`getColorMode()`, so Auto follows the device) and the spec's standard
`styles.variables` (`--color-background|text|border|ring-*`, `--font-sans`, `--font-mono`,
`--border-radius-*`, `--border-width-regular`), mapped from the palette tokens in `mcpAppHost.js`.
Colors go out as `light-dark(light, dark)`, as the spec recommends, never as `var(--ad-…)` (the
frame cannot see the app's properties). Why not the plain colors of the current mode: a view that
does not set `color-scheme` from `theme` gets an opaque white canvas from the browser inside the
dark page, and plain dark values would put near-white text on it; with `light-dark()` its variables
follow its own scheme and stay readable (checked in Chromium 2026-12-03). Where `light-dark()` is
unsupported (`CSS.supports`, e.g. iOS before 17.5) the concrete colors of the current mode go out
instead. A mode switch after the handshake sends `ui/notifications/host-context-changed` with
`theme` and `styles`; nothing before it, nothing twice for the same mode. Status text has no token
that reads on the dark surface, so danger/success/warning text use accents, each kept at 4.5:1 on
the surface and on its own tint. The app's Roboto is not loadable inside the frame's CSP, so
`--font-sans` falls back to the system font. Pinned by the AT-3209 block of `mcpAppHost.test.js`.

**Both embed windows hand their app to that pane (AT-2951).** The windows (`IframeModal` for
pre-configured iframe tasks such as the alldone.team tool pages, and `McpAppModal`) are mounted
with the global modals in `AppContent`, outside `AnnaShell`'s tree, so no context reaches them:
`AnnaShell` registers its `openAppView` and whether assistant mode is open in
`components/Anna/annaAppPaneBridge.js`. Each window's header starts with the top bar's
assistant-mode icon (`OpenInAssistantPaneButton`), which switches to split mode with the app in the
right pane; and a window opened while assistant mode is on never paints at all, it hands the app
over in a layout effect (so does an MCP card in a chat inside the Alldone workspace). An iframe app
is a pane view `{ kind: 'iframe', viewId: 'iframe:<url>', url, appName }` rendered by
`EmbeddedAppFrame`, the frame and postMessage protocol (user data, alldone.team token, Gold,
roadmap) extracted from `IframeModal` so both hosts speak it identically. Moving an app reloads its
frame: a live session inside it (screen share, unsaved state in the third-party page) does not move
with it. The way back goes through the same bridge: leaving assistant mode (the chat's X, the top
bar or sidebar toggle, browser Back) while an app is on screen in the pane reopens it in its window
(`registerEmbedWindow('iframe' | 'mcp')`, `openInEmbedWindow`) and closes the pane's copy, so it
never runs twice. Only the pane's selected app comes back, from chat-only mode too, where the pane
is merely hidden (product decision): not with Alldone selected, not an app only listed in the
picker, and not through the Home button (which means the task list) or choosing Alldone in the
phone's picker (which leaves assistant mode by design). The shell hands back from a layout effect
declared after its bridge registration, so the window already sees assistant mode as off and does
not send the app straight back. Pinned by `IframeModal/embedWindowAssistantPane.test.js` and the
two AT-2951 blocks of `AnnaShell.test.js`.

**Both embed windows share one layout and close on a backdrop click (AT-2953).**
`IframeModal/embedWindowLayout.js` makes `IframeModal` and `McpAppModal` the same card: the viewport
minus one uniform `MODAL_EDGE_GAP` (16px) on every edge, applied as the safe-area overlay minimum
(`max(gap, inset)`). There is no percentage and no max size, so no extra margin on big screens.
Below `MODAL_SHEET_BREAKPOINT` the gap is 0 and the window is full screen. A click on the backdrop
closes the window, by product decision, although a live session in the app (screen share) goes with
it. `useBackdropDismiss` counts only a press that both starts and ends on the backdrop. This
excludes a drag out of the card and the click that opened the window (its pointerdown predates the
backdrop). Clicks inside the cross-origin frame never reach the document. Phones have no backdrop
dismissal: the only uncovered strips there are the safe-area insets. Pinned by
`IframeModal/embedWindowLayout.test.js`.

**A view outlives the connection it opened with, and is reconnected only on a click (AT-2952).**
"This app is no longer connected to the assistant." meant exactly that: on 2026-11-03 the user had
removed alldone.team from Anna's MCP servers in the morning, and the Judy pane reopened that
afternoon pointed at a server id the assistant no longer had. It was not a session expiry. A view now
keeps its server's non-secret address (`serverUrl`, `serverTransport`, `serverAuthType`) and finds
its server by id, then by that address with the same sign-in on the SAME assistant (a server removed
and added again gets a new id), then, for views recorded before the address was kept, by the only
server with the same label (and stores the address it learnt). When the assistant no longer has it,
`mcpAppSecondGen` fails with `details.reason: 'server_disconnected'` and the pane shows
"Connect again", which calls `action: 'reconnect'`: an ordinary `connectAssistantMcpServer` under
the view's original id, by somebody allowed to edit the assistant, validated by listing tools as that
person, idempotent if the server is already back. It is offered only for servers that need no stored
secret (`none`, `alldone_app`); bearer/OAuth servers and views with no known address point to the MCP
settings. Never reconnect without the click: removing a server is a deliberate choice. Pinned by the
AT-2952 blocks of `MCP/mcpAppViews.test.js` and `McpAppViews.test.js`.

**`generatePreConfigTaskResult` reads run options from its 13th parameter, never from `taskMetadata`
(the 10th).** The two bags look interchangeable at a call site and one of them is silently ignored:
`assistantRecurringTasks` had been passing `maxRunWallClockMs: SCHEDULED_PROMPT_MAX_RUN_WALL_CLOCK_MS`
(25 min) in the metadata bag, so every scheduled run in production reported the 55-minute interactive
default while `checkRecurringAssistantTasks` is deployed with `SCHEDULED_FUNCTION_TIMEOUT_SECONDS`,
sized for 25. The run's own guardrail could therefore never fire first — and per the note in
`assistantRunLimits.js` a scheduled run past the Cloud Scheduler attempt deadline is not truncated,
it gets a **second concurrent invocation of the same function**. `warnAboutMisplacedRunOptions` now
names the mistake at runtime instead of swallowing it. Pinned by the tool-search blocks in
`functions/Assistant/assistantHelper.test.js` and
`functions/Assistant/assistantPreConfigTaskTopic.test.js`.

## Chat cards (`show_ui`, AT-3209)

An assistant can attach one interactive card to its answer in an in-app chat. The payload is one A2UI
1.0 `createSurface` message from our own catalog `https://alldone.app/a2ui/catalogs/chat/v1`,
validated by `functions/Assistant/chatUi/chatUiCatalog.js` and stored on the assistant's answer
comment as `ui` through the same write chain as its text (`onShowUi` in `storeChunks`;
`buildStoredChatCard` in `chatUiTool.js` is the one entry that validates, checks object access and
prepares the actions). The client draws it with `components/ChatsView/ChatDV/EditorView/ChatUi/`.

**Catalog v1 (2026-12-03).** Card, Column, Row, Text, ObjectCard, ObjectList, ChoicePicker, Button,
ConfirmCard, Form (text, date, project, assignee, select fields), Chart (bar, line, pie; chart.js
loaded lazily as the `chat-ui-chart` chunk, with an "As of" time), Kpi (≤4), Table (≤5×12, no
scroll), Link (in-app path or https through `utils/safeUrl.js`). Rules the validator enforces: plain
text only, each id has one parent, at most 2 primary actions (primary Buttons, ConfirmCards,
Forms), at most 6 host actions, no nested scroll or tabs. The client draws with `colors.*` only and
every fixed word (Approve, Reject, Send, Undo, action labels, status lines) comes from the
translation files (`chat_ui_*`).

- **On for everyone (decision 2026-12-03)**, after the spike behind an allowlist. The server-only doc
  `chatUiSettings/rollout` is the kill switch: `{ enabled: false }` turns cards off for everyone but
  the uids in `userIds` (to keep testing while off). No doc, a malformed field or an unreadable doc
  means on. Read at most once a minute per instance, so a switch takes up to a minute.
- **No Tools Access toggle, on purpose.** A card only shapes how an answer looks and can do nothing
  the person does not tap, like `load_skill` and the wiki tools. A new key would also reach existing
  assistants only through a migration of every stored `allowedTools`
  (`migration/enableArtifactToolForAssistants.js` is that pattern).
- **No MCP tool, on purpose** (see the one-sided list in `mcp.md`): a card attaches to the assistant
  answer being written in this run, and an MCP client writes none. MCP parity is `ui` on
  `add_chat_comment`, built by the same `buildStoredChatCard` and stamped `ui.author` for the MCP
  user. MCP Apps hosts also get the `ui://alldone/card` view. Both are in `mcp.md`, "Chat cards over
  MCP".
- **A button posts its own label** (since 2026-12-03). In the spike it posted a hidden
  `action.event.userMessage`, so a run steered by an email or a web page could put "Yes" on a button
  that posts something else in the person's name, and the assistant reads that as their own turn.
  The schema no longer offers `userMessage`; the validator accepts and drops one (no retry), and the
  client ignores it on cards stored before.
- **Offer and execution are checked separately.** `assistantNormalTalk_optimized.js` awaits
  `interactWithChatStream` (which builds the tool list) _before_ `storeBotAnswerStream` creates the
  answer comment and sets `onShowUi`. `getChatUiToolNamesForRun` therefore cannot require the hook;
  `isChatUiEnabledForRun` (execution, in `isToolAllowedForExecution`) does. Neither is offered on
  phone, WhatsApp call or email runs or to an unverified caller. WhatsApp text runs are offered it:
  their choices go out as WhatsApp buttons or a list (`calendar-reminders-whatsapp.md`, "Chat cards
  on WhatsApp").

**The outcome is `uiState`, written only by the server.** `uiState.<surfaceId>` on the answer
comment: `{ status: answered|running|done|failed, kind: reply|action|reject, componentId, label,
value?, action?, result?, error?, undo?, undone?, by: { uid, name }, at, replyMessageId? }`
(`chatUiState.js`). `firestore.rules` refuses `ui`, `uiState` and `toolCards` in any client create or
update of a chat comment (emulator test "never lets a client write a chat card or its outcome"). A
card on a comment that is not an assistant's counts only with the server's MCP stamp
(`isMcpWrittenChatCard`, `mcp.md` "Chat cards over MCP").

- **First answer wins**, in a transaction; afterwards the card is read-only for every viewer and after
  every reload ("Answered by Tina: Alldone"). A `running` claim older than 10 minutes (a crashed
  function) and a `failed` action may be pressed again.
- **Any member who can read the chat may answer** (Karsten's decision 2026-12-03). The press goes to
  `chatUiActionSecondGen` (`chatUiActionCallable.js`) with only _where_ it was pressed:
  `{ projectId, objectType, objectId, commentId, surfaceId, componentId, values? }`. The action, its
  arguments and the host wording are read from the stored card. It acts as `request.auth.uid` after
  `assertObjectAccess` on the chat.
- **`recordChatCardAnswer`** records an answer:
  `recordChatCardAnswer({ db, commentRef, surfaceId, uid, value, label, componentId, name, kind, extra })`
  returns `{ recorded, state }`; `recorded: false` means somebody was first and `state` is theirs.
  Exported for other channels that answer a card (e.g. a WhatsApp tap); the callable uses it for
  every reply.
- **A reply is recorded first, then posted exactly once.** The callable records it and returns a
  server-made `replyMessageId`; the client posts the text as the person's own message under that id
  (`createObjectMessage(..., { id })`, and `submit(..., { id })` in Anna's queue), and
  `commitCommentOnce` skips an id that exists, so a retry never posts twice and the assistant run is
  idempotent per message id. Before recording, the client runs the same offline and Gold checks as a
  typed message (`checkOnly`), so a card is not answered by a reply that could not be sent.
- **Offline fails fast** with `code: 'offline'` (`chatUiPress.js`, `chatUiReply.js`): the callable
  needs the server and the first answer must be decided there.
- **The model sees the outcome in its history** (`appendChatCardHistory`, used by the assistant
  history in `assistantHelper.js`, `whatsAppDailyTopic.js` and `dailyConversationHistory.js`): its
  answer, then `[Card: <fallbackText>]` and `[Tina chose: …]`, `[Tina rejected: …]` or
  `[Tina ran: <host wording> → <result>]`.

**Host actions: a closed allowlist** (Karsten approved 2026-12-03, `chatUiActions.js`):
`completeTask`, `postponeTask` (tomorrow, nextWeek or a date in the presser's zone),
`startTaskWorkflow` (AT-3241, approved 2026-12-08: hands an open task to its first workflow step),
`createTask`
(from the draft; on a Form the typed fields fill it, and the name may come from the form's required
`name` field), `applyDailyPlan` and `undoDailyPlan` (the daily plan service; one fixed request id per
card, with an Undo on the card for the owner), `createCalendarEvent` (a suggested slot),
`sendEmailDraft` and `archiveEmail` (message-level: removes INBOX). Every other action name is
refused by the validator.
`applyDayPlan` (AT-3354) is a server-only action: only `show_day_plan_card` can offer it (`daily-plan.md`).

- **Prepared when the card is stored.** `prepareChatCardActions` checks as the run's user that every
  object exists and fits (a draft exists, a slot is in the future, a task is not done) and writes the
  HOST WORDING into `ui.actions[componentId]`:
  `{ name, personal, ownerUserId, ownerName, host: { kind, …facts, text }, check? }`. The words
  come from the real object (the draft's recipients and subject, the event's time, the plan's
  counts), never from the model's label: a run steered by an email can put "Yes" on a button, but the
  card shows what the button does. The client words it in the
  reader's language from `host` facts (`chatUiHost.js`), with the server's English `text` as fallback.
  The button shows the fixed `chat_ui_action_*` label, not the model's.
- **Re-checked at the press.** The callable reads the stored spec, the action re-reads the object
  (`check` pins e.g. the draft's digest: a changed draft is not sent) and runs through the same code as
  the assistant tools and MCP (`executeToolNatively` with `sourceChannel: 'chat_card'`, the daily plan
  and undo services, `send_gmail_draft` for the Updates feed), so the Updates entries are the ones
  those paths write. Idempotent: the claim in `uiState` lets a press run once; the plan uses
  `chatcard_<requestKey>`; Gmail deletes a sent draft. No assistant turn follows an action.
- **Personal resources are owner-only.** Mailbox, calendar and daily-plan actions (`personal: true`)
  run only for `ownerUserId`; everyone else sees the button disabled with "Only <name> can do this".
  Task actions follow object access, checked for the presser.
- Sending an email shows "This cannot be undone."
- **A failure is shown in each reader's language** (fixed 2026-12-03 after the emulator test showed
  "Das hat nicht geklappt: The draft no longer exists…"). Every `fail` in `chatUiActions.js` and
  `chatUiActionCallable.js` names a `reason` (and `vars`: names, never ids; `detail` = what a tool or
  service said). The callable sends `details: { reason, vars }`; a stored failed outcome keeps English
  `error` (for `get_chats` and the model) plus `errorReason` / `errorVars`, which every chat member
  reads. The app translates `chat_ui_error_<reason>` (`chatUiErrors.js`, list `CHAT_UI_ERROR_REASONS`,
  a test checks en/de/es have every one) and shows the server's text for a reason it does not know. A
  new `fail` needs a reason, its three translations and an entry in that list.

**Cards from tool results** (tier A, `functions/Assistant/chatUi/chatUiResultCards.js`). When a tool
call in an app chat run writes a task, a calendar event or an email draft, the server attaches a
fixed card to the answer (`toolCards`, the same path as artifact previews, `artifacts.md`). The model
does not write it and cannot change it: the card is built from the stored object (the task document,
the event the calendar returned, the draft as Gmail stores it). `executeToolNatively` hands every
successful result of a run with the answer's `onToolCard` hook to `attachToolResultCard`; MCP calls,
presses on a card and WhatsApp, phone and email runs have no hook or are refused by
`isToolCardEnabledForRun`, so they get no card. A card never fails the call: every problem is logged
and the result goes back unchanged.

- **Task** (`create_task`, `update_task`): the task, "Done" (`completeTask`) and "Postpone"
  (`postponeTask` to tomorrow; since AT-3243 the app opens the Postpone popup instead, see below). Postpone is offered only while the task is due today or earlier (or
  has no date): "tomorrow" would pull a task planned for later forward. Which of them a card carries
  follows the task's workflow (next section, AT-3241). No card for a task that is
  done or that this call completed, a comment-only update, `updateAll`, or a task handed to an
  assistant (`responsibleAssistant` / `delegatedTask`: the answer links that task already).
- **Calendar event** (`create_calendar_event`, `update_calendar_event`): title, time (requester's
  zone and language, `Intl.DateTimeFormat`), place, attendees (no resources) and a Link to the event.
  No actions, and no join link: every member of the chat reads the card.
- **Email draft** (`create_gmail_draft`, `create_gmail_reply_draft`, `update_gmail_draft`): subject,
  To and Cc, the number of Bcc recipients (never their addresses), 160 characters of the stored body
  and "Send" (`sendEmailDraft`, owner-only). A Gmail draft is read back with `resolveDraftTarget`, so
  the card shows what Send would send. An Outlook draft, or a Gmail draft that cannot be read, gets
  the card without Send. **No "Archive" on a reply draft**: a card records exactly one outcome (the
  first press locks it), so Send and Archive on one card would exclude each other, and `archiveEmail`
  archives one message, not the thread. `update_gmail_draft` is included because the earlier card's
  Send refuses a changed draft (digest check); the new card is the one that sends.
- **Actions are prepared by the shared code.** `attachToolCard` now builds every tool card with
  `buildStoredChatCard(..., checkObjects: false)`: the same validation and `prepareChatCardActions` as
  `show_ui`, only without the object-access check (the call just wrote the object for
  `requestUserId`). So a tool card stores `actions` with the host wording and the callable runs its
  buttons like any card. If the card with buttons cannot be prepared (the draft is gone), the card
  without them is attached instead.
- **No flooding** (decided in AT-3209): all tasks of one answer share **one** card. The first task
  is shown with its buttons; from the second on the same surface becomes one `ObjectList` of every
  task of the answer, without buttons (one press locks a card, so buttons for several tasks on it
  would lock after the first). It stops at the list maximum (10); later tasks get no card and no hint.
  Events and drafts get one card each, at most 3 per kind per answer; a later call on the same event
  or draft replaces its card in place. The state lives per answer (keyed by the collector, reset when
  the run opens a new answer comment). Above that, an answer holds at most `MAX_TOOL_CARDS` (8).
- **No duplicates with `show_ui`**: when a card is attached, the result gets `cardShown`, one
  sentence such as "This task is already shown as a card under your answer with Done and Postpone
  buttons; do not call show_ui for it." No URL in it (a model pastes URLs into its answer). The
  `show_ui` schema stays as it is (it sits at its character budget).
- **Language**: the fixed words (button labels, "To:", "With …", "Open in calendar", the fallback
  text) come from the server table `functions/Assistant/noticeLanguage.js` (`card.*` keys, en/de/es),
  in the run's `language`, else the requester's `users/{uid}.language`. Host-action buttons still show
  the client's own `chat_ui_action_*` label in each reader's language.
- **No statistics card** (the optional Chart/Kpi): `get_project_happiness` and `get_inbox_days` are
  the only tools that return series, and both are private to the requester ("Project happiness
  entries are private to the requesting user"), while a card is read by every member of the chat.
  The model may still draw one with `show_ui` when the user asks for it.

Tests: `chatUiResultCards.test.js` (builders, languages, the merge and limit rules, channels, an
end-to-end press through `runChatCardAction`), the host-action and WhatsApp cases of
`chatUiToolCards.test.js`, and the "cards from tool results" block of `assistantHelper.test.js`.

**Task cards follow the task's workflow (AT-3241, 2026-12-08).** Karsten's report: a task card
under Anna's answer offered a blue "Erledigt" for a task whose project runs a workflow ("AI: please
build" → "Check what AI did" → …). `completeTask` runs `update_task completed: true`, which skips
every step (only delegated tasks were protected, by `TaskService.updateTask`). One rule set,
`functions/shared/taskCardWorkflow.js` (pure; the app imports it like `delegatedTaskWorkflow.js`),
decides where a task stands (`taskCardWorkflowState(task, workflow)`, workflow = owner's saved steps
plus delegation review: server `loadTaskWorkflow`, app `getDelegatedTaskWorkflow`) and which task
action fits it for a viewer (`taskCardActionFits`). Product decisions (Karsten, 2026-12-08):

- **Done only without a workflow**: no workflow in the project, a `direct` task or a subtask.
- **An open task with a workflow is handed to its first step**, like ticking its checkbox in the
  app: `startTaskWorkflow`, button "An „<step>“ übergeben", host line "(noch nicht erledigt)". It runs
  `moveTaskWorkflowStep` (the code of `move_task_workflow_step`: owner only, `humanTurn: true` because
  a person pressed it, `expectedStepId: 'open'`, `to` = the step the card named in `check.stepId`, so
  a reordered workflow refuses instead of skipping a step). `fromConversation` is the chat the card
  is in, unless that is the task's own chat.
- **While a step is active** (assistant's or a person's) the card shows the step and "Öffnen" only;
  review happens in the task. Postpone is kept only for that step's own human reviewer.
- **Live, also on old answers.** `ChatUiObjectCard` shows a status line under a task ("Workflow-Schritt
  „AI: please build“ · Anna arbeitet daran", "… · wartet auf dich", "Offen · nächster
  Workflow-Schritt: …") from the task it already watches. `ChatUiCard` draws a task button only while
  it fits the live task for the viewer (`ChatUiTaskActionGate`, `chatUiTaskWorkflow.js`); nothing is
  offered while the task loads or when the owner's workflow is not known to the app
  (`chatUiTaskLookups.js` returns null). A card with an outcome stays drawn as it was pressed.
- **Checked three times**: when a tool card is built (`attachTaskCard` picks the buttons), when a
  `show_ui` card is stored (`PREPARE` refuses `completeTask` on a workflow task and tells the model to
  use `startTaskWorkflow`), and at the press (`RUN` re-reads task and workflow; stale presses fail with
  `taskInWorkflow`, `taskHasWorkflow`, `taskNotYourStep`, `taskMoved`, `workflowChanged`,
  `onlyTaskOwner`). The MCP card view draws buttons disabled anyway.
- `show_ui` schema budget: adding the action needed trimming the description (7,999 of 8,000 chars).

Tests: `functions/Assistant/chatUi/chatUiTaskWorkflow.test.js` (rules, prepare, press, tool cards,
an end-to-end press through the real move), the AT-3241 block of `ChatUi/ChatUiCard.test.js`.

**Postpone picks the date; task actions are compact (AT-3243, 2026-12-09).** Karsten's report: a
task card under Anna's answer showed the task, then „„<task>“ erledigen“ + Erledigt and „„<task>“ auf
morgen verschieben“ + Verschieben, stacked, and Verschieben moved the task to tomorrow at once.

- **"Verschieben" on a card Button opens the app's Postpone popup** for that task
  (`chatUiPostpone.js`: `showSwipeDueDatePopup` + `setSwipeDueDatePopupData({ projectId, task })`
  with the live task from `ChatUiTaskActionGate`; `DueDateSinglePopup` is mounted globally in
  `RootView`). Opening and cancelling write nothing; the popup's own flow saves the due date (like a
  swiped row, due date only, not the observer/review date). The card calls no callable and records
  no `uiState`, so it stays open (Done still offered) and the history gets no `[… ran: …]` line for
  it. The stored `to: 'tomorrow'` and the server's `postponeTask` action stay: a ConfirmCard with
  postponeTask, WhatsApp buttons and cards pressed before still run it, and an old outcome is still
  worded "auf morgen verschieben". Feedback: "Verschoben auf <date>" / "Nach Irgendwann verschoben"
  under the card, read from the live task once its due date differs from the one the popup opened
  with (nothing while open or after cancel).
- **No line that repeats the task** (Karsten, 2026-12-09, also for "An „<step>“ übergeben"): a task
  button whose task is the ONE task ObjectCard on the card (the tool card) has no host line; the
  status line under the task and the button label carry the rest. Its `accessibilityLabel` still
  names the task. With no ObjectCard, several, or an ObjectList, the line stays: it is what tells
  which task a model-made button acts on. A Postpone line then reads „„<task>“ verschieben“ (never
  "tomorrow").
- **Side by side**: consecutive such buttons in a Column share one row (`chat-ui-task-actions`,
  `flexWrap: 'wrap'` + `columnGap`/`rowGap`), so they wrap on narrow widths.
- Not changed: the tool card still offers Postpone only while the task is due today or earlier
  (`attachTaskCard`). With a picker a task planned for later could get it too; that is a separate
  decision.

Tests: the AT-3243 block of `ChatUi/ChatUiCard.test.js` (popup opened with the task, nothing
written, cancel, picked date and Someday feedback, Done unchanged, row layout, accessibility, the
kept line on model cards and on two-task cards, an old pressed Postpone).

**A card's object opens the same way in every chat (AT-3317, 2026-12-17).** Reported on the iPhone
Duo: a tap on a generated task card did nothing; Karsten wants the cards to work in every chat, not
only in Assistant Mode. Decided with him: in Anna a card opens like an Anna link (beside the chat in
Both, otherwise the App view), and the task comment popup draws full cards, actions included.

- **Cause.** `ChatUiObjectCard` (ObjectCard and every ObjectList row) and an in-app `Link` were plain
  touchables that called `URLTrigger.processUrl` themselves. `AnnaShell.interceptLink` only sees
  `a[href]`, so in Anna only (a phone, the Duo's outer display, the chat-only view) the tap moved the
  app hidden behind the chat: the same defect AT-3316 fixed for task chips. The artifact card already
  was a real link (AT-3209), which is why artifacts opened and tasks did not.
- **One link for every card destination**: `ChatUi/ChatUiOpenLink.js`. On the web a `TouchableOpacity`
  with `href` (React Native Web renders `<a>`) at `getAppLinkOrigin()`, checked by
  `getSafeNavigationUrl`. Anna's capture handler takes the click first; anywhere else a plain click
  `preventDefault`s and runs the router (whose route still checks access, and the card itself is read
  with the viewer's own access as before); a modified click is the browser's. The card's buttons, forms
  and pickers are unchanged.
- **Hosts.** `ChatUiNavigationContext` runs before the router (the comment popup closes itself,
  `onNavigateAway`); `ChatUiOpenerContext` lets a host take the path instead. AnnaShell provides it
  around its `TaskChatPopup`, which sits outside the shell's click capture (AT-3244), so a card in
  that popup closes it and opens through `present` like the popup's "Open chat"
  (`openChatUiPathFromPopup`); a path Anna does not open goes to the router.
- **The comment popup draws cards** (`Comment` via `CommentsList`, which passes the chat: `users` is
  the `contacts` collection, and no card while the answer is loading). `ChatUiMessageCards` is the one
  renderer for MessageItemBody and the popup (tool cards, then the model's card; MCP-stamped cards on a
  member's comment). In the popup the cards sit on a `colors.Surface` panel inside the navy bubble,
  and that bubble takes the bubble maximum width (`CHAT_BUBBLE_MAX_WIDTH`), else titles were cut to a
  word beside "Open".
- **Gotcha: the popup composer's focus.** On the desktop popover the focused composer shows its tool
  row. A `mousedown` on a card blurred it, the row folded, the thread moved about 64px under the
  pointer and the `click` landed elsewhere (nothing happened). The cards panel `preventDefault`s
  `mousedown` (`keepComposerFocus`) except on text fields.
- Not changed: a Link to a path Anna does not open (e.g. settings) still goes to the router in Anna,
  as before.

Tests: `ChatUi/ChatUiOpenLink.test.js`, the AT-3317 blocks of `Comment.test.js`, `CommentsList.test.js`
and `AnnaShell.test.js`, `ChatUiCard.test.js`, and `browser-tests/at3317` (`--expect-broken` with a
build of the old code reproduces the defect).

**Cards outside the thread** (2026-12-03). Only the app's thread draws cards; every other surface
reads text, and an answer may be a card with little or no text. One rule set, in
`functions/Assistant/chatUi/chatUiText.js` and its app twin
`components/ChatsView/ChatDV/EditorView/ChatUi/chatUiText.js` (functions cannot import app code):
the answer text first and whole, then each card's `fallbackText` it does not already contain (the
model's card first, then the tool cards), and "Sent a card" (`chat_ui_preview_card`, localized in
the app) when nothing else may be shown. Never the card JSON.

- **Who may read a fallback.** The model's card: everyone who reads the thread (model-written like
  the text, and the card shows the same). A tool card: only the person the run worked for
  (`assistantRun.requestUserId`, or `requestUserId` while the answer is written), because its
  fallback names an object read with their access (an artifact's title, later a task, an event, a
  Gmail draft) and the thread shows other readers "Not available". A surface counts as the owner's
  when every reader is the owner (`chatCardAudience`): a push to them alone, a chat whose STORED
  `isPublicFor` names only them (the request's copy is not trusted), their own get_chats. Unknown
  owner means other members.
- **Outcomes** (get_chats only) use the history's words (`outcomeText` in `chatUiState.js`, the
  same function as `[Tina chose: …]`). For a reader other than the owner a personal action
  (mailbox, calendar, daily plan) is generic: "Karsten ran: send an email → done", without the
  draft, event or plan and without the error. A tool card such a reader may not see is
  `{ kind: 'toolCard', tool, hidden: true }` with no text and no outcome.
- **Where.** Server: the push (`notificationText` from `getAnswerTextsOutsideThread` in
  `storeChunks`, audience = followers) and WhatsApp's copy of it, `commentsData.lastComment` of the
  chat and of the parent object (audience = the chat), the search digest `cleanComments` (both
  builders, audience = the chat's `isPublicFor`), get_chats for MCP and assistants
  (`ChatRetrievalService`, extra `cards` on a message; `text` stays the stored text), `ask_assistant`'s
  `answer`, the menubar's last comment and thread. App: the unread previews in the chat list,
  Chats > Unread, the last comment on My Day (`useLastCommentPreview`), Anna's activity rows.
  Chat email notifications carry no comment text, so nothing changes there.
- **The bulk search reindex dropped every chat's digest** until this change: `parseObject` mapped
  the finished chat record a second time without `cleanComments` and `commentsData`, so a backfill
  indexed chats with an empty `cleanComments` and `cleanLastComment`. It now keeps the record
  (`functions/searchChatCards.test.js`).
- Not covered: outcomes do not update `lastComment` (a reply posts its own message; an action
  writes only `uiState`), and wiki/profile ingest reads `commentText` only.

**Size and eval.**

- **Never deferred behind tool search** (`NEVER_DEFERRED_TOOL_NAMES`). In the first local run it was
  deferred and the model answered with a numbered list; nobody searches for a UI tool. The price: the
  schema rides along on every app chat request. Measured with `runChatUiEval.js --measure` on
  2026-12-03: 1,090 extra input tokens on the GPT models (731 before catalog v1) and 2,620 on DeepSeek
  V4.1 Flash through OpenRouter (1,508 before), above the ~2,000 budget there. The per-action
  arguments are one line of the description instead of a schema each. Trim the description before
  adding components, or move the catalog guide into a skill (proposal 4.6).
- **One schema per component** (`anyOf` in `chatUiContract.js`), not one item type with every
  property optional. With the shared type DeepSeek V4.1 Flash mixed properties across components and
  produced a valid card 75% of the time (92% after one repair); per component it was 100%.
- **Eval** (`functions/Assistant/chatUi/eval/runChatUiEval.js`, 18 scenarios × 2, flat shape,
  2026-12-03, catalog v1): valid on the first try / after one repair, with 0 invented ids for every
  model: GPT 6.2 Sol 100% / 100%, GPT 6.1 Terra 100% / 100%, GPT 6 Luna 97% / 100%, DeepSeek V4.1
  Flash 97% / 100%. In the run before, every model failed the "new task" form the same way: all four
  left the name out of `createTask` and put a required `name` field on the Form, so the catalog now
  accepts exactly that. Validator errors name the path and the fix, so one repair is enough.
- Local test: cards are on without any setup. To test the kill switch, write
  `{ enabled: false, userIds: [...] }` to `chatUiSettings/rollout` via the emulator REST API.

## Reading chat documents (2026-12-16)

In a DCDS topic the 8,000-character preview ended on page 3 of 101, in the table of contents.
The details the user wanted were on pages 12, 31 and 36. Keep the comment small. The existing
`get_chat_attachment` permission now also grants `search_chat_document` and `read_chat_document`.
The base instructions name them so hosted tool search keeps both directly callable. The binary
handoff to external tools stays separate.

- `assistantHelper.js` resolves the original user message again for every read, including legacy
  previews. In-app calls use the runtime thread. An MCP client must supply the thread and message
  identifiers and pass `assertObjectAccess`. The two MCP settings switches are independent.
- `chatDocument.js` keeps a bounded per-instance text cache for ten minutes. A miss reads the
  original through the existing Storage guard (20 MiB). Only the preview and metadata go on the
  comment. PDF text extraction reports partial coverage above 1,000 pages or 2 million characters.
  Office and text results use numbered sections, with the existing Office parser limits.
- For summaries, overview excerpts provide orientation. Follow `next` in text mode to cover the
  full document. Reads stay under the latest tool result budget. Normal research compaction also
  preserves one overview to prevent losing later pages during a long series of reads.
- `chatPdf.js` uses PDFium from the Functions package for both text and individual rendered pages.
  Blank pages retain their numbers. Search only sees extracted text. The model can inspect scans
  and diagrams with image mode. Page images travel as image parts outside tool JSON.

Coverage lives in `chatDocument.test.js`, `assistantHelper.test.js`, `assistantResearchGuard.test.js`
and `toolSchemas.test.js`.
