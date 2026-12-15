# AT-3248: the comment popup reads like every chat

```bash
npm test -- --watch=false components/UIComponents/FloatModals/RichCommentModal
node browser-tests/at3248/run.js [--skip-build] [--shots <dir>]   # PLAYWRIGHT_MODULE=<path> for an external Playwright
node browser-tests/at3248/run.js --before   # screenshots only, for a build of the old layout
node browser-tests/at3248/run.js --webkit --duo-only  # iPhone Duo sizes with simulated keyboard
```

The harness mounts the real `TaskChatPopup` → `RichCommentModal` → `CommentsList` → `EditForm`
(real Quill) inside the real `AppPopover` / bottom sheet, with synthetic data only. Only data leaves
are replaced (`setup.js`): the task chat's messages (an in-page thread a send appends to, followed by
an assistant answer 6s later), the authors and the task document. `run.js` aborts every request that
does not go to its own local server, so nothing reaches Firebase.

On desktop 1280×900 (dark and light), a 1280×560 window, and 390×844 and 375×600 phones, it checks:

- header on top, then the thread, then the composer (with "Chat öffnen" on desktop), all inside
  the window;
- the newest five comments, oldest first, with the newest right above the composer;
- the thread opens on the newest comment and scrolls on its own, so scrolling it moves neither the
  header nor the composer;
- Enter in the composer sends; the question shows at the bottom with the assistant's waiting card
  under it, then the answer lands below it and the thread follows. The popup stays open;
- with 2 comments the card fits its content; with none, "Noch keine Kommentare" sits above the
  composer.

The Duo cases also simulate the keyboard shrinking the layout viewport by 372px on the
951×669 inner display with a workflow and the 466×678 outer display with an 84px status column.
In portrait (669×951) the tests reserve 82px at the top and simulate 585px of remaining height
with the keyboard open. They cover a task with workflow controls and a chat with a linked email,
including a rotation with the editor focused. They check safe width, a one-row input, tool access
and sending a long draft by touch. A long discussion title on the outer display also checks
that the open topic keeps the thread visible without repeating a message preview under its title.

Screenshots land in `.build/screenshots/`. Needs `web-bundler/node_modules`, the
`replacement_node_modules` overlay and Playwright Chromium, as every harness here does.

With the right status column, the Duo tests tap Close, Open chat and Archive all emails.
The archive fixture includes one older message outside the visible thread. A local stub
captures message IDs instead of contacting a mailbox.
