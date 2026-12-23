# AT-3350: chat cards (A2UI) follow the app's colour mode

```bash
npm test -- --watch=false components/ChatsView/ChatDV/EditorView/ChatUi \
    components/Feeds/FeedsModals/ListCommentsComponents/Comment.test.js
node browser-tests/at3350/run.js [--skip-build] [--shots <dir>]          # PLAYWRIGHT_MODULE=<path>
```

Every component of the card catalog (`cards.js`) in the chat of a task, the task comment popup,
Assistant Mode and the popup over it: the real components on at3317's page, in Chromium, in both
modes. `run.js` lists what is asserted (contrast, keyboard ring, live switch, same layout).

Light mode must stay as it was. To compare with the code before a change, build that code into a
second directory and compare the `card-geometry.json` and `*-light.png` of the two runs:

```bash
git stash push -- components
AT3350_BUILD_DIR=browser-tests/at3350/.build-before node browser-tests/at3350/run.js --expect-broken --shots /tmp/before
git stash pop
node browser-tests/at3350/run.js --shots /tmp/after
```

Data is synthetic and every request outside the harness server is aborted. This is browser emulation
with fixtures, not the signed-in app.
