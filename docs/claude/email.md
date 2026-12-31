# Email: Gmail labeling, email line, inbound Anna email, OAuth

Moved out of the root `CLAUDE.md` (2026-11-09); the index there says when to read this file.

## Gmail Follow-Up Tasks

- Gmail follow-up tasks created from labeling prompts use `task.gmailData.origin === 'gmail_label_follow_up'`.
- Since AT-3301 every email task, these included, is an ordinary row of the open-tasks board again (main list, or Suggested / Mentions / Workflow like any other task). The Messages section of AT-3151 is gone; see "Email tasks are ordinary list rows" below.
- Do not rewrite or sanitize the task title text for Gmail follow-up tasks. If the assistant-created title contains a Gmail link, leave it as-is.
- In the task list row, the Gmail affordance should be rendered as an inline left tag/chip using `SocialText`'s `leftCustomElement`, not as an absolutely-positioned icon. This keeps wrapping correct so continuation lines align under the chip instead of under the first text token after it.
- Opening a Gmail follow-up task from the chip should target the specific Gmail message (the newest linked one, `gmailData.latestMessage`, since AT-3200) and should prefer an account-aware URL flow. Current helpers live in `utils/Gmail/gmailTaskUtils.js` and `functions/Gmail/serverSideGmailLabelingSync.js`. On phones and tablets it opens the conversation in the Gmail app (AT-3400 below); open emails through `openEmailLink`, not with your own `window.open`.

## The email line summary is reused while the mailbox is unchanged (AT-2913)

`getEmailLineSummarySecondGen` runs on every app load, and the app asks for the same mailbox twice:
once under a project key (My Day, the task board) and once under a connection key (the email line),
and the client's 60-second cooldown is per key. Each request rebuilt the Gmail label summary: a thread
list and an unread count for up to 60 labels plus the `has:userlabels` scan, about 125 Gmail calls and
1,300 quota units against a per-user limit of 250 per second. Measured on 2026-10-29: p50 7.5s, p90
10.8s, and half of all calls came within 5 seconds of the previous one from the same device.
`gmailLabelSummaryCache.js` keeps the summary per user and mailbox address, tagged with the mailbox
`historyId` (`users.getProfile`, 1 quota unit), and `getGmailLabelSummary` reuses it while that id is
unchanged. Every mailbox change (new mail, read state, labels, archiving) moves the id, so a hit is exact;
`SUMMARY_MAX_AGE_MS` (10 min) only bounds a label renamed or created without one. Concurrent requests at
the same id share one computation, and a `getProfile` that fails for any reason but a rejected token
computes the summary uncached rather than failing it. `getEmailLineSummary` now also loads the label
configuration and the needs-reply state in parallel with the provider summary. Each summary logs
`[emailLine] label summary` with `cache` (`hit`, `miss`, `joined`, `uncached`) and `durationMs`.
Microsoft is unchanged. Pinned by `gmailLabelSummaryCache.test.js`, the reuse block of
`gmailEmailLine.test.js` and the mailbox-key case in `emailLineService.test.js`.

## An email handled in Gmail marks its Alldone email comment as read (AT-2376)

The unread state of a chat comment is not a field — it is the existence of
`chatNotifications/{projectId}/{userId}/{commentId}`, and clearing it is deleting that doc. Every
path that did so was an action taken **inside Alldone** (opening the topic, "Mark as read", or the
chat/email-line archive, which deliberately clears the comment while leaving the mailbox read state
alone — AT-2298). Nothing ever looked the other way, so an email the user read or archived **in
Gmail** kept its "Daily emails …" comment unread forever and had to be triaged twice.

`utils/backends/EmailLine/emailCommentReadSync.js` closes that loop by **asking the mailbox**.
There is no push channel for this: Gmail's `users.history.list` reports label changes against one
mailbox-wide cursor already owned by the labeling sync, while the messages behind unread email
comments are a small, exactly-known set — so the read-only `getMessageStates` action
(`emailLineService` → `gmailEmailLine`/`microsoftEmailLine`, `format: 'minimal'`, 200 ids max,
20 concurrent) reports `exists`/`unread`/`inInbox` per message and the client deletes the
notification docs of the ones already handled. **Archived counts as read even when Gmail still
flags the message UNREAD** — leaving the inbox is the user saying they are done — which is the
whole reason the lookup returns both flags instead of a single boolean.

Three rules keep it from clearing something the user has not seen. A state that could not be read
is **omitted** by the server rather than defaulted (`isEmailHandledInMailbox` only ever answers true
on positive evidence), every failure path — offline, `EMAIL_AUTH_EXPIRED`, a failed notification
write — leaves the unread state untouched and never alerts, and a failed lookup is not remembered,
so a reconnect takes effect immediately instead of waiting out the per-message cooldown
(`EMAIL_COMMENT_READ_SYNC_COOLDOWN_MS`, 60s).

It runs from `UnreadEmailArchiveProvider` (the chat list), which already holds the deduplicated set
of emails behind the unread messages — no new data model, no index, no extra Firestore reads — plus
a `visibilitychange` re-check, because "I archived it in Gmail and came back" changes nothing inside
the app that could trigger an effect. Note the rows publish **two** sets: `linkedEmails` is what
they show and what the bulk archive buttons act on, `unreadLinkedEmails` is every unread email of
the row. Since AT-3448 a chat in "All" / "Followed" shows one line of its last message and a dot, no
emails: `ChatUnreadEmailsSource` publishes an empty first set and the full second one, so the sync still
runs there and the archive buttons are only in "Unread". The sync uses the second on purpose — a "Daily emails" topic holds a whole day in one row,
and reconciling only the previewed five would leave the older ones unread for good.

Everything here is `require`d lazily (the `linkedEmailActions` pattern): the module is reached from
a chat-list row, and a static import of `emailLineBackend` / `markChatCommentsAsRead` /
`connectionState` pulls the redux store and the Firebase client into every test that renders a row.
That is also why there is no `isBrowserOffline()` pre-check — the callable funnel already fails fast
offline, which is the same "could not ask" path as any other failure.

**The same reconciliation also runs server-side, inside the scheduled labeling sync**
(`functions/Gmail/emailCommentReadSync.js`, called from `syncGmailLabeling`), so it no longer
depends on anyone opening the chat list. It is a step of the existing 5-minute
`pollGmailLabelingSecondGen` tick rather than a new schedule, because that sync already holds an
authorized Gmail client for exactly the account whose comments it is reconciling — no second auth
path, no second client. It runs on every tick, including ticks with no new mail to label: it is
answering a question about OLD messages. It is wrapped in try/catch — labeling is that function's
job, and failing to reconcile read state must never fail a run that labeled mail correctly.

**Reconciling read state is not gated on `syncIntervalMinutes`, and must not be.** That interval
(minimum and default **30**) exists to bound how often the **classifier** runs, because
classification spends Gold per message; reconciliation spends none — one indexed Firestore query
plus at most a handful of `messages.get` at `format: 'minimal'` (1 quota unit each, capped at 50 per
run). Riding on the labeling interval therefore made a free, read-only operation wait up to half an
hour, which is indistinguishable from the feature being broken: production logs for the reporting
account show the reconciler firing correctly (`markedRead: 6`) **four minutes after** the user
reported that Gmail-read mail was still unread in Alldone. `processEnabledGmailLabelingConfigs`
therefore calls `reconcileEmailCommentReadStateOnPollTick` on the `interval_not_due` branch too, so
the worst case is the poller's own 5 minutes instead of the connection's 30. Three properties make
that affordable and safe, and all three are load-bearing: the Gmail client is passed as a **lazy
`getGmail` factory** rather than a client (an idle tick — which is the overwhelming majority — costs
one query and builds **no** authorized client, so no OAuth read/refresh per connection per tick);
the pass **never writes `lastSyncAt`**, or it would starve the labeling sync it is standing in for;
and it **stands down while the labeling lock is held** (respecting `GMAIL_LABELING_LOCK_TIMEOUT_MS`,
so a dead run cannot block it forever) so the two never reconcile the same candidates concurrently.

The mapping it needs (Gmail messageId → chat comment) is written by the sync itself: the post-label
prompt's `add_chat_comment` result is collected in `collectAssistantTextWithToolCalls` as
`createdChatCommentResults` and lands on the message's **audit record** as `emailComments` +
`emailCommentReadPending`, inside the audit write that already happens. That is what keeps this a
plain `where('emailCommentReadPending','==',true)` query on an existing per-user subcollection —
**no collection-group index, no new collection, no migration** (a collection-group query over
`chatComments` by `gmailData.messageId` would have needed an index deploy, which this repo does not
do from CI). Comments created before this shipped carry no stamp and stay with the client fallback.

Cost discipline, in order: one indexed query per run (capped at 50 candidates); then the
**notification docs are read first**, so a comment the user already read costs ZERO Gmail calls and
is retired on the spot; only what is still unread is looked up in Gmail (`format: 'minimal'`,
concurrency 10, capped per run). Every candidate is retired by a terminal
`emailCommentReadResolution` (`mailbox_handled` / `already_read` / `no_comment` / `expired`) so the
pending pool drains and nothing is re-checked forever; an unknown state keeps the flag and is
retried next tick. `expired` (30 days) stops the checking and **never** marks the comment read.

**"Not in the inbox" is not always the user's doing.** Two cases where it says nothing, and where
the server rule is stricter than the naive one: the labeling sync **auto-archived the mail itself**
(`autoArchive`, the starter Newsletter label ships with it on), so the mail was already out of the
inbox when the comment appeared; and an **outgoing (SENT)** message, which is never in the inbox at
all. For both, only "read" or "deleted" counts — otherwise every auto-archived comment would be
marked read the moment it appeared. The client half learns the same two facts from the comment's own
`gmailData` (`archivedByLabeling`, stamped by `buildPostLabelGmailContext`, and `direction`), so the
two rules match; `isEmailHandledInMailbox` exists once per side because Cloud Functions cannot import
app code — keep them in step.

## An email conversation gets its own private topic (decision 2026-11-09)

A first informational email nobody has answered stays one line in `Daily emails <project> <date>`.
Once a Gmail thread is a conversation, `functions/Email/emailThreadTopicStore.js` gives it a topic of
its own (`EmailThread_<key>`, `isPublicFor: [owner]`, so never a wiki source). It copies the earlier
digest lines into the topic, found through the audit records' `gmailThreadId` + `emailComments`. Later
incoming lines go there: the sync sets `gmailContext.topicChatId`/`topicProjectId`, and the
`add_chat_comment` override ignores the model's chat, title and project. The default prompt text is
unchanged on purpose, so the server copy and the client copy cannot drift.

Precedence in `executePostLabelPrompt`: a task for the thread (AT-2709 continuation), then the thread
topic, then the digest. Mail the owner sent is the owner's own silent comment in an existing topic, or
on the thread's task (`continueEmailThread({ sentByOwner })`: no summary model, no Gold, never reopens
or rewrites the task). Sent mail on its own never creates a topic or task. Replying to a digest email
does create one. The label's incoming-only prompt scope is therefore checked after continuation, not
before.

**"Conversation" is deliberately strict** (`isIncomingConversationMessage`): Gmail threads unrelated
mail by subject (order confirmations, digests), and notifications carry `In-Reply-To` (GitHub). So it
needs either an earlier outgoing message in the thread, or reply headers without `List-Unsubscribe`.

The topic is sticky to the project where the conversation started, like thread tasks. Comment ids
reuse `buildDeterministicGmailChatCommentId`'s formula, so a copy, a routed line and a sent line of
one email never duplicate. Client: `isOwnSentEmailComment` keeps sent mail out of archive, unsubscribe,
create-task and unread counts, and shows it as a "Sent email" Gmail chip. The topic header links the
whole thread (`getGmailThreadLinkData`). Pinned by `emailThreadTopicStore.test.js`, the "email
conversations get their own topic" block of `serverSideGmailLabelingSync.test.js`, the sent-mail case
in `emailThreadContinuation.test.js` and `linkedEmailActions.test.js`.

## Chats > Unread is a list of messages with tags; newsletters and ads can archive themselves (2026-11-18)

Decided with the product owner from mockups (variant A). The "Unread" chat filter no longer lists
topics with previews: each project shows every unread message of its unread chats as one row
(sender, tag, summary, time; archive for emails, mark as read, open the chat), filtered by tag
chips and sorted by newest or sender (`components/ChatsView/UnreadTriage/`). The "All" filter
lists chats (one line each since AT-3448). The "Unread" chip counts **messages**, not chats (`getUnreadMessageCount`: per chat
unread for the tab, the messages the list shows - followed ones if any, else unfollowed), so it
equals the "All" tag chip and the red chats badge in the top bar; for that the list loads every
unread chat of a project (`UNREAD_LIST_CHAT_LIMIT`, 50) instead of the first page. Layout
(2026-11-18, second round): one filter row - "All | Unread N", a divider, the tag chips (Unread
itself means every tag, a tag chip toggles), sort and settings as icons at the right end; each row
has the avatar top-aligned with a short time under it (`formatRowTime`: time today, day and month
this year, two-digit year before), and the message text as plain text: `stripMarkdownForPreview` in
`functions/Utils/parseTextUtils.js`, because SocialText turned an assistant's "## Heading" into a
"##" hashtag chip. The MyDay "Last comment" block uses the same helper, applied before the line
breaks are joined (`LastAssistantCommentWrapper`, `LastCommentText`). Pressing an email row opens the
email in Gmail in a new tab (`openEmailLink`, the link the thread's "Email" chip opens); the chat
icon at the right end opens the thread, and any other row opens its chat. Opening the email marks
nothing read here; the Gmail read sync clears the row once the mail is read or archived there. "Mark as read" on a project line marks only the filtered rows while a tag is selected
(`UnreadTriageMarkAsRead`); the "Archive emails" buttons already act on what the rows register.

**A tag that matches nothing in a project hides the project (AT-3112, 2026-11-19).** In All Projects,
a selected tag chip with no row left in a project hides that project's whole section (header and the
"Nothing unread with this tag" line): `UnreadMessagesList` reports `onFilteredEmptyChange` and
`ChatsByProject` sets `display: 'none'` on the `ProjectSection`. Hidden, not unmounted: the list
holds the comment subscriptions that bring the section back when the tag changes or a matching
message arrives, and keeps feeding the email registry. Without a tag nothing is hidden, so an unread
chat whose messages are missing keeps its "Mark as read". When the tag matches nothing anywhere,
`UnreadTriageEmptyState` (via `isTagFilterEmptyEverywhere`) shows one global "Nothing unread with
this tag", but only once every project with unread chats has registered `loaded` (all its chats'
first snapshots), so it does not flash while messages arrive. The single-project view keeps its
header (it carries the page navigation) and the local line.

**The project line sticks while its emails scroll by (AT-3355, 2026-12-24).** On the Unread filter
`ChatsByProject` passes `sticky` to `ProjectHeader`, so "Archive emails", "Mark as read" and the menu
stay in reach down a long list. Decided with Karsten: the project line only (not the All projects
line, which would cost another 56px), and only on Unread; "All" is unchanged. It is plain
`position: sticky; top: 0`: the scroll container is the `ScrollView` inside `CustomScrollView`
(`#main-task-list-viewport`), which starts below the top bar, so no offset is needed, and the project
section is the containing block, so the next project's line pushes the current one out. An
`overflow: hidden` on any View between the two (`ProjectSection`, `ChatsView`) would silently stop it.
Do not combine `sticky` with `allowProjectPostpone`: the swipe wrapper is only as tall as the line. The
connection pill (`CONNECTION_OVERLAY_TOP`, 76) floats below the 56px line. Pinned by
`ChatsByProject.test.js`, `ProjectHeaderLineExit.test.js` and `browser-tests/at3355`.

**Unread comments are read by id, never as "the newest N" (AT-3149, 2026-11-24).** The chip said
"Unread 2" and the list showed one email: `useGetUnreadChatMessages` read the newest "unread + 5"
comments of the chat and kept the unread ones. In a "Daily emails" topic newer emails are read or
archived (Gmail read sync, auto-archive) while an older one stays unread; in production the unread
GameStar newsletter was the 8th newest of 38 comments, outside the window of 7, so it had no row (and
no "Newsletters" chip) while the chip counted its notification. The hook now listens to exactly the
unread comment ids (`utils/backends/Chats/watchCommentsByIds.js`, `documentId() in` chunks of 30,
newest 100 per chat) and sorts them into thread order. `ChatUnreadEmailsSource` under "All" uses the same
hook. Pinned by `hooks/Chats/useGetUnreadChatMessages.test.js`, whose fake Firestore offers only the
by-id query.

**An emptied tag moves on to the next tag with unread messages (AT-3120, 2026-11-20).** When the
selected tag chip (e.g. "Ads") drops to zero, the next tag in `UNREAD_TAG_ORDER` that still has
messages is selected, wrapping around to the start (Karsten: wrap, not back to "Unread"), whatever
emptied it (row/line actions, the Gmail read sync, another device). Only the tag changes; project
and Unread filter stay. `useAutoAdvanceUnreadTag` (called by `UnreadTriageTagChips`) arms a tag only
once it was seen with messages in a fully loaded scope, decides only when every registered project
of the scope is `loaded`, and disarms when the scope (selected project) changes, so selecting a tag,
switching project or a chat still loading never jumps. With no other tag left it does nothing: the
tag's empty state shows and the existing flows (AT-3104/3108 redirect, ChatFiltersLine leaving
Unread at 0) take over. Pinned by `unreadTagAutoAdvance.test.js`.

**A row shows the whole message and grows with it (AT-3094, 2026-11-18).** The second round capped
the summary at 320/160 characters and `maxHeight: 3 * body2.lineHeight` with `overflow: hidden`. That
cut the third line in half: SocialText with `wrapText` renders each word as its own flex item with
`marginTop`/`marginBottom: 3` (`WordsList` `wrappedText`), so a wrapped line is 28px, not 22px, and
66px holds about 2.4 lines. The product owner then chose the whole message over a summary: no
character limit, no line clamp, no height cap; words carry `overflowWrap: 'anywhere'` so a long hash
or path breaks inside the column; the action icons sit at the top of the row (next to the sender)
instead of centred, so they stay in the same place however tall a row gets. A line height or clamp
on SocialText has to count the 6px word margins. Pinned by `UnreadMessageRow.test.js`.

**The preview is capped by characters again (AT-3106, 2026-11-18).** The product owner then asked
for a maximum length with "...": a row previews at most 320 characters (160 on a phone,
`getUnreadSummaryLimit`) via `shortenUnreadSummary` in `unreadMessageTags.js`. The character limit
is the only cap: still no line clamp and no height cap (see above). The cut falls between words,
because mentions, hashtags, links and encoded images/attachments are single words and half of one
renders as a broken chip or a wrong link; only a preview with no space at all is cut inside the
word. `row.summary` stays whole: the row's accessibility label and the opened chat keep the full
message. The chat list's own one-line preview is `getChatPreviewText` (`ChatListRow`). Pinned by `UnreadMessageRow.test.js` and `unreadMessageTags.test.js`.

**On a phone the row's actions stack (AT-3107, 2026-11-18).** Side by side, archive / mark as read /
open chat took 3 x 32px + 8px of a ~390px screen; the message wrapped into a narrow column and the
sender + tag (both `flexShrink: 0`) ran under the archive icon. With `smallScreenNavigation` the
actions are one column at the top right (`actionsMobile`), each still a 32 x 32 touch target, and
the tag may shrink with "..." (`tagMobile`). Desktop is unchanged. These are the per-message actions,
not the project line's header buttons. Pinned by the AT-3107 block in `UnreadMessageRow.test.js`.

**The sender line names the object: "Karsten Wysk in <task>" (AT-3417, 2026-12-30).** The chat title (the
name of the task, note, topic, ...) used to be hidden on a phone, so a row said who wrote but not about
what; on a desktop it stood small and grey behind the tag and was overlooked. A title line of its own,
with an exception for emails, was tried and rejected by Karsten: one sentence, one rule for comments and
emails. Desktop: one line, then the tag. Phone: at most two lines and no tag (no room; the filter chips
have it). Rows without an object name (no title, or an email in a "Daily emails" / "Daily ads" topic)
show sender and tag as before. The title is plain text (`cleanTextMetaData`) and part of the
accessibility label. Comments of a collection to-do (`emailTaskBundle.js`) start with the raw headers
("Name <address> (date): summary") and carry no `fromName`; `parseEmailCommentLine` reads the sender
out of that line, so the row does not show "Email" with the headers in the text. Pinned by the "sender
line" block in `UnreadMessageRow.test.js` and by `unreadMessageTags.test.js`.

**Where a tag comes from.** "Needs action" is not a tag: an actionable email becomes a task and an
email that needs a reply goes to Messages (UNIFIED_INBOX_PLAN.md), so an unread email comment is
informational by construction. The classifier now also returns `emailKind` (`person`, `newsletter`,
`notification`, `ads`; `null` when missing or unknown, kept from the first pass when the auditor
omits it). The sync writes `labelKey`, `labelName`, `emailKind`, `fromName`, `fromEmail` onto the
comment's `gmailData` (`buildGmailCommentTagFields` in assistantHelper). Tag rule, the same on
both sides (`resolveUnreadEmailKind` / `getUnreadMessageTag`): label `ads` → Ads, label
`newsletter` → Newsletters, otherwise `emailKind`; in the default mode every other label is a
project and says nothing about the kind. Comments from before this have no fields and show as
"Other emails"; the row then reads the sender back from the "Email from X (x@y): summary" line. A
chat comment is "From people" or "Assistant"; one an MCP client wrote in the user's name
(`via: 'mcp'`, mcp.md) counts as "Assistant" and its sender reads "Karsten Wysk (via Claude)"
(`withMcpActorLabel`), as in the thread.

**`users/{uid}.unreadEmailSettings`** (`{ newsletter, ads }`, each `show` | `archive`, default
show; whitelisted in `mapUserData`). With `archive` the labeling sync archives an incoming,
informational, no-reply-owed email of that kind in Gmail (on top of the label's own
`autoArchive`, also under a fallback label, AT-3102 below) and passes `suppressUnread`, so `add_chat_comment`
writes the comment without its `chatNotifications` doc and without the MyDay "last assistant
comment" pointer. Actionable mail and mail needing a reply are never affected. The archive rides on
the same Gmail call as the label, so a failed write leaves the email in the inbox, unread and
unlabeled, and is retried (AT-3102 below). The audit record keeps `emailKind` and
`archivedForUnreadSettings`, and a pending thread continuation replays both.

**One ads switch.** The per-connection "Auto-archive Ads" (`adsAutoArchive` on the gmailLabeling
config) is merged into `unreadEmailSettings.ads`: the Gmail labeling settings show the same user
switch (`isAdsArchived`) and save it at once, and `resolveEffectiveGmailLabelingConfig` sets the
built-in Ads label's `autoArchive` from it (`resolveAdsUnreadSetting`), so a label correction to
Ads archives by it too. A user who never chose keeps the connection's old value; the first sync
copies it onto the user once (`migrateAdsAutoArchiveSetting`; an explicit `show` is never
overwritten, a failed copy still applies for that run). `adsAutoArchive` stays in the config only
as that fallback.

**Ads reach the unread list as "Daily ads" lines (AT-3101, decided with Karsten 2026-11-18).** The
built-in Ads label has no post-label prompt, so until then an ad produced no chat comment and never
appeared under Chats > Unread, whatever the ads setting said. Now every incoming ad no prompt
handles (the Ads label, or a fallback-labeled email with `emailKind: 'ads'`; a label with its own prompt
keeps its prompt) gets one line in a **private** topic `Daily ads <date>` in the user's default
project (`functions/Gmail/dailyAdsDigest.js`, called from `executePostLabelPrompt` after thread
continuation). Choices: its own topic rather than the project's "Daily emails" digest; **no model**,
the line is `Email from <name> (<email>): <subject>`, so no Gold per ad and the promotional text never
reaches a model with tools; `isPublicFor: [owner]` (the digests are project-wide, someone's ads are
not project content) with a deterministic chat id per user and day (`DailyAds_<sha1(uid:date)>`),
because `add_chat_comment`'s lookup by title would find another member's topic of the same name.
The ads setting decides read or unread exactly as for newsletters: `show` writes it unread, `archive`
archives the mail and stores the line read (`suppressUnread`). The author is the default project's
assistant; without one the action is `blocked` and nothing is written. The fallback-label path also
stamps `emailComments` for the read sync, so a line for an ad no label matched clears once Gmail reads it.

Pinned by `functions/Gmail/dailyAdsDigest.test.js`, the AT-3101 block of
`serverSideGmailLabelingSync.test.js`, `functions/Gmail/unreadEmailSettings.test.js`, the "unread setting" block and the Ads
label case of `serverSideGmailLabelingSync.test.js`, `ChatFiltersLine.test.js` (message count), the emailKind block of `gmailPromptClassifier.test.js`, the
tag-field cases in `assistantHelper.test.js` and `components/ChatsView/UnreadTriage/*.test.js`.

**Clearing the last unread messages of the Chats view: grey unread, then tasks (AT-3104, decided
with Karsten 2026-11-18, revised 2026-11-19).** `components/ChatsView/lastUnreadRedirect.js`. Red
unread = chat notification `followed: true` (`totalFollowed`), grey = `followed: false`
(`totalUnfollowed`); the Followed tab lists only red, the All tab both. **The view decides**: the
selected project, or in All Projects every project counted like the Chats tab chips (archived and
template projects excluded). The first version checked only the touched project, so in All Projects
clearing "Privat" opened Privat's tasks while "Alldone Business" was still unread (the 2026-11-19
report; production logs showed archives of both projects seconds apart). Now: nothing red or grey
left in the view -> the selected project's open tasks, or the All Projects task list; the press
cleared the last red message on the Followed tab and grey remain -> switch to the All tab (the
Unread filter kept as it was, since `Set chats active tab` resets it); anything else -> stay. Armed
only by a press in the Chats list (row Archive / Mark as read, preview Archive, project line and All
Projects line Mark as read / Archive emails, More > Mark as read), never by the initial load, the
Gmail read sync or another device.

**AT-3108 (2026-11-19, replaces !915): at once, and back to the last task list.** !914 waited for
the action to settle, and an archive settles only after the Gmail archive plus a forced summary
refresh (4-8s, longer cold): the row vanished, nothing happened, and any click in between cancelled
the jump. The store is now watched from the press on and the same view rules are applied to the
LOCAL counts, which the archive clears first (AT-2424); the grey switch is immediate too, and after
it the watch keeps going in the All tab (a bulk action clears one project at a time, so "no red,
grey left" can be a step on the way to "nothing left"). Overlapping presses in the same view share
one watch until the last settles (+2s window for a late local snapshot); a failure before the
decision ends it; any change of the captured view (route, project, Chats tab, Unread filter, user)
ends it. A failure after the redirect still restores the unread state; the row alerts as before, the
bulk "Archive emails" buttons (`notifyOnError: false`) now alert too when `leftChats()`, since their
red "try again" is off screen. Target: the task list last on screen (`createTaskListMemory`, fed
from App.js's store): All Projects or the project, the board (`currentUser`: own, colleague,
contact, assistant, workstream; Karsten: "genau dieses Board") and the Open/Workflow/Done (In
progress) toggle. Board owner not loaded in the project any more -> the user's own tasks there (In
progress mapped to Open). Nothing remembered -> the !914 target (selected project's open tasks, or
All Projects). All archive presses go through the provider's wrapped `archiveLinkedEmails`. The thread view
(ChatBoard) is out of scope. App.js hands the store in (`configureLastUnreadRedirect`); the module
must not require the store itself: that cost ~4.4s in a cold Jest cache and timed out the first
archive test on master pipeline 3085791241. Pinned by `lastUnreadRedirect.test.js` and
`lastUnreadRedirect.wiring.test.js`.

**AT-3380 (2026-12-28, decided with Karsten): the "Home opens" setting picks the destination.** The step
"nothing unread left" used to open the task list for everyone, which for somebody working in the
assistant is nearly always All Projects (the list behind the chat at app start). Now `openHomeFromChats`
reads `getHomeMode` (`users/{uid}.homeMode`, `web-shell-and-popups.md`), whatever view the messages were
cleared in: `assistant` (also an account without a mode) opens the assistant's chat alone, like Home;
`app` opens the AT-3108 task list, NOT Home's All Projects list, and leaves Both like Home does. When it
fires is unchanged: the view decides (one project counts alone), grey before leaving. The redirect runs
from a store listener outside React, so AnnaShell registers its actions in `Anna/annaHomeBridge.js`;
without a shell (shared links) the task list opens. New end of a watch: Alldone no longer on screen
(`isAppShown`), because the route still says Chats behind the assistant's chat and a late clear would
otherwise pull the person out of it. Pinned by the AT-3380 blocks of `lastUnreadRedirect.test.js` and
`AnnaShell.test.js`, and `browser-tests/at3380`.

## Every email gets a Gmail label: fallback labels and bounded retries (AT-3102, 2026-11-18)

**The invariant.** The project wiki (Email Management) says every incoming email gets a label, with a
default when nothing matches; there is no "no label" outcome. Until AT-3102 the code did not do that:
a `matched:false` result, or a pick below the confidence threshold (`coerceClassifierResult` in
`gmailPromptClassifier.js` turns it into `matched:false`), wrote **no** Gmail label and an audit record
with `skippedReason: 'no_match'`. The reported case was a subscribed Modash newsletter in
karsten@alldone.app (`emailKind: 'newsletter'`, confidence 0.9, "not Ads, no configured project"); in
the week before, about 16% of that account's incoming mail stayed unlabeled the same way.

**Fallback label** (`resolveFallbackLabelDefinition` in `serverSideGmailLabelingSync.js`), chosen
with Karsten:

- `emailKind: 'newsletter'` → the built-in **`Newsletter`** label (key `newsletter`, top-level like
  `Ads`). A configured label with key `newsletter` (custom mode) is reused instead.
- anything else → the connection's **default project label**: the label whose `sourceProjectId` is
  the effective config's `defaultProjectId` (the config's `projectId`, else the user's default
  project; `resolveEffectiveGmailLabelingConfig` returns it).
- no default project label (custom prompt mode, or the default project archived, inactive, a
  template, or gone) → the built-in catch-all **`Alldone/Other`** (key `alldone_other`). Never no
  label.

The prompt is unchanged: the classifier may still answer `matched:false`, and the sync labels anyway.
The fallback applies to `no_match`, `below_threshold` and `missing_label_definition` (a key that no
eligible definition has), for incoming and sent mail alike.

**What a fallback label does and does not do.**

- It runs **no follow-up prompt**: the definition is passed with `postLabelPrompt: ''`, so no model
  run, no Gold beyond the classification and no project task. What unlabeled mail always got still
  happens: thread continuation, the thread topic, and the "Daily ads" line for an ad. A pending
  continuation replay of a fallback record strips the prompt too (`labelSource === 'fallback'`). A
  user's follow-up-type correction in the feedback UI is explicit and may still run the label's
  prompt.
- **An incoming email under a fallback label still gets one line (decided with Karsten
  2026-11-23).** Until then such mail was labeled in Gmail but reached neither Chats > Unread nor a
  task, so clearing Alldone left it in the inbox (the report: DHL, Booking, Facebook Memories,
  Claude status and a newsletter, all in the fallback labels Privat and Newsletter).
  `writeFallbackLineForMessage` writes `Email from <name> (<email>): <subject>` without a model
  (`buildEmailSubjectLineText`, shared with the "Daily ads" line) into the **project-wide** "Daily
  emails <label> <date>" digest of the default project label's project
  (`resolveDefaultProjectLabelDefinition`, the topic its prompt writes to), or of the default
  project when it has no label (custom mode, `Alldone/Other`). Karsten chose the project digest over
  a private topic. A thread that already has its own topic gets the line there. The comment carries
  the fallback label as tag and the classification's `followUpType`, so an email called actionable
  is a followed (red) entry, never a task; the unread settings still archive newsletters and ads
  and store the line read. Ads keep their "Daily ads" line, sent mail gets none. The line is stamped
  into `emailComments` for the read sync, also on a continuation replay. Pinned by the "Daily
  emails line" block of `gmailLabelingFallbackAndRetry.test.js`.
- Not changed, on purpose (Karsten, 2026-11-23): a row cleared by the Gmail read sync because the
  mail was **read** in Gmail leaves the mail in the inbox (read is handled), and "Mark as read" on an
  email row never archives.
- It **never archives on its own**: neither the label's `autoArchive` nor `autoArchiveAllLabeled`
  applies, so unsure mail does not leave the inbox. Only the user's unread setting for newsletters
  and ads archives it, in the same `messages.modify` call as the label.
- The selected project is not passed to the post-label step, so nothing is routed into the project.

**Audit record.** A fallback write has `labelSource: 'fallback'` (a classifier match has
`'classifier'`), `selectedLabelKey`/`selectedGmailLabelName` of the fallback, `selectedProjectId` +
`selectedProjectSource: 'fallback_label'` for the default project label, `applied: true`,
`skippedReason: null`, `fallbackReason` (`no_match` | `below_threshold` | `missing_label_definition`),
`fallbackKind` (`newsletter` | `default_project` | `other`), and the classifier's own decision:
`classifierMatched`, `classifierLabelKey`, `classifierRawLabelKey`, `classifierRawMatched`,
`confidence`, `reasoning`, `emailKind`, `consistencyCheck`. The settings audit list shows
"<label> (fallback, no label matched)" (`Gmail fallback label`). The sync counts a fallback label as
`labeled`. Records written before AT-3102 keep `skippedReason: 'no_match'`; there is no backfill, and
the email line's "No label" section stays for that mail and for mail outside the sync scope.

**Bounded retries.** The audit record is also the "already processed" marker
(`getExistingAuditIds`), and the history cursor moves on, so a failed email used to stay unlabeled
for good (`processing_error`). Now `recordMessageProcessingError` counts `processingAttempts` and sets
`processingErrorRetryPending: true` for a **retryable** error; every sync queries that flag
(`loadProcessingRetryMessageIds`, up to 20), fetches those emails past the history cursor, the
candidate filter and the processed marker, and processes them again. After
`MAX_GMAIL_MESSAGE_PROCESSING_ATTEMPTS` (3, the first run included) it sets
`processingErrorRetryExhausted: true`, stops, and the run's `lastError` says so. An email that can no
longer be fetched uses up an attempt (`processingStage: 'fetch'`). A successful write sets
`processingErrorRetryPending: false`.

Only errors **before any side effect** are retryable (`markRetryableProcessingError`):

- `classification`: the classifier threw; no Gold was charged.
- `label_write`: resolving or writing the label (with its archive) failed, and the classification
  Gold was refunded (`applyLabelWithRefundOnFailure`). A retry classifies and charges again, so the
  user pays once per labeled email.

Not retryable: a failed refund (`label_write_refund_failed`, a retry would charge twice), and
anything after the label was written (follow-up run, final audit write), which could otherwise create
a task or charge Gold twice. Insufficient Gold leaves a pending retry pending without counting an
attempt, because it never reaches the classifier.

Pinned by `functions/Gmail/gmailLabelingFallbackAndRetry.test.js` (fallback choice, diagnostics,
follow-up suppression, archive and unread settings, the retry/exhaustion cycle across real
`syncGmailLabeling` runs on an in-memory Firestore) and the updated no-match cases in
`serverSideGmailLabelingSync.test.js`.

## Relayed person-to-person mail can need a reply; a later reply email upgrades a task (AT-3131, 2026-11-22)

Kleinanzeigen buyer questions arrive from `noreply@mail.kleinanzeigen.de`. The `needsReply`
guidance used to say "false for … notifications, automated or bulk mail", so most were classified
"no reply needed": FE-2149 and FE-2150 landed in the regular list, and only FE-2148 got
`needsReply: true` and went to Messages. Two changes, decided with Karsten:

- **Classifier** (`GMAIL_NEEDS_REPLY_GUIDANCE`, used by both passes): a message a real person wrote
  and a platform relays (marketplaces such as Kleinanzeigen/eBay, LinkedIn/Xing DMs, Airbnb/Booking
  guests or hosts, contact forms) is judged by the person's message, not the sender address or
  `emailKind`. Automated notifications without such a message (alerts, receipts, order/shipping
  updates, reminders, connection requests, likes, profile views) stay false, as does "uncertain".
- **Upgrade**: when a newer email in the thread needs a reply and the task has no `messageData`,
  `buildEmailTaskUpdate` adds it (same shape as `buildReplyTaskMessageData`; sender from the
  `From` header via `plan.replySender`), so the task moves into Messages. **Visibility is kept**:
  the upgrade never writes `isPrivate`/`isPublicFor`, so a project-visible task does not vanish
  for other members. Only a task that belongs to the mailbox owner is upgraded
  (`gmailData.accountUserId`). New reply tasks are still created private.

Not done: the sender name of a relayed email is still the `From` display name ("… über
Kleinanzeigen"), not the person. If a send-reply action is built on `messageData` (UNIFIED_INBOX_PLAN
§7), it must check that the caller owns the mailbox. It cannot rely on `isPrivate`, because an
upgraded reply task can be visible to the project. Pinned by the AT-3131 blocks in
`gmailPromptClassifier.test.js`, `emailTaskContentUpdate.test.js`,
`emailThreadContinuation.test.js` and the "reply task creation" block in `assistantHelper.test.js`.

## Recurring email of one source is collected in one to-do (AT-3135, 2026-11-23)

Kleinanzeigen buyer inquiries each arrive as a new thread, so AT-2709 thread reuse never applied and
every inquiry became its own (mostly reply) task: 18 tasks from about 45 mails in two days, split over
"Privat" and "Familie". This is task bundling, not the message grouping of AT-3131. Decided with
Karsten:

- **Who decides**: the post-label assistant names a handling context on `create_task`
  (`emailBundle: { key, label }`), only where the sync offers it (`gmailContext.emailBundles`:
  incoming, actionable, thread not ambiguous). The sync lists the existing contexts of the sender so the
  key is reused. The **identity is the server's**: owner, provider, mailbox, the sender's registrable
  domain from the From header (`mail.kleinanzeigen.de` = `kleinanzeigen.de`) and the key
  (`resolveEmailBundle`). A task with its own `dueDate` or reminder is never collected
  (`shouldBundleCreateTask`), and the prompt keeps urgent, legal, payment, security and unrelated mail
  separate. Same domain alone is not a reason.
- **Reply mail is collected too.** A collection to-do is a normal **private** to-do without
  `messageData`, so collected buyer inquiries no longer appear one by one in Messages, and a later
  reply in a collected thread never upgrades it to a reply task.
- **Sticky project**: the to-do stays where it was created, like thread tasks, even when a later
  email is routed to another project. It takes new conversations only while it is still the owner's
  own private to-do in one of their projects (`isOwnerPrivateTask`); shared, reassigned or deleted, the
  next email starts a new one (threads already in it keep continuing there, like AT-2709).
- **Done**: the next actionable email of the context, or of a collected thread, reopens it.
  Informational mail of a collected thread is a silent comment and leaves it done. Planned for a
  later day or Someday, the same email brings it back to today (AT-3194 below).
- **Content**: each email is one line at the end of the description (`- <state> <Gmail link>`) and
  one comment in the task chat (`email_<messageKey>`, so a retry never duplicates it). The title is
  `<label>: <current state>` ("Kleinanzeigen: Layla möchte ein Foto der Wickelkommode"). It moves with
  every newer actionable email, including later mail of a collected thread (the continuation summary
  returns `state` when called with `bundle: true`), but only while it still equals the title the
  automation wrote last (`gmailData.taskContent.name`). A user's rename and description edits are kept.

Data: `users/{uid}/emailTaskBundles/{bundleId}` → `{ projectId, taskId, key, label, senderDomain,
gmailEmail, provider }`. The task carries `gmailData.bundle` (`id`, `key`, `label`, `senderDomain`,
`itemCount`, `lastItemAt`) and `gmailData.threadIds`. A thread that joins after the first email gets
`users/{uid}/emailThreadTasks/bundleThread_<threadKey>`, which `findEmailThreadTasks` reads (one extra
doc read per lookup), so AT-2709 continuation finds the to-do for later mail of that thread.
`TaskCommentService.addComment({ emailBundle })` re-checks account, collection and selection inside
its transaction. `persistEmailTaskAtomically({ bundle })` serializes creation of the first to-do of a
context, and only collects a thread that has no task yet. It registers the thread on the to-do in the
same commit (threadIds, thread registry, pointer), so a concurrent email of that thread cannot
create a second task. A thread with several tasks gets AT-2709's separate task, without the collection
marker. Only single-field indexes are used. MCP's `create_task` schema does not offer `emailBundle`.

Not done: existing separate tasks are not merged; the explicit "Create task" of the email line never
collects; the sender name of a relayed email is still the platform's display name unless the model
names the person. Pinned by `functions/Email/emailTaskBundle.test.js`, the AT-3135 blocks in
`assistantHelper.test.js`, `serverSideGmailLabelingSync.test.js`, `toolSchemas.test.js` and
`mcpServerSimple.test.js`.

## All email tasks under Messages (AT-3151, 2026-11-24) — superseded by AT-3301

Karsten saw email tasks with the Email badge in the normal list of a project while other email tasks
of the same project were under Messages. Cause: `getTaskTypeIndex` (openTasks.js) routed only
`messageData.needsReply === true` to `MESSAGE_TASK_INDEX`. The badge, however, reads `gmailData`. So
every email task without a reply flag (classified "no reply", answered, created before reply data,
legacy inbox summaries) and every AT-3135 collection to-do (no `messageData` by design) landed in the
main list. AT-3131 only changed the classification, so it could not fix this.

Rule now: **the section follows the email origin, not `needsReply`.** `isEmailOriginTask`
(`utils/Gmail/emailTaskOrigin.js`) is `!!task.gmailData`, the same marker that shows the badge (both
the inbox-summary chip and the follow-up chip in the title, Microsoft included). Precedence is
unchanged from the reply rule, as decided with Karsten: own tasks only (`userIds.length <= 1`). Shared
workflow, observed, workstream and assistant-profile boards keep their sections, and
assistant-suggested and mention email tasks go to Messages. Each task maps to exactly one bucket, and
a changed task is removed from the bucket its _old_ version maps to, so nothing is listed twice.
`needsReply`/`messageData` keep their other meanings (Messages sort key, reply upgrade, email line
counts).

- Sort inside Messages: `getEmailTaskActivityTime`, the newest of `messageData.lastMessageAt`,
  `gmailData.lastEmailReceivedAt`, `gmailData.bundle.lastItemAt` and `gmailData.receivedAt`, then
  `created`. Tasks with none of these come last.
- "Select all" in organize mode (`DateBarOrganizeModalItem`) now also selects Messages tasks, and
  completing a Messages task counts like a main task for the goal reminder move
  (`moveToTomorrowGoalReminderDateIfThereAreNotMoreTasks`). Without these two changes, email tasks
  would have lost both behaviours by leaving the main bucket.
- The goal detail view (`openGoalTasks.js`) has no Messages section and keeps email tasks in its main
  list (left unchanged on purpose).

Pinned by the AT-3151 block in `utils/backends/openTasks.test.js` and by
`utils/Gmail/emailTaskOrigin.test.js`. The second test checks that the helper agrees with the badge
helpers.

## Email tasks are ordinary list rows (AT-3301, 2026-12-16)

Karsten: "Nachrichten Tasks nicht in einem gesonderten Bereich in der Task Liste anzeigen sondern
einfach als normaler Teil der Taskliste." The Messages section (and `MESSAGE_TASK_INDEX` = 12) is
gone; **the AT-3151 section above is history.**

- `getTaskTypeIndex` has no email rule any more. An email task follows the rules of every other
  task (decided with Karsten: "wie Nicht-E-Mail-Tasks"): mention → Mentions, shared → Workflow,
  assistant suggestion → Suggested, meeting → Calendar, everything else → main list. It is
  priority/sortIndex-sorted, draggable, grouped by goal and counts towards the main list's show-more
  budget like any task. "Newest message first" (`sortTasksByLastMessage`,
  `getEmailTaskActivityTime`) was removed with the section.
- The Calendar section stays (Karsten, AT-3301).
- The Messages filter chip (AT-3208) keeps working: it asks `isMessageTask(task)` (openTasks.js:
  `gmailData` and at most one user, the old bucket's scope) instead of a bucket. Observed and
  workstream rows stay "regular", as before. See `state-and-performance.md`.
- Removed with the bucket: `MessagesSection` (+ its collapse key), the bucket in "select all"
  (`DateBarOrganizeModalItem`), hashtag filtering, project-postpone counts, All projects counts,
  the drag-mode subtask order exception and the `moveToTomorrowGoalReminderDateIfThereAreNotMoreTasks`
  exception. Email tasks reach all of these through the main bucket now.
- The day array has 12 entries again (0–11). Slot 12 is retired; do not reuse it casually.

Pinned by `utils/backends/openTasksMessageTasks.test.js` (real watcher pipeline: main list,
priority order, goal groups, no duplicates on update, completion), the AT-3301 block in
`openTasks.test.js`, the AT-3301 cases in `taskPriorityFilterHelper.test.js` and
`browser-tests/at3208` (check "AT-3301: message tasks are rows of the normal list").

## A reply task ends when the owner answers or archives the email (UNIFIED_INBOX_PLAN §7, 2026-12-04)

Decided with Karsten (plan §1 and §7): a reply task (`messageData.needsReply`) is done when the owner
answered the conversation in Gmail or archived the email there. Reading it is not enough. Both paths
go through `closeReplyTask` (`functions/Email/replyTaskCompletion.js`):

- It re-reads the task in a transaction and sets `messageData.needsReply = false`
  (`answeredAt`, `closedBy: 'sent' | 'archived'`), then completes the task as the owner through
  `TaskService.updateAndPersistTask` (feeds, Done star removal etc. follow from the normal update).
  Only the owner's own plain task is completed: a task handed to someone else, in a workflow
  (`userIds.length > 1`), recurring or delegated for review only stops owing the answer. A failed
  completion leaves an open task without the flag, the safe side.
- Nothing happens for a task that owes no answer, is done, or whose `gmailData.accountUserId` is not
  the mailbox owner. Every state is re-checked, so a replay is a no-op.
- **Sent**: `appendSentMessageToTask` (outgoing branch of `continueEmailThread`, so one labeling tick
  of delay). Mail sent before the conversation's newest incoming message (`lastMessageAt`) does not
  answer it.
- **Archived**: `functions/Gmail/replyTaskMailboxSync.js`, a separate pass next to the read sync on
  both the sync and the poll-only tick (shared lazy Gmail client). The labeling sync stamps the audit
  record of an email that needs a reply with `replyTasks` (continued or created tasks) and
  `replyTaskNextCheckAt`; the pass queries `replyTaskNextCheckAt <= now` ordered by it (single-field,
  no composite index, no starvation). It completes when both the stamped email and the task's newest
  incoming email (`gmailData.latestMessage`) are out of the inbox or deleted: a new message brings a
  Gmail thread back to the inbox. Still in the inbox: again after 15 minutes; unreadable: after 5.
  Retired without completing: the labeling sync archived the email itself, the task is closed, the
  check is 30 days old, or the task is **planned after today** in the owner's timezone. The last one
  protects AT-3164, where postponing archives the email on purpose and the task takes over the
  follow-up. Consequence: a postponed reply task is not completed by archiving, the owner completes
  it.
- Not done: Outlook (no server read sync), Gmail snooze (not checked on a live mailbox: if a snoozed
  email reports no INBOX label, snoozing completes the task like archiving), a backfill for reply tasks created before 2026-12-04
  (their emails carry no stamp; the sent path covers them).

The same change stamps the continuation comment on a task (`createdChatCommentResults` of the
continued branch in `executePostLabelPrompt`) for the server read sync (AT-2376), so reading the
email in Gmail clears it; the owner's sent mail is silent and is not stamped.

Pinned by `functions/Email/replyTaskCompletion.test.js`, `functions/Gmail/replyTaskMailboxSync.test.js`,
the "a reply the owner sent on a reply task" block of `emailThreadContinuation.test.js` and the
read-sync stamp case in `serverSideGmailLabelingSync.test.js`.

## Postponing an email task can archive its email in Gmail (AT-3164, 2026-11-26)

The postpone dialog (`DueDateModal`, so the swipe popup, the row's date tag, the detail view and the
drag modal alike) shows **"Archive email in Gmail"** for a single open Gmail task while its email is
still in the inbox, **checked by default**. The task takes over the follow-up: it comes back on the
chosen date in Alldone. No Gmail snooze, and nothing ever moves the mail back to the inbox. Decided
with Karsten:

- **Where**: every single-task postpone. Not for several tasks, a goal, a project, Outlook tasks, or
  the edit-mode date picker (that only sets a draft saved later) (`getPostponeEmailArchiveData`).
- **Visible only on positive evidence**: the dialog asks `getMessageStates` (read-only) on open, and
  the option appears only when a linked message reports `inInbox: true`. Offline, an expired
  connection, another user's mailbox or an unknown state hide it silently. A date picked before the
  answer arrives postpones without archiving.
- **Archive = the existing `archive` action** (`archiveEmailInBackground`, shared with the
  completion modal): `threads.modify({ removeLabelIds: ['INBOX'] })` on the whole thread, like
  Gmail's own button. UNREAD and every other label stay. Karsten chose the thread over the single
  message.
- **Only on confirmation, only after the task moved**: picking a date, Someday or Auto postpone is the
  confirmation; closing the dialog is the cancel and touches nothing. The choice is read at the click
  (`shouldArchive`), and `wrapPostponeWithEmailArchive` archives only after the task write resolved,
  so a failed postpone never leaves the mail gone from both places (it alerts "…so the email was not
  archived"). A failed archive alerts on its own ("The task was postponed, but …"); the task stays
  postponed. Undoing the postpone does not move the mail back.
- `DueDate.js` (detail view) now returns its write promise so the archive waits for it.

Pinned by `DueDateModal/emailPostponeArchive.test.js` and `DueDateModal/DueDateModalEmailArchive.test.js`.

## A newer email brings a task planned for later back to today (AT-3194, 2026-12-01)

Karsten's Kita task was open, but he had postponed it by hand to Saturday. On Tuesday the Kita
proposed new dates in the same thread: the email became a comment in the task chat and the task
stayed on Saturday. Reopening only covered **done** tasks, and the date only moved when the email
named a deadline **and** the date was still the one the automation had set (a user's date is never
overwritten, see `buildEmailTaskUpdate`). Decided with Karsten:

- A newer incoming email that asks something of the owner (`plan.reopen !== false`: actionable or
  needs a reply; for a collection to-do `plan.actionable`) moves the task to **now** (`dueDate` and
  `sortIndex`, like the server postpone) when its date is after the end of today in the owner's
  timezone. **Someday included** (`Number.MAX_SAFE_INTEGER`). This holds even when the owner
  postponed the task by hand: new mail outranks the planned day. A done task that is reopened is
  put on today the same way.
- Unchanged: a task due today (its time of day included) or overdue; informational mail; mail the
  owner sent; an email older than the task's last one; a task that belongs to someone other than
  the mailbox owner (`task.userId !== gmailData.accountUserId`: the day is the owner's, and a task
  handed on is the assignee's to plan); a rejected assistant suggestion.
- A deadline the email itself names (`plan.dueDate`, applied under the baseline rule) wins over
  today. If the date was still the automation's, the baseline moves with it, so a later email may
  still name a deadline.
- "Today" is `getEmailOwnerTodayEnd(userData)` (`getUserLocalDayBounds`, UTC without a timezone),
  computed by the caller and carried in the plan as `todayEndsAt`; without it nothing moves. The
  check uses `max(todayEndsAt, now)`, so a day end computed before midnight never moves a task to a
  later time. Callers: `continueEmailThread` (thread tasks and collected threads) and
  `appendEmailToBundleTask` (its `userData`, from `create_task` and the bundle continuation).
- Effects worth knowing: a task with `alertEnabled` gets its reminder at the next alert tick (the
  reminder time is `dueDate`); subtasks keep their own dates (the server postpone does not move
  them either).

Pinned by the AT-3194 blocks of `emailTaskContentUpdate.test.js` (unit),
`emailThreadContinuation.test.js` (through the real comment transaction) and
`emailTaskBundle.test.js`. Test note: `getEmailOwnerTodayEnd` loads moment-timezone, and the root
`__mocks__/moment.js` pins `Date.now` to 2019 once moment is loaded; a suite that compares with the
real clock after a continuation needs `jest.mock('moment', () => jest.requireActual('moment'))`.

## The Email badge opens the newest email of the task (AT-3200, 2026-12-03)

Karsten's "Hacker News Digest" task in Alldone Consulting (Messages) showed the newest digest, but its
Email badge still opened the previous one. Cause: every badge (`GmailTag` →
`getGmailTaskWebUrl`) built its link from `gmailData.messageId`, the email the task was created from,
and a newer email (thread continuation or collection to-do) was only appended to
`gmailData.messageIds`.

- **`messageId` is never rewritten.** It is the task's identity: thread registry and
  `matchesEmailThread` without a thread id, `gmailData.messageId` queries of the email line, the
  AT-3165 star, duplicate checks. The badge target is `gmailData.latestMessage`
  (`{ messageId, threadId, receivedAt, webUrl }`), written by `TaskCommentService.addComment` for every
  `linkEmail` comment, in the same transaction that appends to `messageIds`
  (`functions/Email/emailTaskLatestMessage.js`). The client prefers it
  (`getEmailTaskLinkMessage` in `utils/Gmail/gmailTaskUtils.js`; Outlook uses its `webUrl`, which goes
  through `getSafeNavigationUrl`) and falls back to `messageId`/`webUrl`.
- **It only moves forward**, by `receivedAt` (Gmail `internalDate`, the order `lastEmailReceivedAt`
  uses), compared with the current target (`latestMessage`, else the origin's `receivedAt`). A late
  older email is linked and commented but not opened; an email without a received time never moves
  it; the same time is ordered by message id, so the result does not depend on processing order.
  The comparison uses the task read inside the transaction, so concurrent emails cannot roll it back.
- Only incoming mail moves it: the owner's sent mail (`appendSentMessageToTask`) is not `linkEmail`.
- Not done: no backfill. A task continued before this change keeps opening its origin email until
  its next newer email arrives (`messageIds` carries no order).

Pinned by `functions/Email/emailTaskLatestMessage.test.js` (A → B → replay/late A, concurrency, and a
click on the real `GmailTag`, for thread tasks and collection to-dos) and the AT-3200 block of
`utils/Gmail/gmailTaskUtils.test.js`.

## On phones and tablets the Email badge opens the Gmail app (AT-3400, 2026-12-29)

Karsten's Email badge did not open the right email on the phone; on the desktop the same tasks did. The
Gmail iOS app claims no `https://mail.google.com` links, so the web link opened Gmail's mobile website,
which drops the message and shows the inbox. `openEmailLink` (`utils/Gmail/openEmailLink.js`; `GmailTag`
and the unread email rows) now opens
`googlegmail://conversation/?conversationID=thread-f:<decimal>&account=<address>` there
(`getGmailIosAppUrl`), its Android counterpart on Android (below), and the web link everywhere else.

- **Google does not document this format.** Source: alexhaslam.dev/posts/ios_deep_links (tested with
  Gmail 6.0.261109, iOS 27.2.1); Karsten confirmed it on his iPhone. The older `googlegmail:///cv=…` is
  dead. If the badge lands in the inbox again, check first whether Gmail changed the format.
- The number is the API's hex **thread** id as an exact decimal (`BigInt`: it does not fit a JS number).
  It opens the conversation, not one message. The thread is the linked message's own
  (`latestMessage.threadId`), never `gmailData.threadId` next to a newer `latestMessage`: a collection
  to-do holds several threads. Without a thread id the web link stays.
- **Without the Gmail app** the web link opens. In Safari after 3 seconds (`openAppLinkWithFallback.js`): a
  page cannot ask iOS whether an app is installed, so it watches whether the page gets hidden. Safari's
  dialog takes the focus, so the wait restarts when the focus returns.
- **In the iOS app the shell is asked first** (`GmailAppPlugin.swift`, `LSApplicationQueriesSchemes`), and
  with Gmail installed there is no fallback. Before the first opening iOS asks "Alldone wants to open
  Gmail", and the page stays visible and focused behind it: the 3-second guess opened Safari over the
  question (seen on Karsten's iPhone Duo, iOS 27.4; once allowed, iOS did not ask again). Shells built
  before the plugin still guess.
- `googlegmail:` and `intent:` are deliberately not in `safeUrl.js`: the links are built from a checked
  id, and no stored link may use these schemes.
- **Android** (`getGmailAndroidAppUrl`): the Gmail app claims no `https://mail.google.com` links there
  either, not even with its package named. It does claim `https://gmail.app.goo.gl/?link=<wrapped>`, and
  opens a conversation when `tf=cv`, `account=<address>` and `th=#thread-f:<decimal>` (in the fragment of
  the wrapped link) are there. Not documented anywhere; read from the app (2026.05.11): the exported
  `SearchDeepLinkTrampolineActivity`, "tearoff CV link" in `TrampolineActivity`. In the emulator the app
  accepted the link and read account and conversation; opening the email itself is not confirmed yet.
- The Android link must be an `intent://` link with `package=com.google.android.gm`: Play services claims
  `*.app.goo.gl` too and sends the plain link to the browser. `S.browser_fallback_url` carries the web
  link for a phone without the Gmail app, so Android needs no timer.
- To check the format after a Gmail update: `adb shell dumpsys package com.google.android.gm` lists the
  accepted links; open one with `adb shell am start` and read the `TrampolineActivity` lines in logcat
  ("Account not found…" means it was parsed, "Missing accountName or conversationId…" that it was not).
- `intent:` and `googlegmail:` both only work for an account that is set up in the phone's Gmail app.
- **The emails in the email line popup** open through `openEmailLink` too; their rows carry the thread id.
- **Every other web link to a Gmail message** (links in texts, chat cards, wiki pages, "Open draft" of a reply,
  unsubscribe without a web address, Gold history) goes through `openGmailMessageLink`
  (`utils/Gmail/openGmailMessageLink.js`). `installWindowOpenGuard` calls it for each `window.open`, so no call
  site has to know about Gmail and links stored long ago work too. Those links name a **message** id, and a
  later reply's id is not the thread id, so the mailbox is asked first (`getMessageStates` returns
  `threadId`). The web link opens instead when that takes over 4 seconds or fails, and at once, as before,
  for a mailbox the user has not connected. After the lookup the web link opens in place, not in a new tab.
- Not covered: links to standalone drafts (`#drafts?compose=…`), labels and searches, and addresses copied
  from Gmail's own address bar (`#inbox/FMfcg…`), whose ids the Gmail API does not know.

Pinned by `openEmailLink.test.js` and `openGmailMessageLink.test.js` in `utils/Gmail/`, and the AT-3400 blocks
of `gmailTaskUtils.test.js`, `safeUrl.test.js` and `EmailLabelModal.test.js`.

## An open email task stars its Gmail message; "Create email task" in Chats > Unread (AT-3165, 2026-11-26)

Two parts, decided with Karsten:

- **Star while open.** When the server creates an email task, it stars exactly the message the task
  was created from, in the mailbox it came from (`functions/Gmail/gmailTaskStar.js`). That covers the
  email line's `createTask` (`createTaskFromEmail`; every "Create task" button, the new unread row
  action included) and the labeling run's `create_task` (`starEmailForCreatedGmailTasks` in
  `executePostLabelPrompt`). A continued, reused or collected task (`existing`) is not starred again.
  Tasks created before AT-3165 are not starred afterwards, and Outlook is untouched.
- **Done removes it, a workflow step does not.** `onUpdateTaskSecondGen` →
  `syncGmailTaskStarIfDoneChanged` acts only when `inDone` flips. Reopening (by hand, or by a new
  email in the thread) stars the message again. Deleting the task removes the star too, except for
  the delete that ends a project move: the move keeps the task id, so `onDeleteTaskSecondGen`
  first looks for the id in the mailbox owner's projects.
- **A star the user set before the task existed is theirs.** It is recorded as `preexisting` and
  never removed (Karsten's choice over the literal "remove on Done"). Two open tasks of one email
  share one star: it goes when the last of them is done.
- **Gmail call**: `messages.modify` on that one message, `STARRED` only. INBOX and UNREAD stay, so
  the archive on completion (`emailTaskCompletion.js`) and on postponing (AT-3164) are unchanged and
  independent of the star.
- **Why a registry**: `gmailData` is member-writable and not bound in firestore.rules, so the
  triggers never act on it alone. The server writes `users/{owner}/gmailTaskStars/{taskId}` when it
  stars (`connectionKey`, `messageId`, `projectId`, `wasStarredBefore`, `state`: `pending` |
  `starred` | `preexisting` | `removed` | `deleted` | `missing`). The collection is server-owned in
  the rules. The task's `gmailData.accountUserId` only says which tree to read; the message and
  connection come from the entry. A task copy with the same id in another project counts only after
  the original is gone and the project lists the owner.
- **Errors and retries**: the entry is written `pending` (with `wasStarredBefore`) **before** the
  star call, and each Gmail call is retried once on 429/5xx. A failed star never fails the task.
  Asking for a task for the same email again returns the existing task (no second task, no Gold) and
  finishes a `pending` star (`resumePendingTaskEmailStar`). A failed unstar on Done is logged; the
  entry stays `starred` and the next Done tries again. There is no background retry.

**Unread row action.** Each email row in Chats > Unread has "Create email task" ("E-Mail-Task
anlegen") between Archive and Mark as read. It creates the task for exactly the row's `linkedEmail`
(connection + message id) through the same `createTask` path and its server-side dedupe. Concurrent
presses for one email, in the row and in the thread, share one request (`requestEmailTaskCreation`).
A row whose comment carries `gmailData.taskCreated` shows "Task created" and opens the task
(`EmailTaskAction`). `EmailTaskAction` requires the email line backend and the URL system lazily, so a
row test does not need the store or Firebase.

**The row leaves on the press (AT-3187, 2026-11-27).** Karsten: "the message should disappear at
once and the task be created in the background in the cloud". Since then the press does not wait
for the 4-8s the server takes (`UnreadTriage/unreadEmailTaskCreation.js`):

- The email is marked `pending` in a module-level store, and `UnreadMessagesList` drops every row of
  a pending email in the same render (out of the chip counts, the "Mark as read" refs and the archive
  registry too).
- In the same press the email's unread state is cleared the way Archive does it (AT-2424,
  `clearChatCommentsForLinkedEmails`), so the red and grey counters and the last-unread redirect
  (AT-3104/3108) react at once. Decided: the redirect to the tasks happens at once, as for Archive.
- On success the comments are marked read once more (`markAlldoneChatsReadForLinkedEmails`, catches a
  comment that came in meanwhile). On failure the undo restores the unread state _while the row is
  still hidden_, then the email becomes `failed`: the row comes back once, with a red action and a
  red "Task couldn't be created. Try again" line under the message that retries. Decided: the hint
  sits in the row, no alert. Only when the press already opened the tasks (`leftChats()`) does an
  alert say it, as the archive buttons do.
- The state lives at module level, not in the row or a provider: the row unmounts on the press and
  the redirect can unmount the whole Chats view before the failure arrives. A press for a pending
  email returns the running promise, so a double click sends one request.
- Known gap, shared with Archive: if the tag auto-advance (AT-3120) left the tag meanwhile, the
  restored row is under its old tag.

Pinned by `functions/Gmail/gmailTaskStar.test.js`, the AT-3165 blocks of `emailLineService.test.js`,
`serverSideGmailLabelingSync.test.js` and `UnreadMessageRow.test.js`,
`UnreadTriage/unreadEmailTaskCreation.test.js` (slow success, failure + retry, double press), and the
registry case in the rules emulator suite.

### A star set in Gmail creates the email task (AT-3165 follow-up, 2026-11-26)

`functions/Gmail/gmailStarTaskImport.js`. Decided with Karsten:

- **Where the star is seen.** There is no Gmail push (no `users.watch`/Pub/Sub) in this codebase. The
  only mailbox watcher is `pollGmailLabelingSecondGen` (every 5 min, labeling-enabled premium
  connections), and its labeling cursor reads `messageAdded` only. The import runs on that same tick
  (`runStarImportOnPollTick`, three call sites: labeling due, not due, labeling lock held) with its
  **own** cursor over `history.list({ historyTypes: ['labelAdded'] })`, keeping only additions of
  `STARRED`. Connections without labeling get nothing (Karsten's choice). Delay: up to one tick.
- **Switch**: `createTaskOnStar` on the labeling config, default on ("Create a task when I star an
  email in Gmail" in the labeling settings). Off drops the cursor.
- **No backfill.** First run, switching it back on, a gap over `MAX_CURSOR_GAP_MS` (1 h since the
  last successful run) and an expired history id (404) only store the mailbox's current historyId.
  Stars from such a gap are not imported, on purpose.
- **Creation**: `createTaskFromEmail` (the "Create task" path: title, routing, Gold, thread
  continuation, linked-task guard) for the exact message id of the history record, on the
  connection key of the poll. With `adoptExistingStar: true`, server-internal only (the callable's
  `createTask` case never passes it): the star that asked for the task belongs to it
  (`wasStarredBefore: false`, `origin: 'gmail_star'`), so **Done removes it** and reopening restores it
  (Karsten's choice). A star that was already there when a task was created by a button stays
  `preexisting` and is never removed, as before.
- **Message already linked**: open task → nothing. Done task → **reopened to Open**
  (`reactivateDoneTaskForAssistantWork({ toOpen: true })`; an assistant workflow task goes to its
  first step) and the star is adopted for it (`adoptTaskEmailStar`). Reopening requires proof that the
  star came after Done: its history record id is above `doneHistoryId` (mailbox historyId the Done
  trigger reads right after removing the star), or, with no such record, the task's `completed` is
  more than 10 minutes before the start of the history window. A linked task with no registry entry
  is reopened only if the mailbox owner owns it.
- **Alldone's own stars** (creation, reopen) never create or reopen anything: the registry entry is
  written before the star call, so the event always finds a linked open task; Alldone never stars a
  Done task.
- **Duplicates and races**: a lease on `users/{uid}/gmailStarImports/cursor_{key}` (one run per
  connection); a claim `event_{key}_{messageId}_{recordId}` per star event; every decision re-reads
  the current state (message still starred and not in Trash/Spam/Drafts, linked task, open/done), so
  a replay without its claim is still a no-op; `createTaskFromEmail`'s own guards cover a concurrent
  click. At most 10 messages per run; a transient failure keeps the cursor before that event (3
  attempts); insufficient Gold and no project access are final. `gmailStarImports` is server-owned in
  firestore.rules (a rewound cursor would replay old stars).
- **Limits**: a star within ~10 min after Done of a task without `doneHistoryId`, or set before the
  Done trigger ran, does not reopen it. Unstarring in Gmail does not complete the task. A star on a
  later message of a thread that already has a task continues that task (existing
  `continueEmailThread` behaviour, which may reopen it) and is not adopted. Reopening on the owner's
  own behalf does not reverse completion statistics (no cross-user marker).

Pinned by `functions/Gmail/gmailStarTaskImport.test.js` (simulated mailbox with history ids, real
registry logic in the loop), the "stars the user set in Gmail" block of `gmailTaskStar.test.js`, the
`toOpen` cases of `doneTaskReactivation.test.js`, the switch cases in `gmailLabelingConfig.test.js` and
`GmailLabelingSettings.test.js`, and the `gmailStarImports` rules emulator case.

## The email a task was created from opens the task's chat (AT-3022)

`continueEmailThread` only writes the **later** mail of a thread into its task's chat, and skips the
email the task was created from because the task already lists it. So a task chat used to start with
the second email. Both creation paths (the labeling run's `create_task`, via
`addOriginEmailToCreatedGmailTasks`, and the email line's "Create task") now call
`appendOriginEmailToTask` once the task exists. The line is sender, date and the provider snippet
(`buildReceivedMessageText`, max 300 characters). Decided with Karsten 2026-11-13: no model summary
and no Gold. It uses the continuation comment id (`email_<messageKey>`), so a retry never duplicates
it. It is silent (the new task already notified) and backdated to the email's received time
(`TaskCommentService.addComment({ createdAt })`, never in the future), so it sits above the "added
this task" lines. Mail the owner sent appears as the owner's message (`direction: 'outgoing'`). The
line is best effort and never fails the created task. A continued or reused task gets none. Existing
tasks were not backfilled. Pinned by the "the email a task was created from" block of
`emailThreadContinuation.test.js` and the AT-3022 cases in `emailLineService.test.js` and
`serverSideGmailLabelingSync.test.js`.

## One email address can belong to several accounts, and a connected mailbox has to prove itself (AT-2483)

**The inbound Anna email channel weighs two different kinds of ownership proof, and merging them
into one bag is what broke forwarding.** `findVerifiedUserByEmailIdentity` poured "this is the
account's Firebase-Auth-verified login email" and "this address is a mailbox the account has
OAuth-connected" into a single candidate map and then demanded `size === 1`. Both claims are
ordinary and they routinely name **different** accounts belonging to the same human — so the day a
second account was created by signing in with Google using an address another account had long had
connected, the lookup found two owners and returned `null`. The reply, _"I couldn't match this
sender to a verified Alldone account email"_, says the opposite of what happened: the address was
matched twice, not zero times. Nothing about the connection had changed, which is why it reads as a
broken integration. It also left **no trace at all** — the early return wrote no audit record and
logged nothing, so the only evidence in production was the absence of an
`annaEmailInboundAudit` document.

Evidence is now **ranked**, and only a genuine tie inside one rank is refused:
attested mailbox + verified login > Google-attested mailbox > verified login > Microsoft-attested
mailbox > unattested mailbox.
A connected mailbox outranks a login email because it is the deliberate per-address act — you
OAuth-connect a mailbox INTO the workspace whose Anna should read it, while a login email is merely
how you sign in. **A Microsoft-only attestation does not (NV-07).** It is Graph's
`mail || userPrincipalName`, and `mail` is a directory attribute an Entra tenant administrator sets.
Nothing checks that the tenant owns the address's domain, and sign-in uses the multi-tenant
`/common` authority, so an attacker's own tenant can name a victim's address. It therefore ranks
below a Firebase-verified login and above an unattested connection (`rankCandidate` in
`emailUserRouting.js`). A tenant verified-domain check (Graph `/organization` `verifiedDomains`) was
not added.

**That ordering is only safe because the connected claim is no longer forgeable.** It used to rest
on two pieces of client-writable Firestore data: the token document under the owner-writable
`users/{uid}/private/**` and the `apisConnected` / `emailConnections` entry on the user's own
document. Only Cloud Functions ever write them, but "in practice" is not a security boundary.
`emailIdentityAttestation.js` turns the claim into a proof by asking the **provider** — the only
party that can say which mailbox a refresh token actually belongs to — and recording the answer in
`verifiedEmailIdentities/{sha256(email)}/accounts/{userId}`, a collection no client can write (no
rule, default deny). It is written at OAuth connect time, where the handlers already learn the
address from Google's userinfo / Microsoft Graph, and **lazily** the first time an inbound message
needs to weigh a connection that has no attestation yet — which is what makes every pre-existing
connection work with **no migration**. Three verdicts, and the difference between the last two is
load-bearing: `verified`, `rejected` (the provider named a different address, or refused the
credentials — a fabricated token document lands here and stops counting as evidence at all), and
`unverifiable` (network, timeout, unknown shape), which keeps its pre-AT-2483 precedence so a Google
outage cannot silently revoke everybody's routing. Attestation alone is deliberately **not**
sufficient: the account must ALSO currently list the address, so disconnecting stops routing
immediately. `firestore.rules` closes the same hole at the source — `private/googleAuth_*` and
`private/microsoftAuth_*` are owner-**readable** but no longer owner-writable, while every other
private document (clockSync, gmailLabeling__, calendarProjectRouting__, taskPriorityLearning) keeps
owner read+write.

Three gaps in the same lookup went with it. The collection-group scan over `private` treated **any**
document carrying `email` + `service: 'gmail'` as a connection, so it now runs an allowlist on the
document **id** (`parseCredentialDocId`) — a hand-written `private/whatever` is not a connection
whatever it claims. Connection state was read straight off the legacy `apisConnected` map, so a
mailbox living only in the account-level `emailConnections` map was invisible and a **Microsoft/
Outlook** mailbox could never be a sender at all (`service === 'gmail'` was hard-coded); both now go
through `listEmailConnections`, unioned with the legacy map because that helper returns one shape or
the other, never both. And the scan's `limit(20)` was already at **14** for one address on the
dogfooding account — the OAuth documents of every account that ever connected it, including the
orphans left by deleted accounts — truncating silently in document-name order; the cap is raised and
reaching it is reported.

Two things worth knowing when reading this code. A `users/` document whose Firebase Auth record was
deleted is **not** an owner — `getUser` throws and the candidate is skipped, which is what the
production logs showed for one of the two duplicate accounts. And the attestation read is paid
**once per inbound message** no matter how many accounts claim the address, and not at all when
nothing claims a connected mailbox. Pinned by `functions/Email/emailIdentityAttestation.test.js`,
`functions/Email/emailUserRouting.test.js`, the AT-2483 blocks in
`functions/Email/emailIncomingHandler.test.js` and the credential-document cases in
`__tests__/Firestore/firestoreRules.emulator.test.js`.

## An OAuth connect is completed only by the browser that started it (NV-23)

The Google, Microsoft and MCP-client connect flows used to complete from `(code, state)` alone, and
the state was only a lookup key for the initiator's request. A consent URL that the initiator
forwarded to someone else therefore connected that person's mailbox (or MCP server) to the
initiator's account, with the tokens owner-readable in the initiator's user tree. Now the starting
browser (`utils/oauthBrowserBinding.js`) keeps a random nonce in a `__session` cookie scoped to the
callback path and sends only its SHA-256 (`browserNonceHash`). The initiate callables
(`googleOAuthInitiate`, `microsoftOAuthInitiate`, `beginMcpOAuth`) refuse to start without it and
store it with the state. The callback (`functions/Utils/oauthBrowserBinding.js`) exchanges the code
only for a request that carries the matching cookie, and spends the state either way. The cookie
must be named `__session`, because Firebase Hosting strips every other cookie before forwarding to a
function. The binding only works when the app runs on the callback's host (`my.alldone.app`,
`mystaging.alldone.app`; the cookie is per host). Starting a connect from `alldonestaging.web.app`
or a preview channel fails with "started in a different browser". `returnUrl` must be an Alldone
origin (the `openInBrowserTab` allowlist; localhost only in the emulator) at initiation and again
before the redirect. The callback page posts its result once per app origin instead of to `'*'`,
and the clients accept only same-origin messages. Microsoft connect was broken in production for
about 180 days because `firebase.json` had no rewrite for `/microsoftOAuthCallback`; the rewrite is
back (see the hosting-rewrite note below). Pinned by `functions/Utils/oauthBrowserBinding.test.js`,
`functions/GoogleOAuth/googleOAuthBrowserBinding.test.js`,
`functions/MCP/mcpClientOAuthBrowserBinding.test.js`, `functions/Utils/oauthCallbackPage.test.js`
and `utils/oauthBrowserBinding.test.js`.

## An Anna email names an account only when DKIM proves the sender (NV-06)

The inbound Anna channel routes mail by its SMTP envelope sender, which the sending server can set
to anything. Cloudflare does not give an Email Worker a dependable SPF/DKIM verdict:
`Authentication-Results` is reported missing in Worker headers (workerd#6740), and a sender can
write such a header itself. So the worker verifies the DKIM signatures on `message.raw` itself
(`cloudflare/email-worker/src/senderAuthentication.mjs`: rsa-sha256 and ed25519-sha256,
simple/relaxed, keys over DNS-over-HTTPS, an `l=` that does not cover the whole body is a fail) and
forwards `senderAuthentication: { version, dkim: [{ domain, algorithm, result, keyBits? }], spf }`.
`functions/Email/emailSenderAuthentication.js` accepts the sender only for a verified
**rsa-sha256** signature whose `d=` is aligned with the envelope domain (equal or parent/subdomain),
or for an SPF pass for exactly that domain. Anything else is answered as `unauthenticated_sender` before
`resolveEmailSenderIdentity` runs, so it never reaches an account or an assistant. SPF needs the
connecting IP, which a Worker does not get, so the worker forwards Cloudflare's own
`Authentication-Results` SPF stamp only with `TRUST_CLOUDFLARE_AUTH_RESULTS=true`. Set that only
after confirming on a live message that Cloudflare adds the header and strips a forged one.
Consequence worth knowing: a domain that signs with another domain's key (Google Workspace or
Microsoft 365 without custom DKIM: `d=…gappssmtp.com` / `…onmicrosoft.com`) can no longer use Anna
email until it enables DKIM for its own domain. A payload from a worker without the field is accepted
until `LEGACY_WORKER_GRACE_UNTIL_MS` (2026-11-23) and refused after it. Deploy the worker with
`wrangler deploy` before that date. The guest-meeting reply path (`tryHandleGuestMeetingReply`) is
unchanged: it needs the exact Anna Message-ID as well. Replayed genuinely signed mail still verifies;
that is a limit of DKIM. Pinned by `cloudflare/email-worker/tests/senderAuthentication.test.mjs` (an
independent signer), `emailSenderAuthentication.test.js` and the NV-06 cases in
`emailIncomingHandler.test.js`.

**Ed25519 is not proof on its own; RSA key sizes are measured (AT-3205, 2026-12-03).** After the NSA
advisory of 2026-12-01 (and Filippo Valsorda's reading that 256-bit curves such as Ed25519 may be
weaker than assumed), an aligned `ed25519-sha256` pass no longer authenticates a sender; the reason
is `dkim_algorithm_not_accepted` and the reply asks the sender to add an RSA signature. Domains that
use Ed25519 dual-sign with RSA in practice, so ordinary senders are unaffected. A pass without an
`algorithm` does not count either (every worker that sends a verdict names it). The worker still
accepts RSA keys from 1024 bits (`MIN_RSA_KEY_BITS`); it now forwards `keyBits` for RSA results, and
the functions log `Email Channel: sender proven by DKIM` with the strongest aligned key's
`keyBits`. Raise the minimum to 2048 only after those logs show how many senders would be cut off.
`keyBits` needs the worker redeployed (`wrangler deploy`); the Ed25519 rule needs only the functions,
since the worker has always sent `algorithm`.

**The proof covers the address, not only the domain (2026-12-30).** DKIM and SPF name a domain, and at
Gmail or Outlook everybody has a valid signature of it: a mail that Gmail signed for the attacker,
delivered with `MAIL FROM: <victim@gmail.com>`, was routed to the victim's account. After the domain
proof, `evaluateSenderAuthentication` therefore requires the From header (signed, and written by the
provider) to name exactly the envelope sender; otherwise the reason is `from_header_mismatch` or
`from_header_unreadable`. `readFromHeaderAddress` ignores quoted names and comments and gives up when
more than one address is left. The functions read From out of `payload.headers`, which every deployed
worker sends, so this part needs no worker deploy. The worker additionally refuses a message with more
than one From header, because a signature covers only the last one; that part needs `wrangler deploy`.
Consequence: mail sent through a "Send mail as" alias (From differs from the envelope) is refused with
a reply that says so.

## `users/{uid}.email` is not an identity another system may trust (AT-2908)

alldone.team identifies an alldone.app account by the email address we hand it: embedded tools
key their data on it (`app:<email>`), and it names the same address again when it charges Gold
through `/api/menubar/gold`. That address used to come from `users/{uid}.email`, which the owner
could overwrite from the client (the users update rule only protected membership fields), so an
account could present somebody else's address to external tools, the menubar session and the Gold
webhook. Every address another system treats as an identity now comes from
`functions/shared/verifiedAccountEmail.js`: the Firebase Auth login email, only when verified
(`getVerifiedAccountEmail`), and the reverse lookup through `auth.getUserByEmail`
(`findUserIdByVerifiedEmail`), which holds one account per address. Never fall back to
`notificationEmail` or the document field. The rules additionally allow `users/{uid}.email` only to
be empty or the address in the writer's own token, because the client still forwards it
(`IframeModal`'s `GET_USER_DATA`). Pinned by `functions/shared/verifiedAccountEmail.test.js`
(including source checks of the call sites), `functions/MenubarApp/menubarIdentity.test.js` and the
`account email` block of `__tests__/Firestore/firestoreRules.emulator.test.js`.

**The Gold webhook has two dialects.** A request without `app` (the Anna menubar app, older
alldone.team tools) is booked as `menubar_app_usage` / `menubar_app_refund`, as always. alldone.team's
per-action billing sends `app: 'alldone-team'` plus `operationId`, `product` and `description`, and
is booked as `alldone_team_usage` / `alldone_team_refund` with the description as the Gold-history
subtitle. An `operationId` makes a request idempotent per type (`gold_webhook:<app>:<type>:<id>` in
`goldChangeClaims`), so the caller may retry a timeout. For `alldone-team` a refund must carry the
operationId of its charge and may give back at most what that charge took, once: without that, a
refund after a charge that never happened (an ambiguous timeout) would hand out Gold. Pinned by
`functions/MenubarApp/menubarGoldWebhook.test.js`.

**alldone.team reads the Roadmap Creator's Alldone source on its own site (JO-3355).** Inside
alldone.app the embed window pushes an Alldone project's goals, milestones and OKRs to the Roadmap
Creator over postMessage (`utils/roadmapSourceBridge.js`, protocol version 1). On alldone.team itself
there is no alldone.app page, so alldone.team's Functions ask `POST https://my.alldone.app/api/roadmap/source`
(hosting rewrite → `roadmapSource`, europe-west1, `functions/Roadmap/roadmapSourceApi.js`) for the
alldone.app account linked to the alldone.team account (its `billingAccount.appAccountId` / `email`).
It is signed exactly like the Gold webhook and shares its code (`functions/MenubarApp/alldoneTeamSignature.js`):
`x-alldone-timestamp` (Unix seconds) and `x-alldone-signature` = hex HMAC-SHA256 of
`` `${timestamp}.${rawBody}` `` with `MENUBAR_APP_WEBHOOK_SECRET` (or `EXTERNAL_TOOLS_SIGNING_SECRET`),
compared in constant time, at most 5 minutes off; 401 `INVALID_SIGNATURE`, 503
`SIGNING_NOT_CONFIGURED` without a secret. There is no user token: whoever holds that secret can read
any account's roadmap data, which is the trust the Gold webhook already places in it (it can spend any
account's Gold). Body `{ action: 'projects' | 'snapshot', account: { appAccountId?, email? }, projectId? }`;
the account is found by its user id (what `/api/menubar/session` answers as `accountId`), else by the
verified login email, never by the users document's email field (404 `ACCOUNT_NOT_FOUND`). `projects`
answers `{ success: true, projects: [{ id, name, color }] }`, the list `getActiveRoadmapProjects` gives
the embed window, limited to projects whose `userIds` list the account. `snapshot` answers
`{ success: true, snapshot: { project: { id, name, color, focusAreas }, goals, milestones, okrs } }`,
exactly what `subscribeToRoadmapProject` delivers, read once with the Admin SDK (403 `NOT_A_MEMBER`,
404 `PROJECT_NOT_FOUND`); other errors are `INVALID_ACTION`, `INVALID_ACCOUNT`, `INVALID_PROJECT_ID`
(400) and `INTERNAL_ERROR` (500), always as `{ success: false, error }`. Both sides build the snapshot
from the normalizers in `functions/Roadmap/roadmapSourceModel.js` (a pure module the web bridge imports);
the one difference is the day keys of a time-logged revenue OKR, which the browser takes from its own
zone and the server from the account's stored zone (else UTC). Pinned by
`functions/Roadmap/roadmapSourceApi.test.js` and `__tests__/Roadmap/roadmapSourceParity.test.js`, which
runs the real bridge and the server read on the same documents and requires equal snapshots.

**alldone.team creates tasks in the linked account (`POST /api/team/tasks`).** Whoever owns or edits a Story
Builder video can turn a viewer's comment into a task (alldone_team `functions/src/alldoneAppTasks.ts`).
Hosting rewrite → `teamTasks` (europe-west1, `functions/Tasks/teamTasksApi.js`), signed and with the
account lookup of `roadmapSource` above. `{ action: 'status' }` only answers `{ success: true }`, so
alldone.team knows whether to show the button. `{ action: 'create', account, requestId, name, description? }`
creates the task with `persistSharedTask` (default project, then automatic project routing with
`source: 'alldone_team'`), waits up to 12 seconds for that move (the app opens a task only under its
current project) and answers `{ success: true, taskId, projectId, url }`; `url` must stay on
`https://my.alldone.app/`, alldone.team refuses anything else. `requestId` is idempotent per account
(`teamTaskRequests`, server-only). The text is somebody's comment: never log it. Pinned by
`functions/Tasks/teamTasksApi.test.js`.

**An assistant uses alldone.team as the person it answers (MCP auth type `alldone_app`).** An MCP server on `https://alldone.team` can be connected with "alldone.app account" instead of a token. Nothing is stored: each run calls `resolveMcpSecret` (`functions/MCP/mcpAssistantConnect.js`), which mints, through `getAlldoneTeamMcpToken` (`MenubarApp/menubarApp.js`), an hour-long `adapp_` token with app id `alldone-team-mcp` for the run's `requestUserId` (reused per instance while ten minutes remain). alldone.team checks it at `/api/menubar/session`, which now also answers `accountId` and `appId`, and acts as that person's own alldone.team account, linked to their alldone.app account and paying with their Gold (alldone_team `alldoneAppAccounts.ts`). These tokens expire (`expiresAt`), never count against the menubar app's ten devices and are not listed as devices. The auth type is refused for any other host, because the token speaks for the user's alldone.app account. A run without a requesting user gets no token. Pinned by `functions/MCP/mcpAlldoneAppAuth.test.js` and the `tokens for alldone.team/mcp` block of `functions/MenubarApp/menubarIdentity.test.js`.

## alldone.team pages in the IframeModal are billed by alldone.team's server

An alldone.team tool page opened in `IframeModal` used to get the person's email in `USER_DATA` and ask
the host to take the Gold (`DEDUCT_GOLD` → `deductGoldSecondGen`) before calling its own backend
with no token, which anyone could call directly and use for free. Now the host also hands an
`https://alldone.team` frame a short-lived alldone.app token (`USER_DATA.alldoneToken`, renewed by
`GET_ALLDONE_TOKEN`, minted by `getAlldoneTeamEmbedTokenSecondGen` through `getAlldoneTeamMcpToken`).
The page trades it for a session as the person's linked alldone.team account, and alldone.team charges
each action in Gold through the Gold webhook (`alldone_team_usage`). Once signed in, the page posts
`ALLDONE_SERVER_BILLING`, and from then on the host only acknowledges `DEDUCT_GOLD`/`REFUND_GOLD`
for that frame instead of charging twice. Before that message, the host still charges as before.
Pinned by `IframeModal.test.js`.

## Over email with the small tool set, Anna may change only the calendar events she created over email

A mail without full tool access (next section) runs on a filtered tool set (`getEmailSafeAllowedTools`), because forwarded
mail is untrusted text and a reply can reach external recipients. `update_calendar_event` is in it, but
the bridge (`emailAssistantBridge.js`) executes it only for an eventId Anna created or changed over
email in the same conversation; any other id gets `calendar_event_not_editable_by_email` and nothing
is called. The record of those events is stored on her reply (`emailReplyMetadata.calendarEvents`,
id, calendar, title, start and end only) and read back by `getEmailCalendarEventsCreatedByAssistant`
from replies whose `creatorId` is the assistant, which the comment rules refuse to every client, so a
project member cannot plant an id. Search and delete stay unavailable by email. Before this, Anna
created an all-day event from a forwarded invitation, was told the start time, and answered that she
could not edit it: the tool was filtered out and the event id was gone with the previous run.
Changing an all-day event into a timed one also needs the replaced field cleared: Google's
`events.patch` merges `start`/`end` and answers 400 "Invalid start time" if `date` survives next to
`dateTime` (`clearReplacedEventTimeFields`), and Graph needs `isAllDay: false`. Pinned by the
calendar-event blocks of `emailAssistantBridge.test.js`, `emailDailyTopic.test.js`,
`emailChannelHelpers.test.js`, `assistantCalendarTools.test.js` and `microsoftCalendarProvider.test.js`.

## All tools by email, and a "Ja" before a few of them (AT-3428, 2026-12-30)

**Which mail gets all tools** (`functions/Email/emailToolAccess.js`, decided in the incoming handler and
stored on the queue item as `toolAccess`). DKIM proves who wrote a mail, not that it is new or was
written to Anna: whoever received a mail from the user can deliver it to her unchanged and it still
verifies. So all tools of the assistant need a proving signature that also covers `date`, `message-id` and
the To or CC header naming Anna, and a mail from the last 24 hours. The worker reports this as
`signedHeaders` per passing signature and leaves out a header that occurs twice. Every other mail keeps
the small tool set: BCC to Anna, older mail, an SPF-only proof, a provider that does not sign To, and
every mail while the deployed worker does not send `signedHeaders`. So functions and worker can be deployed in
any order, but the feature is off until `wrangler deploy`. Anna tells the sender why a mail is limited.

**When she asks.** Only when the run reads text somebody else wrote (`emailForeignContent.js`): a forward,
quoted history that is not her own reply, a readable attachment, or an earlier mail of the thread with
any of these (`emailMetadata.foreignContent`, because forwarded text stays in the history). Text pasted
without a marker cannot be recognised. `emailActionGuard.js` holds the list: invitations to people who are
neither in the mail nor named by the sender, changes to events she did not create here, deletions, public
artifact links, public bookings, VM runs, workflow moves, other assistants, scheduled work and assistant
settings, MCP tools, browser clicks and typing, and addresses that appear neither in the mail nor in a tool
result. Do not add a tool because it writes: tasks, notes, contacts and drafts run without a question.
A new tool that reaches other people, deletes or starts a run belongs in the list.

**The confirmation runs what was shown.** The server writes the question with all arguments (an action too
long to show in full cannot be confirmed by mail) and sends it only to the sender.
`annaEmailReplyRecords/{sha256(Message-ID)}` keeps the arguments for three days. A plain "Ja" whose
`In-Reply-To` is that mail takes them out in a transaction and runs them before the model is asked; the
model only reports. "Ja, aber …" is no confirmation: she prepares the changed action and asks again.

**Replies to several people.** With other recipients, foreign text and a tool outside the small set, the
answer goes only to the sender, because foreign text could have asked for private data in it.
Without foreign text the reply goes to everybody as before; who is in CC is the sender's decision.

**Runtime.** The queue still runs in a Firestore trigger (540s). A run is stopped after 8 minutes with an
answer (`whatsAppRunGuard`), the queue lock has a heartbeat, and mail left over is moved to a new queue
document, which starts a fresh invocation. The result of a VM run or delegated task comes in a second
mail (next section). Pinned by the test file next to each module and the AT-3428 blocks of
`emailAssistantBridge.test.js`, `emailInboundQueueProcessor.test.js`, `emailIncomingHandler.test.js` and the
worker tests.

## A second mail when the work is done (2026-12-30)

A VM run or delegated task goes on after Anna's answer was sent. `functions/Email/emailResultNotice.js` mails
the result as a reply to the mail it was asked for in, **to the sender alone, never to CC**: the short notice
of AT-3074 (status, summary, link), never the report.

- The queue processor builds the route (`replyRoute`) from the incoming mail. It travels as
  `toolRuntimeContext.emailReplyRoute`, also through `talk_to_assistant`, and is stored as `emailReply` in
  server-only documents: `pendingWebhooks` for a VM run, `delegatedTaskOrigins` for a delegated task. Never
  take an address for it from tool arguments.
- `notifyVmResultChannels` mails a direct VM run. A delegated task is mailed by `delegationReviewNotice` when
  its AI step reaches the owner, once: the claim removes `emailReply`, so later rounds stay in the app. A
  delegated run that failed or missed its goal has no review notice, so the runner mails it.
- The mail is stored as Anna's own text (`annaEmailReplyRecords`), so an answer to it is no foreign text, and
  in the email topic unless the result is already there. A mail that fails is logged, never retried, and
  never fails the run; `pendingWebhooks.emailNotification` says what happened.
- Needs the Functions deploy and a `vm-job-runner` rebuild (the runner image has `SIB_API_KEY`).

## Anna writes Markdown, the email gets HTML (2026-12-30)

The chat in Alldone renders Markdown, a mail program does not. So the stored message stays Markdown and
`sendAnnaEmailReply` turns it into HTML with inline styles (`functions/Email/emailReplyMarkdown.js`): bold,
lists, headings, links, tables, code, quotes. Do not tell the model to write HTML, and do not strip the
Markdown before the message is stored.

- HTML in the text is escaped, only http(s), mailto and tel become links, and **an image becomes a link**:
  a mail program loads images on its own, so an address from foreign text could carry data out without a click.
- The arguments in a confirmation question stand in a code block, so Markdown in them is shown and not run.
- `annaEmailReplyRecords` keeps `renderEmailText`, the text as the reader sees it. With the raw Markdown a
  quote of her own mail (counted list numbers, no signs) would count as foreign text and cause questions.
- "30. Dezember" is no list: a numbered list starts at 1 or goes on from the previous one.

## No email pill in the task headers; messages are reached through Chats (AT-3110, 2026-11-19)

The All Projects header line and every project header no longer show the email summary pill
(envelope + Inbox/Newsletter/label counts). It duplicated the Chats entry point and confused
navigation, so the header-only `AllProjectsEmailLabelChips` / `ProjectEmailLabelChips` components
and the `showEmailLabels` prop on `AllProjectsLine`, `ProjectHeader` and `ProjectAndUserData` were
removed. Email handling is unchanged: labeling, Chats > Unread, the email label modal and the
standalone Email line (`EMAIL_LINE_ENABLED`, still off) remain. Do not re-add email counts to the
headers; `AllProjectsLineAddTask.test.js` and `ProjectAndUserData.test.js` pin that neither header
renders an `EmailLabelChip` or loads `useEmailLabelGroups`.

## Sent emails that wait for a reply (AT-3193, decided with Karsten 2026-12-01)

Code: `functions/Gmail/sentEmailFollowUp/` (`followUpSchedule.js`, `replyAssessment.js`,
`sentEmailFollowUps.js`, `emailFollowUpService.js`); client `utils/Gmail/emailFollowUp.js`, the
setting `SentEmailFollowUpSetting.js` (Gmail labeling settings) and the task property
`TaskDetailedView/Properties/EmailFollowUp.js`. No silent pilot: on for every labeling-enabled Gmail
connection. Nothing in it sends, drafts or modifies email.

- **Detection rides on the classifier, no extra call.** Only for outgoing mail, the per-email part of
  the first-pass prompt (`GMAIL_EXPECTS_REPLY_GUIDANCE`) asks for `expectsReply` + `outstandingAsk`;
  the cached system/config parts stay identical for all mail. Only an explicit `true` WITH an ask
  counts; FYIs, thank-yous, courtesy questions and anything ambiguous are `false`. The consistency
  auditor never overrides it. `trackSentEmailFollowUp` in the labeling sync registers it (best
  effort, never fails labeling); incoming mail in a waiting thread only sets `replyHintAt` so the
  next tick checks early.
- **State is private and server-owned:** `users/{uid}/emailFollowUps/{threadKey}` (the
  `emailThreadIdentity` thread key, one per thread, so one reminder per thread). Rules: in
  `isServerOwnedUserCollection`. The task carries only `emailFollowUp: { id, ownerId, status }`.
- **The email task is the reminder (Karsten: "use email tasks as the reminder").** The thread's task
  is reused when it is assigned to the owner (reopened if done); otherwise one private task is created
  in the thread's project (label project, else connection project, membership checked) with a
  deterministic id `emailFollowUp_<key>`, registered as the thread task only if the thread had none.
  Its reminder date (`dueDate`) is the follow-up date, which is what keeps it out of Today until then.
  An existing task already due earlier is never postponed.
- **Delay:** `users/{uid}.emailFollowUpSettings.delayBusinessDays`, default 3, 1-20, written only by
  `emailFollowUpSecondGen` (`update_settings`; a server field in `ownerUpdateKeepsServerFields`). Mon-Fri
  in the user's timezone (`users/{uid}.timezone`, same resolution as auto-postpone), the send day does
  not count, due at 00:00 local. No public holidays.
- **Changing the delay re-plans pending follow-ups (Karsten, 2026-12-01):** every `waiting` one is
  recomputed from its send date and its task moved at once; kept as they are: threads with a
  user-set date (`manualDueAt`) and follow-ups already `surfaced`/finished.
- **Per-thread date override = changing the task's reminder date.** `onUpdateTaskSecondGen` ->
  `syncFollowUpOnTaskUpdate` stores it as `manualDueAt` (the doc must name that task; the marker is
  member-writable); the runner also detects it. Completing or deleting the task stops the waiting.
  "Expect reply" / "Stop waiting" are the callable's `expect_reply` (newest SENT message of the
  task's thread, caller's own connected mailbox) and `stop_waiting`.
- **Runner:** a step of the 5-minute `pollGmailLabelingSecondGen` tick per connection
  (`runSentEmailFollowUpsOnPollTick`), query `nextCheckAt <= now` (single-field index), per-doc lease
  in a transaction, outcome written only while the lease is held. When due (or hinted) it reads the
  Gmail thread: messages after the relevant sent email from someone else. Header/subject/sender rules
  mark out-of-office and automated mail (no model, no Gold); a person's message gets one small model
  verdict (`answer` | `next_step` clear; `acknowledgment` | `unrelated` do not), cached per message,
  charged as Gold source `email_follow_up_check`. Gmail errors, an unusable model answer or no Gold
  are UNKNOWN: retried with backoff (5m..6h), never read as silence. Still waiting when due ->
  `surfaced` with one comment (deterministic id) naming recipient, ask and email link; then watched
  for late replies every 6 h for 21 days.
- **Clearing never closes unrelated work** (`releaseFollowUpTask`): a task created for the follow-up
  (or reopened by it) is completed only if its date is still ours and no answer is owed
  (`messageData.needsReply`); a reused task only loses the marker and gets its old date back if the
  date is still ours.

Pinned by `functions/Gmail/sentEmailFollowUp/*.test.js` (shared doubles in
`functions/Tests/sentEmailFollowUpHarness.js`), the AT-3193 block of `gmailPromptClassifier.test.js`,
`utils/Gmail/emailFollowUp.test.js`, `EmailFollowUp.test.js` and `SentEmailFollowUpSetting.test.js`.

## The "… replied" comment links its follow-up reminder (AT-3212, decided with Karsten 2026-12-03)

When a reply clears a follow-up, `releaseFollowUpTask` writes the comment "… hat geantwortet. Die
Nachfass-Erinnerung für diese E-Mail ist erledigt." with `emailFollowUpReminder: { projectId, taskId }`
taken from the follow-up's own record (`data.task`, `buildReminderTaskReference`), never from text.
`TaskCommentService.addComment({ emailFollowUpReminder })` stores it only when it names exactly one
task by valid ids, and `firestore.rules` keeps the field off every client create/update of
`chatComments` (server-only, like chat cards), so a member cannot plant a link.

- **The comment is always on the reminder task itself** (reused thread task, reopened task or the
  created `emailFollowUp_<key>` task), so the link usually points at the task whose chat shows it
  (SM-496 was `mode: 'reused'`). Karsten: show it anyway; it opens the task's **Properties** tab
  (`getDvMainTabLink(projectId, taskId, 'tasks')` through `URLTrigger.processUrl`), also when done.
- **Rendering:** `EmailFollowUpReminderLink` (fixed label "Open follow-up reminder", no target data)
  under the comment in the comment popover (`Comment.js`, closes the popover via `onNavigateAway`) and
  in the thread (`MessageItemBody`, prop `emailFollowUpReminder` from `MessageItem`). Not in the
  Chats > Unread preview, which is one big "open chat" button.
- **No link** (`utils/Gmail/emailFollowUpReminderLink.js`): older comments without the field, a
  malformed/ambiguous value (a list, a path in an id), a non-member or anonymous viewer (no read at
  all), a task that no longer exists, a denied or failed read, or a private task whose `isPublicFor`
  does not name the viewer. No backfill of older comments.

Pinned by the AT-3212 blocks of `sentEmailFollowUps.test.js` and `TaskCommentService.test.js`,
`utils/Gmail/emailFollowUpReminderLink.test.js`, `EmailFollowUpReminderLink.test.js`, the AT-3212
case of `firestoreRules.emulator.test.js` and the browser harness `browser-tests/at3212/run.js`.
