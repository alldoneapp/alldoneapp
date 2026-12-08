# AT-3238: the assistant's working status glows instead of a white border

Renders the real `AssistantProgress` in every place it appears, with synthetic data only:
Assistant Mode (`AnnaMessageBody` live run and the pending card, with `anna.css`, and the workspace
stage with `anna-stage-working` and its "… is working here" label), the task chat tab
(`MessageItem` and the ChatBoard `BotMessagePlaceholder`) and the comment popup (`CommentsList`
and the popup `BotMessagePlaceholder` in the navy card). Only the author lookup is stubbed
(`../at3236/setup.js`). The harness has no Firebase project, and `run.js` aborts every request that
does not go to its own local server.

```sh
node browser-tests/at3238/run.js            # PLAYWRIGHT_MODULE=<path> for an external Playwright
```

For each scene in light and dark mode, with and without `prefers-reduced-motion`, it checks:

- the card has no flat border any more; halo, gradient ring and light arc are there, hidden from
  assistive technology (`aria-hidden`) and from the pointer;
- the card keeps the geometry of the old 1px border, and neither the card nor the current step's
  text moves while the glow animates (no layout shift);
- the keyframes animate only `opacity` (halo) and `transform` (arc), and the arc really turns;
  under reduced motion both are off and the glow stands still, still visible;
- the current step keeps `aria-live="polite"` and at least 4.5:1 text contrast;
- in Assistant Mode the working workspace frame glows, the label has the blue → violet gradient
  with white text and `role="status"`, and its glow breathes (not under reduced motion).

Screenshots land in `.build/screenshots/` (full scenes, close-ups of every card, and four frames
of the animation 1.5s apart). Needs `web-bundler/node_modules` and the `replacement_node_modules`
overlay, as for every harness here.
