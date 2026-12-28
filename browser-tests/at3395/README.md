# AT-3395: project colours for messages from other projects

```sh
node browser-tests/at3395/run.js [--skip-build] [--shots <dir>] [--no-checks]
```

Mounts the real `AnnaConversation` (with its author rows, bodies and activity cards), `MessageItem` and
the comment popup's `CommentsList` with the redux store and synthetic data. Only the Firestore
subscriptions, the author lookup and the composer are stubbed (`setup.js`), and every request that
leaves the local server is aborted. In light and dark mode, at 900, 390 and 320px, it checks that:

- a message whose stored reference names another project has that project's tint, edge and chip, for
  Anna, other people and your own messages; the cards too;
- the chat's own project, a message without a reference (also with a link to another project) and a
  project this session does not know keep the usual colours, and an invalid colour becomes the default;
- the chip stays inside its bubble with an endless project name, and nothing scrolls sideways.

It then lists every text below 4.5:1 against what is painted behind it. Expected are the link, e-mail
and hashtag tags (their own surface, the same on every bubble), checkbox icons, and the pale time of
untinted messages. `--no-checks` only takes the screenshots, for a "before" run on an older checkout.

Needs `web-bundler/node_modules`, `replacement_node_modules` copied into `node_modules`, and
Playwright/Chromium (`PLAYWRIGHT_MODULE`).
