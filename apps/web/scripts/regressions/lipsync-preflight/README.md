# Lipsync preflight error regression

This focused probe reuses only the initialization of the committed Dept02 real-component host. It mounts production LipsyncView, ToolLayout, UI primitives, editor core/WASM and full production CSS. Existing host callbacks select a real synthetic timeline recording trimmed from 2–5 seconds; local browser audio decoding produces a three-second speech file.

Run from the repository root with existing Bun, Chromium and FFmpeg:

```sh
GAZIYAV_QA_EVIDENCE=/absolute/path/to/after \
bun apps/web/scripts/regressions/lipsync-preflight/run.mjs
```

The exact before control substitutes only LipsyncView from the pre-fix integration revision. It requires two copies of the preflight error in the normal view and no visible error/footer/CTA in compact Results:

```sh
GAZIYAV_PREFLIGHT_BASELINE=1 \
GAZIYAV_PREFLIGHT_BASE_REVISION=b637cb9774fb036fb79e0f6da2ec1dcb9af77248 \
GAZIYAV_QA_EVIDENCE=/absolute/path/to/before \
bun apps/web/scripts/regressions/lipsync-preflight/run.mjs
```

The after run checks eight scenarios: canonical alert, compact Results visibility, disabled click and Command-Enter, long RU error at 150% UI font size, held paid job, successful recheck and unchanged parameters/price, empty-input guard, and typed-words preflight. JSON records local API calls and screenshots. Every job POST is rejected locally, and any attempted job POST fails the probe. No paid execution, external service, native window, real project, or full app build is used.

Synthetic previous-result and already-paid-job metadata are inserted through the real store only to reach those display states. The paid job's Resume action is not invoked. The fixture's API returns controlled preflight failure/success, with the same native QA error string used by the root reproduction. Both expected-before observations and all after assertions must pass; page or console exceptions fail the run.

The adapter asserts each host extension boundary occurs exactly once and leaves the shared host unchanged. Set `GAZIYAV_QA_ALLOW_DIRTY=1` only for an intentional source working-tree probe; normal committed runs require a clean tracked tree. The 150% scenario sets the root UI font to 24 px, not browser zoom. Native playback and performance remain outside this probe.
