# Independent peer review — Captions / Auto lyrics 119

## Verdict

**PASS** for Dept07 source commit `dc263f703870eb9a1a474bbba7822974103f659f`.

An independent real-component browser fixture passes **12/12 cases**, with **zero page exceptions and zero console errors**. Substituting the exact three pre-change components from `ecd1f783507912bfd549cfc186db4e70a690c55a` reproduces the targeted horizontal overflow in **2/2 controls**. The peer commit contains only regression tooling, this report, and captured evidence; production source is unchanged.

Author follow-up tests/report commit: `8ece330542789b0d3ad381e6d76c406be1754756`. This peer fixture was developed on the source commit and does not use the author's deterministic editor stub or copy the author's assertions.

## Source review

The reviewed change touches only:

- `apps/web/src/subtitles/components/assets-view.tsx`
- `apps/web/src/subtitles/components/captions-tab.tsx`
- `apps/web/src/subtitles/components/captions-form.tsx`

Progress moves from the disabled Generate button into a bounded, wrapping status region. The action label stays stable, the action row may wrap, and the footer stays bounded while the form body scrolls. The status uses existing accent tokens and the existing short entrance animation. Both application and OS reduced-motion settings suppress status/spinner motion. Recognition, selected-clip lookup, imported-file parsing, command insertion, and Undo paths are unchanged in the source diff; the peer fixture additionally exercises those editor paths.

## Exact before/after result

The independent fixture mounts the real CaptionsTab, TabBar, SubTabs and MaterialsLayout at a 360 × 320 CSS-pixel viewport. The side navigation leaves the form 240 pixels wide. It supplies the same long running step in both revisions: `Downloading the speech model 67%`.

| Measurement | Before | After |
| --- | ---: | ---: |
| Form right edge | 359 px | 359 px |
| Generate right edge | 459.93 px | 347 px |
| Generate width | 258.75 px | 112.05 px |
| Horizontal overflow | Yes | No |
| Cancel hit test | Pass | Pass |
| Separate live status | Absent | One `role=status`, `aria-live=polite` |
| Generate text | Dynamic progress | `Сгенерировать` |

Both Captions and Auto lyrics produce the same geometry. **Cancel was already hittable in this baseline.** The verified defect is clipped progress/Generate overflow; the review does not claim that Cancel had disappeared.

The after status occupies 216 × 44.25 pixels and wraps inside the footer. Cancel and Generate both remain within the form. The status and action controls were also inspected in captured screenshots.

- [Captions before](evidence/peer-captions-119/screenshots/before-captions-360x320-ru.png)
- [Captions after](evidence/peer-captions-119/screenshots/after-captions-360x320-ru.png)
- [Auto lyrics before](evidence/peer-captions-119/screenshots/before-lyrics-360x320-ru.png)
- [Auto lyrics after](evidence/peer-captions-119/screenshots/after-lyrics-360x320-ru.png)

## Independent coverage

The first two cases are the exact before/after controls above. Each row below runs independently for both Captions and Auto lyrics, adding eight cases. Progress is long Russian text in RU scenarios and a dynamic English message in EN.

| Viewport | Root font | Locale/theme | Motion and interaction | Result |
| --- | --- | --- | --- | --- |
| 360 × 240 | 16 px / 100% | RU / dark | Default motion; pointer Cancel | Pass for both |
| 420 × 320 | 20 px / 125% | RU / light | Application reduced motion; pointer Cancel | Pass for both |
| 320 × 360 | 24 px / 150% | RU / dark | OS reduced motion; focused Cancel + native Enter event | Pass for both |
| 720 × 600 | 16 px / 100% | EN / light | Default motion; pointer Cancel | Pass for both |

Assertions cover form/footer/status/action geometry, actual pointer hit-testing, disabled stable Generate, one polite live region, reduced-motion computed animation values, signal cancellation, return to idle, and unchanged live selection and timeline tracks after Cancel. The actual global keyboard listener remains mounted for the Enter test.

At 150%, the status is 282 × 50.25 pixels; both actions fit above the viewport bottom. The body scrolls within the remaining area. Enlarged UI-font tests use root sizes of 20 and 24 pixels; they are not browser zoom tests. The active production minimal theme resolves to the system font stack (`-apple-system`, `system-ui`, `SF Pro Text`, etc.), with repository font assets also served by the fixture.

- [Captions at 125%](evidence/peer-captions-119/screenshots/after-captions-420x320-125.png)
- [Captions at 150%](evidence/peer-captions-119/screenshots/after-captions-320x360-150.png)
- [Auto lyrics at 125%](evidence/peer-captions-119/screenshots/after-lyrics-420x320-125.png)
- [Auto lyrics at 150%](evidence/peer-captions-119/screenshots/after-lyrics-320x360-150.png)

## Real selection, file placement and Undo

The final two cases extend beyond layout:

1. **Speech selection, preferences and command history.** A real editor contains two synthetic video clips and an audio track. The actual words-per-line selector is set to six. Generation starts with clip A selected; selection changes to B while the promise is running. Cancel preserves B and all timeline tracks. A subsequent run uses B and the retained preference. Controlled completion inserts one real caption text track whose caption source references B. Real command Undo restores the previous tracks. The source video/audio tracks are not modified by caption insertion.
2. **Imported caption-file choice.** Two distinct SRT files enter through the actual file-input change handler using browser `File` and `DataTransfer` objects. The real parser and imported-file state create both tiles without modifying selection or tracks. A generation/cancellation cycle leaves both files available. A real pointer click on the second file's Add control inserts only its distinct cue at the current two-second playhead (240,000 ticks at the actual 120,000 ticks/second). Real Undo restores the original tracks.

These assertions use the real core, WASM, `selectedSpeechClip`, `hasMusic`, imported caption-file state, SRT parser, insertion commands and Undo manager. The audio fixture is inserted atomically with the existing BatchCommand pattern so an empty audio track is not removed between commands. Selection preservation is asserted for cancellation and file import before placement; successful caption insertion retains its existing selection-clearing behavior.

## Fixture and reproducibility

Independent fixture: `apps/web/scripts/regressions/captions-peer/`. See its [README](../../../apps/web/scripts/regressions/captions-peer/README.md) for run commands.

Production CSS is compiled in application order: `globals.css`, `skin.css`, `themes.css`, followed by `themeCss(DEFAULT_STATE)`. UI primitives, icons, materials navigation and the global keybinding listener are real. Recognition functions alone are controlled promises with observable source/language/word-limit arguments, progress callbacks and abort signals; the lyrics shim re-exports real `hasMusic`.

The exact baseline loader substitutes only the three changed source files. Its success condition requires both controls to fail specifically with measured horizontal overflow; merely missing the new status markup cannot satisfy the baseline gate. The after runner fails on any failed case, page exception or console error. Browser discovery uses the existing shared `findChromeExecutable` helper and each run uses a disposable profile.

Raw captured results preserve their original run paths. The accompanying screenshots are copied unchanged into this report's evidence folder, and the receipt records hashes and portable locations:

- [Before results](evidence/peer-captions-119/baseline-results.json)
- [After results](evidence/peer-captions-119/after-results.json)
- [Evidence receipt](evidence/peer-captions-119/receipt.json)

## Limits

This review does not run native windows, the OS file picker, actual speech models, audio/video decoding, paid APIs, real user projects, a full build or full TypeScript gate. It does not measure playback/rendering performance or recognition output quality. File choice is exercised through the real input handler and tile interaction, with synthetic files and media metadata.

The exact dynamic English progress message is still English in the RU control before and after; the fixture separately supplies a long Russian message to test wrapping. No new translation behavior is claimed. No source defect or review blocker was found within the requested scope.
