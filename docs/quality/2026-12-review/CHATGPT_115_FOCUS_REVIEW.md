# Gaziyav 1.0.115 — independent D1/D2 review and focus correction

Date: 11 December 2026, Asia/Saigon.
Reviewer: ChatGPT specialist `review115_shell`; native reproduction: ChatGPT root.
Baseline under review: `e0d1e0d095693e361526a74449ab35ddf062a771` (installed 1.0.115).
Earlier baseline: `b9e3c9e117b2aa7c08ff7ebdd628afcc1e7402de` (accepted 1.0.114).
Fix branch: `dev/chatgpt-115-focus-fix`.
Fix worktree: `/Users/comp/Development/gaziyav-review-115/shell-fix`.
Evidence: `/Users/comp/Development/gaziyav-review-115/shell-evidence`.

## Decision

**One current P2 usability bug is confirmed, corrected in source, and ready for independent integrated/native acceptance.** It is pre-existing in 114, not a regression introduced by Gemini's redesign. The installed 115 remains the pre-fix baseline until root builds and accepts a new candidate.

Existing D1/D2/settings tests passed independently on the exact integrated 115 source: **13 pass, 0 fail, 618 assertions**. Those tests missed the warmed search-to-floating-window sequence below. This review does not claim every application window, conditional workflow, or design change is fully accepted.

## UI115-FOCUS-01 — warmed Find a tool → Mixer leaves keyboard focus behind the window

Priority: **P2**. User impact: the window visibly opens, but keyboard commands still belong to the editor behind it. Escape does not close the Mixer until the user manually focuses the window.

### Actual native reproduction

Root reproduced on the exact packaged 115 using an isolated test project:

1. Open the Mixer once and close it so its lazy module is already loaded.
2. Leave focus on the AI tab button (`aria-label="AI"`, `data-tab-group="avatar"`).
3. Press Cmd+K, wait until the search input mounts, type Mixer, and wait for `[data-tool-result="sound-mixer"]`.
4. Press Enter and wait for `[data-workspace="mixer"]` to exist.
5. After another 600 ms, the search is gone and the Mixer exists, but focus is back on the AI button outside it.
6. Press Escape; after 400 ms, the Mixer is still open.

Raw evidence:
- `/Users/comp/Development/gaziyav-review-115/native/rpc-results.jsonl`: 05:38:14.227–05:38:15.866 UTC; the reviewer read these actual records.
- `native/screens/115-search-mixer-warm-focus.png` and corresponding JSON.

The first cold mouse-triggered opening passed because the lazy module mounted later. Early observations before the window mounted were explicitly discarded. Native reproduction used DOM readiness gates, so the accepted finding is not a fixed-wait timing artifact.

### Source cause

At the reviewed baseline:
- `apps/web/src/components/editor/tool-search/tool-search.tsx:88–107,177–180` runs a target and closes search.
- `apps/web/src/sound/tools.ts:43–48` opens Mixer synchronously through its run target.
- `apps/web/src/components/ui/dialog.tsx:186–213` later restores the search dialog's old trigger, without yielding to a newly opened floating window.
- The new ToolWindow/WorkspaceWindow may initially remember the search input as its own return target; that input disappears when search closes.

The existing DropdownMenu/Select/AlertDialog logic already contained safeguards for a newly opened window's focus. Dialog did not have equivalent handling.

### Correction

- Dialog records which floating windows existed when it opened. On close, it respects any remaining modal and yields keyboard focus to a newly opened floating window.
- A small weak registry lets Dialog pass its stable editor origin to that window **only if the window's own opener has disappeared**. Closing the window then returns focus to the original button or control.
- ToolWindow/WorkspaceWindow use the existing `captureFocusTarget()` helper so a temporary menu item resolves to its connected menu trigger.
- No timeout was added to production code. No playback, timeline, export, project storage, theme styling, or animation behavior changed.
- Registry work occurs at mount/unmount and dialog open/close, with no per-frame loop or polling.

Files:
- `apps/web/src/components/ui/dialog.tsx`
- `apps/web/src/components/ui/tool-window.tsx`
- `apps/web/src/components/ui/workspace-window.tsx`
- `apps/web/src/components/ui/window-focus-return.ts`
- `apps/web/src/components/ui/__tests__/dialog-window-focus.test.ts`

The generic menu→window→editor return-focus gap was reproduced in component tests and corrected by the same mechanism. It is not counted as an additional independently confirmed native production bug.

## Verification

### Source tests

On the corrected branch:
- New regression file plus existing D1/D2/settings/dialog-focus gates: **20 pass, 0 fail, 682 assertions, 39.42 s**.
- TypeScript: `tsc --noEmit --incremental false`, **exit 0**, 37.44 s.
- Final new regression file after strengthening its nested-dialog readiness gate: **7 pass, 0 fail, 64 assertions, 9.90 s**.
- The same final regression file against unchanged 115: **2 pass, 5 expected failures, 33 assertions, 8.03 s**.

These are separate overlapping runs, not additive counts of unique tests.

Final regression coverage:
- Actual ToolSearch/ToolSearchButton + actual Dialog + actual ToolWindow and WorkspaceWindow.
- System and in-app reduced motion.
- Repeated complete cycles, both from the search button and a pre-existing editor focus origin.
- Delayed lazy mounting as a passing control.
- A pre-existing floating window must not steal a dialog's return focus.
- Nested Dialog Escape returns to its parent before the outside trigger.
- Direct button and temporary menu openers both retain a connected return target.

The headless fixtures stub unrelated editor services/tool catalogue; the actual overlay/keybindings store, search component and window components run. Trusted Chromium keyboard events drive Enter/Escape. All native app access belongs to root.

### Baseline classification

Separate probes against exact accepted 114 confirm the search→immediate window focus problem already existed. 115 improved several other paths, including direct ToolWindow close focus and menu-to-window initial focus. The report therefore does not attribute this bug's introduction to Gemini.

### Evidence logs

In `shell-evidence/`:
- `independent-standard-gates.log`: original 115, 13 passing gates.
- `toolsearch-window-focus.log`: original 115 component reproduction.
- `baseline114-toolsearch-window-focus.log`: accepted 114 reproduction.
- `window-menu-focus.log` and `baseline114-window-menu-focus.log`: menu/direct controls.
- `fixed-focus-probes.log`: 8 passing preliminary probes, 48 assertions.
- `fixed-formal-and-existing-gates.log`: combined 20 passing tests.
- `fixed-typecheck.log`: clean TypeScript.
- `baseline115-final-formal-focus.log`: final regression test's expected baseline failures.
- `fixed-final-formal-focus.log`: final regression tests pass.
- `baseline-nested-control.log`, `fixed-nested-control.log`: the strengthened nested control passes on both versions.

An initial nested-control test sent Escape before focus had entered the child Dialog. That harness timing issue was corrected, retested on both versions, and **not counted as a product bug**.

## Assessment of Gemini's review

The redesign's existing test work is substantive and the previously reported theme/menu fixes passed independent replay. The missing case is precise: opening a lazy tool for the first time can pass, while reopening the same tool after its module is cached fails because the ordering changes.

Acceptance must include the entire keyboard cycle: editor origin → search/menu → tool → Escape → original editor origin. Merely observing that the tool opened or that the first autofocus landed inside it is insufficient.

## Remaining acceptance and limits

Root must independently review the source diff, integrate the fix with other accepted changes, build an exact candidate, and repeat the native warmed Mixer sequence plus cold/delayed and ordinary nested-dialog controls. A successful source test is not a claim that the installed app already contains this correction.

No native application, user profile, installed bundle, paid AI request, secondary monitor, export, or real project was modified or exercised by this specialist. The shared browser harness was not edited, preventing overlap with the voice-picker agent. Packaging and native acceptance remain with root.
