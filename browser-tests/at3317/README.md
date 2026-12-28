# AT-3317: generated task cards open their task in every chat

```bash
npm test -- --watch=false components/ChatsView/ChatDV/EditorView/ChatUi \
    components/Feeds/FeedsModals/ListCommentsComponents/Comment.test.js \
    components/UIComponents/FloatModals/RichCommentModal/CommentsList.test.js components/Anna/AnnaShell.test.js
node browser-tests/at3317/run.js [--skip-build] [--shots <dir>]          # PLAYWRIGHT_MODULE=<path>
```

The harness draws one assistant answer with a show_ui card (an ObjectCard and an ObjectList of tasks)
and a task tool card (with Done / Postpone) in:

- the chat of a task, note, topic and contact detail view (real `MessageItem` with its Swipeable);
- the task comment popup (real `TaskChatPopup` → `RichCommentModal` → `CommentsList` → `Comment`);
- Assistant Mode, Anna only, the iPhone/Duo layout (real `AnnaMessageBody` in anna.css bubbles), in a
  browser and with the iOS shell's page origin emulated (`shell=1`, AT-3316 leaf), plus the task chat
  popup over Anna with the opener AnnaShell gives it.

The click interception is a copy of `AnnaShell.interceptLink` around the real `resolveAnnaLink`; the
real one and `openChatUiPathFromPopup` are pinned by `AnnaShell.test.js`. Nothing navigates: the
router records into `window.__opened` (Alldone), and in Anna into `window.__hiddenNavigation` (the app
hidden behind the chat: the reported "nothing happens"); Anna's own opening into `window.__annaOpened`.

WebKit and Chromium, touch taps at the iPhone Duo's outer (466×678) and inner (951×669) display sizes
and a 390×844 phone, mouse clicks at 1280×900. Every request that does not go to the local harness
server is aborted; only synthetic data is used. This is browser emulation, not a device test.

**Reproducing the defect on the old code.** Build the harness against the code before the fix into a
second directory, then assert the defect:

```bash
git stash push -- components          # the fix's tracked changes
(cd web-bundler && AT3317_BEFORE_FIX=1 node_modules/.bin/webpack --config ../browser-tests/webpack.harness.js \
    --mode development --env harnessEntry=$PWD/../browser-tests/at3317/harness.entry.js \
    --env harnessOut=$PWD/../browser-tests/at3317/.build-broken --env harnessSetup=$PWD/../browser-tests/at3317/setup.js)
git stash pop
AT3317_BUILD_DIR=browser-tests/at3317/.build-broken node browser-tests/at3317/run.js --skip-build --expect-broken
```

Before the fix every tap in Anna only moved the hidden app, and the popup drew no card. The detail
view chats already opened the task through the router.
