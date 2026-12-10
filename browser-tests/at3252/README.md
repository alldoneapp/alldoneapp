# AT-3252: a chat topic card (the Daily Briefing) opens the topic's comment popup

```bash
npm test -- --watch=false components/Anna/annaReplyTarget.test.js components/Anna/annaActivityNavigation.test.js \
    components/Anna/AnnaShell.test.js components/UIComponents/FloatModals/RichCommentModal/TaskChatPopup.test.js
node browser-tests/at3252/run.js [--skip-build] [--shots <dir>]   # PLAYWRIGHT_MODULE=<path> for an external Playwright
```

The harness mounts the real Anna activity cards (`AnnaActivityGroup`, `anna.css`) of the report (a
task card, the Daily Briefing card, the same topic as an untyped "chat" card, a note card) and the
real `TaskChatPopup` → `RichCommentModal` → `CommentsList` with `objectType: 'topics'`, with
synthetic data only. Only data leaves are replaced (`setup.js`): the topic's messages, the authors,
the parent object read and the chat object listener. `run.js` aborts every request that does not go
to its own local server, so nothing reaches Firebase.

The click decision is the real `getAnnaChatPopupTarget` with the inputs `AnnaShell.present` gives it:
the chat type the target check read (`resolveAnnaActivityPath`, stubbed with the harness's chat
types; `?offline=1` makes it answer "could not tell") and the card's type badge. The resolve/present
plumbing is pinned by the AT-3252 block of `AnnaShell.test.js`.

Checked in Anna only (desktop 1280px dark and light, phone 390px): title and "Antwort" open the topic
popup without navigating, inside the window, with its composer and the topic header; Escape or the
sheet backdrop closes it; the untyped card opens it too; "Chat öffnen" hands over the topic chat
path; the task and note cards still navigate. Offline, the typed card still opens the popup and the
untyped one navigates as before.

Screenshots land in `.build/screenshots/`. Needs `web-bundler/node_modules`, the
`replacement_node_modules` overlay and Playwright Chromium, as every harness here does.
