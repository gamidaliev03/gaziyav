# Independent peer review — Timeline toolbar 119

Date: 2026-12-11
Verdict: **PASS** for integration; no production blocker found.

## Reviewed revision and scope

Reviewed author commits:

- `4a253743cd0c4dfbaeb72fc5675d3399cdf7a482` — additive browser harness.
- `ffc062961a3892d5cb043d1d55097c81e2a855bc` — toolbar fix and regression tests.
- `b09a3c78f814e69da4b5c09165c198eb21d0c684` — department record and evidence.

Independent worktree: `/Users/comp/Development/gaziyav-review-117/review-timeline119`, branch `dev/chatgpt-119-peer-timeline`, based on author head `b09a3c7`. Dependencies are read through symlinks to the frozen release-117 tree.

The reviewed production delta is confined to `apps/web/src/timeline/components/timeline-toolbar.tsx`. This peer commit adds tests, this report, and recorded evidence only.

## Source integration review

The caller in `timeline/components/index.tsx` places the toolbar before the timeline body in a full-height flex column. The body consumes the remaining space with `flex-1 overflow-hidden`. Ruler/header positioning is relative to this body, rather than an assumed 32px toolbar height.

The header is measured through `useContainerSize`; that measurement drives the track-label spacer and drag overlays. The tracks viewport is measured separately and drives centered track placement. The playhead also measures the body and tracks viewport. Scroll synchronization uses the actual tracks scroller, and seeking uses its current bounding rectangle and horizontal scroll position. The drag/drop path likewise reads live scroller bounds and the measured track offset.

The toolbar change does not alter editing handlers, ARIA labels, menu content, or zoom calculations. The slider remains the same mounted element. The compact layout consumes one additional 32px row; this is the intended, bounded reduction in available track space.

## Independent browser evidence

A new fixture mounts the **actual Timeline component**, alongside its real toolbar, ruler, bookmark row, playhead, row/label layout, scroll area, resize and scroll hooks, and seek controller. Synthetic editor data supplies five video rows and a selected clip. Media drawing, drag controllers, and native/provider boundaries are stubbed; no real project or profile is opened.

| Scenario | Observed result |
| --- | --- |
| Widths 1440 → 720 → 640 → 480 → 360 → 720px | Toolbar height is 32px at wide widths and 64px at compact widths; the body begins exactly at its bottom |
| 300px panel height | Track viewport is 220px in one-row layout and 188px in two-row layout |
| Real ruler and bookmark row | Header remains 46px with the active production CSS; body/ruler/track positions remain contiguous |
| Five tracks, scrollTop = 60px | Every row's top and height match its corresponding label exactly |
| ScrollLeft = 125px | Ruler follows the track scroller at all six widths |
| Playhead | Starts at body top and stays bounded by the body after wrapping |
| Real SeekController after compact resize | A click 50px inside the scroller with 125px horizontal scroll seeks to 420000 ticks |
| Compact panel height reduced to 180px | Toolbar stays 64px; body stays within the panel; tracks retain a 68px viewport |
| Runtime errors | None |

The first test draft incorrectly assumed a 38px combined ruler/bookmark height from constants alone. Actual CSS produces 46px, and the parent correctly measures it. The final assertion checks that the measured header stays constant across resizing and that tracks start at its actual bottom. No production change was needed.

The author regressions were independently replayed in the peer worktree. They verify all controls at nine widths, actual pointer zoom, Tab navigation, slider keyboard access and focus/value preservation across resizing, and the More menu's bounds and Escape focus restoration in a short viewport.

**Combined result: 4 tests passed, 0 failed, 177 assertions.**
`git diff --check`: passed.

The 360px screenshot of the real timeline fixture was visually inspected: the toolbar wraps cleanly into two rows; the ruler begins beneath it; the label and track columns remain aligned; the scrollbar is inside the body.

## Evidence and reproduction

Evidence is in `evidence/peer-timeline-119/`:

- `browser-tests.log`: independent combined test run.
- `parent-layout.json`: full geometry, scroll, seek, and runtime results.
- `shell-360.png`, `shell-480.png`, `shell-1440.png`: actual Timeline-shell fixture images.

From `apps/web` in the peer tree:

```sh
PEER_TIMELINE_119_EVIDENCE=/tmp/gaziyav-peer-timeline-119 \
bun test src/timeline/__tests__/toolbar-parent-layout-peer-119.test.ts \
  src/timeline/__tests__/toolbar-responsive-119.test.ts
```

## Boundaries

This is an independent browser/source integration review. It does not claim native VoiceOver coverage, real-media drag/playback profiling, frame-snap math validation, all themes/languages, or widths below 360px. The seek fixture substitutes identity frame snapping to isolate current scroll-coordinate handling. Native integration remains root-owned.

No production source was changed by this reviewer. No native build, full typecheck, paid API, install, deploy, version edit, push, or real user profile operation was performed.
