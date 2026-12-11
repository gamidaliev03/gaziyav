# Dept07 — Captions progress inside compact asset panels (119)

Date: 2026-12-11. Author: ChatGPT Dept07. Native execution and release ownership remain with root.

## Accepted scope and exact source

- Worktree: `/Users/comp/Development/gaziyav-review-117/assets-next`
- Branch: `dev/chatgpt-119-assets`
- Starting source: `596536ebaca470ea97b5dc73ae8a9403c0e8d5d0`.
- Test-harness dependency: Dept05 `4a253743cd0c4dfbaeb72fc5675d3399cdf7a482`, replayed locally as `ecd1f78`. Dept07 did not edit the shared harness.
- Production source: **`dc263f703870eb9a1a474bbba7822974103f659f`**.
- Owned production files: `subtitles/components/assets-view.tsx`, `captions-form.tsx`, `captions-tab.tsx` under `apps/web/src`.
- Separate test/evidence commit follows this source commit. No version, installation, native profile, real project, paid API, push, global theme, shared Button, AI Voice/Lipsync, Inspector or timeline edits.

## Inventory and selected issue

The initial source inventory covered the production AssetsPanel hierarchy, TabBar/SubTabs, MaterialsLayout, MediaView search/import/view menus, TextView navigation/presets, Captions import/templates/generation, and Audio library/saved search. Existing responsive navigation and semantic tokens were retained.

| Family | Observed structure | Scope of this pass |
| --- | --- | --- |
| Media | Search and import/view actions in PanelView; no-match prompt; drop/import state; virtualized media lists | Source inventory. No new Media defect asserted. |
| Text | MaterialsLayout sections and fixed-size preset tiles, keyboard activation and reduced-motion preview paths | Source inventory plus existing D5 regression coverage. No new Text defect asserted. |
| Audio | Music/SFX/Yours; search, purpose chips and saved/empty states | Source inventory plus existing real PurposeChips EN/RU overflow and audio checks in D5. A saved-search empty-feedback opportunity was noted but deliberately not changed in this single-issue patch. |
| Captions | Auto captions and Auto lyrics use CaptionsForm; Templates and Add captions use separate scrolling content | Selected production defect, reproduced through actual CaptionsTab/TabBar/SubTabs/MaterialsLayout and real controls. |

This is not a claim of a complete native audit of every family. Root's native and independent peer checks supplement the scoped evidence here.

## Verified baseline

At a **360 × 320 CSS-pixel panel** in RU/Dark, the actual auto-caption form is **240 px wide** because the navigation column occupies the rest.

1. Focus the real Generate button and activate it with Enter.
2. Keep the deterministic local transcription promise pending.
3. Deliver the real production-shaped progress string `Downloading the speech model 67%` through the existing `onStep` callback.

Before the change:

- The footer and form expand their scroll width to **341 px**.
- The Generate/progress button ends at **x = 459.94**, while the form ends at **x = 359**.
- About **101 px of the running progress button is cut off** by the panel.
- **Cancel is still hit-testable.** It was not claimed to be clipped.
- The same structure existed in Auto lyrics.
- The old D5 fixture checked a synthetic idle Generate footer; it did not exercise the production running message.

The baseline was replayed against the three exact files from `596536e` while keeping the same final browser fixture, production CSS, theme tokens and real icon/button/select components. The replay script restored all owned source bytes in `finally`. The expected failing assertion and production screenshot are saved with the evidence.

## Change and design decisions

The progress message is now a separate, polite, atomic live status above the actions. It wraps naturally; an unusually long unbroken model/file label scrolls within a bounded status area instead of widening the form. Its restrained accent fill and border use the existing semantic tokens and Hugeicons spinner.

Generate retains its name and remains disabled during work. Its normal 360 × 320 RU position and width remain unchanged. Cancel retains the existing handler and remains reachable by pointer and keyboard. Both action groups can wrap within their available width.

CaptionsForm now puts body padding inside its scroll region, and bounds the footer to the form's height. A concrete 150% root-font stress case revealed that the old outer padding forced an extra 11 px of footer overflow; the inner-padding layout removes that constraint. The current action row is kept separate from the flexible status area.

Only a brief opacity entrance was added to the status. There is no layout-size animation, new timer, observer, render loop, background fetch or persistent state. The spinner already existed in the running button. Both status entrance and spinner honor OS and in-app reduced motion.

No transcription, cancellation, insertion, replacement, file parsing, duration, project, scene or track-selection algorithm was changed. The browser fixture uses deterministic engine/editor boundaries; it cannot prove native model execution or all real scene-selection behavior.

## Author verification

The new browser fixture compiles production Tailwind/globals and includes actual `skin.css`, `themes.css`, and `themeCss(DEFAULT_STATE)`. It mounts production CaptionsTab navigation and real icons, Button, Checkbox and Radix Select components. The application theme chooses system UI fonts through its normal theme rule. No hand-written layout stand-in is used for the form under test.

### Browser coverage

- Actual RU 360 × 320 baseline/fixed comparison; Generate starts via CDP Enter.
- Captions and Auto lyrics through 14 resize/language/theme/motion scenarios: 320 × 320; 360 × 240; 420 × 320 with root font 20 px; 320 × 360 with root font 24 px; 720 × 600; RU/EN; Light/Dark; normal/reduced motion.
- The “125%/150%” labels describe **20/24 px root-font stress settings**, not a claim of native display scaling or browser page zoom.
- No horizontal overflow; status, actions and footer contained; Cancel center-point hit test and actual CDP pointer activation.
- Live status appears once, updates and disappears after cancellation/completion.
- Generate width/right/bottom unchanged in the 360 × 320 reference case.
- Keyboard cancellation, visible keyboard focus, replacement-checkbox retention, a second run and one final insertion.
- Long unbroken stage label remains bounded and cancelable.
- Reduced-motion checks cover the added status entrance and moved spinner.
- Existing D5 regressions remain green, including the narrow RU caption footer, creative controls, audio rows, purpose-chip EN/RU changes and live motion preferences.

### Commands and results

From `apps/web`, using the frozen 117 dependencies and authorized local Bun:

```sh
PATH=/Users/comp/.local/node/bin:$PATH \
  GZ_ASSETS_EVIDENCE_DIR=/Users/comp/Development/gaziyav-review-117/assets-evidence/after-full-css \
  /Users/comp/Development/gaziyav-agy-lab/bin/bun test \
  src/subtitles/__tests__/captions-progress-layout.test.ts \
  src/components/editor/panels/assets/views/__tests__/d5-creative-panels.test.ts
```

Final rerun after test helper formatting: **14 pass, 0 fail, 1,270 assertions**. Source commit `dc263f7` matches the tested production bytes. The complete final log is retained in the evidence.

Focused ESLint on the newly edited CaptionsForm and new browser test passes. Exact baseline-versus-fixed lint comparison of assets-view/captions-tab returns the same 11 errors and 1 warning: four unsafe assertions, four positional-helper rules, one module-state rule, two ref rules, and one unused value. No lint-clean claim is made for those older files. Full tsc/build was intentionally left to root's exact integrated-source gate.

An additional isolated Chromium run with `--force-prefers-reduced-motion` and in-app motion set to `system` passes **1 test, 27 assertions**. `matchMedia("(prefers-reduced-motion: reduce)").matches` is true; both the spinner and the status entrance compute to `animation-name: none`; controls and the live status remain present. The other four tests were deliberately filtered out in this run.

## Evidence and limits

Portable evidence is copied under `docs/quality/2026-12-review/evidence/dept07/`: baseline/fixed PNG+JSON, concise logs and selected narrow/high-font/motion states. The full author working evidence is under `/Users/comp/Development/gaziyav-review-117/assets-evidence/`.

The screenshots are isolated production-component Chromium fixtures. They are not a native installed-app receipt. No CPU/playback improvement is claimed. Root is the sole native driver and owns integrated build/install/version/GitHub actions. Dept06 performs independent peer review against the exact source commit in a separate tree.

## Visual comparison

Before: the running progress button is cut off at the right edge.

![Before, RU 360 × 320](evidence/dept07/before/captions-360x320-ru-running.png)

After: the full progress message has its own bounded live status; Generate and Cancel fit.

![After, RU 360 × 320](evidence/dept07/after/captions-360x320-ru-running.png)

Narrow Light/RU with a 24 px root font: actions remain inside the form; the fields retain their independent scroll area.

![Light high-font stress](evidence/dept07/after/captions-320x360-ru-light-150.png)
