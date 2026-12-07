import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "bun:test";

// JSX wiring contract that needs a browser DOM for a real interaction test: the Program monitor's Play/Pause shows
// Pause while a J / L shuttle steps the playhead in reverse (or fast), because that playback runs the player paused —
// `playback.getIsPlaying()` is false then. The state lives in actions/shuttle.ts and reaches the button through
// useSyncExternalStore.
const toolbar = readFileSync(fileURLToPath(new URL("../components/toolbar.tsx", import.meta.url)), "utf8");
const shuttle = readFileSync(fileURLToPath(new URL("../../actions/shuttle.ts", import.meta.url)), "utf8");

test("the shuttle publishes a running state for the program monitor", () => {
	expect(shuttle).toContain("export const shuttlePlayback");
	expect(shuttle).toContain("publishShuttleRunning(true)");
	expect(shuttle).toContain("publishShuttleRunning(false)");
	// a ×1 forward is the normal player: the shuttle loop must not claim it
	expect(shuttle).toMatch(/if \(rate === 1\) \{[\s\S]*?publishShuttleRunning\(false\);/);
});

test("the program Play/Pause reads the shuttle, not only playback.getIsPlaying()", () => {
	expect(toolbar).toContain('import { shuttlePlayback } from "@/actions/shuttle"');
	expect(toolbar).toContain("useSyncExternalStore(shuttlePlayback.subscribe, shuttlePlayback.isRunning");
	expect(toolbar).toContain("timelinePlaying || shuttling");
});
