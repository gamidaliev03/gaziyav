import { describe, expect, test } from "bun:test";
import { splitKnownFiles } from "../known-files";

const file = (name: string, bytes: BlobPart, lastModified = 1) => new File([bytes], name, { lastModified });
const asset = (id: string, name: string, bytes: BlobPart, ephemeral?: boolean) => ({ id, name, file: file(id, bytes), ephemeral });

describe("media: a file that is already in Media", () => {
	test("reuses the existing asset after the stored copy is renamed and its date changes", async () => {
		const picked = file("clip.mp4", "video", 2000);
		const newFile = file("photo.png", "image");
		const { fresh, known } = await splitKnownFiles({
			files: [picked, newFile],
			assets: [asset("a1", "clip.mp4", "video")],
		});
		expect(fresh).toEqual([newFile]);
		expect(known).toEqual([{ file: picked, assetId: "a1" }]);
	});

	test("compares contents when metadata is identical, including with two existing candidates", async () => {
		const picked = file("clip.mp4", "clip 2");
		const { fresh, known } = await splitKnownFiles({
			files: [picked],
			assets: [asset("a1", "clip.mp4", "clip 1"), asset("a2", "clip.mp4", "clip 2")],
		});
		expect(fresh).toEqual([]);
		expect(known).toEqual([{ file: picked, assetId: "a2" }]);
	});

	test("keeps two same-name, same-size, same-date files but skips a byte-identical duplicate", async () => {
		const clipA = file("clip.mp4", "clip 1");
		const clipB = file("clip.mp4", "clip 2");
		const { fresh, known } = await splitKnownFiles({
			files: [clipA, clipB, file("clip.mp4", "clip 1")],
			assets: [],
		});
		expect(known).toEqual([]);
		expect(fresh).toEqual([clipA, clipB]);
	});

	test("detects a difference past the first block", async () => {
		const a = new Uint8Array(2 * 1024 * 1024);
		const b = a.slice();
		b[1536 * 1024] = 1;
		const picked = file("clip.mp4", b);
		const { fresh, known } = await splitKnownFiles({
			files: [picked],
			assets: [asset("a1", "clip.mp4", a)],
		});
		expect(known).toEqual([]);
		expect(fresh).toEqual([picked]);
	});

	test("uses the original's bytes to find a clip with an editing copy", async () => {
		const picked = file("drone.mp4", "big original");
		const { fresh, known } = await splitKnownFiles({
			files: [picked],
			assets: [asset("a1", "drone.mp4", "small")],
			originalOf: () => file("original.mp4", "big original"),
		});
		expect(fresh).toEqual([]);
		expect(known).toEqual([{ file: picked, assetId: "a1" }]);
	});

	test("reuses a converted camera file by its original name without merging different footage", async () => {
		const picked = file("take.mkv", "real");
		const other = file("take.mkv", "diff");
		const { fresh, known } = await splitKnownFiles({
			files: [picked, other],
			assets: [asset("v1", "take.mp4", "proxy-bytes")],
			originalOf: () => file("take.mkv", "real"),
		});
		expect(known).toEqual([{ file: picked, assetId: "v1" }]);
		expect(fresh).toEqual([other]);
	});

	test("ignores hidden working copies", async () => {
		const picked = file("clip.mp4", "clip");
		const { fresh, known } = await splitKnownFiles({
			files: [picked],
			assets: [asset("a1", "clip.mp4", "clip", true)],
		});
		expect(known).toEqual([]);
		expect(fresh).toEqual([picked]);
	});
});
