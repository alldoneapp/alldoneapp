# AT-3382: a card whose VM waits for the user

```bash
npm test -- --watch=false components/Anna/AnnaActivityNotice.test.js
node browser-tests/at3382/run.js [--skip-build] [--shots <dir>]
```

Mounts real activity cards with `anna.css` and synthetic data. Only the Firestore backend module is
replaced (`firestoreLeaf.js`), so the page can play the server that rewrites a VM's comment; every request
that leaves localhost is blocked. It runs in light and dark mode on phones (320, 390 and 669px), in the
desktop sidebar (420px) and with the chat alone at 1440px, in German, English and Spanish, and checks that:

- the header names only the task's assistant, and Anna is named, uncut, at the workflow change she made;
- a question, a plan review and a tool approval each have their own box directly under the title, whose
  status is never cut, with text at 4.5:1 or better and a 32px button; working and finished runs have none;
- waiting does not change the red (unread) or grey (read) edge, and a normal card has no credit;
- tapping the button and pressing Enter on the card both choose the task's comment popup, and the card's
  accessible name holds the status and the action;
- one card follows its run: read, answered, asked again, finished, and then stops listening.

Needs `web-bundler/node_modules`, `replacement_node_modules` copied into `node_modules`, and
Playwright/Chromium (`PLAYWRIGHT_MODULE`, `CHROMIUM_EXECUTABLE_PATH`).
