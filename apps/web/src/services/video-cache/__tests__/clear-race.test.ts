// The decoder of a file that is gone must not come back: the proxy swap and the removal of a media close the
// decoder while it is opening, and the old file's demuxer stayed open (and drew the old frames).
import { describe, expect, mock, test } from "bun:test";

let open: (() => void) | null = null;
const disposed: string[] = [];
mock.module("@/services/video-cache/decoder-config", () => ({
	openVideoForDecoding: async () => {
		await new Promise<void>((r) => {
			open = r;
		});
		return {
			input: { dispose: () => disposed.push("input") },
			track: { displayWidth: 100, displayHeight: 100, rotation: 0 },
			alpha: false,
		};
	},
	reportDecodeFailure: () => {},
}));

const { VideoCache } = await import("@/services/video-cache/service");

describe("a decoder closed while it opens", () => {
	test("it does not come back: the old file's demuxer goes with it", async () => {
		const cache = new VideoCache();
		const file = new File(["a"], "old.mp4", { type: "video/mp4" });
		const pending = cache.getFrameAt({ mediaId: "m", file, time: 1 });
		await new Promise((r) => setTimeout(r, 20));
		expect(open).not.toBeNull();
		cache.clearVideo({ mediaId: "m" });
		open?.();
		await pending.catch(() => null);
		const sinks = (cache as unknown as { sinks: Map<string, unknown> }).sinks;
		expect(sinks.has("m")).toBe(false);
		expect(disposed.length).toBeGreaterThan(0);
	});
});
