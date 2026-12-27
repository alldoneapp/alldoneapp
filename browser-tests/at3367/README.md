# AT-3367: project colour and assistant avatar on activity cards

```bash
npm test -- --watch=false components/Anna/AnnaActivityNotice.test.js
node browser-tests/at3367/run.js [--skip-build] [--shots <dir>]
```

Mounts the real `AnnaActivityGroup` with `anna.css`, the redux store, the project colours and the
real avatar component. All data is synthetic, and every request that leaves localhost is blocked.
It runs in light and dark mode in 300, 380 and 560px sidebars and on 320 and 390px phones, and
checks that:

- the project chip and each assistant's 18px avatar show with their names, above the title;
- fallbacks hold: an assistant that cannot be found or has no photo (generic avatar), a project
  without a colour (the default colour), a project this session does not know (grey chip), a person
  or a card without a known assistant id (name only), a picture that does not load;
- normal names are never cut off (they wrap below the project), endless ones end in an ellipsis;
- the names reach 4.5:1 on all 11 project colours, and the colours stay apart;
- the type badge sits on the first line, the names or else the title (AT-3375), and nothing
  sits under the "Mark as read" button;
- a click on the chip, the avatar or the action label, and Enter, open the object once; "Mark as
  read" marks without opening it;
- the card of the thread's own project and assistant stays compact.

Needs `web-bundler/node_modules`, `replacement_node_modules` copied into `node_modules`, and
Playwright/Chromium (`PLAYWRIGHT_MODULE`, `CHROMIUM_EXECUTABLE_PATH`).
