import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "bun:test";

// JSX wiring contracts that need a browser DOM for an interaction test. These guards deliberately stay small: the
// behavioral suites cover the stores and controllers; here we protect the two props/state transitions that connect them.
const sourceMonitor = readFileSync(fileURLToPath(new URL("../panels/assets/source/source-monitor.tsx", import.meta.url)), "utf8");
const editorPage = readFileSync(fileURLToPath(new URL("../../../app/editor/[project_id]/page.tsx", import.meta.url)), "utf8");

test("Source reverse keeps Program Play/Pause and skim state playing through the media pause event", () => {
	// Video and audio must use the same rule. runReverse pauses the HTML element and drives currentTime itself, so a
	// pause event means stopped only when no reverse frame loop is active.
	expect(sourceMonitor.match(/onPause=\{\(\) => setPlaying\(reverse\.current !== null\)\}/g)).toHaveLength(2);
	expect(sourceMonitor).toContain("reverse.current = state;\n\t\t\tsetPlaying(true);");
	expect(sourceMonitor).toContain("reverse.current = null;\n\t\t\t\t\tsetPlaying(false);");
});

test("double-click reset rebuilds the compact top panel group at its defaultSize", () => {
	// react-resizable-panels reads defaultSize on mount. Without revision in this key resetGroup only changed the store;
	// the already-mounted group kept the very split the double-click was meant to reset.
	expect(editorPage).toContain('key={`compact-top:${revision}:${folded ? "folded" : "open"}`}');
});
