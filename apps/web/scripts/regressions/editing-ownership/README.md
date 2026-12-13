# Editing keyboard ownership regression

Runs the real Crop, Source and Paste Over components, the real Versions dialog, and the real editor/clipboard/Undo commands in an isolated headless Chromium page. Uses the existing project dependencies and WASM. It does not launch or attach to the installed application.

The runner requires Bun and an already installed Chromium/chrome-headless-shell executable. It does not download a browser or change dependencies.

From the repository root:

```sh
GAZIYAV_TEST_BROWSER=/absolute/path/to/chrome-headless-shell \
GAZIYAV_TEST_OUTPUT=/absolute/path/to/results \
bun apps/web/scripts/regressions/editing-ownership/run.mjs
```

If `GAZIYAV_TEST_OUTPUT` is absent, the runner creates a temporary results directory. The local HTTP and CDP ports are ephemeral. Chromium uses a fresh temporary profile, removed on completion. API paths are served by the local synthetic fixture; no provider operation is requested.

## Assertions

The 18 scenarios cover Crop Cancel/Reset/preset/Confirm through keyboard and mouse, Crop Undo, Source handoff after actual RU DOM translation, its EN/outside/focus controls, and Paste Over keyboard ownership while Versions is open. Sparse and Replace Range, modal Escape, own buttons, one-command Undo, text-entry Enter, composition Enter and already prevented Enter are included.

Native CDP Enter includes `text: "\r"`; every pointer click verifies the actual hit target before dispatch. This prevents false failures caused by an occluded fixture target or incomplete native button activation.

## Explicit before-fix control

To demonstrate that the tests detect the original defects, set `GAZIYAV_TEST_BASELINE=1` and an explicit `GAZIYAV_TEST_BASE_REVISION`. Four handler modules are compiled from that revision using `git show`; the remaining environment stays current. This is a targeted negative control, not a build of the entire old application.

```sh
GAZIYAV_TEST_BROWSER=/absolute/path/to/chrome-headless-shell \
GAZIYAV_TEST_OUTPUT=/absolute/path/to/baseline-results \
GAZIYAV_TEST_BASELINE=1 \
GAZIYAV_TEST_BASE_REVISION=2b2429326a55ad4fd5182253627de12017a63c66 \
bun apps/web/scripts/regressions/editing-ownership/run.mjs
```

Baseline runs six scenarios and succeeds only when the three named defect cases fail for their expected behavioural reason; the three negative controls must pass. Fixture/selector errors cannot satisfy this gate. Normal mode succeeds only when all 18 cases pass. JSON retains each result and its observed state.

## Limits

This is component integration coverage. The Timeline click targets are a small fixture with the production `data-timeline-panel` contract, not the entire Timeline component. Synthetic images cover Source DOM handoff without testing video decoding or sound. Real installed-application keyboard/pointer, resizing, playback, save/reopen and export acceptance remains a separate native test.

The shared dialog helper is the real production `handleDialogEnter` installed at document capture. The entire application shortcut-registration layer is not mounted. The independent native audit provides the original full-application repros.
