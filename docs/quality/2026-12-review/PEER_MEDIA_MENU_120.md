# Independent peer review — Media context-menu derivation 120

Reviewer: Dept07. Date: 2026-12-11.

## Verdict

**PASS for source review and independent comparison of the author's completed runtime evidence. No production blocker found.** The reviewer ran no application, Bun build/test, browser, native app, or performance probe during this review. Runtime results below are explicitly the author's runs; the JSON comparison and source assessment are independent.

Reviewed production commit: **118efb88360eaec8daab8b3d5b878d6cde59411b**.

Baseline: `e669b301b8957844cfff78d2c13354fda16e6ce9`.

Only production file: `apps/web/src/components/editor/panels/assets/views/assets.tsx`.
Reviewed source blob: `a8f70b77fd4e7738b1c8ea2ee8cfb91cb206a59c`. The working file read by this reviewer matched that committed blob exactly.

This patch makes the existing menu actions a local, module-level child of the unchanged `ContextMenuContent`. The selection, source lookups, handover choices, canvas choices, and sound eligibility are calculated when Radix actually renders that child. The outer wrapper retains the voice/tool dialog state and instances. `handOptions` is evaluated once per mounted-child render instead of three times. No global selector, shared menu primitive, provider action implementation, or selection-store policy changes.

## Source assessment

Read the full normal diff and whitespace-insensitive diff, the surrounding `MediaView`/selection implementation, `ContextMenu`/overlay wrapper, installed Radix menu implementation, handover/canvas option functions, and the author's fixture and scenario.

- **Selection order:** the existing `orderedIds.filter(id => selectedIds.includes(id))` remains. Reusing that `selection` for `handItems` preserves displayed order and the single-item fallback. An empty ordered selection remains an empty array, not a fallback to an unrelated tile.
- **Current selection:** the child still consumes the real selection context on each render while mounted. There is no frozen opening snapshot or memo with incomplete dependencies.
- **Action targets:** source-open, single insertion, selected insertion, delete IDs, save-copy, canvas/handover arrays, sound eligibility, captions, and audio-for-Lipsync callbacks retain their previous targets. The only dialog callback changes pass the same chosen kind or clone request to the outer state setters.
- **Async closures:** the installed Radix menu dispatches the item select event before closing the root (`node_modules/@radix-ui/react-menu/dist/index.mjs:374`). Existing asynchronous action closures therefore retain the arrays from the selecting render. They do not read a newly emptied array after close.
- **Dialog lifetime:** `cloning`/`mediaTool` state and both corresponding dialogs remain outside the lazily mounted action child. Closing the menu cannot unmount that state or the opened dialog.
- **Closing animation:** the installed Radix Portal/Content use `Presence` (installed `react-menu` implementation at 109/120). Production `globals.css:736` supplies `gz-popover-out` when normal motion is enabled. The extracted child stays with its content through that exit. The earlier uncommitted `menuOpen` boolean proposal would have immediately cleared dynamic rows during exit; that proposal was replaced and is not in the reviewed commit.
- **Scope:** selection/drag plumbing and closed media tiles are not replaced or virtualized. The patch removes a specific source of repeated menu preparation without claiming to eliminate every Media panel cost.

## Independent evidence comparison

Read the complete final files from `/Users/comp/Development/gaziyav-review-117/media-menu120-evidence/`:

- `before-media-menu.json`
- `after-media-menu.json`

The baseline harness overrides only the actual `assets.tsx` source with its exact Git contents from `e669b301…`; the stage log confirms that override was applied. It does not manufacture the previous menu implementation or mutate production files between runs.

The reviewer compared every recorded checkpoint, independently of the author's comparison. **All 10 checkpoint names and all 10 selected/menu/actions payloads match exactly.** Both notes objects also match, including full-motion exit and touch observations. Both runs record empty page-error and unexpected-request arrays.

Derived comparison, including both input SHA256 hashes, committed source blob, metric rows, and payload equality results:
`docs/quality/2026-12-review/evidence/peer-media-menu-120/comparison.json`.

| Checkpoint | Before source/menu work | After source/menu work |
| --- | --- | --- |
| Closed menu, single pointer selection | 64 asset finds, 2080 comparisons, 192 hand-option calls, 64 canvas-choice calls | 0 for all four |
| Closed menu, Select All 64 | 4096 asset finds, 133120 comparisons, 192 hand-option calls over 12288 items, 64 canvas-choice calls | 0 for all four |
| Open selected image pair | Work was already performed before opening | 2 asset finds, 1 hand-option call, 1 canvas-choice call |
| Closed after all exercised menus | 64 asset finds, 2080 comparisons, 192 hand-option calls, 64 canvas-choice calls | 0 for all four |

The pair menu uses `media-000`, `media-001` despite opposite click order and reversed storage order. Its Enter action records that same ordered pair. Full-motion exit retains the same **11 labels**, **266 px offsetWidth**, and `gz-popover-out` animation before and after. In that recorded run, OS reduced motion was false.

The corrected author scenario also checks right-clicking an unselected item, Shift selection, menu Home/End/Arrow/Enter, disabled sound action on a silent video, source/tool item identity, and tool/voice dialogs after menu close. The real core model invariant assertion covers tracks, undo/redo availability, timeline selection, and playhead. Dialog bodies and action endpoints are bounded fixture substitutes; this is not an end-to-end provider/tool test.

## Author-run verification and fixture corrections

Read raw logs `/tmp/dept08-media-menu-before120-complete.log` and `/tmp/dept08-media-menu-after120-complete.log`:

| Author run | Result | Bun reported elapsed |
| --- | --- | ---: |
| Corrected baseline | 1 PASS, 0 FAIL, 50 assertions | 7.93s |
| After | 1 PASS, 0 FAIL, 59 assertions | 7.68s |

Both stage logs include successful cleanup of the author's Chromium process. No independent browser run was added by this reviewer while root reserved the next runtime slot for Dept06.

Two fixture mistakes were identified during source review and corrected before the final paired runs:

1. The partial baseline wrongly required new hand-option work after resetting counters and opening an already selected pair. Native Radix opening need not rerender the original eager parent; the zero counter was valid. Closed-selection counters already exposed the unnecessary work. The greater-than-zero opening assertion now applies only to the lazy after version.
2. The disabled-sound assertion queried `data-hand=voiceEnhance`, while production uses `sound-voiceEnhance`. Optional chaining plus a not-null assertion could pass on an absent node. The corrected fixture asserts that the correct node exists and has the disabled attribute.

The earlier 55-second setup timeout produced no fixture bundle or browser. A subsequent staged nice15-only run built the same wrapper graph successfully in 324ms and reached actual UI. This removes the proposed wrapper import-cycle explanation as an established finding. It does not prove that background I/O policy caused the earlier stall; the review does not assign a cause without measurements.

## Existing behavior recorded for 121 verification

These observations are identical in both final versions and are not repaired by this patch:

- The native `ContextMenu` key does not open a menu in the isolated Chromium environment. A context-menu event followed by actual Arrow/Home/End/Enter navigation works in the fixture. Do not present the native key path as passed or infer a native Mac defect from this environment alone.
- A synthetic touch long-press produces both the row menu and the outer Media background menu. The full menu payload and selected IDs are identical before/after, and the row action still targets the long-pressed asset. This is a candidate for real-device 121 UX verification, not a new regression from lazy derivation. No hardware touch/pen claim is made.

The work counts establish removal of repeated preparation for closed menus. They do not measure native media decode, drag latency, frame rate, real project scale, or system-wide responsiveness. Root retains native 120 verification ownership.
