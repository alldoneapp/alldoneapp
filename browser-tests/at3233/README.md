# AT-3233: Assistant Mode answers as chat bubbles, Thinking at the answer width

Renders the real `AnnaMessageAuthor`, `AnnaMessageBody` (`MessageItemBody`, markdown, tables, code,
link chips) and `AssistantProgress` with its Stop button, the class helper `AnnaConversation` uses
(`components/Anna/annaMessageBubble.js`), the Anna theme tokens and `anna.css`, with synthetic
messages only. The harness has no Firebase project, and `run.js` aborts every request that does not
go to its own local server.

```sh
node browser-tests/at3233/run.js            # PLAYWRIGHT_MODULE=<path> for an external Playwright
```

For desktop 1440px (chat alone, and the 420px chat beside a screen), phone 390px and 320px, each in
light and dark mode and for a live Thinking card, the local pending card (before any text) and a
finished answer, it checks:

- answers are bubbles on the left, the user's on the right, in different fills;
- short messages fit their content; long ones stop at the shared maximum (85%, 92% at a chat
  column of 520px or less);
- the Thinking card has exactly the answer bubbles' maximum width and left edge, and draws no second
  bubble around itself;
- the chat never scrolls sideways.

Screenshots land in `.build/screenshots/`. Needs `web-bundler/node_modules` and the
`replacement_node_modules` overlay, as for every harness here.
