# AT-3376: activity cards at the width of Anna's answer bubbles

```bash
npm test -- --watch=false components/Anna/annaMessageBubble.test.js
node browser-tests/at3376/run.js [--skip-build] [--webkit] [--shots <dir>]
```

Mounts real answer bubbles and real activity cards as siblings in one timeline, with `anna.css` and
synthetic data; every request that leaves localhost is blocked. It runs in dark and light mode on
phones (320, 390 and 669px), in the desktop sidebar (420 and 720px) and with the chat alone at 1440px,
and checks that:

- every card starts at the answers' left edge and is never wider than a long answer;
- a card with a long title or preview has exactly the long answer's width, one with little text fits
  its content without cutting its title;
- long titles, links, words and action labels stay inside the card, and the chat never scrolls sideways;
- the first line sits beside the type badge, every line below starts at the badge's left edge, the badge
  is not covered and the time stays whole (AT-3379);
- the link fills the card and ends with it, a press at either edge opens the object, and "Mark as
  read" marks the card without opening it.

Needs `web-bundler/node_modules`, `replacement_node_modules` copied into `node_modules`, and
Playwright/Chromium (`PLAYWRIGHT_MODULE`, `CHROMIUM_EXECUTABLE_PATH`). `--webkit` runs the same checks in
Playwright's WebKit, Safari's engine.
