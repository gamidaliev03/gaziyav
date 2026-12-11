# Dept07 — Source preview repeated publications and lifetime audit

Date: 2026-12-11. Owner: Dept07. Native app/profile and integration owner: root.

## Outcome and scope

Production commit: **6b1833af74e9477588582b67960f92f937f7862d**.

Only `apps/web/src/components/editor/panels/assets/source/source-store.ts` changes: three equality guards in `setAssetTime`, `setTransport`, and `setDiagnostics`. A publication whose actual values have not changed now returns the existing Zustand state. Request-token and asset-identity guards remain. Transport fallback rules for omitted scope/rate remain. Diagnostics use reference equality because the controller replaces diagnostic objects immutably; a new object, new token, or changed diagnostic message still publishes.

The controller's publish order, `onUpdate` snapshots, `currentTime` writes, `pause()` and `load()` calls, rAF ownership, source selection, pointer timing, marks, and range math are unchanged. No seek queue, media teardown, DOM, preview layout, or theme change is included.

Installed source audited: `2e34e5e1204ba6ecfa700d333972dc1294dcc52a`. The isolated worktree was created at integration120 base `bdba1970956063ccc17c376e16deae3699ee6b98`. `git diff --name-only` between those revisions for the source-monitor directory, `src/preview`, and `src/media` returned no paths. The bounded baseline therefore exercised the exact installed controller/store code.

Worktree: `/Users/comp/Development/gaziyav-review-117/source-preview120`.
Branch: `dev/chatgpt-120-source-preview`.

## Why this change

At the installed revision, `source-controller.ts:244` publishes transport, time, and diagnostics with three separate store setters. `stopInternal` at line319 publishes, and `seek` at line752 calls it before setting the requested position and publishing again. Even when the source was already paused or the target position was identical, all three setters created a fresh root store object. The actual Zustand subscriber consequently ran six times for one seek.

The source store routes hover through one rAF at a time (`source-store.ts:202`). Direct source scrub invokes the transport through the real range controller. Both paths therefore incurred these repeated publications. Existing React selectors often compare primitive values and suppress a render, so subscriber calls are **not** equivalent to component render counts, frame drops, or UI latency.

This patch removes only proven redundant store notifications. It does not claim to identify the complete cause of the user's reported lag.

## Bounded baseline and after evidence

Fixture: `apps/web/src/components/editor/panels/assets/source/__tests__/source-publications-120.test.ts`.

The fixture imports the actual transport controller, range-drag controller, source store, Zustand, and bundled WASM bindings. Media and clocks are deterministic probes. It does not mount React, decode video, start a browser, access a user project, or call a provider.

| Controlled operation | Before notifications | After notifications | Preserved behavior |
| --- | ---: | ---: | --- |
| Paused seek to a different position | 6 | 1 | One exact media time write, one pause call, two controller snapshots |
| Paused seek to the same position | 6 | 0 | The same media write, pause call, and two snapshots still occur |
| Native `timeupdate`, changed position | 3 | 1 | Exact native position reaches the store |
| Native `timeupdate` / `seeked`, unchanged position | 3 each | 0 each | Callback snapshots remain |
| Forward rAF, advanced media time | 3 | 1 | Media time, playing state, and one scheduled frame remain |
| Forward rAF, unchanged media time | 3 | 0 | Controller snapshot and scheduled frame remain |
| Stop / repeated Stop | 3 / 3 | 1 / 0 | Pause calls still occur; scheduled loop is cancelled |
| Decode failure / same repeated failure | 3 / 3 | 1 / 0 | Error kind, message, token, announcement ownership remain |
| Scrub with four media writes, including a duplicate pointer position | 24 | 3 | All four exact media writes and eight snapshots remain; final release coordinate wins |
| Scrub cancelled by Escape, three media writes | 18 | 3 | Exact origin position restored |
| Trim preview then final release | 0 | 0 | Transient preview, one exact final marks commit, no transport seek |
| Stale asset setters and callbacks after switch | 0 | 0 | New source state is untouched |

Across all **23 paired checkpoints**, notifications changed from **108 to 22**. A separate JSON comparison found **23/23 exact matches** for every other recorded field: semantic changed-state sequence, final state, media time writes, pause/load counts, every `onUpdate` snapshot, and pending-rAF count. These are operation counts for this controlled trace, not a general performance percentage.

A second test verifies changes to pending mode, selection scope, forward/reverse rate, immutable diagnostic revisions, updated messages at the same token, a newer request token, diagnostic clear, and rejection of stale tokens.

Evidence directory: `docs/quality/2026-12-review/evidence/source-publications-120/`.

- `before.json`, `after.json`: full paired operation traces.
- `comparison.json`: exact-field comparison and counts for all 23 pairs.
- `before.log`, `after.log`: original Bun output and `/usr/bin/time -l` records.

## Verification and CPU limits

Root initially required source-only work because the user reported load on the Mac. Root then authorized one low-priority baseline slot and one low-priority after slot; no other runtime probes were started for this task.

| Run | Result | Wall time | User + system CPU |
| --- | --- | ---: | ---: |
| Baseline, one new counter test | 1 PASS, 0 FAIL, 60 assertions | 2.66s | 0.46 + 0.27 = 0.73s |
| After, new probe plus existing skim and remediation tests | 19 PASS, 0 FAIL, 343 assertions, 3 files | 19.27s | 0.71 + 0.22 = 0.93s |

The after run spent longer at background priority; it is not described as a three-second wall run. Both runs had a hard three-second CPU limit, nice15 and background task policy. The controlled test itself is not a CPU/GPU/video throughput benchmark.

From the worktree's `apps/web` directory:

```sh
ulimit -t 3
SOURCE_PUBLICATION_PHASE=before \
SOURCE_PUBLICATION_EVIDENCE=/Users/comp/Development/gaziyav-review-117/source-preview120/docs/quality/2026-12-review/evidence/source-publications-120/before.json \
/usr/bin/time -l /usr/bin/nice -n 15 /usr/sbin/taskpolicy -b \
/Users/comp/Development/gaziyav-agy-lab/bin/bun test \
./src/components/editor/panels/assets/source/__tests__/source-publications-120.test.ts --timeout 2500
```

Run the baseline against the unmodified baseline source. For the after run omit `SOURCE_PUBLICATION_PHASE`, write `after.json`, and include these existing regression files in the same Bun invocation:

```text
./src/components/editor/panels/assets/source/__tests__/skim.test.ts
./src/components/editor/panels/assets/source/__tests__/source-monitor-remediation.test.ts
```

The existing tests cover J/K/L stop and reverse ownership, exact rational marks, free versus selection playback, inclusive Out boundaries, stale `play()` rejection, autoplay intent, retry ownership, pointer-cancel/lost-capture/Escape rollback, final release coordinates, and keyboard range edits. Their CLI storage warnings mean browser persistence is unavailable in that test environment; these results make no disk-durability claim.

`git diff --check` passed. Full build, tsc, broad suites, browser runs, native app operations, installation, version bump, and push were not performed. The two actual Bun processes exited (baseline PID31876, after PID32385); a targeted process-tree read found no remaining after-run process/descendants. No browser profile or fixture server/port was created.

## Source-only lifetime findings — not fixed or runtime-verified

These observations remain a separate candidate, as root requested. Production files for the following paths are unchanged.

### Monitor detach ownership

`SourcePlayer` keys `Monitor` by `asset.id` (`source-monitor.tsx:119`). The controller is created in a passive effect and receives `getMedia: () => media.current` (`:237`). Passive cleanup calls `ctrl.dispose()` (`:278`). Both video and audio use inline callback refs that assign their argument directly to `media.current` (`:405`, `:436`). The controller's `dispose` cancels loops and invalidates its generation, but obtains the element only through `getMedia()` before calling pause (`source-controller.ts:1121`). No media element is retained specifically for detach cleanup, and that path does not explicitly remove/reset the source.

This exposes an untested lifecycle boundary: by passive cleanup time the React ref may already be null. The existing A→B remediation test supplies a stable fake media object even after disposal, so it does not establish real DOM detach behavior. This is not yet evidence that Chromium leaks a decoder, continues audio, or causes the observed lag.

The callback refs also have a new function identity on each Monitor render. A naive pause/reset whenever the current inline ref receives null could stop playback on ordinary time/snapshot renders. Any prospective change must first make attachment ownership stable and distinguish actual media detach from render/ref churn.

### Seek pressure and other consumers

The source monitor writes `currentTime` immediately in `seek`; it has no app-level pending-latest gate based on the media element's `seeking` property. The source slider directly invokes its range controller on pointer movement (`source-monitor.tsx:850`, `source-controller.ts:1396`). The tile path has its own pending-latest gate, as independently read by Dept08. The source publication fix deliberately leaves all time writes intact. There is no basis here to call browser seek work an unbounded queue or to change exact source marks to a delayed decoded position.

The underlying timeline preview remains mounted behind Source and uses an event-driven scheduler (`preview/components/index.tsx:306` onward), not an unconditional idle rAF. Its filmstrip throttle reads timeline playback/scrub state (`:267`); source playback has a separate store. Whether background thumbnails compete materially with Source decode requires a bounded measurement and belongs with Dept08's thumbnail audit. No such work is included here.

## Next bounded lifecycle repro proposal — prepared only

After root allocates a separate browser slot, use one isolated actual `SourcePlayer`/`Monitor` fixture with the real source store/controller and short synthetic local video/audio assets. Hold native operations, paid requests, and user projects outside the fixture. Record media identity, `isConnected`, pause/load calls, source URL, ready/network state, ref attach/detach order, and controller snapshots. Keep a reference to each old element solely in the test so its post-detach state can be inspected.

Check the following counterexamples before any lifecycle patch:

1. Open A, play, and advance several real Monitor snapshots without changing A. This distinguishes ordinary inline-ref detach/reattach from an actual unmount and prevents a fix that pauses each render.
2. Switch A→B while A is playing and while A is still loading. Check old element teardown separately from the already-covered stale-state guard; only B may remain the current source.
3. Close Source and unmount its host. Check cancelled controller loops/listeners and actual old-element state. Browser resource release must be measured rather than inferred from a null ref.
4. Preserve the same asset through missing URL→available URL and same-id URL replacement. A future release helper must act on the old media instance without clearing the new URL or disabling the current controller.
5. Retry an error on the current source. The explicit retry must call load once, retain current identity/marks, and permit normal play afterward.
6. Include StrictMode setup/cleanup and an ordinary snapshot rerender. If teardown removes `src`, reattachment must still restore a playable source; a simulated lifecycle must not leave a connected element empty.

If the actual fixture confirms a teardown gap, prefer a minimal stable attachment/captured-element cleanup change in `source-monitor.tsx`, with explicit ownership of URL setup/teardown where required. Do not add pause/reset to the existing inline null callbacks. Decide the exact implementation from these results, and keep it in a separate source commit from the three store guards.
