# MCP server, browser agents, MCP/assistant tool parity

Moved out of the root `CLAUDE.md` (2026-11-09); the index there says when to read this file.

## An MCP client acts in the user's name, and says so

Claude, Codex and other MCP clients have no account of their own: every MCP tool runs as the
OAuth-authenticated user (`assistantId = null`), so `creatorId` / `lastEditorId` is the user, which
is right for access and ownership. Two things were wrong with that and both are fixed by one marker,
`{ via: 'mcp', viaClient: 'Claude' }` (`functions/shared/mcpActor.js`): the app could not tell the
agent's work from the user's own, and the user was never notified of it, because every fan-out skips
the actor. The marker is stamped on feeds (`generateFeedModel`, both copies), comments and their
chat/push notifications (`TaskCommentService`), wiki revision authors, artifact versions and
their history events (`commitArtifactVersion({ actorChannel })`, `setArtifactDataAccess`), and the
`lastEditorVia` of a task or an artifact (bound to `lastEditionDate`, because the app writes
`lastEditorId` without knowing to clear it; the artifact update trigger reads it to label a rename). The app renders it as "Karsten Wysk (via Claude)" (`utils/mcpActorLabel.js`,
`getFeedCreatorPresentationData`); readers must keep using the user's id for avatar and navigation.
Every notification path that skips the actor keeps the actor when the marker is present:
`increaseFeedCount`, `TaskCommentService.addComment`, the wiki feed and the WhatsApp initiator guard
(`initiatorVia`). An MCP `update_task` comment is therefore not silent, unlike an assistant's.

`viaClient` comes from the `clientInfo.name` the client sends with `initialize`, remembered on its
`oauthTokens` / `oauthRefreshTokens` documents (`mcpClientName`, carried over on refresh), and is
only ever one of the labels in `MCP_CLIENT_LABELS` — a client's self-description is rendered to every
project member, so an unknown name is shown as "via MCP", never verbatim. Production clients report
`codex-mcp-client`, `Anthropic/ClaudeAI`, `claude-code`. A token from before this shipped is labelled
once its client next initializes. A new MCP-reachable tool that writes feeds or comments gets the
marker for free if it builds its actor with `getAssistantFeedUserForTool(..., toolRuntimeContext)`.
Pinned by `functions/shared/mcpActor.test.js`, `functions/MCP/mcpClientAttribution.test.js`,
`functions/Feeds/globalFeedsHelper.mcpActor.test.js` and the MCP cases in `TaskCommentService.test.js`.

**MCP can set up a workspace, and nothing else configures one over MCP.** Seven MCP-only tools in
`functions/MCP/mcpWorkspaceSetupTools.js` let a client set up a working structure for the user:
`create_project` (optionally with contact statuses), `add_contact_statuses`, `create_assistant`,
`update_assistant` (name, description, instructions, model, Tools Access, project assistant),
`create_assistant_task` (a recurring prompt the assistant runs for the caller), `get_assistant_tasks` and
`update_assistant_task` (prompt, name, rhythm, start, WhatsApp, goal, pause/resume for the caller). The
tools are shared with assistants (see "MCP and assistant tools offer the same features" below):
`update_assistant` is MCP's side of `update_assistant_settings`, the other six run the same handlers
for an assistant. Three rules keep agents from making a mess:

- **Idempotent by name.** A second call with an existing project, assistant or task name returns
  the existing object (`alreadyExisted: true`) instead of creating a duplicate.
- **Capped per user per day.** The caps are in `DAILY_LIMITS`; the counter lives at
  `users/{uid}/private/mcpWorkspaceSetupQuota`.
- **No more than the app's own screens allow.** Tools Access keys come from a copy of `toolOptions.js`
  (`ASSISTANT_TOOL_KEYS`, pinned by `__tests__/MCP/mcpWorkspaceSetupToolKeysParity.test.js`), and models
  from `SELECTABLE_ASSISTANT_MODELS`.

The documents are built field for field like the app's own forms (`getNewDefaultProject`,
`getNewDefaultAssistant`, `PreConfigTaskModal`). An assistant task stores its start the same way the
form does: the UTC instant of the local start, the local `HH:mm` and the offset. Every change writes
its Updates entry (see "Every change made over MCP shows in Updates" below); `onCreateProject` still
runs. Assistant tasks are `direct` mode only. Each tool
is its own switch under Settings → MCP. Pinned by `functions/MCP/mcpWorkspaceSetupTools.test.js`.

A scheduled assistant task runs on its own copy of the instructions (`aiSystemMessage`, copied at
creation and preferred over the assistant's `instructions` at run time), so changing an assistant's
instructions alone would never reach its schedules. `update_assistant` therefore also rewrites the
copy of every task of that assistant whose copy still equals the OLD instructions; a task whose copy
somebody edited keeps it. Tool changes keep list entries that are not Tools Access keys (written by
older app versions), and a call that changes nothing writes nothing and spends no quota.

`update_assistant_task` keeps the stored start date when only `startTime` changes: the start date is
the anchor of the rhythm (a weekly task runs on that date's weekday), and `buildSchedule` would
otherwise default it to today. The rhythm is stored per user (`recurrenceByUser`) next to the task's
default and follows the caller; pausing removes the caller from `activatedUserIds` and
`recurrenceByUser`, the same fields the scheduler (`assistantRecurringTasks.js`) reads on every tick,
so nothing else has to be recomputed. Edits carry `lastEditedVia`. Pinned by the
`get_assistant_tasks and update_assistant_task` block of `mcpWorkspaceSetupTools.test.js`.

**A scheduled assistant task can file its runs under a goal.** `parentGoalId` on the scheduled task
(set with `create_assistant_task` / `update_assistant_task`, a goal of the same project the caller
can see) makes every run create its task with that goal, through the same fields `create_task` uses
(`buildTaskParentGoalFields`: id, the goal's audience, lock key) plus `skipAutomaticGoalRouting`, so
the goal router does not refile it (`Assistant/scheduledTaskGoal.js`, called from
`ensureTaskChatExists`). A goal that is gone or not visible to the activator is skipped and the run
happens unfiled. A goal
whose milestone is done keeps receiving runs until the goal is changed. Pinned by
`Assistant/scheduledTaskGoal.test.js`, the `scheduled task goal` block of
`assistantRecurringTasks.test.js` and the `goals of scheduled tasks` block of
`mcpWorkspaceSetupTools.test.js`.

**`projectAssistant` on `create_assistant` / `update_assistant` makes an assistant the project
assistant** the way the assistant's "Default" switch in the app does (`setAssistantLikeDefault`):
`projects/{id}.assistantId` plus `isDefault: true` on it and `false` on the project's other
assistants. `false` clears both when the assistant is the current one. Only assistants of the project
itself, not global ones, and no "changed project assistant" Updates entry (the client writes that one;
the setup tools write no feeds). Pinned by the `project assistant` block of
`mcpWorkspaceSetupTools.test.js`.

## Every change made over MCP shows in Updates (decision 2026-11-09)

**Rule:** a change an MCP client makes to Alldone data writes an Updates (activity feed) entry, and
because MCP and assistant tools run the same code, so does the same change made by an assistant (the
actor is then the assistant). Over MCP the actor is the user with the MCP marker, so the line reads
"Karsten Wysk (via Claude)". **Not entries:** private user memory, comments (they show as comments
already) and sign-in data. **Gmail and Calendar actions are entries**, visible to the members of the
project the connection belongs to (Karsten's choice over "only me"): subject or title, recipients or
attendees, labels and times, never a body, an event description or Bcc. A new tool that writes must
write its entry too; leaving one out needs a reason in this section.

Where the entries are written, all best-effort after the change (a failed entry is logged and never
fails the change), each loading the feed state first like `Goals/goalToolFeeds.js`:

- **Assistants and projects** (`Feeds/workspaceChangeFeeds.js`): project created, contact statuses
  added, project assistant switched, assistant created (the person who asked follows it), one entry
  per changed assistant field (name, description, picture, instructions, model, temperature, voice,
  delegation description, Tools Access) from `update_assistant` and `update_assistant_settings`
  alike, heartbeat settings, scheduled assistant tasks created or changed (on the assistant). A
  global assistant gets none, as in the app. Callers in `assistantHelper.js` pass `getFeedUser`, so
  the actor is looked up only when an entry is written.
- **Contacts and moves**: every field `update_contact` changes (`contactUpdateHelper.js`), a contact
  created on the fly ("added", `resolveContactTarget` takes `feedUser`), task and note project moves
  over a tool (their existing "moved" entries, now with the tool's actor), and the global user
  description (on the user in the default project).
- **Goals, milestones, OKRs, wiki**: goal date and scheduling changes (`FEED_GOAL_MILESTONE_CHANGED`),
  milestones and OKRs on the project (`Feeds/projectEntryFeeds.js`, which narrows a private entry to
  its audience; an OKR's later privacy change rewrites its entries in
  `onUpdateOkrAccessProjectionSecondGen`), and wiki sources (documents, saved knowledge) as
  `FEED_WIKI_SOURCE_CHANGED` lines on the wiki that carry **no** title or text, for the same reason
  wiki revision lines carry none.
- **Gmail and Calendar** (`Feeds/integrationToolFeeds.js`, one hook in `executeToolNatively` after a
  successful tool result, so the email line, booking and labeling sync, which call the helpers
  directly, write nothing): `FEED_PROJECT_EMAIL_ACTIVITY` / `FEED_PROJECT_CALENDAR_ACTIVITY` on the
  connection's project. Only the mailbox owner gets the unread badge. Repeated single-email changes
  within 10 minutes are merged into one entry with a count (state at
  `users/{uid}/private/integrationActivityFeed`).
- **Artifacts**: see the artifacts section.

Feed types are the same value on the server (`functions/Feeds/FeedsConstants.js`) and the web
(`components/Feeds/Utils/FeedsConstants.js`), where a new type joins its kind's `FEED_<KIND>_TYPES`
list so it is routed and rendered (`RegularFeed`, "<actor> <entryText>"). `get_updates` keeps its own
map (`EVENT_TYPE_TO_OBJECT_TYPE` in `shared/UpdateRetrievalService.js`);
`UpdateRetrievalServiceFeedTypes.test.js` fails when a web type is missing there, which is how
`FEED_PROJECT_HAPPINESS` and `FEED_ASSISTANT_TEMPLATE_SYNCED` were found unmapped.

## Browser agents use the MCP tools through the signed-in page (AT-2871)

Assistants that cannot add a custom connector but can drive a browser (Gemini in Chrome, Claude in
Chrome, ChatGPT agent, Comet) get the same tools in a signed-in Alldone tab, on two surfaces:
**native WebMCP** (`document.modelContext.registerTool`, with `navigator.modelContext` as the
deprecated alias) and **`window.alldone`** (`listTools`, `callTool`, `tools.<name>(args)`, `help()`)
for agents that only run JavaScript. `utils/browserAgent/browserAgentApi.js` implements both, and
`components/BrowserAgent/BrowserAgentApiBridge.js` mounts them in the logged-in tree. Neither has
tools of its own. Both call the existing `/mcpServer` (same origin, through the hosting rewrite) with
the user's Firebase **ID token**, which `getAuthenticatedUserFromToken` already accepted. So
membership, visibility, Settings → MCP (master switch and per-tool opt-outs) and rate limits apply
unchanged, and nothing works signed out. The bridge sends `X-Alldone-Mcp-Client:
alldone-browser-agent`. The server honours that header **only for an ID token** (an OAuth token
keeps the name it reported in `initialize`), labels writes "via Browser agent" (`mcpActor.js`), and
refuses the bridge when `users/{uid}.browserAgentToolsEnabled === false` (Settings → MCP → "Browser
agents", on by default). The header is not a security boundary: a page that omits it is ordinary MCP
with the user's own rights.

Three things to know. **WebMCP is not a standard yet.** It is a W3C Community Group draft, and Chrome
149–156 expose it only to origins with an **origin-trial token**: paste one per host into
`utils/browserAgent/webMcpOriginTrial.js`, or the API does not exist and only `window.alldone` works.
**ID tokens are JWTs whose first characters are identical for every user**, so the rate limiter's
`client:` key (a token prefix) used to put every browser session into one bucket. JWT-shaped tokens
are now hashed (`getClientIdFromRequest`). **Discovery** is `/llms.txt` (`web-bundler/static`) plus
an `ai-agent-api` meta tag and the `data-alldone-agent-api` attribute. An agent that only fetches
URLs and cannot use a signed-in browser still needs the OAuth connector. Pinned by
`utils/browserAgent/browserAgentApi.test.js`, `components/BrowserAgent/BrowserAgentApiBridge.test.js`
and `functions/MCP/mcpBrowserAgent.test.js`.

**An agent that cannot find the API cannot use it, and the first version was hidden from every
check an agent actually runs (AT-2890).** `window.alldone` was installed with `Object.defineProperty`
and no `enumerable: true`, so `Object.keys(window)`, the first thing Claude in Chrome tried, did not
list it. The meta tag is in `<head>`, which is neither in the accessibility tree nor in the page
text, and on the login page there was nothing at all. So Claude reported that the page had no API.
The API now announces itself on every channel an agent reads, and none of them carries more than
the page already shows. `window.alldone` is enumerable and exists in **every** state: `ready`, plus
`loading` / `signed_out` stubs that have no tools, make no request, explain themselves in `help()`
and resolve `whenReady()` with the real API once a session installs it. `BrowserAgentApiBridge` is
therefore mounted for the whole app in `AppContent` (`sessionReady` replaces the old mount
condition), and `resolveBrowserAgentPageState` decides the state. A user who switched browser
agents off gets **nothing**, not a stub, once their user document is known. During boot a loading
stub can appear briefly, because the account is not known yet.
`Object.keys(alldone.tools)` lists the tool names once `listTools()` has loaded them, and the proxy
only turns snake_case names into calls, so `then`, `toJSON` and `constructor` never call a tool.
There is one `console.info` line per page and state, and the loading stub stays silent. There is
also a JSON manifest, `<script type="application/json" id="alldone-agent-api">`, with the state,
usage and WebMCP outcome but no tool or user data, plus `data-alldone-agent-api-state` on `<html>`.
Native WebMCP is still off in production until origin-trial tokens are registered (see
`webMcpOriginTrial.js`).

**Every agent surface tells the agent that Alldone is the system of record (AT-2832).** Durable work
state and results go into Alldone objects (find and update the existing task or note, comment
progress and results on the task, longer results in a note or artifact, no duplicates, nothing for
throwaway steps) instead of living only in the agent's memory. The same guidance sits in four
places that cannot share code: `/llms.txt`, `SYSTEM_OF_RECORD_INSTRUCTIONS` / `_SUMMARY` in
`browserAgentApi.js` (`help()`, the stubs and the manifest's `systemOfRecord`; the summary names no
tools because the manifest never does), the `ai-agent-api` meta tag, and the MCP `initialize`
instructions (`functions/MCP/mcpAgentInstructions.js`). Keep them in step, and name only tools the
MCP server serves: `mcpServerSimple.test.js` checks every tool the MCP text mentions against
`tools/list`. Keep the complete MCP `instructions` within 512 characters, including authentication
and permission guidance: connected clients may truncate longer text. Both GET discovery and
`initialize` return the same compact text; the test checks the length and equality of both.

## Public booking pages are an agent entry point without an account (AT-3161)

Anybody can point an AI agent at a booking link (`/meet/<slug>`) and let it find times and book, with
the same reach as the page's own form and nothing more. This is the one agent surface that is not
the signed-in `/mcpServer`: it has no identity, so it gets no Alldone data, only the page's three
operations in `functions/Booking/publicBooking.js` (`getPublicBookingPageInfo`, `findPublicSlots`,
`bookPublicMeeting`, transport-free `{ status, body }` with a machine-readable `code`). Every surface
runs those three, so validation, limits and the double-booking lock cannot drift apart:

- **REST**, unchanged routes: `/api/booking/page/<slug>`, `/slots`, `/book`.
- **MCP**: `/api/booking/mcp/<slug>` (tools bound to the page) and `/api/booking/mcp` (`slug` in every
  call), stateless Streamable HTTP with JSON answers, no auth (`publicBookingMcp.js`). Tools
  `get_booking_page`, `find_available_times`, `book_meeting`; instructions under 512 characters.
- **Browser**: on the page, `window.alldone` in state `public_booking` plus WebMCP, built from the
  same pieces as the signed-in bridge (`utils/browserAgent/publicBookingAgentApi.js`, installed by
  `MeetingBookingPage`). It is an anonymous MCP client of the endpoint above and never reads a
  Firebase token. `BrowserAgentApiBridge` stands aside on a public page (`publicPage` from
  `AppContent`); before, an agent there got a "sign in" stub, or an endless "loading" one because
  Firebase never starts on that page. Opened inside the app, the page leaves a signed-in user's own
  `ready` API alone.
- **Discovery**: `/meet/<slug>/llms.txt` (hosting rewrite to `bookingApi`, `publicBookingAgentDocs.js`;
  the host's display name is flattened to one line), a section in `/llms.txt`, the `ai-agent-api`
  meta tag, and a visually hidden hint inside `#root` in `index.html` for agents that only fetch the
  URL and get the SPA shell (React replaces it on first render). The service worker never answers
  `/api/booking/` or `/meet/*/llms.txt`.
- **For visitors** (visible): a compact, always visible "For AI agents" info box under the page heading
  (`BookingAgentHint` in `MeetingBookingPage.js`, `role="note"` labelled by its title): one line on who
  can use it (agents connected to Alldone or with MCP), the prompt as a three-line
  preview (the full text is in the DOM, is what gets copied, and is shown whole after a failed copy) and
  one secondary "Copy prompt" button, its only action. Not shown on an inactive page. It replaced a
  "Book with your AI agent" expander (button + chevron, Karsten's first choice "top, collapsed"): agents
  driving the page with `browser_*` read that as a booking action, tried to open it and stopped at the
  browser approval gate (Karsten, 2026-11-26: "compact info box"; the label stays neutral, no "book").
  Right under it a "For humans" note (`BookingHumanHint`, same note style, no action, also hidden on an
  inactive page) says the visitor can pick and book on the page itself; the follow-up also dropped
  "Not every chatbot can do this." from the agent box (Karsten, 2026-11-26).
  The prompt (`bookingAgentPrompt.js`, key `Booking agent prompt`, in the page language) links
  `getAppLinkOrigin()` + `/meet/<page.slug>` and ends with `/api/booking/mcp/<page.slug>`: the origin
  the page runs on and the canonical slug, never a fixed host; each URL ends its line. It tells the
  agent to use `get_public_booking_page` / `find_public_booking_times` / `book_public_meeting` directly
  and not the browser, to use its context and the visitor's calendar _if connected_, to propose one slot
  with date, time and time zone and to book only after the visitor confirmed exactly that slot; without
  the tools, to say "connect Alldone or refresh its tools", or to use the page's public MCP server. Kept
  short (about four sentences besides the links, `bookingAgentPrompt.test.js`). `copyBookingText`
  reports failure (the shared `copyTextToClipboard` swallows it), so "Copied" only shows when the copy
  worked.

Rules the operations enforce for every caller (the web page included): availability is computed in
the **host's** timezone (the caller's zone used to move the working hours; it is now display only:
`displayStart`/`displayEnd`, and the visitor's confirmation mail); nothing in the past is offered or
booked (the engine had no "now" clamp); a duration the page does not offer and an unknown timezone
are refused instead of silently replaced; slot ranges are capped at 31 days (the constant existed,
unenforced) and lookups are rate limited per IP and page (`consumeSlotLookupQuota`, hourly buckets
in `bookingRateLimits`). Bookings of one host run under a lease lock (`bookingLock.js`,
server-only `bookingLocks/{sha256}`, 90 s lease, waits up to 15 s, else `code: busy`), and inside it
the bookings stored in the last 15 minutes (`startMs`/`endMs`, buffers applied) are checked too,
because free/busy can lag behind an event inserted a moment ago; older ones are left to the calendar,
so a host who deletes a booked event gets the slot back. An `idempotencyKey` (stored only as a hash) makes an agent's
retry return the first booking without a second event, mail or quota; a key reused for another slot
is refused. Bookings carry `bookedVia` (`web` when the page's own client says so, `api`, `mcp`,
`browser_agent`); it is a label for the host (event description, "Booked via" row in the host mail),
never an access decision. Karsten's decisions (2026-11-26): agent bookings confirm at once like the
web form, and the agent surfaces are on for every active booking page with no extra setting.
Pinned by `functions/Booking/*.test.js` (`publicBooking`, `publicBookingMcp`, `publicBookingAgentDocs`,
`bookingLock`, `bookingRateLimit`, `bookingSettings`), `utils/browserAgent/publicBookingAgentApi.test.js`,
the agent block of `MeetingBookingPage.test.js` and `BrowserAgentApiBridge.test.js`.

**A connected agent books someone else's link from its own tool list (AT-3161 follow-up, 2026-11-26).**
The surfaces above all need the agent to find a second, anonymous server or to sit on the page. An
agent connected to Alldone (ChatGPT/Claude via `/mcpServer`, `window.alldone` in a signed-in tab, an
in-app assistant) did neither: Karsten's agent got the prompt with `/meet/karsten-wysk`, checked his
calendar with `find_calendar_availability`, found no booking tool in its list and fell back to the
`browser_*` tools, whose approval gate stopped it at the "Book with your AI agent" expander. Nothing was
booked. Now three shared tools sit in `MCP_DELEGATED_ASSISTANT_TOOLS` and, for assistants, behind one
Tools Access key `public_booking` (default on, like `create_calendar_event`): `get_public_booking_page`,
`find_public_booking_times`, `book_public_meeting` (`functions/Booking/publicBookingToolSchemas.js`,
executor `publicBookingTools.js`). They take `bookingUrl`, the link as the user pasted it, or the slug;
only links of this environment's hosting host are accepted (`foreign_booking_link` otherwise, since a
slug is looked up in this project's `bookingPages`). They run the three operations of `publicBooking.js`
and add only the user they act for:

- **Host vs. visitor.** The host's free slots come from `findPublicSlots` (page rules unchanged); by
  default (`matchMyCalendar`) each is checked against the caller's OWN connected calendars, busy timings
  only, through `loadCalendarBusyIntervalsForUser` (extracted from `find_calendar_availability`, same
  Google + Microsoft reads). `visitorCalendar.checked` / `availability: free_for_host_and_user` say when
  that happened; no calendar, or one that cannot be read completely, returns the host's slots as
  `host_only` with a reason, never as mutual. The visitor's working hours and minimum free time are not
  applied (only real conflicts are), `displayStart`/`displayEnd` are in the visitor's zone.
- **Defaults from the account**: name, email, IANA timezone (`get_public_booking_page` shows them as
  `you`, plus `ownPage` when the link is the caller's own). An explicit `visitorName`/`visitorEmail` wins.
- **Booking** needs `confirmedByUser: true`; an assistant additionally needs a turn the user typed
  (`isHumanTurn`, as for `move_task_workflow_step`), so an email, heartbeat or workflow prompt never
  books. Reads work in any turn. A missing `idempotencyKey` is derived from user, page, slot and email,
  so an agent's retry replays the first booking. `bookedVia` is `alldone_mcp` or `alldone_assistant`.
- **Rate limits** use the account as the "ip" bucket (`alldone-user:<uid>`), since there is no client
  IP behind `executeToolNatively`; page and recipient buckets are unchanged.
- **No Updates entry**: the booking changes nothing in the caller's workspace (the event goes into the
  host's calendar, the record into the host's `users/{host}/bookings`), and the host is told by mail and
  the "Booked via" row, as for every public booking.

Discovery: the tool descriptions say "instead of opening the booking page in a browser" and that the
two reads are read-only; the MCP `initialize` text is at its 512-character limit and stays unchanged.
`/meet/<slug>/llms.txt` (the connected-agent section comes first), `/llms.txt`, the `ai-agent-api` meta
tag, the hidden `#root` hint and the page's `alldone.help()` point connected agents at the three tools,
say "do not click the page" and what to do when the tools are missing. A client that cached its tool
list must reconnect / refresh tools to see them.

**Why the agent still clicked after !961 went live (checked 2026-11-26, not guessed).** Production logs
of `mcpserver` for the run in Karsten's screenshot (11:52 to 11:53 UTC, revision `mcpserver-01181-yip`, which
serves the three tools): client `openai-mcp/1.0.0 (Codex)`, calls `browser_navigate` to the page,
`find_calendar_availability`, then `browser_click` twice (the expander, approval-gated). No booking
tool was called, and no `tools/list` response from that client appears in the logs since 2026-11-19, while
it re-sent `initialize` before every call: it worked from a tool list fetched before the tools existed.
Karsten's account has no `mcpDisabledTools`, so nothing was filtered server-side. A server cannot push a
new list to a stateless HTTP client, so the fixes are on our side of the line: (1) the page no longer
has a control that looks like booking; (2) the prompt names the tools and rules out the browser; (3) a
COMPLETED `browser_*` step on a `/meet/<slug>` page of this environment carries `bookingPage` (tools,
link, "do not click", "if the tools are missing, ask the user to refresh/reconnect the connector or
enable them") via `attachBookingPageBrowserHint` (`Booking/publicBookingLink.js`, called in
`executeToolNatively`). Approval-gated, refused and failed steps are returned untouched, so the hint is
never a way around the browser's own checks. (4) `tools/list` now carries MCP annotations for the three
tools (`PUBLIC_BOOKING_MCP_ANNOTATIONS`): reads `readOnlyHint: true`, booking `readOnlyHint: false`,
`destructiveHint: false`, `idempotentHint: true`. `window.alldone` derives the same from its name
rules (`getToolAnnotations`).

**Trust boundary of `confirmedByUser`.** It is the agent's statement, not proof that a human agreed. Over
MCP the server cannot see the conversation; between a model and a booking stand the client's own
approval of a non-read-only call (if the client asks before such calls; the annotation tells it which
ones), the tool description and the copied prompt. For an assistant the server also knows the turn was
typed by the user (`isHumanTurn`), not that the user confirmed that very slot. What the server guarantees
whatever the caller claims: the page's rules, a slot free for the host at booking time, one booking per
slot and idempotency key (a key reused for another slot is refused), the host lock and recent-bookings
check against two visitors taking one slot, account rate limits and "Booked via" for the host.

Pinned by `functions/Booking/publicBookingTools.test.js` (the whole flow on the real booking stack
with only Google Calendar, event creation and mail stubbed), `functions/MCP/mcpPublicBookingTools.test.js`,
the `public booking link tools` block of `assistantHelper.test.js`, `toolSchemas.test.js`,
`toolOptions.test.js` and the signed-in block of `browserAgentApi.test.js`. End to end:
`functions/MCP/mcpPublicBookingFlow.test.js` drives a scripted agent through the real MCP server and the
real `window.alldone` JSON-RPC client (`createMcpSessionClient`) down to the booking stack on a fake
Firestore (reads without confirmation, refusal without it, booking the confirmed slot, a changed slot,
retries, two visitors on one slot, Settings → MCP switch, the browser hint). It proves what the server
does for a well-behaved agent and refuses from any agent; it is not a test of a real model or client.
`Booking/publicBookingLink.test.js` pins the browser hint.

## The alldone.team specialists are assistant templates

Connor Consultant (Story Builder), Judy Job and Ricky Returns (Property Screener) are added to a
project like any template: "Add assistant" lists them in their own "alldone.team specialists"
section. They are not hand-made. `syncAlldoneTeamSpecialistsSecondGen` reads
`alldone.team/mcp/specialists` hourly (alldone.team publishes it from `CHAT_APPS`) and keeps one
template per specialist in `globalProject` under a fixed id (`alldone-team-<app>`), marked
`externalSource: { provider: 'alldone.team', appId, family, available, contentHash }`
(`functions/Assistants/alldoneTeamSpecialists.js`). The sync owns only what it derives from the
catalog (name, description, avatar, instructions, its MCP server entry, `externalSource`) and
writes only when that changed; model, tools and heartbeat stay the administrator's. A specialist
alldone.team stops offering is marked `available: false`, not deleted, so existing copies keep
working while the list stops offering it. Template changes reach project copies through
`templateSync` like every other template. Each specialist's tool pages (the catalog's `tools`: Connor's Story Planner
and Story Builder, Judy's Job Radar, Ricky's Property and Stock Screener) are kept as pre-configured
`iframe` tasks of the template (`assistantTasks/globalProject/preConfigTasks/alldone-team-<app>--<tool>`,
marked `externalSource`), so a person launches the tool from the assistant; the pages switch to embed
mode inside alldone.app by themselves. Adding the specialist copies them, `templateSync` carries
later changes and removals into existing copies, and tasks an administrator adds to the template by
hand are left alone. Only alldone.team URLs are accepted, because IframeModal hands the framed origin
the person's alldone.app token.

Each specialist's tools come from ONE managed MCP server entry: alldone.team/mcp with
`authType: 'alldone_app'`, so every call runs as the person talking to the assistant (their own
alldone.team data, their Gold per action) and no token is stored on the assistant, plus
`appIds: [family]`, so Connor sees only Story Builder's tools. `serverAllowsMcpTool`
(`functions/Assistant/mcpAppGroups.js`) applies that filter to assistant runs and to MCP app views
alike. The entry carries `managedBy: 'alldone.team'` (`functions/Assistants/managedMcpServers.js`):
it always follows the template in `templateSync` (a server a copy added next to it is kept and
never turns a template change into a review conflict), the connect/disconnect callables refuse to
touch it, and the MCP servers modal shows it without remove or on/off controls. Pinned by
`alldoneTeamSpecialists.test.js`, the specialist block of `templateSync.test.js`,
`mcpAppGroups.test.js`, `mcpAppViews.test.js`, `mcpAssistantConnect.test.js` and
`components/UIComponents/FloatModals/AddAssistantModal/specialistTemplates.test.js`.

A VM run gets the specialists' tools too, whichever assistant started it: `vmMcpProxy` offers
every specialist entry of the project to the run, as the requesting user, without any token in the
sandbox (AM-1317, details in `vm.md`).

## Goals, milestones and OKRs can be written by assistants and MCP clients (AT-53)

Five tools follow the create_task/update_task pattern: `create_goal`, `update_goal`,
`update_milestone`, `create_okr` and `update_okr`. Each is its own Tools Access key (default on, like
create_task) and its own switch under Settings → MCP. The logic lives in
`functions/Goals/goalToolService.js` and `functions/OKRs/okrToolService.js`. `executeToolNatively`
only resolves the project (named in the call, else the conversation's, else over MCP the user's
default) and returns a refused or ambiguous request as `success: false` with the candidates.
Existing assistants keep their stored `allowedTools`, so they get the keys only through their Tools
Access or `update_assistant` with `addTools`.

**A fixed milestone is not an object of its own; it is the date goals point to.** The app creates an
open milestone when a goal gets a completion date nobody uses yet and deletes it once no goal points
there. The tools do the same, which is why there is no `create_milestone`: a goal's `milestoneDate`
creates the milestone, and `update_milestone` renames it, moves it with its goals (merging when the
new day already has one), or marks it done or open through the same
`executeMilestoneDoneTransition` the app calls. A done milestone and an automatic (linear) one are
not moved.

**Days are matched by a window, never by timestamp equality.** The app stores a milestone at the
local noon of the browser that created it, while `users/{uid}.timezone` is often a stale integer
offset, so the noon the server computes can be an hour or two off. An equality match would give the
same day two milestones. The tools look for an open fixed milestone within half a day of the
computed noon, and the goal then takes that milestone's exact timestamp, because every reader
compares `completionMilestoneDate == milestone.date`.

Rules taken over from the app: moving a goal's milestone date moves the whole goal when it sat in
one milestone, came from someday or would otherwise start after it ends. Sort indexes are added for
every open milestone the goal now shows in. A private goal cannot gain an assignee here, because the
privacy cascade to its tasks, chat and note stays in the app. A goal or OKR create that finds the
same name (OKR: same label in the same period) returns the existing one with `alreadyExists`, so an
agent's retry does not duplicate it.

OKRs are personal, so the tools create them for the requester and refuse to change anybody else's.
A `timeLoggedRevenue` OKR computes its value from logged time, so setting one is refused. The goal
title and progress feeds existed only in the browser (`goalUpdates.js`); their server copies in
`Feeds/goalsFeeds.js` use the same feed types (81, 86) and texts.

`update_goal` takes a `comment`, alone or next to other changes, written by
`shared/objectCommentService.js` (see the next section). Pinned by `goalToolService.test.js`,
`okrToolService.test.js` (both on `functions/Tests/fakeFirestore.js`) and the `goal, milestone and
OKR tools` block in `assistantHelper.test.js`.

## Comments, deletes and sharing for contacts and artifacts over MCP

`update_goal`, `update_contact` and `update_artifact` take a `comment`, alone or next to other
changes. All three go through `shared/objectCommentService.js`, the counterpart of
`TaskCommentService` for other object types (one entry per type in `OBJECT_COMMENT_TYPES`). The
comment, the object's `commentsData`, the chat object and `followers/{p}/{type}/{id}` are written in
one transaction, then the unread markers, the email digest and the push follow. The object's own
people follow its thread: a goal's creator and assignees (never the `ws@` placeholder), a contact's
`recorderUserId`, an artifact's owner and creator. A private object notifies only the people in its
`isPublicFor`; when the field is missing the default is the one `mapContactData` and
`buildArtifactIsPublicFor` use (project plus recorder or owner). Use a null check rather than
`filter(Boolean)` for these defaults, because `FEED_PUBLIC_FOR_ALL` is 0. The notification rule is
update_task's: an assistant's comment is `silent`, and an MCP client's comment carries the marker and
notifies the user too. A comment that fails after other changes were saved becomes a warning; a
comment sent alone fails the call.

`delete_contact` and `delete_artifact` are separate Tools Access keys in `OPT_IN_ONLY_TOOLS`, so an
assistant deletes only after its owner switched that on; the `artifacts` toggle does not grant
`delete_artifact`. Over MCP each is its own switch under Settings → MCP. Both delete only the
document, as the app does: `onDeleteContactSecondGen` and `onDeleteArtifactSecondGen` remove the
thread, note, photos, versions, public link and backlinks. `delete_contact` takes an exact
`contactId` only, because update_contact's fuzzy name matching must never pick the person to delete,
and writes the app's "deleted relevant person" entry (ported to `Feeds/contactsFeeds.js`) before the
document goes, since the feed object is loaded from it. `get_contacts` takes `contactStatus` (id or
name, `none` for no status), applied before the limit.

`update_artifact` can also restore an earlier version (`restoreVersion`, not combined with new
content), change who sees it (`isPrivate`) and switch its public link (`publicLink: on|off|new`,
through `setArtifactPublicLink`). These follow the app: only the owner changes privacy (the chat
follows, and the update trigger withdraws the public link of an artifact made private), while any
member who can see the artifact may switch the link or delete it. A private artifact never gets a
link. Pinned by `shared/objectCommentService.test.js`, `Contacts/contactDeleteService.test.js`, the
contact status case in `ContactRetrievalService.test.js`, the `update_artifact beyond content` and
`delete_artifact` blocks in `artifactAssistant.test.js`, and the contact and artifact cases in
`assistantHelper.test.js`.

## Assistant Tool Checklist

When adding a new assistant tool, wire every layer, not just the backend schema:

- Define the schema in `functions/Assistant/toolSchemas.js` and add/adjust `functions/Assistant/toolSchemas.test.js`.
- Implement native execution in `functions/Assistant/assistantHelper.js`, including permission/runtime-context checks, conversation-safe results, and focused tests in `functions/Assistant/assistantHelper.test.js`.
- Add the tool to the assistant settings UI in `components/AssistantDetailedView/Customizations/ToolsAccess/toolOptions.js` so it can be enabled per assistant. Decide deliberately whether it belongs in `DEFAULT_ALLOWED_TOOLS` or `OPT_IN_ONLY_TOOLS`, then cover that in `toolOptions.test.js`.
- Add local strings for the tool label in `i18n/translations/en.json`, `de.json`, and `es.json`.
- Check channel-specific allowlists before assuming the tool is available everywhere. Gmail labeling follow-up only gets `GMAIL_POST_LABEL_SAFE_TOOLS` (`functions/Gmail/gmailPostLabelTools.js`); email replies and realtime/WhatsApp flows may have separate safe-tool filters or schema adapters.
- If prompts mention the tool, ensure the responsible assistant can actually enable it in Tools Access; otherwise the prompt can ask for an action the runtime will block.
- Offer it over MCP too (next section): add the name to `MCP_DELEGATED_ASSISTANT_TOOLS` in `functions/MCP/mcpServerSimple.js` and to `MCP_TOOL_KEYS` in `components/SettingsView/MCP/MCPSettings.js`, and make it work without an assistant. Leave it off MCP only with a reason in the list below.
- VM runs inherit the invoking assistant's tools through `vmMcpProxy` (AT-3186, `functions/Assistant/vmNativeTools.js`). There is no VM list to add the tool to. A VM run gets it only when it is a stateless read in `PARALLEL_READ_TOOLS` (`toolCallBatch.js`) that is also served over MCP and not excluded there for a contract the VM cannot honour (a conversation, per-call billing, a server-side public-web fetch). Writes, approval flows and VM/delegation tools never reach a VM. Put a tool into `PARALLEL_READ_TOOLS` only after auditing it as a stateless read: that list now decides VM exposure too.

## MCP and assistant tools offer the same features, on the same code

**Rule:** every capability an MCP client has, an assistant has, and the other way round, and both
run the same implementation. A tool that exists on one side only needs a written reason in the list
below; "nobody asked for it yet" is not one. Before adding or changing a tool on either side, check
the other side and do both in one change.

**How the code is shared.** An assistant tool runs in `executeToolNatively`
(`functions/Assistant/assistantHelper.js`), and MCP serves it through the same function with
`assistantId = null` (`MCP_DELEGATED_ASSISTANT_TOOLS`). A tool that started on MCP keeps its handler in
a module both sides call; `functions/Assistant/assistantTaskTools.js` is the pattern: one schema
definition (MCP gets it as is, assistants with `projectId`/`assistantId` optional and defaulting to
themselves), one handler (`mcpWorkspaceSetupTools.js`), one Tools Access key for assistants
(`assistant_tasks`), and an actor marker that says who acted (`via: 'mcp'` with the client, or
`via: 'assistant'` with the assistant). Three things to get right when a tool reaches the other side:

- **A check of the assistant's own Tools Access inside a tool** must let an assistant-less MCP call
  through, because the per-user switch under Settings → MCP already gated it
  (`assertAssistantOwnToolPermitted`).
- **"The current project" or "the current assistant"** means the thread's for an assistant; MCP falls
  back to the user's default project, which is a guess. Where a guess would write to the wrong place
  (`update_project_description`), MCP requires the project explicitly; the schema note is in
  `MCP_DESCRIPTION_NOTES`.
- **Authorship:** over MCP a write is the user's own, marked with the client (`getActorChannelFields`),
  never the assistant's. `add_chat_comment` shows the shape: user as author, no
  `lastAssistantCommentData` pointers.

**A task an MCP client creates skips the workflow by default (2026-11-18).** `create_task` over MCP
(Claude Code, Codex, browser agents through `window.alldone`/WebMCP) gets `executionMode: 'direct'`
unless the client passes `direct` or `workflow` (`applyMcpCreateTaskDefaults` in
`mcpServerSimple.js`; the MCP schema of `executionMode` says so). Agents keep their own work state
there, and a review step would only park those tasks with a reviewer. The shared `create_task` code
and the in-app assistants keep the `workflow` default, because delegated assistant work returns for
human review (`assistant-runs.md`, "Delegated work stays user-owned"). `update_task` is not
defaulted: the server cannot tell an agent that takes a task over from one that only comments on it.
Instead the agent is told (2026-12-28) to set `direct` when it takes over an existing open task to do
the work itself, and to leave a task alone that is already in a workflow step. The full rule is the
`update_task` entry in `MCP_DESCRIPTION_NOTES`; the MCP `instructions`, `browserAgentApi.js` and
`/llms.txt` carry the short form. Before the client read `executionMode` (AT-2845, 2026-10-25) even
an explicit `direct` went through the workflow on the checkbox.

**Where each capability lives (2026-11-09).** Shared modules, both surfaces:

- **Workspace setup and scheduled tasks** (`Assistant/workspaceToolsForAssistants.js`): MCP's
  `create_project`, `add_contact_statuses`, `create_assistant` (Tools Access key `workspace_setup`)
  and `create/get/update_assistant_task` (`assistant_tasks`) run the handlers in
  `mcpWorkspaceSetupTools.js` for an assistant too, defaulting to its own project and itself.
- **Assistant settings** (`Assistant/assistantSettingsService.js`): the assistant tool
  `update_assistant_settings` and MCP's `update_assistant` validate and save the same fields
  (name, description, instructions with history, model, temperature, voice, delegation description,
  project assistant) and pass changed instructions on to the scheduled tasks still on the old copy.
  **Tools Access is the one exception: only the user changes it (app or MCP), never an assistant,
  for itself or another** (`assertNoToolAccessFromAssistant`; `create_assistant` offers an assistant
  no `allowedTools`), so instructions hidden in an email or a web page cannot make an assistant grant
  itself new powers. `update_heartbeat_settings` is served over MCP for an assistant the client names.
- **Assistant pictures** (`Assistant/assistantPhoto.js`): `update_assistant`, `create_assistant` and
  `update_assistant_settings` take `photoUrl` (a public image URL; `""` removes the picture) or
  `photoArtifactId` (an image artifact the user can read, read through `readArtifactFileForUser`, the
  same reader as artifact mail attachments; the artifact tools themselves write text only, so an image
  artifact comes from an upload or a VM job). The server downloads the bytes, accepts only what its
  magic bytes say is JPEG, PNG, GIF or WebP (no SVG: it can carry script), at most 5 MB, and stores its
  own public copy at `assistants/{projectId}/{assistantId}/`, where the app's avatar upload puts it.
  Without an image library all three sizes (`photoURL`, `photoURL50`, `photoURL300`) get that one copy,
  as for contact photos, which is why the limit is half the contact one. The image is checked before
  any quota is spent and stored only once the write happens. Unlike the app's upload, no "changed
  picture" feed is written, the same as for every other `update_assistant` change.
- **VM jobs over MCP**: `execute_task_in_vm` and `get_vm_job` run as the **project assistant**
  (`MCP_TOOLS_RUN_BY_THE_PROJECT_ASSISTANT`), in a new task of that project; a project without an
  assistant gets an error that says how to set one.
- **Asking an assistant**: assistants have `talk_to_assistant`; MCP has `ask_assistant`
  (`MCP/mcpAskAssistant.js`). It posts the question as the user's comment in a task or topic thread
  with `assistantRunRequest` and starts the server-side run at once through the missed-run path
  (`enqueueMissedAssistantRunCheck` with `delaySeconds: 0`), so the run is the ordinary one: the
  assistant's model and tools, the user's Gold, the per-message run lock. It waits for that lock to
  settle (at most 120s) and returns the answer, or the thread and `waitForCommentId` to keep waiting.
  Like the app's bot button (`BotButtonWrapper.enableAssistant`), asking in a task or an existing topic
  first switches the thread's assistant on and, if the thread has none (or a deleted one), sets the
  assistant being asked, in a transaction; the result says `assistantSwitchedOn`. Without that the
  catch-up skipped every question in a task made by `create_task` (`isAssistantEnabled: false`) and the
  tool said `starting` forever (AT-3059). The assistant is the named `assistantId`, else the thread's,
  else the project's; each must exist in the project or the global pool. A named one answers that
  question only (it travels in `assistantRunRequest`); the thread keeps its own. Access is checked
  before anything is written: the task or topic must pass `canAccessObject` (a topic named by
  `chatTitle` too, so someone else's private topic is never written to), a webhook task is refused,
  and waiting via `waitForCommentId` re-checks the thread. A run the server does not start comes back
  as `status: 'not_started'` with `reason` and `error` (read from `assistantRunSkipped` on the
  question, see `assistant-runs.md`), never as endless `starting`; a run lock always wins over that
  record. Pinned by `MCP/mcpAskAssistant.test.js`, which runs the real catch-up against the fake
  Firestore with only the model call stubbed (so it proves the run starts and its answer is returned,
  not what a real model answers).
- **Wiki documents**: `add_knowledge_document` takes a file of this conversation, a file of a thread
  the caller names (`threadObjectType`/`threadObjectId`, access-checked), an artifact (`artifactId`,
  its current version's text, if the user can read it) or `text`. The same tool on both surfaces.
- **Workflow moves**: `move_task_workflow_step` runs the same handler (`Assistant/workflowStepMoveTool.js`)
  on both surfaces. Assistants get it with the `update_task` toggle; over MCP the call counts as the
  user's own request, while an assistant needs a turn the user typed (see `assistant-runs.md`).
- **Skills**: `load_skill` over MCP works on the project assistant (or a named one); without a name
  it lists the skills.

**One-sided on purpose:** `compact_thread_context` (an assistant's own thread context), `show_ui`
(a card on the assistant answer being written in that run; an MCP client writes none, so its parity
is `ui` on `add_chat_comment`, "Chat cards over MCP" below),
`external_tools` and `mcp_servers` (integrations configured on an assistant), `get_current_user_info`
and `delete_authentication_data` (MCP sign-in; an assistant already knows its user). `talk_to_assistant`
and `ask_assistant` are one capability with a different shape per surface.

## Chat cards over MCP (AT-3209)

Chat cards (`show_ui`, `assistant-models-and-tools.md`) work over MCP in both directions: an MCP
client can post a card into an Alldone chat, and an MCP client that renders MCP Apps can show cards
in its own chat.

**An MCP client posts a card: `ui` on `add_chat_comment`.** `{ fallbackText, components }`, the
show_ui format. Over MCP the `ui` property is `CHAT_CARD_INPUT_SCHEMA` (`chatUiContract.js`): the
whole component schema plus the catalog guide, about 8,000 characters, because an MCP client has no
show_ui description to learn the format from. Assistants get a short `ui` in `toolSchemas.js`.

- **Same code as show_ui, not a copy.** `chatUi/chatUiCommentCard.js` calls `buildStoredChatCard`:
  the catalog validator, `assertObjectAccess` for every object as the MCP user, and
  `prepareChatCardActions` with the server's host wording. The owner of a personal action (mailbox,
  calendar, daily plan) is the MCP user, so only they can press it.
- **Checked before anything is written.** An invalid card, or an object the user cannot read, fails
  the call with the validator's errors and posts nothing, so the client can fix it. A card in an
  existing topic also needs the user to read that topic (`assertObjectAccess(..., 'topics', chatId)`
  in `addChatCommentFromAssistantTool`).
- **The kill switch applies.** With `chatUiSettings/rollout` off, the comment is posted without the
  card and the result says `card: { shown: false, reason: 'cards_switched_off' }`. The Gmail labeling
  run gets `not_in_email_runs`.
- **Stored as `ui` on the user's own comment.** The comment has `creatorId` = the user and the MCP
  marker, as before; actor marker and Updates behaviour are unchanged (a comment writes no Updates
  entry). The card has `assistantId: null`, `toolCallId: null` and the server's stamp
  `ui.author = { via: 'mcp', viaClient?, uid }`. The result is `card: { shown: true, surfaceId }`,
  with no catalog URL (a URL in a tool result ends up pasted into answers).
- **Why a stamp, and why it can be trusted.** A member's own comment must never show a card, and an
  MCP comment is the member's own comment. `firestore.rules` refuses `ui`, `uiState` and `toolCards`
  in every client create and update, so only the server writes a stamped card. This is pinned by the
  emulator test "never lets a client write a chat card or its outcome", including a forged stamp and
  a server-written MCP comment whose author may edit the text but not the card.
  `isMcpWrittenChatCard(card, comment)` in `shared/mcpActor.js` is the one check, shared by app and
  server. It requires all three:
    - the stamp says MCP;
    - `stamp.uid === comment.creatorId`;
    - the comment carries the marker.
- **Where the check is used.**
    - `MessageItemBody.js` draws `ui` on a comment that is not an assistant's only when the check
      passes. It never draws `toolCards` there. The props `creatorId` and `via` come from
      `MessageItem` and Anna.
    - `chatUiActionCallable.js` accepts a press on such a card, and only on its `ui`.
- **A reply on such a card posts like a typed message.** `chatUiReply.js` sends
  `explicitAssistantEnabled: null` when the card has no assistant, so the thread's own setting
  decides whether an assistant answers. Anna's reply path is unchanged: her queue triggers Anna.
- An assistant can use the same `ui` on `add_chat_comment`. The card then sits on the assistant's
  own comment, with no stamp, like show_ui.

**An MCP client shows cards: the `ui://alldone/card` view (MCP Apps, SEP-1865, `2026-01-26`).**
`functions/MCP/mcpChatCardApp.js` and `mcpChatCardView.html`.

- **Only for clients that say they render views.** In `initialize`, the client must list
  `text/html;profile=mcp-app` under
  `capabilities.extensions["io.modelcontextprotocol/ui"].mimeTypes`. The HTTP transport is
  stateless, so `rememberMcpUiSupport` stores that as `mcpUiSupport` on the `oauthTokens` and
  `oauthRefreshTokens` docs, like the client name. It is rewritten when it changes and carried over
  on refresh. A Firebase-session request (a browser agent) has no token doc and gets no views.
- **What those clients get:**
    - `_meta.ui.resourceUri` (plus the older flat `ui/resourceUri`) on `get_tasks`, `get_goals`,
      `create_task`, `update_task` and `add_chat_comment`;
    - the resource in `resources/list`;
    - `structuredContent: { alldoneCard, objects, appOrigin, openUrl? }` on those tools' results.

    The text content of a result is byte for byte what every client gets. Every other client sees no
    `_meta`, no resource and no `structuredContent` (`mcpChatCardServer.test.js`). `resources/read`
    serves the view to anyone: it is static, with no user data.

- **The resource** has mimeType `text/html;profile=mcp-app` and `_meta.ui` of
  `{ csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true }`. The page is
  self-contained and loads nothing from anywhere: no external script, style or font, no network
  access, no `eval`, and every card string is set as text.
- **The cards.**
    - `get_tasks` and `get_goals` become a Table of at most 12 rows, with "and N more".
    - `create_task` and `update_task` become an ObjectCard. Its title and due date come from the
      result: no extra reads.
    - The few fixed words are in the user's language (en/de/es), and dates are in the user's zone
      (`buildDelegatedToolRuntimeContext` puts both on the caller).
    - `add_chat_comment` shows the card it just posted, validated again. The titles of the objects on
      it are read as the user: project membership plus `isPublicFor`.
    - Every card passes `validateChatUi` before it is sent. A card never fails the call.
- **The view.**
    - It opens with `ui/initialize`, then takes `hostContext.theme` (light/dark), `locale` and the
      host's style variables. A variable whose name or value could inject CSS is dropped.
    - It reports `ui/notifications/size-changed`.
    - Links and objects open through `ui/open-link`: https addresses, and app paths on `appOrigin`
      (`getBaseUrl()`).
    - It handles only messages from `window.parent`, and answers `ui/resource-teardown` and `ping`.
    - It draws Card, Column, Row, Text, ObjectCard, ObjectList, Kpi, Table, Link and Chart (a small
      SVG: grouped bar, line, pie).
- **Buttons, choices, confirmations and forms are read-only in the view (decision 2026-12-03).**
  They are drawn disabled, under "Answer this card in Alldone" and a link to the chat. The reasons:
    - A press has to be recorded once on the stored card: `uiState`, first answer wins, the host
      wording shown before an action runs, personal actions for their owner. Only
      `chatUiActionSecondGen` does that, and it does it with the Alldone sign-in.
    - A `tools/call` from the view (for example `update_task` for completeTask) would bypass `uiState`
      and the confirmation, and leave the card in Alldone still open.
    - `ui/message` would answer in the MCP host's conversation, not in the Alldone thread the card
      belongs to.

    The tool-result cards carry no actions at all. The view sends no `tools/call` and no `ui/message`.

- **Not verified with a real host (as of 2026-12-03).** The handshake, the rendering and the gating
  are tested in jsdom and with the server's own JSON-RPC handler (`mcpChatCardApp.test.js`,
  `mcpChatCardServer.test.js`), but not yet in Claude, ChatGPT or Gemini Enterprise. Known risks:
    - The server negotiates only protocol `2025-03-26`. `structuredContent` came with `2025-06-18`, so
      a strict client may drop it.
    - It is open whether ChatGPT advertises the extension at all.
    - ChatGPT hands `structuredContent` to the model as well; the MCP Apps spec keeps it from the
      model.

**Gemini Enterprise and A2UI (research 2026-12-03).**

- **Native A2UI comes only from A2A agents.** Gemini Enterprise renders A2UI from agents registered
  as A2A agents. It supports A2UI v0.9 and v0.8; the page has no date
  ([Register and manage agents using A2UI and A2A](https://docs.cloud.google.com/gemini/enterprise/docs/a2ui-agents/register-and-manage-an-a2ui-agent)).
  The payload travels as A2A `DataPart`s with MIME type `application/json+a2ui`. Gemini Enterprise
  sends its own catalog with each request and renders the inline pattern
  ([Google Cloud blog, 2026-05-30](https://cloud.google.com/blog/topics/developers-practitioners/guide-to-gemini-enterprise-and-a2ui-integration)).
  The A2UI 1.0 announcement says Gemini supports 0.9.1 today and Google is "working on upgrading
  Gemini Enterprise to A2UI 1.0", with no date
  ([Google Developers Blog, 2026-11-11](https://developers.googleblog.com/a2ui-10-build-delightful-fast-reliable-agentic-experiences/)).
- **A2UI inside MCP results: no sign of it.** An A2UI payload in an MCP tool result
  (`application/a2ui+json` in a `CallToolResult`) is described as a pattern for "an A2UI-capable
  host" ([Google Developers Blog, 2026-06-17](https://developers.googleblog.com/a2ui-and-mcp-apps/)).
  None of these sources says Gemini Enterprise renders it from MCP tool results.
- **MCP Apps work in Gemini Enterprise today.** The MCP server is registered by an admin as a
  "Custom MCP Server" data store, and a `ui://` view renders in a sandboxed iframe in the chat
  ([Google Cloud blog, 2026-10-20](https://cloud.google.com/blog/topics/developers-practitioners/devs-guide-to-mcp-apps-in-gemini/)).
  Custom MCP data stores are blocked by default by an org policy. So `ui://alldone/card` is the
  practical way to show Alldone cards in Gemini Enterprise: our renderer inside an MCP App, the third
  pattern of the June post.
- **What native rendering would need.** An A2A agent endpoint with the A2UI extension, registered by
  an admin. It would emit A2UI 0.9 (1.0 once Gemini Enterprise upgrades), built from the catalog
  Gemini Enterprise sends rather than our own `chat/v1` catalog. Our ObjectCard, Kpi and host actions
  would have to map to standard components or be dropped.

`show_day_plan_card` (AT-3354) posts a card whose content the server writes itself, through the same
`buildCommentCard` and comment writer. Over MCP it needs `chatId` or `chatTitle`; see `daily-plan.md`.
