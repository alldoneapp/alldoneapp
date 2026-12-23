# AT-3352: project row and workflow buttons of the comment popup on narrow screens

```bash
node browser-tests/at3352/run.js [--webkit] [--skip-build] [--only <name>] [--shots <dir>]
node browser-tests/at3352/run.js --before   # measurements and screenshots only, for a build of the old layout
```

The real `TaskChatPopup` → `RichCommentModal` in the real bottom sheet / popover, with the task from
Karsten's IMG_0357.png (669×951, the iPhone Duo's inner display upright) and synthetic data. Only the
data leaves are replaced (`setup.js`, on top of `at3248/setup.js`); requests to other hosts are aborted.

It checks, with the keyboard closed and open:

- up to 720px of width the project has its own compact row above the object, ⤢ and × stand on it and
  the object takes the full width; wider sheets keep the project beside the object;
- no workflow label is cut with the keyboard closed (two rows below 640px), one row while typing;
- a tap on Forward while typing moves the task although it closes the keyboard and unfolds the bar;
- nothing scrolls sideways, and thread, composer and focus stay as they are above the keyboard.

The keyboard is simulated by shrinking the layout viewport, as iOS 27.3 does. The older overlay
keyboard (only the visual viewport shrinks) is not covered here.

Needs `web-bundler/node_modules`, the `replacement_node_modules` overlay and Playwright, as every
harness here does.
