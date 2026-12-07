// The test harness's setup, run before every test file (apps/web/bunfig.toml). The editor keeps a few globals that
// belong to a live window: the solo scope (sound/solo.ts — every editor opens one, core/index.ts) is the one that
// changes a result. A test file that opens an editor leaves it set for the whole process, so a later file's mix silences
// the editor's timeline instead of the timeline under test — the same check then passes or fails depending on the order
// the files run in. The scope belongs to a live editor, not to the mix: it is cleared before every file. Nothing here
// weakens a check — it only puts every file in the same starting state.
import { setSoloScope } from "@/sound/solo";

setSoloScope(null);
