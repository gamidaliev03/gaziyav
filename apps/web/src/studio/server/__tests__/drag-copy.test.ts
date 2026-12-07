// The copy dragged out of the app is the user's bytes as they are: the name must not say another format.
import { describe, expect, test } from "bun:test";
import { safeDragName } from "@/studio/server/drag-copy";

describe("the name of a dragged copy", () => {
	test("the extension the file really has is kept", () => {
		expect(safeDragName("voice.flac", "audio/flac")).toBe("voice.flac");
		expect(safeDragName("clip.mkv", "video/x-matroska")).toBe("clip.mkv");
		expect(safeDragName("photo.avif", "image/avif")).toBe("photo.avif");
		expect(safeDragName("take.opus", "audio/opus")).toBe("take.opus");
		expect(safeDragName("song.aac", "audio/aac")).toBe("song.aac");
	});

	test("no extension: the type says what it is", () => {
		expect(safeDragName("voice", "audio/flac")).toBe("voice.flac");
		expect(safeDragName("clip", "video/mp4")).toBe("clip.mp4");
		expect(safeDragName("photo", "image/png")).toBe("photo.png");
	});

	test("no type to go by: the name stays as it is (the bytes are not converted)", () => {
		expect(safeDragName("clip.bin", "application/octet-stream")).toBe("clip.bin");
	});

	test("the name is still a file name", () => {
		expect(safeDragName("a/b:c.flac", "audio/flac")).toBe("b c.flac");
	});
});
