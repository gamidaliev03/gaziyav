# Dept08: lazy Media Pool context-menu work, 1.0.120

## Verdict and scope

**PASS for the scoped candidate.** Production commit: `118efb88360eaec8daab8b3d5b878d6cde59411b`.

Base: `e669b301b8957844cfff78d2c13354fda16e6ce9`. Its Media Pool source is byte-identical to installed 119 production `2e34e5e1204ba6ecfa700d333972dc1294dcc52a`.

One production file changed: `apps/web/src/components/editor/panels/assets/views/assets.tsx`. The existing menu actions move into a local, stable `MediaItemMenuActions` child inside the existing `ContextMenuContent`. The wrapper keeps both local tool/voice dialog states. No shared UI, selection store, virtualization, waveform, hover, source controller, timeline, version, native or external service source changed.

This removes measured **closed-menu derivation work**. It does not establish the cause of the user's reported native lag, and does not claim that all Media Pool work is eliminated.

## Why this change is useful

Every open-group Media Pool row is mounted. Previously each tile's context-menu wrapper subscribed to the shared selection context and eagerly derived its ordered selected assets, handover options, canvas choices and sound-file payload. This happened while the menu was closed. A single tile render called `handOptions` three times.

The actual-component baseline confirmed that one selection update repeated those computations across the entire synthetic 64-item pool. The full-select case also performed a linear media-array search for every selected asset in every selected tile.

The new child is mounted by Radix's existing Portal/Presence lifecycle. With every menu closed, none of those action children exists. Opening one tile mounts its action child and computes its current selection and options. `handOptions` is computed once per child render, and the handover payload reuses the already ordered selection.

There is no selection snapshot or memoization that could freeze changing data while the menu is open. Right-click selection, action callbacks, labels, model availability filtering, and display-order rules remain the same.

### Exit animation and dialog lifetime

A simple `menuOpen ? payload : []` approach was rejected during source review because global CSS defines `gz-popover-out` for a closed menu. Clearing action arrays immediately on close would change its content during that exit animation.

The local child stays mounted while Radix Presence retains the menu. The paired runtime check observed the same 11 menu labels and 266 px layout width during full-motion exit, with `gz-popover-out` active. Dialog state remains outside the presence-controlled child, so Lipsync/Translate and Clone Voice can stay open after the context menu closes. Async callbacks retain the array from the action's render, as before.

## Measured work counts

These are counts from real React components and real option factories, with counters around MediaManager array searches. They are not native latency or frame-rate measurements.

| Actual fixture interaction | Before asset finds | After asset finds | Before comparisons | After comparisons | Before handOptions | After handOptions | Before canvas choices | After canvas choices |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Initial closed pool, 64 assets | 64 | 0 | 2,080 | 0 | 192 | 0 | 64 | 0 |
| Closed-menu single pointer selection | 64 | 0 | 2,080 | 0 | 192 | 0 | 64 | 0 |
| Closed-menu Select All handler | 4,096 | 0 | 133,120 | 0 | 192 | 0 | 64 | 0 |
| Closed selection after all menus/dialogs are dismissed | 64 | 0 | 2,080 | 0 | 192 | 0 | 64 | 0 |

The baseline Select All computation passed 12,288 total asset entries through `handOptions`. The candidate passed zero while menus were closed.

Opening a selected pair in the candidate computed exactly **two asset finds, one handOptions call and one canvasChoicesFor call**. The pair's IDs were dispatched in visible display order despite reversed storage order and opposite click order. Baseline reopening recorded zero new option calls after the reset because its payload had already been built during selection; that is expected eager-baseline behavior.

An independent comparison of all ten before/after checkpoint records found no difference in selected IDs, menu labels/attributes, or dispatched actions. Only work counters differ.

## Actual-component probe

Owned fixture/tests:

- `views/__tests__/_media-menu-fixture-120.ts`
- `views/__tests__/_media-menu-browser-120.ts`
- `views/__tests__/media-menu-120.test.ts`

The browser fixture uses actual `MediaView`, `SelectableSurface`, draggable tiles, shared Radix menus, stores, EditorCore/WASM, production CSS, and actual handover/canvas option factories. It creates 64 tiny synthetic assets in reverse storage order. Real core state is isolated to a synthetic project; no user project is opened.

Boundaries: external action endpoints record their requested payload instead of starting services; waveform decode and unused tool-dialog bodies are stubbed. The Next image adapter is a plain image element, so the PNG is evidence of the mounted component context rather than a visual or native-image-decoding benchmark. The menu controls, selection consumers and option logic under review are actual source.

The corrected before run reads the exact base `assets.tsx` from Git through a test-only Bun onLoad override. It does not overwrite the candidate file. The after run uses the candidate file normally. The diagnostic harness is an owned test copy; the shared harness is unchanged.

### Passing cases

The corrected paired run was serial, nice 15, without background I/O policy:

| Phase | Result | Assertions | Test wall time |
| --- | --- | ---: | ---: |
| Exact base before | 1 pass, 0 fail | 50 | 7.93 s |
| Candidate after | 1 pass, 0 fail | 59 | 7.68 s |

Combined launcher wall time: 15.79 s. Fixed waits, instrumentation and setup are included; this timing is not an application-speed comparison.

The probe covers:

- Initial closed pool, a trusted pointer click, Select All through the actual selection handler, and repeated selection after menus close.
- Multi-selection in an order different from both storage and display order; actual handover action receives display order.
- Shift range selection; selected right-click retains the group; unselected right-click selects only its own tile before rendering its menu.
- Keyboard Arrow Down, Home, End and Enter inside the actual menu; exact action identity and a single dispatch.
- Full-motion exit content/width retention; reduced-motion menu interaction and removal.
- Radix's actual 700 ms touch/pen long-press handler, with the same menu records and selected-item fallback before/after.
- A silent video's disabled sound action, with separate node-exists and disabled-attribute assertions.
- Local media-tool and clone-voice state surviving menu close with the correct item/file.
- Real timeline tracks, timeline selection, playhead, undo and redo state unchanged.
- Zero captured runtime errors and zero fetch requests in both complete phases.

### Keyboard/touch scope limits

The native ContextMenu key delivered by this isolated macOS Chromium session did not synthesize a contextmenu event in either source. This is recorded as false in both JSON reports. Menu keyboard navigation and Enter activation are verified after opening; cross-platform/native keyboard opening is not claimed.

Synthetic touch long-press exposes both the tile menu and its enclosing Media background menu in this host (22 menu items). The before/after records are identical, and the tile action receives its own unselected asset. This existing synthetic-event observation is preserved, not reclassified as a native touch regression or fixed in this task.

## Setup attempts and evidence integrity

The first root-granted attempt used `taskpolicy -b` plus nice 15. It timed out during setup after 55 seconds, before a bundle, browser profile or Chrome child existed. The staged temp directory narrowed the pending phase to `await Bun.build`. That attempt did not provide UI evidence. Background I/O versus bundler behavior was not causally isolated.

The next nice-only run bundled in 324 ms and reached the actual UI. It confirmed the eager counts, then stopped on a mistaken fixture assertion expecting another handOptions call when reopening the already-derived pair. That assertion was corrected for the before phase. Dept07 also caught a wrong disabled-action selector in the fixture, which was fixed to require the actual `sound-voiceEnhance` node and its disabled attribute.

Those partial/failed attempts are retained separately. The final verdict uses the two complete, corrected passes. The first partial JSON is not substituted for the complete baseline.

Evidence directory in this commit: `docs/quality/2026-12-review/evidence/dept08-media-menu-120`.

It contains complete before/after JSON and PNG files, stage logs, the first partial JSON/log, setup-timeout log, semantic comparison/work-count summary, and a post-run SHA-256 receipt. The after screenshot was visually checked: actual Media Pool controls and synthetic tiles are mounted, with no error overlay.

The diagnostic harness logs its own Chrome PID and waits for its exit. Complete baseline Chrome 35176 and after Chrome 35199, Bun 35172/35198 and launcher 35169 all exited. A following process inventory found no headless parent. No user process was closed by this task.

## Reproduction

From `apps/web`, run sequentially:

```sh
PATH=/Users/comp/.local/node/bin:/Users/comp/Development/gaziyav-agy-lab/bin:$PATH MEDIA_MENU120_PHASE=before MEDIA_MENU120_EVIDENCE=/tmp/media-menu120-evidence nice -n 15 /Users/comp/Development/gaziyav-agy-lab/bin/bun test src/components/editor/panels/assets/views/__tests__/media-menu-120.test.ts --timeout 55000
PATH=/Users/comp/.local/node/bin:/Users/comp/Development/gaziyav-agy-lab/bin:$PATH MEDIA_MENU120_PHASE=after MEDIA_MENU120_EVIDENCE=/tmp/media-menu120-evidence nice -n 15 /Users/comp/Development/gaziyav-agy-lab/bin/bun test src/components/editor/panels/assets/views/__tests__/media-menu-120.test.ts --timeout 55000
```

A headless Chrome executable must be available to the existing helper lookup. The before source is pinned to the base Git object. No paid APIs or native runtime are required.

## Review and remaining scope

Root and Dept07 independently source-reviewed the final local-child design before the paired runtime. Dept07 then independently recomputed all ten matching selected/menu/action checkpoints from the final files; its separate source/evidence-read peer PASS is `6fa4c31b50c8f6369c77768e4f1219af243bec8c` (no duplicate browser run). Root accepted the confirmed work counts. Production commit contains only the owned Media Pool file; tests, documents and evidence are separate.

The remaining draggable stack calculation still filters `orderedIds` using `selectedIds.includes` in each selected tile. All rows are still mounted. Those separate scaling costs, offscreen waveform requests, large still-image decoding and potential hover/source decoder overlap are documented in `DEPT08_MEDIA_POOL_SOURCE_AUDIT_120.md`; they are outside this change.

No full build, full tsc, native run/install, version edit or push was performed by Dept08. Root owns the combined integration gates and native acceptance.
