# AT-3309: a chat popup opened with unread messages opens at the first of them

```bash
npm test -- --watch=false openingUnreadBoundary useChatAutoScroll.unreadAnchor RichCommentModal.chatOrder CommentsList ChatBoard
node browser-tests/at3309/run.js [--skip-build] [--shots <dir>]   # PLAYWRIGHT_MODULE=<path> for an external Playwright
node browser-tests/at3309/run.js --before   # screenshots only, for a build of the old behaviour
```

The harness mounts the real `TaskChatPopup` → `RichCommentModal` → `CommentsList` (with the
"Unread messages" divider) and the real `useChatAutoScroll` / `useOpeningUnreadBoundary`, with the
unread state in the real redux `projectChatNotifications`. Only data leaves are replaced
(`setup.js`): the thread (`thread.js`, `messages.js`), the parent task (AT-3244 leaf), the authors
(AT-3236 leaf) and the read-clear, which empties the unread state 300ms later like the listener.
`run.js` aborts every request that does not go to its own local server, so nothing reaches Firebase.

Query parameters: `unread=<n>` (newest n unread), `total=<n>`, `delay=<ms>` (nothing, then a partial
snapshot with the newest two, then the whole window), `late=1` (the read comment above the divider
grows at 2.2s, a new message arrives unread at 2.6s and is read at once), `noarrive=1`.

It checks, sampling the position every 150ms after the thread has loaded:

- 4 unread (desktop) and 8 unread (more than the usual 5; the popup loads 9): the divider stays
  8px below the top of the thread, the first unread message is the first one in view, and the
  thread is not at its end;
- delayed load + read transition + late growth + a new message (desktop and a 390×844 phone): the
  same at every sample;
- the reader scrolls (wheel): the late growth no longer pulls the thread back to the divider;
- no unread messages (immediate and delayed, with a new message): no divider, the thread opens and
  stays on the newest message and loads the usual 5 comments.

Screenshots land in `.build/screenshots/` (`--before`: `.build-before/screenshots/`). Needs
`web-bundler/node_modules`, the `replacement_node_modules` overlay
(`cp -R -f replacement_node_modules/* node_modules/`) and Playwright Chromium.
