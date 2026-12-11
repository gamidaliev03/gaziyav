# Inspector 119 — independent integration review

## Verdict

**PASS for integration.** No production blocker was found in the reviewed change. This peer commit changes only the regression runner, independent fixture/cases, and review evidence.

Reviewed production commit: `38737521510c0eeecfe0a1992aa057fd3977e5fd`.

Reviewed author evidence commit / peer starting revision: `2cbffdb6c18d6432d2281d83765d58b298912d84`.

Reviewer worktree: `/Users/comp/Development/gaziyav-review-117/review-inspector119`, branch `dev/chatgpt-119-peer-inspector`.

The independent browser run passed **5/5 cases**, with **zero page exceptions and zero console errors**. The final bounded process completed in **11.01 seconds**. This is a test execution duration, not a playback performance measurement.

## What was independently checked

The author had already checked the rail's basic pointer, navigation, size, language and appearance matrix. This review instead exercised the integration boundaries that could fail when the rail moves outside the keyed body:

| Counterexample | Independent result |
| --- | --- |
| The global capture listener consumes arrows before the tab receives them | Actual production `useKeybindingsListener` and `useEditorActions` were mounted. A real ArrowRight positive control outside the Inspector advanced playback by 4000 ticks. End, ArrowLeft, Home and Shift+ArrowRight on the rail did not alter playback or clip data. |
| Moving the rail outside the body breaks Tab ownership | Native CDP Tab entered a real body control. Shift+Tab returned to the selected main tab. Exactly one rail tab remained in the tab order, with a valid tab-panel association. |
| Navigating the rail records accidental commands or damages Undo | A real opacity edit produced one command. Keyboard Undo from the focused rail restored the exact pre-edit tracks/parameters and depth zero; Redo restored the exact edited state and depth one. |
| Selecting a different clip type replaces a still-valid focused tab | Effects retained the identical focused DOM node across video → image → text → video. The body contained sections for exactly the requested clip. |
| A previously chosen tab does not exist on the next element | Wanted Audio fell back to main for image and text, Color for the adjustment layer, and returned to Audio for video. External focus stayed on the external control throughout. |
| Section reveal scrolls the whole page or hides a heading beneath the rail | Real `revealInspectorSection` calls for video Canvas, text `transform@basic`, and adjustment `layer.color` reached the requested clip after deferred selection. Each revealed heading was visible below the rail; page X/Y remained zero. |
| Resizing a scrolled body remounts controls or drops keyboard focus | Widths 440 → 220 → 360 → 200 → 310 → 240 retained the same body and focused main-tab nodes. The body stayed scrolled, with normal browser scroll anchoring/clamping as wrapping changed. |
| Relabeling a partially scrolled rail loses the active tab | After End selected Effects, EN → RU preserved its DOM identity, focus, selection and full visibility. |
| Clearing selection leaves stale or mismatched visible controls | Clear → image selection in light theme at 125% retained external focus, showed the correct Color panel and left history empty. |

All non-editing cases compare complete real scene tracks, including every seeded clip's parameters, against their initial snapshots. No case invokes export, decoding, paid tools, native operations or a full build.

## Measured geometry

At 100% scale in a 360 px tall browser viewport, the rail occupied **y=13…50**, and the body occupied **y=50…347**. The body therefore begins immediately below the 37 px rail.

| Reveal target | Body scrollTop | Revealed section top | Interpretation |
| --- | ---: | ---: | --- |
| Video Canvas | 261 | 185 | The final section is visible; scrolling clamps at the end of the body. |
| Text Transform | 446 | 239 | The requested heading is visible inside the body; the expanded section continues below the viewport. |
| Adjustment Color | 0 | 50 | The first section starts immediately below the rail. |

During width changes, the rail stayed at y=13…50 and the body at y=50…347. Its scrollTop values were 189, 107, 189, 141 and 189 for widths 220, 360, 200, 310 and 240 respectively; both DOM identity checks remained true at every width. This asserts continued containment and focus, not a fixed scrollTop after text wrapping changes.

The light 125% case had a 46 px rail at y=16…62 and body at y=62…444. Screenshots were visually inspected for the focused narrow RU Effects rail and the light EN photo Color panel.

## Source audit

The reviewed production scope is only:

- `apps/web/src/components/editor/panels/properties/index.tsx`
- `apps/web/src/components/editor/panels/properties/components/inspector-tabs.tsx`

The outer `data-inspector-tab="list"` wrapper still encloses the rail and body. This matters because `keyboard/navigation.ts` uses that wrapper to decide whether Tab belongs to panel controls.

The editor's capture listener in `actions/use-keybindings.ts` checks `OWN_ARROW_ROLES` and `NAV_KEYS`; `role="tab"` already belongs to that scope. The new tab handler can therefore implement Home/End and arrow selection without a parallel global-keyboard change. Modifier navigation remains guarded.

The rail lives outside the body keyed by element/block. A common tab can retain its node while the active body's controls are rebuilt. The existing selection fallback, deferred selection rendering, parameter update pipeline and command manager are unchanged.

`revealInspectorSection` already waits for a section belonging to the requested element. Its real implementation was exercised, including selection changes, instead of replacing it with a test scroll operation.

The rail's resize observer is local to the rail/tab geometry and has cleanup. No new playback subscription, recurring timer, render loop, editor command or clip mutation is introduced by this source diff.

## Independent fixture and runner

The peer fixture imports the author's real-component fixture only to reuse its project setup and layout. It then adds real image, text and adjustment elements through the real timeline manager, mounts the real production action handlers, and exposes only fixture controls/snapshots to CDP. No tab, body, reveal, selection, command or keybinding implementation is mocked.

The existing runner has two optional test-only entry overrides:

- `GAZIYAV_TEST_HARNESS=peer-harness-119.tsx`
- `GAZIYAV_TEST_CASES=peer-cases-119.mjs`

Without those variables, the original author harness/cases remain the defaults.

Run from the review worktree or integrated repository:

```sh
PATH=/Users/comp/.local/node/bin:/Users/comp/Development/gaziyav-agy-lab/bin:$PATH \
GAZIYAV_TEST_HARNESS=peer-harness-119.tsx \
GAZIYAV_TEST_CASES=peer-cases-119.mjs \
GAZIYAV_TEST_OUTPUT=/tmp/gaziyav-peer-inspector119 \
bun apps/web/scripts/regressions/player-inspector/run.mjs
```

The fixture intentionally uses synthetic media metadata and an isolated ephemeral Chromium profile. It includes the real PropertiesPanel/ClipPanel, WASM/core state, global action handlers and production CSS. It does not mount the full native application or decode media. The local server returns inert responses for API requests.

During test development, the geometry query was corrected to scope the body under the visible rail: PropertiesPanel deliberately keeps an additional hidden body mounted. CDP identity captures were also made to return a primitive rather than serialize a DOM object. The text reveal uses its registered section ID `transform@basic`. Those were fixture corrections, not production failures.

## Evidence

- [Final browser results and geometry](evidence/peer-inspector-119/after-results.json)
- [Final browser log](evidence/peer-inspector-119/browser.log)
- [Evidence receipt and source/test hashes](evidence/peer-inspector-119/receipt.json)
- [Keyboard and Undo](evidence/peer-inspector-119/peer-119-keyboard-undo.png)
- [Selection changes](evidence/peer-inspector-119/peer-119-selection.png)
- [Adjustment reveal](evidence/peer-inspector-119/peer-119-reveal-adjustment.png)
- [Narrow focused rail after resizing](evidence/peer-inspector-119/peer-119-resize.png)
- [Light theme, 125%](evidence/peer-inspector-119/peer-119-light-125.png)

JSON screenshot paths refer to the original temporary output directory; the same images are copied next to the result file under the basenames linked above.

No full TypeScript build, native build, installation or performance probe was run by this reviewer. Release integration gates remain owned by root. The source diff was not modified.
