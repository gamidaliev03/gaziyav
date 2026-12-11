# N118-P2-01 — one reachable Lipsync preflight error

## Outcome

**Fixed and verified.** Source/test commit: `9dffa2cddfdd53de831d69de855325f8d339c9a5`.

Base: integration119 `b637cb9774fb036fb79e0f6da2ec1dcb9af77248`. Worktree: `/Users/comp/Development/gaziyav-review-117/preflight119`; branch: `dev/chatgpt-119-preflight`.

Production ownership is limited to `apps/web/src/studio/components/lipsync-view.tsx`. The change removes a duplicate preflight request error from the settings body and keeps its canonical footer message immediately above the action. That message remains visible when compact Results is selected. A long error wraps and scrolls within a bounded area instead of displacing the action.

The existing current-request/problem chain still determines whether the error applies. `preflightFailed` requires a non-null check mode, a settled matching check key, no successful preflight result, a request error, and that error winning the existing problem chain. Ordinary input hints retain their existing presentation; the current request failure alone receives alert semantics and destructive text. The flag excludes stale failures during held-job/no-input transitions.

No Retry button was added. RunStatus, request construction, paid submission, consent, pricing, clip/audio parameters, result insertion, and paid-job resume logic are unchanged.

## Real baseline

Root reproduced the duplication in native 117 and 118. Its native118 record `rpc-results.jsonl`, label `lipsync status rendering investigation`, identifies one leaf span under `data-testid=preflight` and another paragraph under `data-testid=footer-hint`, both containing `Isolated UI QA: AI execution is disabled.` This is a preflight error, not a duplicate RunStatus card.

The focused probe independently reproduces the same condition with real production LipsyncView, ToolLayout, editor core/WASM, UI primitives/icons and production CSS. It selects the synthetic timeline recording through the actual picker; local audio decoding preserves the 2–5 second range and produces a three-second recording. The local preflight endpoint returns the same controlled error string with HTTP 503.

| Observation | Before | After |
| --- | --- | --- |
| 1440 × 900 RU: error copies in DOM | 2 | 1 |
| 1440 × 900 RU: visible error copies | 2 | 1 |
| Canonical error has `role=alert` | No | Yes |
| 720 × 600 compact Results: visible error copies | 0 | 1 |
| Compact Results footer and disabled CTA | Hidden | Visible |
| Compact Results selected pane | Results | Results |
| Job POST attempts | 0 | 0 |

At 720 × 600 after the fix, the error occupies y=530.875–546 and the disabled CTA occupies y=554–590. The footer ends exactly at y=600. Selecting Results is preserved; the fix does not force navigation back to Create.

- [Normal view before](evidence/lipsync-preflight-119/before/screenshots/before-recording-1440x900.png)
- [Normal view after](evidence/lipsync-preflight-119/after/screenshots/after-recording-1440x900.png)
- [Compact Results before](evidence/lipsync-preflight-119/before/screenshots/before-results-720x600.png)
- [Compact Results after](evidence/lipsync-preflight-119/after/screenshots/after-results-720x600.png)

## Validation

The exact before replay substitutes only LipsyncView from the base commit and passes **2/2 expected-defect controls**: duplicate visible errors in the normal view and no reachable error/footer/action in compact Results. The replay adapter itself was exercised after the fix.

The after probe passes **8/8 cases**:

1. A selected three-second recording produces exactly one canonical alert near the disabled CTA, with no price shown while preflight fails.
2. Compact Results retains the alert and action without changing the selected pane.
3. A disabled DOM button click and an actual Command-Enter keyboard event leave the draft, selection and all timeline tracks unchanged, with zero job POST attempts.
4. A long Russian error at 420 × 480, light theme and 24 px root UI font remains singular and bounded. The measured error region is 96 px high; the CTA remains visible at y=411–465. There is no horizontal overflow.
5. Seeding existing paid-job metadata suppresses the stale alert and prevents new preflight requests. The existing Resume Lipsync action remains enabled with no new price. The Resume action is not invoked.
6. Releasing that synthetic hold and returning a successful local quote removes the error, restores the existing `up to $0.08` display, and enables the action. Draft, selection and tracks remain exactly unchanged. This amount is the fixture quote, not a live provider price.
7. Empty words with no recording retain the existing no-input action hint, emit no alert and make no preflight request.
8. Typed-words preflight failure also stays singular and visible in compact Results.

Both runs record **zero page exceptions and zero console errors**. Every job POST is blocked locally and any attempted job POST fails the probe; neither run attempted one. No spend confirmation was auto-approved. `git diff --check` passes.

[Long RU / 150% screenshot](evidence/lipsync-preflight-119/after/screenshots/after-long-ru-420x480-150.png)

Dept07 independently reviewed the narrow production diff and found no blocker. In particular, it checked the current-request gate, the displayed-problem match and heldLip behavior. Its contribution was read-only source review; the eight browser cases above were run by Dept06.

## Reproduction and evidence identity

Probe and commands: [lipsync-preflight README](../../../apps/web/scripts/regressions/lipsync-preflight/README.md). The adapter reuses initialization from the committed Dept02 `qa-tools-browser.mjs` host and runs only this focused scenario set. It does not modify the host. Browser selection uses the existing shared `findChromeExecutable` helper. Disposable browser profiles and synthetic media isolate the probe from user projects.

The after capture was made immediately before committing, so its raw `sourceRevision` records the base HEAD. The tested production bytes were checked before commit and match the committed file exactly: SHA-256 `be26b97491bc3964fa8d9d7170d4d087e432899f901acbb976e0b725af01d48f`. The receipt records the final source/test commit, base, file hashes and artifact hashes. Raw JSON and PNG files are copied unchanged.

- [Before JSON](evidence/lipsync-preflight-119/before/results.json)
- [After JSON](evidence/lipsync-preflight-119/after/results.json)
- [Receipt](evidence/lipsync-preflight-119/receipt.json)

## Limits

This is real component/editor/browser evidence with controlled local preflight responses. Previous-result and already-paid-job metadata are synthetic display-state fixtures. The browser actually decodes the selected recording; it does not execute a speech model, contact a provider or submit a paid task. The 150% test sets the root UI font to 24 px and is not browser zoom. Screen-reader speech output was not tested; DOM alert semantics were verified.

Native windows, full build, full TypeScript gate, versioning, installation and playback/performance measurement remain with root. No claim of a native119 retest is made by this report.
