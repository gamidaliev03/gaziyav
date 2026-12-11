# VOICE-115-01 — searchable voice picker keyboard interaction

## Scope and severity

- Priority: **P2**, confirmed on current Gaziyav **1.0.115**.
- Baseline source: `e0d1e0d095693e361526a74449ab35ddf062a771`.
- This is a pre-existing keyboard defect carried through the redesign. The 114 → 115 diff in `voice-picker.tsx` only added presentation/pulse styling; it did not introduce the search handler.
- Shared UI: Text to speech, Lipsync (Words), Video translator, Voice changer, node bodies that use `VoicePicker`.
- Search appears only when the supplied list has more than eight cards.

## Verified reproduction

Real React VoicePicker + current Radix Select + compiled project Tailwind CSS were mounted in isolated headless Chromium. External IO/editor side effects were replaced with offline fixtures; keyboard and the before/after pointer control used CDP input events.

1. Select Bravo, open the picker with Enter, press Tab three times. Baseline focus remains on the selected option; the search field is unreachable through Tab.
2. Click Find a voice, type B (selected Bravo stays visible), press ArrowDown and Enter. Baseline focus remains in the search input and the menu stays open.
3. Click search while Bravo is selected, type C, h, a as individual trusted key events. Filtering Bravo out makes Radix focus its listbox. Baseline search text remains C; subsequent characters do not append.
4. Positive controls: ordinary option ArrowDown → Enter commits a choice; clicking a filtered option commits a choice; Escape closes the list and restores the trigger.
5. Baseline and fixed fixture page-error collections were empty.

Root independently confirmed the native 115 Tab/search ArrowDown/Enter failure in Voice-over with the default Qwen/Ryan voice. The persistent character-loss result above is specifically from the trusted per-character headless experiment, not a claim about every native IME/platform input path.

Evidence outside the repository:

- `/Users/comp/Development/gaziyav-review-115/ai-creative-evidence/voice-picker-probe-round2.json`
- `/Users/comp/Development/gaziyav-review-115/ai-creative-evidence/voice-search-enter-noop.png`
- `/Users/comp/Development/gaziyav-review-115/ai-creative-evidence/voice-search-focus-loss.png`
- Fixed equivalent: `voice-picker-probe-fixed.json`, `voice-search-fixed-enter.png`, `voice-search-fixed-focus.png` in that directory.
- Screenshots are explicitly **real component fixtures**, not screenshots of the complete native app.

## Cause

The search input stopped propagation for every key but supplied no alternative route to the options. Radix's Select content also prevents normal Tab navigation, and its selected-item focus effect falls back to the listbox when filtering unmounts the selected row. That fallback took focus from an active search input.

## Change

- Keep the fix local to `generate/components/voice-picker.tsx`; the shared Select component is unchanged.
- Control picker open state so Enter in search can commit an actual visible voice and close predictably.
- Tab from an option reaches search. ArrowDown/ArrowUp from search reaches the first/last actual voice result; Tab also provides access to the separate Clone action.
- Enter in an empty result list does not select a hidden voice or trigger cloning. Selecting the already selected voice does not add a duplicate callback.
- Keep search focus when Radix falls back to its listbox during filtering. No timer, animation or continuous observer is added.
- Preserve ordinary character entry, spaces, Home/End, Backspace, and modifier/composition input. Composing or repeated Enter does not commit a choice.
- Preserve Escape, direct option selection, sample auditions, Clone, rename cancellation and Remove.
- Test helper permits trusted single-character CDP key input. This is a one-line change to the existing browser harness, not product code.

## Verification

Command from `apps/web`:

```sh
/Users/comp/Development/gaziyav-agy-lab/bin/bun test src/generate/__tests__/voice-picker-keyboard.browser.test.ts src/generate/__tests__/voice-audition.test.ts
```

Result: **7 PASS, 0 FAIL, 129 assertions, 9.73 seconds**.

- Four new actual Chromium component scenarios: RU and EN searching/text editing; selection and independent audition/Clone/manage controls; short-list behavior without a search input.
- Three existing voice-audition tests retained.
- Zero/many matches, filtered-out selected voice, ArrowUp/Down, Tab, Enter, Escape, spaces/Home/End/Backspace, repeat and composition guards are covered.
- Composition guard uses synthetic composing key events, not a platform IME end-to-end test.
- Paid voice creation, external services and user data were not invoked or modified.
- Full integrated typecheck/build and final installed-app acceptance remain the root integration gate.
- This report does not certify the complete D4/D5 redesign. AI footer geometry, unrelated creative tools and real cloud jobs were outside this focused fix.
