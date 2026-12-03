# at3211: the Gold notice above Anna's composer

Mounts the real `AnnaConversation` (with `AnnaGoldNotice`, the `Icon` font and `anna.css`) in
Chromium; Firebase-backed leaves are fakes (`setup.js`), `NavigationService` and the redux store
record what the Premium button does. Nothing talks to a network.

Asserts, per language/mode/width (de in light+dark at 760px and 360px, en and es in light at 760px):
no notice before a refusal; after sending with 0 Gold the notice shows the translated sentence and
the "View Premium" button, nothing is sent and the draft stays; the notice stays in the window with
no horizontal overflow, text contrast ≥ 4.5:1, CTA contrast ≥ 4.5:1, CTA ≥ 36px high, and on the
phone width the CTA sits on its own full-width row; keyboard Enter on the CTA calls the workspace
reveal, then `navigate('SettingsView')`, then `navigateToSettings({ selectedNavItem:
'SETTINGS_PREMIUM' })`; once Gold arrives the notice goes and the same draft is sent. With Gold,
a message is sent and no notice appears.

```bash
(cd web-bundler && npm install)                 # once
cp -R -f replacement_node_modules/* node_modules/   # the RNGH patch, once
PLAYWRIGHT_HOME=/path/with/playwright node browser-tests/at3211/run.js
```

Screenshots land in `.build/` (gitignored).
