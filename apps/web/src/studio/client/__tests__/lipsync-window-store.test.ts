import { describe, expect, test } from "bun:test";
import { draftKey, placeOf, useStudioStore } from "../studio-store";

// The Lipsync window's remembered choices (WISHES 94): «Where the result goes» with «Only Media», «More settings» closed by
// default and remembered, the voice picked for words kept beside a recording.
describe("lipsync window store", () => {
	test("«Only Media» is a place: picked, it is the clip's and the next clip's", () => {
		const s = useStudioStore.getState();
		const a = draftKey("p1", "e1");
		s.patch(a, { place: "media" });
		expect(placeOf(useStudioStore.getState().draft(a), true)).toBe("media");
		expect(useStudioStore.getState().lastPlace).toBe("media");
		// a new clip of any project starts with the last pick
		expect(placeOf(useStudioStore.getState().draft(draftKey("p2", "e9")), false)).toBe("media");
	});
	test("without a pick: the magnet decides (insert on, in place off)", () => {
		useStudioStore.setState({ lastPlace: undefined });
		const d = useStudioStore.getState().draft(draftKey("p3", "e1"));
		expect(placeOf(d, true)).toBe("insert");
		expect(placeOf(d, false)).toBe("replace");
		expect(placeOf({ ...d, replaceClip: false }, false)).toBe("above");
	});
	test("«More settings» is closed by default and remembered", () => {
		expect(useStudioStore.getState().lipMore).toBe(false);
		useStudioStore.getState().setLipMore(true);
		expect(useStudioStore.getState().lipMore).toBe(true);
		// kept across launches: the persisted part names it (the store's own source)
		const src = require("node:fs").readFileSync(require("node:path").join(import.meta.dir, "../studio-store.ts"), "utf8") as string;
		expect(/partialize: \(s\) => \(\{[^}]*lipMore: s\.lipMore/.test(src)).toBe(true);
		useStudioStore.getState().setLipMore(false);
	});
	test("the voice for words is kept in the draft, not carried to another clip", () => {
		const s = useStudioStore.getState();
		const a = draftKey("p4", "e1");
		s.patch(a, { voice: "timeline", wordsVoice: "mm:Calm_Woman" });
		expect(useStudioStore.getState().draft(a).wordsVoice).toBe("mm:Calm_Woman");
		expect(useStudioStore.getState().draft(draftKey("p4", "e2")).wordsVoice).toBeUndefined();
	});
	test("kie.ai's dead Lite/Basic choices are no longer carried", () => {
		const s = useStudioStore.getState();
		s.patch(draftKey("p5", "e1"), { model: "veed/lipsync-v2", captions: false });
		const next = useStudioStore.getState().draft(draftKey("p5", "e2"));
		expect(next.model).toBe("veed/lipsync-v2");
		expect(next.captions).toBe(false);
		expect("kieMode" in next).toBe(false);
	});
});
