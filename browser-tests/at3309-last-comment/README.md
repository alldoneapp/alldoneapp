# AT-3309 follow-up: the chat popup opened through the real "Last comment" row

```bash
node browser-tests/at3309-last-comment/run.js [--skip-build] [--shots <dir>] [--json <file>]   # PLAYWRIGHT_MODULE=<path> for an external Playwright
node browser-tests/at3309-last-comment/run.js --before   # same checks, reported only (for a build of older code)
ONLY='4-unread|no-unread' node browser-tests/at3309-last-comment/run.js --skip-build
```

`browser-tests/at3309` mounts `TaskChatPopup` directly. This harness instead renders the assistant
line's real `LastCommentArea` (the "Letzter Kommentar" header and card; `?line=all` for the All
projects line), waits for the red unread card and CLICKS it, which opens the real
`LastAssistantCommentWrapper` → `AppPopover` → `RichCommentModal` → `CommentsList`. The real
`useGetMessages`, `useLastCommentPreview`, `useOpeningUnreadBoundary`, `useChatAutoScroll` and redux
store run. Only Firestore leaves are replaced (`setup.js`): the comment listener (`thread.js`, with
Firestore's `created desc` + `limit` and `fromCache` metadata), the chat document, the preview's
direct server reads, the parent task, the authors and the read-clear (empties the unread state after
`readMs`, default 300ms). `run.js` aborts every request that does not go to its own local server.

Query parameters: `unread`, `total`, `delay` (each new listener: nothing, a two-comment cache
snapshot at delay/2, the server window at delay), `readMs`, `late=1` (+`noarrive=1`), `line=all`.

Cases: 1 unread (thread rests at its end with the divider in view), 4 and 8 unread (All projects
line), delayed load + read transition + late growth + new message (desktop and a 390×844 phone
sheet), instant read-clear, the reader scrolling, no unread (immediate and delayed). Each checks the
divider "Ungelesene Nachrichten" stays near the top in every 150ms sample, the thread is never at
its end, and the first unread message is the first one in view; without unread messages: no
divider, the newest message, the usual five comments.

Built from 295f9ca7ea (before AT-3309) it fails 24 checks (no divider, popup at the end), matching
the production report; on the merged code all 67 pass.
