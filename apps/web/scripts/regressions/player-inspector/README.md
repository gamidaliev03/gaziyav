# Player / Inspector resize regression

Run from the repository root with the existing Bun and Chromium installation. The runner uses `findChromeExecutable` from the shared browser test harness, or accepts `GAZIYAV_TEST_BROWSER`. It creates an isolated temporary browser profile and does not use native windows, user projects, external APIs, or stored credentials.

```sh
GAZIYAV_TEST_OUTPUT=/absolute/path/to/results \
bun apps/web/scripts/regressions/player-inspector/run.mjs
```

The before control loads the original real PropertiesPanel source from an explicit Git revision. It must reproduce all three original failures; an unexpected pass, unrelated failure, browser exception, or console error fails the run.

```sh
GAZIYAV_TEST_BASELINE=1 \
GAZIYAV_TEST_BASE_REVISION=5c6eeb6667eb2d31469737defa5219c543440276 \
GAZIYAV_TEST_OUTPUT=/absolute/path/to/results \
bun apps/web/scripts/regressions/player-inspector/run.mjs
```

## What is exercised

- Actual PropertiesPanel, PreviewToolbar, editor core, WASM, global keyboard listener, Radix menus, and UI primitives.
- CSS compiled from globals.css, skin.css, and themes.css in production order, plus the bundled Golos Text font.
- Pointer tab selection, active-tab visibility, resize, Arrow/Home/End navigation, focus rings, Tab/Shift+Tab, tab-panel association, content scroll, live language changes, long-label stress, and hidden/reused clip panels.
- OS and app reduced motion; effective transition property and animation name are checked because a disabled transition can retain a nonzero duration.
- Changing the selected clip while a real opacity field has focus discards the old preview, updates the field, and leaves both saved values and Undo history unchanged.
- Mixed clip opacity: a real pointer click on Reset restores both clips to 100% in one Undo step; Undo restores 100% and 25%.
- Player format 1:1 and 9:16, original short-edge resolution, Undo, and unchanged clip data.
- Window sizes 720×600, 1280×720, 1440×900, and 1920×1080, RU/EN, Light/Dark, plus 125%/150% UI at 720×600.

Results and selected PNG screenshots are written to the output folder. The after run has 30 cases; the baseline run has three expected failures.

## Limits

This is a component integration fixture with explicitly sized Player and Inspector containers. It is not a full editor shell, media decode/render, native window, or performance benchmark. The fixture video is metadata only, and the preview canvas is intentionally not mounted. Root release validation owns native playback, complete application layout, build, and installation.

Run just the mixed-opacity check on current sources with
`GAZIYAV_TEST_CASES=mixed-reset.mjs bun apps/web/scripts/regressions/player-inspector/run.mjs`.
For the standalone focused-field case on current sources, use
`GAZIYAV_TEST_CASES=draft-selection.mjs bun apps/web/scripts/regressions/player-inspector/run.mjs`.

For incomplete numeric input, use `GAZIYAV_TEST_CASES=invalid-draft.mjs`. It checks that a valid prefix followed by an unfinished expression is discarded on Enter and Tab, preserves a single Undo for a completed expression, and captures each final Inspector state.

For the real text mask shape, use `GAZIYAV_TEST_CASES=mask-draft.mjs`. This covers literal text, Esc, unfinished size edits, Russian decimal line height, and recorded Undo steps.
