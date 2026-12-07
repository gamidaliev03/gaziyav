import { afterEach, describe, expect, mock, test } from "bun:test";

mock.module("../exporter", () => ({ BuildFallback: class BuildFallback extends Error {} }));
const { FrameEncoder } = await import("../frame-encoder");

const originalVideoEncoder = globalThis.VideoEncoder;
const originalVideoFrame = globalThis.VideoFrame;

afterEach(() => {
	globalThis.VideoEncoder = originalVideoEncoder;
	globalThis.VideoFrame = originalVideoFrame;
});

describe("FrameEncoder cleanup", () => {
	test("describe closes the hardware encoder when its probe flush fails", async () => {
		let closes = 0;
		class Encoder {
			state = "configured";
			static async isConfigSupported() { return { supported: true }; }
			constructor(_: unknown) {}
			configure() {}
			encode() {}
			async flush() { throw new Error("synthetic encoder failure"); }
			close() { closes++; this.state = "closed"; }
		}
		class Frame {
			constructor(_: unknown, __: unknown) {}
			close() {}
		}
		globalThis.VideoEncoder = Encoder as unknown as typeof VideoEncoder;
		globalThis.VideoFrame = Frame as unknown as typeof VideoFrame;
		const encoder = new FrameEncoder({ config: { codec: "avc1.640028", width: 16, height: 16 }, fps: 30 });

		await expect(encoder.describe({} as HTMLCanvasElement)).rejects.toThrow("synthetic encoder failure");
		expect(closes).toBe(1);
	});
});
