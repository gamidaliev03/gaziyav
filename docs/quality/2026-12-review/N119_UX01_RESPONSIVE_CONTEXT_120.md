# N119-UX-01 — Keep the active side context when the editor narrows

## Outcome and classification

**Confirmed pre-existing usability defect; repaired for 1.0.120.** The accepted 1.0.118 source and the audited 1.0.119 source both hide an actively used Inspector behind Media when the editor changes from 1440 px to 720 px. The inverse stale-context case also reproduces: after Inspector was remembered in compact mode, working in Media in the wide layout can still reopen Inspector on the next narrowing. Scene data is preserved in both cases.

Production commit: `b3feb2e2be910e45cd0e63d7920d9ee78c1dc19f` (`fix(editor): retain side context when narrowing layout`). It changes only `apps/web/src/components/editor/layout/compact-side.tsx`: 16 additions, 4 deletions.

Worktree: `/Users/comp/Development/gaziyav-review-117/responsive-context120`; branch: `dev/chatgpt-120-responsive-context`. Base: `f81b183f79fca9cda7b1083d15478b110bb1784b`, the current integration119 HEAD when the audit began. Later unrelated 119 stream-pump work is not part of this branch.

This source is independent of the shared visual foundation and AI layout changes. It adds no layout dimensions, styling, project schema, selection changes or new focus-transfer policy.

## Reproduction and root cause

1. Open a project with a selected video clip in a wide 1440 px editor.
2. Click the Inspector's Effects tab.
3. Narrow the editor to 720 px.
4. Before the fix, the compact side column selects Media. The Inspector still holds Effects, but its persistent host is detached from the visible column.

For the inverse case, select Inspector in compact mode, widen, click Media's Text tab, and narrow again. Before the fix, the column still shows Inspector. The user must manually choose the panel they were just using.

`useCompactSideFollows` previously returned early whenever the arrangement was wide. Its asset-tab and Inspector-reveal subscriptions therefore could not update the remembered compact side during wide work. Ordinary Inspector pointer or keyboard focus was not observed at all. The default/persisted `compactSide` won when the wide layout collapsed into the shared column.

The production page arrangement, `compact-side.tsx`, panel store and Inspector-tab store are byte-identical between accepted118 `d0a53703da30f60eda878b2498c3c8bc803dc275` and audited119 `f81b183f79fca9cda7b1083d15478b110bb1784b`. `source-comparison.json` records their SHA256 hashes. The accepted118 live control also uses its original PropertiesPanel, not a source-only simulation.

## Minimal behavior change

The existing hook now remembers pointerdown and focusin from the existing Media/Inspector panel hosts at either width. It updates the remembered side only when that side differs, so repeated interaction inside the same panel does not write the store again. Player, Timeline and unrelated controls do not select a side.

Asset-tab changes and the existing `gz-reveal-inspector` event remain explicit panel navigation. They now also remember the requested side while wide. They unfold the side column only while it is compact, preserving a user's explicit fold across a wide-layout round trip. A compact reveal request still opens the requested panel as before.

The listeners and store subscription are removed by the existing effect cleanup. There is no timer, animation loop, playback subscription or DOM reparenting change. The existing persistent hosts continue to carry their panels through the layout change.

## Actual-shell test method

The new fixture is `apps/web/src/editor/__tests__/_responsive-context-fixture-120.ts`; the suite is `responsive-context-120.test.ts` beside it.

It imports the actual Editor page, arrangement, ResizeObserver logic, resizable groups, panel portals, CompactTabs, PropertiesPanel and Media TabBar. It initializes a synthetic project through the actual editor core and WASM: one selected 12-second video clip with a long bilingual filename. Production globals/Tailwind, skin, theme CSS and bundled Golos Text are loaded. Every browser uses an isolated temporary profile.

Project loading, native services, Player rendering and Timeline drawing are bounded at their interfaces. Media content is a small local search/filename fixture beneath the actual TabBar. No native profile, user project, media decoder, paid request or external provider is exercised. These boundaries keep the test focused on the actual responsive shell and its real Inspector/store behavior.

Pointer steps use CDP mouse events and verify the center hit with `elementFromPoint`. Keyboard cases use real Home/End roving-tab keys and Tab into the Media search field after placing the initial focus. Reveal cases dispatch the existing Inspector event or invoke the actual asset store navigation method; they validate that contract, not the full command-palette UI.

The control checkout at accepted118 contains only copied test/fixture files and the current browser-test helper implementation. No accepted118 production file was changed. All four side-context failures are expected assertions in before mode, so a pass means exact reproduction of the defect rather than an unnoticed failure.

## Results

| Run | Cases and result | Evidence |
| --- | --- | --- |
| Accepted118 control | Four expected context-loss cases reproduced; 1 browser test pass, 2 after-only skips, 0 failures, 44 assertions | `before118.log`, six PNG/JSON pairs |
| Audited119 control | Same four expected cases reproduced; 1 pass, 2 skips, 0 failures, 44 assertions | `before119.log`, six PNG/JSON pairs |
| Final120 browser suite plus existing compact-store regressions | 6 pass, 0 failures, 105 assertions across 2 files; 11.00 s | `after120.log` |
| Targeted ESLint, source and both new test files | Exit 0 | `lint.log` |
| Git whitespace check | Clean | Receipt |

The before/after context matrix covers EN/dark at 16 px root font and RU/light at 20 px root font (125%), with live 1440 → 720 → 1440 width transitions at 720 px height. Each direction checks the chosen compact side and retained Inspector tab. These are CSS viewport/font changes, not native display zoom.

Additional after cases cover clicking the already active Effects tab after Media use, keyboard navigation into each panel, clicks in Player/Timeline that must not overwrite the remembered side, folding before wide work, reopening via the compact rail, and external Media/Inspector requests while compact or wide.

At every relevant checkpoint, the real core's selected elements, full scene tracks, undo/redo availability and playhead equal the initial snapshot within that browser session. The panel host objects and Inspector root DOM node retain identity. Captured page error arrays are empty. The existing Node-only store tests emit their pre-existing warning that localStorage is unavailable in that environment; the browser tests use their isolated real storage and have no corresponding page errors.

## Representative evidence

### Accepted118 — Effects selected while wide

![Accepted118, wide Inspector Effects](evidence/responsive-context-120/before118-en-wide-inspector.png)

### Accepted118 — Media replaces it after narrowing

![Accepted118, narrow side unexpectedly shows Media](evidence/responsive-context-120/before118-en-compact-inspector.png)

### After120 — the same Inspector context remains visible

![After120, narrow Inspector retains Effects](evidence/responsive-context-120/after120-en-compact-inspector.png)

### After120 — RU, light theme, 125% root font

![After120, Russian Inspector remains visible](evidence/responsive-context-120/after120-ru-compact-inspector.png)

The complete evidence folder includes the inverse Media cases, current119 controls, keyboard/fold/reveal checkpoints, all raw state JSON, final logs and a SHA256 receipt. Screens show the real shell and Inspector with clearly labeled Player/Timeline fixtures; they are not native release screenshots.

## Reproduction command and handoff boundary

From `apps/web`, using the existing dependencies and Bun:

```sh
RESPONSIVE120_EVIDENCE=/absolute/evidence/path bun test \
  src/editor/__tests__/responsive-context-120.test.ts \
  src/editor/__tests__/panel-store-compact.test.ts
```

For a control checkout, copy the two new test files and current `_browser-harness.ts`, keep production at the chosen revision, and set `RESPONSIVE120_PHASE=before` plus `RESPONSIVE120_LABEL=before118` or `before119`. The run used Bun 1.2.18 and Chrome headless shell 159.0.8154.59.

No full build or full TypeScript run was started. Native editor verification belongs to root's next candidate. This fix establishes which side remains visible; it does not add caret/focus restoration across native DOM reparenting, change second-display behavior, or claim playback performance. All browser and lint processes have exited.
