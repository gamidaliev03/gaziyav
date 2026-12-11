# Dept08: Media Pool source audit for 1.0.120

Status: menu amplification is now confirmed by a complete actual-component before/after probe and fixed in production commit `118efb88360eaec8daab8b3d5b878d6cde59411b`. The waveform/hover/image findings remain source-only candidates. See `DEPT08_MEDIA_MENU_120.md` for the final measured scope and limits.

## Source and ownership

Installed 1.0.119 production: `2e34e5e1204ba6ecfa700d333972dc1294dcc52a`.
Initial source audit snapshot: `5143d384e5ee775a4430a12bf8ba34c461ad22e1` (only documentation differs from installed production).
Scoped candidate base: `e669b301b8957844cfff78d2c13354fda16e6ce9`.
The candidate's `assets.tsx` is byte-identical to installed 119.

Dept08 owns Media Pool grid/render/selection consumers/thumbnail and hover analysis.
Dept07 owns source monitor, source controller and source decode lifetime.
Root/Dept06 own timeline interaction analysis. No shared selection, decoder, waveform, virtualization, native or version changes belong to this scoped fix.

The investigation respected the root's CPU hold: only bounded source reads and fixture preparation. No browser, Bun, build, tsc, real project, API or native run was started by this audit before a quiet-slot grant. Initial process inspection found no owned active test process or headless browser parent; nothing was terminated.

## Ranked source-supported findings

### 1. Eager closed-menu derivation repeats with every selection consumer

`components/editor/panels/assets/views/assets.tsx`:

- 870–917: every row in each open group is rendered; this Media Pool does not call the separately available `useWindowedGrid`.
- 660, 666, 672: each tile context-menu wrapper consumes the shared selection context, derives ordered selected IDs twice, and resolves asset IDs with a linear `getAssets().find`, even when its menu is closed.
- 701, 702, 707: `handOptions(handItems)` is independently called three times during one render; 709 also derives canvas choices.
- 549–552: the draggable independently derives its ordered drag stack. That existing path is outside the chosen menu fix.
- `selection/context.tsx` 31–54 and `selection/selectable-surface.tsx` 303–327: selection/context changes notify all these consumers.
- `core/managers/media-manager.ts` 656–658: `getAssets` returns the stable array; the repeated cost here is the consumer's linear search, not allocation in the manager.
- `generate/handover.ts` 33–61: each option computation filters the selected items by three kinds, then filters options against available models.

This was a concrete source-level amplification, subsequently confirmed by the scoped probe. For a single selection and N mounted assets, each tile resolves its own asset; together those linear searches can visit N(N+1)/2 entries. Full multiselection causes each selected tile to derive and resolve the whole selected group. Native lag and latency attribution have not been measured. The final probe counted 4,096 finds / 133,120 comparisons for closed-menu Select All in 64 assets, reduced to zero by the local menu-child fix.

**Selected scope after root approval:** only `assets.tsx`, after an actual-component before run confirms the work counts. Defer menu payload construction until its own Radix menu opens; derive option lists once for that render. Preserve ordered multi-selection, right-click replacement rules, keyboard/touch handling, and local dialogs after the menu closes. No virtualization or selection-store rewrite.

### 2. All mounted audio tiles request full-source waveforms

`views/assets.tsx` 1035–1042 mounts an `AudioTileWaveform` for every audio grid tile. `source/tile-media.tsx` 32–58, 275–276 requests a source summary immediately; no visibility gate exists in these consumers.

Existing protections matter: `services/waveform-cache/service.ts` 27–57 shares the in-flight promise by source key; 169–175 consults persistent summaries before decoding; summaries are memory-budgeted and LRU-managed. Therefore this is not a claim that every render or every reopen decodes the file again.

For distinct uncached files, `service.ts` 148–154 posts one worker request per file and `summary.worker.ts` 71–82 starts each asynchronous summary independently. There is no visible concurrency limit or consumer cancellation in this path. Tile cleanup suppresses its successful state update but does not cancel shared summary work. This is a candidate for aggregate decode/I/O pressure on a cold project, not a verified explanation for the reported native lag.

**Later bounded repro:** synthetic audio files with a cold isolated summary store; count active worker summary inputs and starts before/after folding the group or leaving Media. Compare first load against warm cache. Never erase the user's caches.

### 3. Hover starts a tile decoder, potentially beside the source monitor

`source/tile-media.tsx` 209–269 mounts a separate muted `video preload="auto"` when the pointer enters the scrub surface. It reads the bounding rectangle, updates pointer state and requests a seek on every pointer move (234–241).

There is already a latest-pending seek gate while the tile video is seeking (218–228, 261–264); it would be inaccurate to call its seek queue unbounded. URL allocation/revocation is scoped by `useAssetUrl` (12–28). Leaving removes the tile video and clears the skim.

The same event also calls `setSkim`; `source-store.ts` 201–217 coalesces once per animation frame and seeks the main source only when that same asset is open and paused. Thus tile and monitor may decode the same hover position concurrently. Dept07 owns that connected source path; this remains a hypothesis until a controlled decoded-frame/seek count.

### 4. Still-image tiles use the original URL despite an available thumbnail

`views/assets.tsx` 983–994 uses `item.url` with lazy loading and no optimization. Import generates and retains a bounded thumbnail (`media/processing.ts` 72–110, 297–307, 394–399; `media/thumbnail.ts` caps 480×270). The tile does not use it.

Potential full-size image decode/residency warrants a later cold-scroll comparison. A blind switch to the existing JPEG thumbnail would change transparency and animation; those cases must be preserved. No change is proposed in the menu fix.

## Negative checks and limits

- Plain `useEditor()` subscribes to no managers (`editor/use-editor.ts` 89–113), so it is not evidence that every tile rerenders on every playback tick.
- Selector-based `useEditor` shallow-compares snapshots; `MediaView` assets are scoped to the media manager (120). The project ID selector at 122 has broader subscriptions but stable output prevents unchanged-value React rerenders.
- Project media search intentionally avoids scene/job/point inputs while search is empty (`views/use-project-media-search.ts` 14–31).
- Image and video thumbnail elements already request lazy loading. Audio summary initiation is separate from that image behavior.
- The existing generic `windowed-grid.ts` assumes 15/11 px gaps while `material-grid.tsx` uses 16/12. Media Pool does not use that hook, so this mismatch is not attributed to the reported Media Pool problem.
- No claim is made that background test load, source decode, the operating system, or a particular hot path caused the user's observed delay. Only root's controlled native samples can establish that.

## Prepared menu probe

Owned files:

- `views/__tests__/_media-menu-fixture-120.ts`
- `views/__tests__/media-menu-120.test.ts`

The fixture uses the actual MediaView, SelectionSurface, DraggableItem, Radix context-menu wrapper, option factories, EditorCore and WASM. It creates 64 tiny synthetic assets in reverse storage order and instruments asset searches and the real handover/canvas option factories. External action endpoints, decode and unused tool-dialog bodies are bounded; no real AI call is made.

One browser command, low process priority, estimated 15–25 seconds, 55-second test bound:

```sh
cd /Users/comp/Development/gaziyav-review-117/media-menu120/apps/web
PATH=/Users/comp/.local/node/bin:/Users/comp/Development/gaziyav-agy-lab/bin:$PATH MEDIA_MENU120_PHASE=before MEDIA_MENU120_EVIDENCE=/Users/comp/Development/gaziyav-review-117/media-menu120-evidence nice -n 15 /Users/comp/Development/gaziyav-agy-lab/bin/bun test src/components/editor/panels/assets/views/__tests__/media-menu-120.test.ts --timeout 55000
```

Before/after work counts are the primary evidence. Timings from this instrumented fixture are not a native performance benchmark.

## First authorized attempt: setup timeout, no runtime finding

The first attempt used `/usr/sbin/taskpolicy -b` plus nice 15 after the root granted a single quiet slot. It timed out at 55 seconds (56.66 s overall). No browser child appeared in the 31-second process sample. Its temp directory held the generated entry and an empty `dist`, with no bundle or profile. The shared harness had therefore not passed its first `await Bun.build`, ahead of CSS compilation and Chrome launch. This is phase evidence only; background I/O delay versus bundler behavior was not established.

Owned launcher PID 32995 exited; the following process inventory had no headless parent. No production change was made on this inconclusive result. Log: `/tmp/dept08-media-menu-before120.log`.

For the next root-granted run, an owned diagnostic harness copy `_media-menu-browser-120.ts` records bundle/CSS/Chrome/CDP/page/scenario/cleanup stage timestamps and waits for the owned child to exit. Shared harness remains untouched. Root requested retaining nice 15 while omitting background I/O policy. The next nice-only run reached the UI. Its complete corrected repetition and the candidate after run then passed (50 + 59 assertions); the final menu report records those results separately from this initial setup attempt.
