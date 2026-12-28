# AT-3326: New Day popup only after a server-confirmed day status

```sh
NODE_PATH=/path/to/playwright/node_modules node browser-tests/at3326/run.js [--skip-build]
```

Renders the real `NewDayPopupHost` and `EndDayStatisticsModal` in App (`alldone`), Assistant (`chat`)
and Both (`split`) layouts with a synthetic account whose cached `statisticsModalDate` is yesterday.
The independent server read (`readNewDayAcknowledgement`) waits until the test answers it
(`window.answerServer('today' | 'yesterday' | 'error')`); `window.setConnection(true)` simulates the
reconnect. A MutationObserver records whether the popup was ever in the DOM, so a short flash fails
the run. Per layout:

1. cold start with a stale cache, server still pending, then "started on another computer today":
   the popup never appears and nothing is written;
2. regular start: closed while pending, opens once the server confirms, "Start new day" closes it;
3. offline at launch: no read, no popup, no substitute text; reconnect reads again and opens it;
4. failed read: no popup, no error text.

Screenshots go to `.build-screens/` (gitignored). No login, no production requests.
