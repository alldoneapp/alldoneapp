# AT-3236: chat bubbles in the task chat tab and the comment popup

Renders the real `MessageItem` (header with edit pencil, swipe row, `MessageItemBody` with markdown,
tables, code and link chips), the ChatBoard `BotMessagePlaceholder`, and the real popup
`CommentsList` / `Comment` with `AssistantProgress` inside RichCommentModal's navy card, with
synthetic messages only. Only the author lookup is stubbed (`setup.js`, `userLeaf.js`). The harness
has no Firebase project, and `run.js` aborts every request that does not go to its own local server.

```sh
node browser-tests/at3236/run.js            # PLAYWRIGHT_MODULE=<path> for an external Playwright
```

For the task chat column at 820px, 390px and 320px and the 305px popup, each in light and dark mode
and for a finished answer (with a queued message), a live Thinking card and the local pending
placeholder, it checks:

- your own messages are bubbles on the right, assistants' and other people's on the left, in
  different fills; header and content sit inside the bubble;
- short messages fit their content; long ones stop at the shared maximum (85%, 92% at a column of
  520px or less), the same as Assistant Mode (`browser-tests/at3233`);
- the Thinking card and the pending placeholder take that maximum on the left without a bubble;
- the edit pencil opens the composer at the full row width;
- nothing scrolls sideways.

Screenshots land in `.build/screenshots/`. Needs `web-bundler/node_modules` and the
`replacement_node_modules` overlay, as for every harness here.
