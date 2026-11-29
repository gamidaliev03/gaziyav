import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

let pickRelinkByTimecode: typeof import("@/relink/offline").pickRelinkByTimecode;
beforeAll(async () => {
	await installOpenCutWasm();
	({ pickRelinkByTimecode } = await import("@/relink/offline"));
});

const f = (name: string) => ({ name, size: 1, type: "" }) as unknown as File;
const c = (name: string, timecodeStart: string | null, duration: number) => ({ file: f(name), probe: { timecodeStart, duration } });

// Engine plan E6: a camera file renamed after the import is found by its start timecode and its length.
test("one file with the same timecode and length (within a frame) is it", () => {
	const files = [c("A001.mov", "01:00:00:00", 10), c("renamed.mov", "10:12:03:07", 20.02), c("other.mov", "10:12:03:07", 31)];
	expect(pickRelinkByTimecode(files, { timecodeStart: "10:12:03:07", duration: 20, frameRate: 25 })?.name).toBe("renamed.mov");
	expect(pickRelinkByTimecode(files, { timecodeStart: "10:12:03:07", duration: 20.2, frameRate: 25 })).toBeNull();
});

test("two matches (a restarted timecode), no timecode or no probe: none — never a wrong clip", () => {
	const files = [c("a.mov", "01:00:00:00", 10), c("b.mov", "01:00:00:00", 10), { file: f("c.mov"), probe: null }];
	expect(pickRelinkByTimecode(files, { timecodeStart: "01:00:00:00", duration: 10, frameRate: 25 })).toBeNull();
	expect(pickRelinkByTimecode(files, { timecodeStart: null, duration: 10 })).toBeNull();
	expect(pickRelinkByTimecode([c("a.mov", null, 10)], { timecodeStart: "01:00:00:00", duration: 10 })).toBeNull();
});
