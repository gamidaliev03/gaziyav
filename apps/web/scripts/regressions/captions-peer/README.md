# Independent Captions / Auto lyrics review

This fixture independently reviews Dept07 source commit `dc263f703870eb9a1a474bbba7822974103f659f`.

Run from the repository root with the existing Bun and Chromium installation:

```sh
GAZIYAV_TEST_OUTPUT=/absolute/path/to/evidence \
bun apps/web/scripts/regressions/captions-peer/run.mjs
```

The exact before control substitutes the three changed production components from their parent revision. Both cases must reproduce actual horizontal overflow; merely lacking the new status markup is insufficient.

```sh
GAZIYAV_TEST_BASELINE=1 \
GAZIYAV_TEST_BASE_REVISION=ecd1f783507912bfd549cfc186db4e70a690c55a \
GAZIYAV_TEST_OUTPUT=/absolute/path/to/evidence \
bun apps/web/scripts/regressions/captions-peer/run.mjs
```

## Real and controlled boundaries

Real: CaptionsTab, TabBar, SubTabs, MaterialsLayout, UI primitives/icons, global keyboard listener, editor core, WASM, selectedSpeechClip, imported-file state, SRT parser, caption insertion, and Undo.

Controlled: local speech/lyrics recognition promises, their progress messages and abort signals. No actual models, inference, paid services, native app windows, or real user projects are used. Synthetic video/audio metadata populates the real editor. Font requests are served from the repository's public bundled fonts.

The CSS follows application order: globals.css, skin.css, themes.css, then themeCss(DEFAULT_STATE). The default minimal theme uses its system font family; 125% and 150% scenarios set root font sizes to 20px and 24px. These are UI font-size tests, not browser zoom tests.

The after run has 12 cases: two exact narrow regressions, eight Captions/lyrics size and font combinations including OS/app reduced motion, one real speech-selection/cancellation/completion/Undo flow, and one two-file SRT import/selected-file placement/Undo flow. Pointer and keyboard cancellation are exercised. Imported files enter through the actual file input change handler using browser File/DataTransfer objects; the OS file picker is not opened.

Each run uses a temporary browser profile and writes JSON plus selected PNG screenshots. This is component integration evidence; it does not measure native decoding, model output quality, or playback performance.
