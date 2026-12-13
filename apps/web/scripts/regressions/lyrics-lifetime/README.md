# Auto Lyrics lifetime regression

Runs the real CaptionsTab, generateLyrics, EditorCore managers, WASM time/track primitives, caption insertion, and Undo in an isolated Chromium profile. Production globals.css, skin.css, themes.css, theme engine, buttons, icons, and material panels are used. Synthetic projects A and B each contain two scenes, an audio clip starting at 2 seconds, and an existing lyric track.

Only the extraction and recognition imports used by generateLyrics are replaced with controlled promises. Those promises can deliberately ignore AbortSignal to prove that late work cannot attach to a new context. The test records signal delivery separately from result suppression. No provider or transcription endpoint is called. The local server records API requests; normal fixture initialization uses only GET /api/studio/import-engine.

The runner derives from the accepted captions-peer host, with the same findChromeExecutable lookup and real WASM loader. It owns and closes its local server and temporary Chromium profile. No user application or project storage is opened.

## Run

From the repository root, with installed workspace dependencies:

```sh
GAZIYAV_TEST_OUTPUT=/tmp/gaziyav-lyrics-after bun apps/web/scripts/regressions/lyrics-lifetime/run.mjs
```

Before-fix control loads only the two owned production files from the specified commit. Every assertion remains an after-fix contract, so a reproduced defect returns a nonzero status:

```sh
GAZIYAV_TEST_BASELINE=1 GAZIYAV_TEST_BASE_REVISION=bdba1970956063ccc17c376e16deae3699ee6b98 GAZIYAV_TEST_OUTPUT=/tmp/gaziyav-lyrics-before bun apps/web/scripts/regressions/lyrics-lifetime/run.mjs
```

Use GAZIYAV_TEST_SOURCE_ROOT for another checkout or GAZIYAV_TEST_BROWSER for an explicit Chromium binary. The output directory contains the JSON result, two screenshots of the live form, and a local compiled fixture. Only JSON/log/screenshots belong in portable evidence; do not commit the compiled fixture.

## Contracts

The 14 cases cover project add/replace isolation; scene and project roundtrips; unmount/remount; late resolution after Cancel; normal replacement and exact Undo; immediate retry with stale progress/error/finally; a B run after cancelling A; cancellation/project switch/unmount during a held mix; and failure recovery. Subscription accounting wraps the real manager subscribe functions and checks that cancelled/completed runs release their ownership listeners. It does not replace the manager state or notification implementation.

The controlled mixer records the original audio tracks, duration and media ids. Tests verify unchanged input selection and start range in the success path. They do not verify native audio decoding, recognition quality, or immediate CPU termination of extractTimelineAudio, which has no AbortSignal parameter.

## Evidence status

Before the shared performance hold: the original eight-case baseline finished with six reproduced failures and two successful controls; the expanded after-fix matrix finished 14/14 with no page/console errors and no POST requests. The expanded before-14 rerun and existing layout-test rerun are paused under root's explicit load hold. The earlier six failures all concern real project/scene mutations, not geometry or test-double errors.
