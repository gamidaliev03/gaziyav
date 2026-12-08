import { expect, test } from "bun:test";
import { type Source, sourceKey } from "../components/source-pick";

test("references to different pieces of the same Media file upload separately", () => {
	const asset: Source = { from: "media", id: "clip" };
	const first: Source = { ...asset, trim: { from: 1.001, length: 5 } };
	const next: Source = { ...asset, trim: { from: 1.006, length: 5 } };
	const longer: Source = { ...first, trim: { from: 1.001, length: 5.001 } };
	const keys = [asset, first, next, longer].map(sourceKey);
	expect(new Set(keys).size).toBe(4);
	expect(sourceKey({ ...first })).toBe(keys[1]);
});

test("the same timeline piece is reused across handover and explicit selection", () => {
	const trim = { from: 1.001, length: 5 };
	const row: Source = { from: "clip", elementId: "element", mediaId: "clip", name: "clip.mp4", type: "video", trim };
	const handed: Source = { from: "media", id: "clip", trim };
	expect(sourceKey(row)).toBe(sourceKey(handed));
	expect(sourceKey({ ...row, trim: { ...trim, from: 1.004 } })).not.toBe(sourceKey(row));
});
