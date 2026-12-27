# AT-3360: the keyboard stays open in the comment popup on the iPhone Duo

```bash
node browser-tests/at3360/run.js [--webkit] [--skip-build] [--only <name>] [--shots <dir>]
node browser-tests/at3360/run.js --before   # reports only, for a build of the old code
```

The real `TaskChatPopup` → `RichCommentModal` → `EditForm` (real Quill) in the real bottom sheet, with
the entry and the synthetic data of `at3352`. Requests to other hosts are aborted.

For the Duo's displays, an iPhone SE and an iPhone 390 it checks that the first tap focuses the field
once and nothing blurs it, that the comment can be typed and sent, and the same first tap again after
closing and reopening the popup.

Simulated, not measured on a device:

- the keyboard: it opens when the editor gets the focus and closes when it loses it, by shrinking the
  window (iOS 27.3) or only `visualViewport` (`duo-outer-overlay`);
- the order of events: the tap's mouse events are held back until the keyboard is up and then sent as a
  real mouse press to the same spot, unless the page cancelled the `touchend`.
  `duo-outer-forced-mouse` sends them even then.

Needs `web-bundler/node_modules`, the `replacement_node_modules` overlay and Playwright, as every
harness here does.
