# AT-3316: the task chip in Anna opens the task chat popup inside the iOS shell

```bash
npm test -- --watch=false components/Tags/LinkTagAnnaShellHref.test.js components/Anna/annaNavigation.test.js \
    components/Anna/AnnaShell.test.js components/Anna/annaReplyTarget.test.js
node browser-tests/at3316/run.js [--skip-build] [--shots <dir>] [--expect-broken]   # PLAYWRIGHT_MODULE=<path>
```

Builds on the AT-3244 harness (same data leaves, real `LinkTag`, `AnnaMessageBody`, Anna link helpers
and `TaskChatPopup`). Extra leaves: `firestoreLeaf.js` (production hosting URL), `taskLeaf.js` (the
reported task title) and `safeUrlLeaf.js`.

**What is emulated.** A browser page cannot have the origin `capacitor://localhost`. With `?shell=1`
the harness sets `window.Capacitor` and lets `getSafeNavigationUrl` resolve routes against the shell
origin, which is the exact condition that removed the chip's href. The click interception is a
copy of `AnnaShell.interceptLink` around the real helpers (`resolveAnnaLink`, `getAnnaChatPopupTarget`),
fed the shell origin, so the `'null'` origin of a `capacitor:` URL is exercised too; the real
`interceptLink` is pinned by `AnnaShell.test.js`. This is not a device test: touch taps in Playwright WebKit and
Chromium at the Duo's inner (951×669) and outer (466×678) display sizes, plus a 1280×900 desktop click.

Every request that does not go to the local harness server is aborted; only synthetic data is used.
`--expect-broken` asserts the reported defect (run it against the code before the fix).
