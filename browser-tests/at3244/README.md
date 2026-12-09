# AT-3244: answer a notification in the task's comment popup

```bash
npm test -- --watch=false components/Anna/annaReplyTarget.test.js components/Anna/AnnaShell.test.js \
    components/Anna/AnnaConversation.test.js components/Tags/TaskExecutionStatusTag.test.js \
    components/UIComponents/FloatModals/RichCommentModal/TaskChatPopup.test.js
npx jest --config ci/jest.functions.config.js functions/Assistant/noticeReplyTarget \
    functions/Assistant/vmInputNotice functions/Assistant/preConfigOriginNotice \
    functions/Assistant/assistantStatusHelper functions/Tasks/workflowStepMove
node browser-tests/at3244/run.js [--skip-build] [--shots <dir>]   # PLAYWRIGHT_MODULE=<path> for an external Playwright
```

The harness mounts the real `TaskChatPopup` → `RichCommentModal` → `CommentsList` →
`VmInteractionCard`, the real Anna activity card (`AnnaActivityGroup`, `anna.css`) and the real
`TaskExecutionStatusChip`, with synthetic data only. Only data leaves are replaced (`setup.js`): the
task chat's messages, the authors and the task document. `run.js` aborts every request that does not
go to its own local server, so nothing reaches Firebase.

The click decision uses the real `annaReplyTarget` helpers that `AnnaShell.interceptLink` uses. The
resolve/present plumbing around them (task check, no navigation, layout kept, "Open chat") is pinned
by the AT-3244 block of `AnnaShell.test.js`. The harness only records a click that would navigate.

In Anna only (desktop 1280px dark and light, phone 390px), it checks the following:

- The activity card of a task chat that waits for the user opens the comment popup. Nothing
  navigates, the layout stays Anna only and the chat keeps its scroll position. The popup shows the
  VM's question card and the composer inside the window; on a phone it is the bottom sheet.
- Escape on desktop, or the sheet's backdrop on a phone, closes it. Nothing navigates and the scroll
  position is unchanged.
- "Antworte im Task-Chat" (a notice with a `replyTarget`) opens the same popup, and a click outside
  closes it.
- The ordinary "Hier geht es weiter" task link and a task-change card still navigate.

On a task row, the "Wartet auf dich" chip opens the same popup.

Screenshots land in `.build/screenshots/`. Needs `web-bundler/node_modules`, the
`replacement_node_modules` overlay and Playwright Chromium, as every harness here does.
