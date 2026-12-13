import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { GET as getProven } from "@/app/api/export/proven/route";
import { POST as postVerify } from "@/app/api/export/verify/route";
import { lookAtWrittenExport } from "@/components/editor/export/check-written";
import { buildDeliveryExpectation } from "@/components/editor/export/lifecycle";
import { exactRate, exportedFrameCount } from "@/export/frame-count";
import { expectedGifFrames, gifFps, normalizeTarget, planGifExport, transcodeArgs } from "@/export/target";
import { isProven, invalidateProven } from "@/export/server/proven";
import { verifyExport } from "@/export/server/verify";
import { findTool } from "@/studio/server/tools";

const ffmpeg = (() => {
	try {
		return findTool("ffmpeg");
	} catch {
		return null;
	}
})();

let workDir = "";

function runFfmpeg(args: string[]): void {
	const r = spawnSync(ffmpeg!, ["-hide_banner", "-loglevel", "error", "-y", ...args], { encoding: "utf8" });
	if (r.status !== 0) {
		throw new Error(`ffmpeg failed (${r.status}): ${r.stderr}`);
	}
}

function verifyReq(file: string, expectSpec: Record<string, unknown>) {
	return postVerify(
		new Request("http://localhost/api/export/verify", {
			method: "POST",
			headers: { host: "localhost", "content-type": "application/json", "x-studio": "1" },
			body: JSON.stringify({ file, expect: expectSpec }),
		}),
	);
}

function provenReq(file: string, headers: Record<string, string> = {}, signal?: AbortSignal) {
	return getProven(
		new Request(`http://localhost/api/export/proven?file=${encodeURIComponent(file)}`, {
			method: "GET",
			headers: { host: "localhost", ...headers },
			signal,
		}),
	);
}

beforeAll(() => {
	workDir = fs.mkdtempSync(path.join(tmpdir(), "gaziyav-fx17-20-"));
});

afterAll(() => {
	if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
});

describe("FX-17: verify animated GIF contents and genuine stills", () => {
	test.skipIf(!ffmpeg)("rejects 1-byte fake GIF and HTML error page named .gif, never entering proven set", async () => {
		const oneByte = path.join(workDir, "one-byte.gif");
		fs.writeFileSync(oneByte, new Uint8Array([0x78]));
		const r1 = await (await verifyReq(oneByte, { kind: "gif", animated: true, seconds: 12, video: true })).json();
		expect(r1.ok).toBe(false);
		expect(r1.status).toBe("invalid");
		expect(isProven(oneByte)).toBe(false);

		const htmlGif = path.join(workDir, "error-page.gif");
		fs.writeFileSync(htmlGif, "<!doctype html><html><body>502 Bad Gateway</body></html>");
		const r2 = await (await verifyReq(htmlGif, { kind: "gif", animated: true, seconds: 12, video: true })).json();
		expect(r2.ok).toBe(false);
		expect(r2.status).toBe("invalid");
		expect(isProven(htmlGif)).toBe(false);
	});

	test.skipIf(!ffmpeg)("validates 120-frame 100ms-delay GIF (12.00s within 10ms tick), rejects truncated and single-frame animated GIFs", async () => {
		const validGif = path.join(workDir, "anim-12s.gif");
		// 12 seconds at 10 fps = 120 frames, each 100ms delay (10 centiseconds)
		runFfmpeg([
			"-f", "lavfi", "-i", "testsrc=size=32x24:rate=10:duration=12",
			"-loop", "0",
			validGif,
		]);

		const res = await (await verifyReq(validGif, {
			kind: "gif",
			format: "gif",
			animated: true,
			width: 32,
			height: 24,
			fps: 10,
			seconds: 12,
			video: true,
			audio: false,
		})).json();
		expect(res.ok).toBe(true);
		expect(res.status).toBe("verified");
		expect(res.actual.frames).toBe(120);
		expect(Math.abs(res.seconds - 12)).toBeLessThanOrEqual(0.01);
		expect(isProven(validGif)).toBe(true);

		// Truncate valid GIF after its first complete frame (keep first ~30% of bytes, stripping trailer)
		const fullBytes = fs.readFileSync(validGif);
		const truncatedGif = path.join(workDir, "truncated.gif");
		fs.writeFileSync(truncatedGif, fullBytes.subarray(0, Math.min(fullBytes.length - 10, Math.max(200, Math.floor(fullBytes.length / 4)))));
		const truncRes = await (await verifyReq(truncatedGif, { kind: "gif", animated: true, seconds: 12, video: true })).json();
		expect(truncRes.ok).toBe(false);
		expect(truncRes.status).toBe("invalid");
		expect(isProven(truncatedGif)).toBe(false);

		// Single-frame GIF: rejected for animated 12s expectation, valid for explicit 1-frame or still request
		const singleGif = path.join(workDir, "single.gif");
		runFfmpeg(["-f", "lavfi", "-i", "color=red:size=32x24:rate=10:duration=0.1", "-frames:v", "1", singleGif]);
		const animReject = await (await verifyReq(singleGif, { kind: "gif", animated: true, seconds: 12, video: true })).json();
		expect(animReject.ok).toBe(false);
		expect(animReject.status).toBe("invalid");

		const oneFrameOk = await (await verifyReq(singleGif, { kind: "gif", animated: true, expectedFrames: 1, width: 32, height: 24, video: true })).json();
		expect(oneFrameOk.ok).toBe(true);
		expect(oneFrameOk.status).toBe("verified");
	});

	test.skipIf(!ffmpeg)("rejects invalid bytes disguised with a still image extension (.png)", async () => {
		const fakePng = path.join(workDir, "fake.png");
		fs.writeFileSync(fakePng, "not a png at all");
		const res = await verifyExport(fakePng, { kind: "still", width: 32, height: 24 });
		expect(res.ok).toBe(false);
		expect(res.status).toBe("invalid");
	});

	test.skipIf(!ffmpeg)("FX-SVC-R02: rejects 119/120 and 121/120 GIFs, cumulative delay drift >10ms, and zero-delay frames; accepts 120/120, rational-rate, and explicit 1-frame GIFs", async () => {
		const patchGifDelays = (src: string, dst: string, mapDelay: (index: number, delayCs: number) => number) => {
			const buf = Buffer.from(fs.readFileSync(src));
			let pos = 13;
			const packed = buf[10];
			if (packed & 0x80) pos += 3 * (1 << ((packed & 0x07) + 1));
			const skipSubBlocks = () => {
				while (pos < buf.length) {
					const size = buf[pos++];
					if (size === 0) return;
					pos += size;
				}
			};
			let frameIndex = 0;
			while (pos < buf.length) {
				const intro = buf[pos++];
				if (intro === 0x3b) break;
				if (intro === 0x21) {
					const label = buf[pos++];
					if (label === 0xf9) {
						const blockSize = buf[pos++];
						const cur = buf.readUInt16LE(pos + 1);
						buf.writeUInt16LE(mapDelay(frameIndex, cur), pos + 1);
						pos += blockSize + 1;
					} else {
						skipSubBlocks();
					}
				} else if (intro === 0x2c) {
					const imgPacked = buf[pos + 8];
					pos += 9;
					if (imgPacked & 0x80) pos += 3 * (1 << ((imgPacked & 0x07) + 1));
					pos++; // lzw min code size
					skipSubBlocks();
					frameIndex++;
				}
			}
			fs.writeFileSync(dst, buf);
		};

		// 1. 119 / 120 / 121 frames at 10 fps against 12.00 s contract (with and without explicit expectedFrames)
		const gif119 = path.join(workDir, "r02-119.gif");
		const gif120 = path.join(workDir, "r02-120.gif");
		const gif121 = path.join(workDir, "r02-121.gif");
		runFfmpeg(["-f", "lavfi", "-i", "testsrc=size=32x24:rate=10:duration=11.9", "-loop", "0", gif119]);
		runFfmpeg(["-f", "lavfi", "-i", "testsrc=size=32x24:rate=10:duration=12", "-loop", "0", gif120]);
		runFfmpeg(["-f", "lavfi", "-i", "testsrc=size=32x24:rate=10:duration=12.1", "-loop", "0", gif121]);

		const uiPlanExpect = buildDeliveryExpectation({
			target: normalizeTarget({ container: "gif", codec: "h264", width: 32, height: 24, fps: 10, bitrate: 1_000_000, color: "sdr", bitDepth: 8, hardware: false }),
			seconds: 12,
			expectedFrames: expectedGifFrames({ durationTicks: 12 * 1000, ticksPerSecond: 1000, fps: 10 }),
			optionsFps: { numerator: 10, denominator: 1 },
			includeAudio: false,
		});
		expect(uiPlanExpect.expectedFrames).toBe(120);
		expect(uiPlanExpect.fps).toBe(10);

		const r120 = await verifyExport(gif120, uiPlanExpect);
		expect(r120.ok).toBe(true);
		expect(r120.status).toBe("verified");
		expect(r120.actual?.frames).toBe(120);
		expect(r120.seconds).toBe(12);

		// Missing final frame (119/120): rejected BOTH with expectedFrames and without expectedFrames
		const r119WithPlan = await verifyExport(gif119, uiPlanExpect);
		expect(r119WithPlan.ok).toBe(false);
		expect(r119WithPlan.status).toBe("invalid");
		expect(r119WithPlan.discrepancies?.some((d) => d.field === "frames")).toBe(true);
		expect(r119WithPlan.discrepancies?.some((d) => d.field === "duration")).toBe(true);

		const r119WithoutFrames = await verifyExport(gif119, {
			kind: "gif", format: "gif", codec: "gif", width: 32, height: 24, fps: 10, seconds: 12, video: true, audio: false, animated: true,
		});
		expect(r119WithoutFrames.ok).toBe(false);
		expect(r119WithoutFrames.status).toBe("invalid");
		expect(r119WithoutFrames.discrepancies?.some((d) => d.field === "duration")).toBe(true);

		// Extra frame (121/120): rejected BOTH with expectedFrames and without expectedFrames
		const r121WithPlan = await verifyExport(gif121, uiPlanExpect);
		expect(r121WithPlan.ok).toBe(false);
		expect(r121WithPlan.status).toBe("invalid");
		expect(r121WithPlan.discrepancies?.some((d) => d.field === "frames")).toBe(true);
		expect(r121WithPlan.discrepancies?.some((d) => d.field === "duration")).toBe(true);

		const r121WithoutFrames = await verifyExport(gif121, {
			kind: "gif", format: "gif", codec: "gif", width: 32, height: 24, fps: 10, seconds: 12, video: true, audio: false, animated: true,
		});
		expect(r121WithoutFrames.ok).toBe(false);
		expect(r121WithoutFrames.status).toBe("invalid");
		expect(r121WithoutFrames.discrepancies?.some((d) => d.field === "duration")).toBe(true);

		// 2. Cumulative delay boundary: +10 ms (1 centisecond tick) passes; ±20 ms fails
		const gifPlus10ms = path.join(workDir, "r02-120-plus10ms.gif");
		const gifMinus20ms = path.join(workDir, "r02-120-minus20ms.gif");
		const gifPlus20ms = path.join(workDir, "r02-120-plus20ms.gif");
		patchGifDelays(gif120, gifPlus10ms, (i, d) => (i === 0 ? d + 1 : d));
		patchGifDelays(gif120, gifMinus20ms, (i, d) => (i < 2 ? d - 1 : d));
		patchGifDelays(gif120, gifPlus20ms, (i, d) => (i < 2 ? d + 1 : d));

		expect((await verifyExport(gifPlus10ms, uiPlanExpect)).ok).toBe(true);
		const rMinus20 = await verifyExport(gifMinus20ms, uiPlanExpect);
		expect(rMinus20.ok).toBe(false);
		expect(rMinus20.discrepancies?.some((d) => d.field === "duration")).toBe(true);
		const rPlus20 = await verifyExport(gifPlus20ms, uiPlanExpect);
		expect(rPlus20.ok).toBe(false);
		expect(rPlus20.discrepancies?.some((d) => d.field === "duration")).toBe(true);

		// 3. Zero-delay frames: all-zero-delay and compensated partial-zero-delay multi-frame GIFs fail;
		//    explicit 1-frame static GIF with zero delay remains valid when no timed duration is requested.
		const gifAllZero = path.join(workDir, "r02-all-zero.gif");
		const gifOneZeroCompensated = path.join(workDir, "r02-one-zero-comp.gif");
		patchGifDelays(gif120, gifAllZero, () => 0);
		patchGifDelays(gif120, gifOneZeroCompensated, (i, d) => (i === 0 ? 0 : i === 1 ? d * 2 : d));

		const rAllZero = await verifyExport(gifAllZero, uiPlanExpect);
		expect(rAllZero.ok).toBe(false);
		expect(rAllZero.status).toBe("invalid");
		expect(rAllZero.seconds).toBe(0);
		expect(rAllZero.discrepancies?.some((d) => d.field === "delay")).toBe(true);
		expect(rAllZero.discrepancies?.some((d) => d.field === "duration")).toBe(true);

		const rOneZero = await verifyExport(gifOneZeroCompensated, uiPlanExpect);
		expect(rOneZero.ok).toBe(false);
		expect(rOneZero.status).toBe("invalid");
		expect(rOneZero.discrepancies?.some((d) => d.field === "delay")).toBe(true);

		const singleZero = path.join(workDir, "r02-single-zero.gif");
		const singleSrc = path.join(workDir, "r02-single-src.gif");
		runFfmpeg(["-f", "lavfi", "-i", "color=red:size=32x24:rate=10:duration=0.1", "-frames:v", "1", singleSrc]);
		patchGifDelays(singleSrc, singleZero, () => 0);
		const rSingleZero = await verifyExport(singleZero, { kind: "gif", animated: true, expectedFrames: 1, width: 32, height: 24, video: true, audio: false });
		expect(rSingleZero.ok).toBe(true);
		expect(rSingleZero.status).toBe("verified");

		// 4. Rational-rate GIF (12000/1001 fps over 10s = 120 frames, 10.01s exact): 120 passes, 119 & 121 fail
		const gifRat120 = path.join(workDir, "r02-rat-120.gif");
		const gifRat119 = path.join(workDir, "r02-rat-119.gif");
		const gifRat121 = path.join(workDir, "r02-rat-121.gif");
		runFfmpeg(["-f", "lavfi", "-i", "testsrc=size=32x24:rate=12000/1001", "-frames:v", "120", "-loop", "0", gifRat120]);
		runFfmpeg(["-f", "lavfi", "-i", "testsrc=size=32x24:rate=12000/1001", "-frames:v", "119", "-loop", "0", gifRat119]);
		runFfmpeg(["-f", "lavfi", "-i", "testsrc=size=32x24:rate=12000/1001", "-frames:v", "121", "-loop", "0", gifRat121]);

		const ratExpect = {
			kind: "gif" as const,
			format: "gif",
			codec: "gif",
			width: 32,
			height: 24,
			fpsNum: 12000,
			fpsDen: 1001,
			seconds: 10,
			expectedFrames: 120,
			video: true,
			audio: false,
			animated: true,
		};
		expect((await verifyExport(gifRat120, ratExpect)).ok).toBe(true);
		expect((await verifyExport(gifRat119, ratExpect)).ok).toBe(false);
		expect((await verifyExport(gifRat121, ratExpect)).ok).toBe(false);

		// 5. Real export-plan end-to-end GIF transcode (30 fps master -> 15 fps GIF via transcodeArgs + buildDeliveryExpectation)
		for (const [label, dur] of [["whole-2s", 2.0], ["fractional-1.1s", 1.1], ["one-frame-0.05s", 0.05]] as const) {
			const master = path.join(workDir, `r02-master-${label}.mp4`);
			const gifOut = path.join(workDir, `r02-out-${label}.gif`);
			runFfmpeg(["-f", "lavfi", "-i", `testsrc=size=32x24:rate=30:duration=${dur}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", master]);
			const target = normalizeTarget({ container: "gif", codec: "h264", width: 32, height: 24, fps: gifFps(30), bitrate: 1_000_000, color: "sdr", bitDepth: 8, hardware: false });
			const args = transcodeArgs(target, master, gifOut);
			const tr = spawnSync(ffmpeg!, args, { encoding: "utf8" });
			expect(tr.status).toBe(0);
			const exp = buildDeliveryExpectation({
				target,
				seconds: dur,
				expectedFrames: expectedGifFrames({ seconds: dur, fps: target.fps }),
				optionsFps: { numerator: 30, denominator: 1 },
				includeAudio: false,
			});
			const res = await verifyExport(gifOut, exp);
			expect(res.ok).toBe(true);
			expect(res.status).toBe("verified");
			expect(res.actual?.frames).toBe(exp.expectedFrames ?? undefined);
		}
	});

	test.skipIf(!ffmpeg)("FX-SVC-R02 master-plan alignment: non-frame-aligned durations, NTSC rates, and 1-frame 50/59.94/60fps masters transcode & verify cleanly while 1-frame truncation still fails", async () => {
		const TPS = 120_000;
		const cases: Array<{ label: string; projFps: number; seconds: number }> = [
			{ label: "30fps-0.75s", projFps: 30, seconds: 0.75 },
			{ label: "30fps-5.75s", projFps: 30, seconds: 5.75 },
			{ label: "29.97fps-5.75s", projFps: 29.97, seconds: 5.75 },
			{ label: "29.97fps-10.0s", projFps: 29.97, seconds: 10.0 },
			{ label: "23.976fps-5.0s", projFps: 23.976, seconds: 5.0 },
			{ label: "24fps-1.01s", projFps: 24, seconds: 1.01 },
			{ label: "25fps-1.01s", projFps: 25, seconds: 1.01 },
			{ label: "29.97fps-1.01s", projFps: 29.97, seconds: 1.01 },
			{ label: "30fps-1.01s", projFps: 30, seconds: 1.01 },
			{ label: "10fps-1.01s", projFps: 10, seconds: 1.01 },
			{ label: "12fps-1.01s", projFps: 12, seconds: 1.01 },
			{ label: "30fps-0.067s", projFps: 30, seconds: 0.067 },
			{ label: "50fps-1frame", projFps: 50, seconds: 1 / 50 },
			{ label: "59.94fps-1frame", projFps: 59.94, seconds: 1001 / 60000 },
			{ label: "60fps-1frame", projFps: 60, seconds: 1 / 60 },
		];

		for (const c of cases) {
			const rate = exactRate(c.projFps);
			const fpsFloat = rate.numerator / rate.denominator;
			const ticksPerFrame = Math.max(1, Math.round(TPS / fpsFloat));
			const durationTicks = Math.round(c.seconds * TPS);
			const masterFrames = exportedFrameCount({ durationTicks, ticksPerFrame });
			const master = path.join(workDir, `r02-align-m-${c.label}.mp4`);
			const gifOut = path.join(workDir, `r02-align-o-${c.label}.gif`);

			runFfmpeg([
				"-f", "lavfi", "-i", `testsrc=size=32x24:rate=${rate.numerator}/${rate.denominator}`,
				"-frames:v", String(masterFrames),
				"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
				master,
			]);

			const target = normalizeTarget({
				container: "gif", codec: "h264", width: 32, height: 24,
				fps: gifFps(c.projFps), bitrate: 1_000_000, color: "sdr", bitDepth: 8, hardware: false,
			});
			const tr = spawnSync(ffmpeg!, transcodeArgs(target, master, gifOut), { encoding: "utf8" });
			expect(tr.status).toBe(0);

			// Production path: planGifExport(durationTicks, masterFps) -> buildDeliveryExpectation
			const plan = planGifExport({ durationTicks, ticksPerSecond: TPS, fps: target.fps, masterFps: rate });
			const prodExpect = buildDeliveryExpectation({
				target,
				seconds: plan.seconds,
				expectedFrames: plan.expectedFrames,
				optionsFps: rate,
				includeAudio: false,
			});
			const prodRes = await verifyExport(gifOut, prodExpect);
			expect(prodRes.ok).toBe(true);
			expect(prodRes.status).toBe("verified");
			expect(prodRes.actual?.frames).toBe(plan.expectedFrames);

			// Counterexample on 5.75s @ 30fps (87 frames): dropping 1 frame (86) or adding 1 frame (88) MUST still fail
			if (c.label === "30fps-5.75s") {
				expect(plan.expectedFrames).toBe(87);
				const shortGif = path.join(workDir, "r02-align-short-86.gif");
				const longGif = path.join(workDir, "r02-align-long-88.gif");
				runFfmpeg(["-f", "lavfi", "-i", "testsrc=size=32x24:rate=15", "-frames:v", "86", "-loop", "0", shortGif]);
				runFfmpeg(["-f", "lavfi", "-i", "testsrc=size=32x24:rate=15", "-frames:v", "88", "-loop", "0", longGif]);
				const rShort = await verifyExport(shortGif, prodExpect);
				expect(rShort.ok).toBe(false);
				expect(rShort.status).toBe("invalid");
				expect(rShort.discrepancies?.some((d) => d.field === "frames")).toBe(true);
				expect(rShort.discrepancies?.some((d) => d.field === "duration")).toBe(true);
				const rLong = await verifyExport(longGif, prodExpect);
				expect(rLong.ok).toBe(false);
				expect(rLong.status).toBe("invalid");
				expect(rLong.discrepancies?.some((d) => d.field === "frames")).toBe(true);
			}
		}
	});
});

describe("FX-18: compare delivered stream properties with output contract", () => {
	test.skipIf(!ffmpeg)("rejects 160x90 24fps substitution against 1920x1080 60fps contract with structured discrepancies", async () => {
		const sub = path.join(workDir, "sub-160x90-24fps.mp4");
		runFfmpeg([
			"-f", "lavfi", "-i", "color=blue:size=160x90:rate=24:duration=1",
			"-c:v", "libx264", "-pix_fmt", "yuv420p",
			sub,
		]);
		const res = await verifyExport(sub, {
			format: "mp4",
			codec: "h264",
			width: 1920,
			height: 1080,
			fps: 60,
			seconds: 1,
			video: true,
			audio: false,
		});
		expect(res.ok).toBe(false);
		expect(res.status).toBe("invalid");
		const fields = (res.discrepancies ?? []).map((d) => d.field);
		expect(fields).toContain("dimensions");
		expect(fields).toContain("fps");
	});

	test.skipIf(!ffmpeg)("accepts exact rational 30000/1001 fps and rejects one-frame truncation and missing audio", async () => {
		const ntsc = path.join(workDir, "ntsc-2997.mp4");
		const ntscDuration = (60 * 1001) / 30000;
		runFfmpeg([
			"-f", "lavfi", "-i", "color=green:size=160x90:rate=30000/1001",
			"-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${ntscDuration.toFixed(6)}`,
			"-frames:v", "60",
			"-c:v", "libx264", "-pix_fmt", "yuv420p",
			"-c:a", "aac", "-ar", "48000", "-ac", "2",
			ntsc,
		]);
		const okRes = await verifyExport(ntsc, {
			format: "mp4",
			codec: "h264",
			width: 160,
			height: 90,
			fpsNum: 30000,
			fpsDen: 1001,
			seconds: ntscDuration,
			video: true,
			audio: true,
			sampleRate: 48000,
			channels: 2,
		});
		expect(okRes.ok).toBe(true);
		expect(okRes.status).toBe("verified");

		// Missing audio stream when audio is expected
		const silent = path.join(workDir, "no-audio.mp4");
		runFfmpeg([
			"-f", "lavfi", "-i", "color=green:size=160x90:rate=30:duration=1",
			"-c:v", "libx264", "-pix_fmt", "yuv420p",
			silent,
		]);
		const missingAudio = await verifyExport(silent, { seconds: 1, fps: 30, video: true, audio: true });
		expect(missingAudio.ok).toBe(false);
		expect(missingAudio.discrepancies?.some((d) => d.field === "audio")).toBe(true);

		// One-frame truncation: 29 frames at 30fps (0.9667s) vs expected 1.000s
		const truncated = path.join(workDir, "one-frame-short.mp4");
		runFfmpeg([
			"-f", "lavfi", "-i", "color=green:size=160x90:rate=30",
			"-frames:v", "29",
			"-c:v", "libx264", "-pix_fmt", "yuv420p",
			truncated,
		]);
		const shortRes = await verifyExport(truncated, { seconds: 1, fps: 30, video: true, audio: false });
		expect(shortRes.ok).toBe(false);
		expect(shortRes.discrepancies?.some((d) => d.field === "duration")).toBe(true);
	});

	test.skipIf(!ffmpeg)("does not mistake an attached cover image in an audio file for timed video", async () => {
		const coverPng = path.join(workDir, "cover.png");
		const audioWithCover = path.join(workDir, "song-with-cover.mp3");
		runFfmpeg(["-f", "lavfi", "-i", "color=yellow:size=64x64:duration=0.1", "-frames:v", "1", coverPng]);
		runFfmpeg([
			"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1",
			"-i", coverPng,
			"-map", "0:a", "-map", "1:v",
			"-c:a", "libmp3lame", "-c:v", "png",
			"-disposition:v:0", "attached_pic",
			audioWithCover,
		]);
		const res = await verifyExport(audioWithCover, { seconds: 1, video: true, audio: true });
		expect(res.ok).toBe(false);
		expect(res.streams.video).toBe(false);
		expect(res.streams.audio).toBe(true);
	});

	test.skipIf(!ffmpeg)("catches corrupt middle video packets even when first and last seconds decode", async () => {
		const healthy = path.join(workDir, "mid-healthy.mp4");
		runFfmpeg([
			"-f", "lavfi", "-i", "testsrc2=size=160x90:rate=30:duration=4",
			"-g", "30", "-keyint_min", "30",
			"-c:v", "libx264", "-pix_fmt", "yuv420p",
			"-movflags", "+faststart",
			healthy,
		]);
		const bytes = Buffer.from(fs.readFileSync(healthy));
		// Corrupt a chunk squarely in the middle of the mdat payload while leaving moov & first/last GOP intact
		const mdatIdx = bytes.indexOf(Buffer.from("mdat"));
		expect(mdatIdx).toBeGreaterThan(0);
		const payloadStart = mdatIdx + 4;
		const midOffset = payloadStart + Math.floor((bytes.length - payloadStart) * 0.5);
		for (let i = 0; i < 512 && midOffset + i < bytes.length; i++) {
			bytes[midOffset + i] ^= 0xff;
		}
		const corruptMid = path.join(workDir, "mid-corrupt.mp4");
		fs.writeFileSync(corruptMid, bytes);

		const res = await verifyExport(corruptMid, { seconds: 4, fps: 30, video: true, audio: false });
		expect(res.ok).toBe(false);
		expect(res.status).toBe("invalid");
		expect(res.discrepancies?.some((d) => d.field === "integrity")).toBe(true);
	});

	test.skipIf(!ffmpeg)("FX-SVC-R03: distinguishes 30/1 vs 30000/1001, 24/1 vs 24000/1001, 60/1 vs 60000/1001, accepts container rounding, and catches VFR PTS", async () => {
		// 1. Exact rational NTSC vs integer substitutions
		const pairs: Array<{ name: string; num: number; den: number; intFps: number; decimal: number; frames: number }> = [
			{ name: "ntsc30", num: 30000, den: 1001, intFps: 30, decimal: 29.97, frames: 30 },
			{ name: "ntsc24", num: 24000, den: 1001, intFps: 24, decimal: 23.976, frames: 24 },
			{ name: "ntsc60", num: 60000, den: 1001, intFps: 60, decimal: 59.94, frames: 60 },
		];
		for (const p of pairs) {
			const exactFile = path.join(workDir, `r03-${p.name}-exact.mp4`);
			const intFile = path.join(workDir, `r03-${p.name}-int.mp4`);
			const exactSec = (p.frames * p.den) / p.num;
			runFfmpeg(["-f", "lavfi", "-i", `color=blue:size=32x24:rate=${p.num}/${p.den}`, "-frames:v", String(p.frames), "-c:v", "libx264", "-pix_fmt", "yuv420p", exactFile]);
			runFfmpeg(["-f", "lavfi", "-i", `color=blue:size=32x24:rate=${p.intFps}`, "-frames:v", String(p.frames), "-c:v", "libx264", "-pix_fmt", "yuv420p", intFile]);

			// Exact rational passes exact rational, equivalent unreduced fraction, and NTSC decimal shorthand
			expect((await verifyExport(exactFile, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fpsNum: p.num, fpsDen: p.den, seconds: exactSec, video: true, audio: false })).ok).toBe(true);
			expect((await verifyExport(exactFile, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fpsNum: p.num * 2, fpsDen: p.den * 2, seconds: exactSec, video: true, audio: false })).ok).toBe(true);
			expect((await verifyExport(exactFile, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fps: p.decimal, seconds: exactSec, video: true, audio: false })).ok).toBe(true);

			// Integer rate substituted for rational NTSC MUST FAIL
			const subRes = await verifyExport(intFile, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fpsNum: p.num, fpsDen: p.den, seconds: 1, video: true, audio: false });
			expect(subRes.ok).toBe(false);
			expect(subRes.status).toBe("invalid");
			expect(subRes.discrepancies?.some((d) => d.field === "fps")).toBe(true);

			// Rational NTSC substituted for integer rate MUST FAIL
			const revRes = await verifyExport(exactFile, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fpsNum: p.intFps, fpsDen: 1, seconds: exactSec, video: true, audio: false });
			expect(revRes.ok).toBe(false);
			expect(revRes.status).toBe("invalid");
			expect(revRes.discrepancies?.some((d) => d.field === "fps")).toBe(true);
		}

		// 2. Documented container timescale rounding (MP4 90000Hz, MP4 1000Hz, WebM 1000Hz) passes for true CFR 30000/1001
		const dur2s = (60 * 1001) / 30000;
		const tb90k = path.join(workDir, "r03-tb90k.mp4");
		const tb1000 = path.join(workDir, "r03-tb1000.mp4");
		const webm1000 = path.join(workDir, "r03-tb1000.webm");
		runFfmpeg(["-f", "lavfi", "-i", "color=blue:size=32x24:rate=30000/1001", "-frames:v", "60", "-video_track_timescale", "90000", "-c:v", "libx264", "-pix_fmt", "yuv420p", tb90k]);
		runFfmpeg(["-f", "lavfi", "-i", "color=blue:size=32x24:rate=30000/1001", "-frames:v", "60", "-video_track_timescale", "1000", "-c:v", "libx264", "-pix_fmt", "yuv420p", tb1000]);
		runFfmpeg(["-f", "lavfi", "-i", "color=blue:size=32x24:rate=30000/1001", "-frames:v", "60", "-c:v", "libvpx-vp9", "-b:v", "100k", webm1000]);

		expect((await verifyExport(tb90k, { kind: "video", format: "mp4", codec: "h264", fpsNum: 30000, fpsDen: 1001, seconds: dur2s, video: true, audio: false })).ok).toBe(true);
		expect((await verifyExport(tb1000, { kind: "video", format: "mp4", codec: "h264", fpsNum: 30000, fpsDen: 1001, seconds: dur2s, video: true, audio: false })).ok).toBe(true);
		expect((await verifyExport(webm1000, { kind: "video", format: "webm", codec: "vp9", fpsNum: 30000, fpsDen: 1001, seconds: dur2s, video: true, audio: false })).ok).toBe(true);

		// 3. VFR PTS check catches variable-frame-rate video even when average frame rate is ~30 fps
		const vfrFile = path.join(workDir, "r03-vfr-avg30.mp4");
		// 60 frames alternating 2000 ticks (22.22 ms) and 4000 ticks (44.44 ms) at 90kHz timebase (~30 fps average, non-CFR)
		runFfmpeg([
			"-f", "lavfi", "-i", "testsrc=size=32x24:rate=30",
			"-frames:v", "60",
			"-vf", "settb=1/90000,setpts='floor(N/2)*6000+mod(N,2)*2000'",
			"-fps_mode", "vfr", "-enc_time_base", "1/90000", "-video_track_timescale", "90000",
			"-c:v", "libx264", "-bf", "0", "-pix_fmt", "yuv420p",
			vfrFile,
		]);
		const vfrRes = await verifyExport(vfrFile, { kind: "video", format: "mp4", codec: "h264", fps: 30, seconds: 2, video: true, audio: false });
		expect(vfrRes.ok).toBe(false);
		expect(vfrRes.status).toBe("invalid");
		expect(vfrRes.discrepancies?.some((d) => d.field === "fps_cfr")).toBe(true);

		// Also construct a VFR file whose avg_frame_rate is 30/1 exact (60 frames in 2.000s: 29×2000 + 29×4000 + last=3000?
		// Better: 60 frames alternating 1500/4500 ticks ending at 177000 + last 3000 -> verify fps_cfr catches it even when avg rate passes!)
		const vfrExactAvg = path.join(workDir, "r03-vfr-exact-avg30.mp4");
		runFfmpeg([
			"-f", "lavfi", "-i", "testsrc=size=32x24:rate=30",
			"-frames:v", "60",
			"-vf", "settb=1/90000,setpts='if(eq(N,59),177000,floor(N/2)*6000+mod(N,2)*1500)'",
			"-fps_mode", "vfr", "-enc_time_base", "1/90000", "-video_track_timescale", "90000",
			"-c:v", "libx264", "-bf", "0", "-pix_fmt", "yuv420p",
			vfrExactAvg,
		]);
		const vfrExactRes = await verifyExport(vfrExactAvg, { kind: "video", format: "mp4", codec: "h264", fps: 30, seconds: 2, video: true, audio: false });
		expect(vfrExactRes.ok).toBe(false);
		expect(vfrExactRes.status).toBe("invalid");
		expect(vfrExactRes.discrepancies?.some((d) => d.field === "fps_cfr")).toBe(true);

		// 4. UI buildDeliveryExpectation does not conflate project 30/1 with target 29.97
		const uiNtsc = buildDeliveryExpectation({
			target: normalizeTarget({ container: "mp4", codec: "h264", width: 32, height: 24, fps: 29.97, bitrate: 1_000_000, color: "sdr", bitDepth: 8, hardware: false }),
			seconds: 1,
			optionsFps: { numerator: 30, denominator: 1 },
			includeAudio: false,
		});
		expect(uiNtsc.fpsNum).toBe(30000);
		expect(uiNtsc.fpsDen).toBe(1001);
		expect(uiNtsc.audio).toBe(false);
	});

	test.skipIf(!ffmpeg)("FX-SVC-R03: enforces explicit audio/video stream contracts (require / forbid / unspecified) across verifyExport and /api/export/verify", async () => {
		const videoWithAudio = path.join(workDir, "r03-with-aac.mp4");
		const videoSilent = path.join(workDir, "r03-silent.mp4");
		runFfmpeg([
			"-f", "lavfi", "-i", "color=blue:size=32x24:rate=30:duration=1",
			"-f", "lavfi", "-i", "sine=frequency=660:sample_rate=48000:duration=1",
			"-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
			videoWithAudio,
		]);
		runFfmpeg([
			"-f", "lavfi", "-i", "color=blue:size=32x24:rate=30:duration=1",
			"-c:v", "libx264", "-pix_fmt", "yuv420p",
			videoSilent,
		]);

		// Explicit audio:false and audio:"forbid" MUST reject unexpected AAC audio
		for (const audioContract of [false, "forbid"] as const) {
			const res = await verifyExport(videoWithAudio, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fps: 30, seconds: 1, video: true, audio: audioContract });
			expect(res.ok).toBe(false);
			expect(res.status).toBe("invalid");
			expect(res.streams.audio).toBe(true);
			expect(res.discrepancies?.some((d) => d.field === "audio")).toBe(true);
		}
		// HTTP API route also enforces audio:false / audio:"forbid"
		const apiForbid = await (await verifyReq(videoWithAudio, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fps: 30, seconds: 1, video: true, audio: false })).json();
		expect(apiForbid.ok).toBe(false);
		expect(apiForbid.discrepancies?.some((d: { field: string }) => d.field === "audio")).toBe(true);

		// Omitted audio or audio:"unspecified" preserves API compatibility for both audio-bearing and silent videos
		const apiUnspecifiedWithAudio = await (await verifyReq(videoWithAudio, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fps: 30, seconds: 1, video: true })).json();
		expect(apiUnspecifiedWithAudio.ok).toBe(true);
		expect(apiUnspecifiedWithAudio.status).toBe("verified");

		const apiExplicitUnspecified = await (await verifyReq(videoWithAudio, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fps: 30, seconds: 1, video: true, audio: "unspecified" })).json();
		expect(apiExplicitUnspecified.ok).toBe(true);

		const apiUnspecifiedSilent = await (await verifyReq(videoSilent, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fps: 30, seconds: 1, video: true })).json();
		expect(apiUnspecifiedSilent.ok).toBe(true);

		// Requested silent output passes when file is actually silent; audio:true/"require" requires audio
		expect((await verifyExport(videoSilent, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fps: 30, seconds: 1, video: true, audio: false })).ok).toBe(true);
		expect((await verifyExport(videoWithAudio, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fps: 30, seconds: 1, video: true, audio: "require" })).ok).toBe(true);
		expect((await verifyExport(videoSilent, { kind: "video", format: "mp4", codec: "h264", width: 32, height: 24, fps: 30, seconds: 1, video: true, audio: "require" })).ok).toBe(false);

		// Audio-only contract (video:false / kind:"audio") rejects unexpected timed video stream,
		// while still accepting an MP3 with attached_pic cover art
		const unexpectedVideo = await verifyExport(videoWithAudio, { kind: "audio", video: false, audio: true, seconds: 1 });
		expect(unexpectedVideo.ok).toBe(false);
		expect(unexpectedVideo.discrepancies?.some((d) => d.field === "video")).toBe(true);

		const coverPng = path.join(workDir, "r03-cover.png");
		const mp3WithCover = path.join(workDir, "r03-cover.mp3");
		runFfmpeg(["-f", "lavfi", "-i", "color=yellow:size=32x32:duration=0.1", "-frames:v", "1", coverPng]);
		runFfmpeg([
			"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1",
			"-i", coverPng,
			"-map", "0:a", "-map", "1:v",
			"-c:a", "libmp3lame", "-c:v", "png",
			"-disposition:v:0", "attached_pic",
			mp3WithCover,
		]);
		const mp3Ok = await verifyExport(mp3WithCover, { kind: "audio", format: "mp3", codec: "mp3", video: false, audio: true, seconds: 1 });
		expect(mp3Ok.ok).toBe(true);
		expect(mp3Ok.streams.video).toBe(false);
		expect(mp3Ok.streams.audio).toBe(true);
	});
});

describe("FX-19: distinguish saved, verified, invalid, and inconclusive deliveries", () => {
	test("lookAtWrittenExport distinguishes 503, invalid JSON, timeout, invalid decode, and verified", async () => {
		const r503 = await lookAtWrittenExport("/tmp/a.mp4", { seconds: 2, fps: 30 }, {
			fetchImpl: (async () => new Response("unavailable", { status: 503 })) as unknown as typeof fetch,
		});
		expect(r503.status).toBe("inconclusive");
		expect(r503.verified).toBe(false);
		expect(r503.problem).toBeNull();

		// Alpha export surfaces unavailable verification problem
		const r503Alpha = await lookAtWrittenExport("/tmp/a.mov", { seconds: 2, fps: 30, alpha: true }, {
			fetchImpl: (async () => new Response("unavailable", { status: 503 })) as unknown as typeof fetch,
		});
		expect(r503Alpha.status).toBe("inconclusive");
		expect(r503Alpha.verified).toBe(false);
		expect(r503Alpha.problem).toBeTruthy();

		const rBadJson = await lookAtWrittenExport("/tmp/a.mp4", { seconds: 2 }, {
			fetchImpl: (async () => new Response("not-json", { status: 200 })) as unknown as typeof fetch,
		});
		expect(rBadJson.status).toBe("inconclusive");
		expect(rBadJson.verified).toBe(false);

		const rTimeout = await lookAtWrittenExport("/tmp/a.mp4", { seconds: 2 }, {
			fetchImpl: (async () => {
				throw new DOMException("timed out", "TimeoutError");
			}) as unknown as typeof fetch,
		});
		expect(rTimeout.status).toBe("inconclusive");
		expect(rTimeout.verified).toBe(false);

		const rInvalid = await lookAtWrittenExport("/tmp/a.mp4", { seconds: 2 }, {
			fetchImpl: (async () => Response.json({ ok: false, status: "invalid", problems: [{ text: "it has no picture" }] })) as unknown as typeof fetch,
		});
		expect(rInvalid.status).toBe("invalid");
		expect(rInvalid.verified).toBe(false);
		expect(rInvalid.problem).toContain("no picture");

		const rVerified = await lookAtWrittenExport("/tmp/a.mp4", { seconds: 2 }, {
			fetchImpl: (async () => Response.json({ ok: true, status: "verified", proofId: "proof-123" })) as unknown as typeof fetch,
		});
		expect(rVerified.status).toBe("verified");
		expect(rVerified.verified).toBe(true);
		expect(rVerified.problem).toBeNull();
		expect(rVerified.proofId).toBe("proof-123");
	});

	test("unavailable ffprobe returns inconclusive rather than invalid", async () => {
		const dummy = path.join(workDir, "tool-missing.mp4");
		fs.writeFileSync(dummy, new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]));
		const emptyBinDir = path.join(workDir, "empty-bin");
		fs.mkdirSync(emptyBinDir, { recursive: true });
		const prev = process.env.STUDIO_BIN_DIR;
		process.env.STUDIO_BIN_DIR = emptyBinDir;
		try {
			const res = await verifyExport(dummy, { seconds: 1, fps: 30 });
			expect(res.ok).toBe(false);
			expect(res.status).toBe("inconclusive");
		} finally {
			if (prev === undefined) delete process.env.STUDIO_BIN_DIR;
			else process.env.STUDIO_BIN_DIR = prev;
		}
	});
});

describe("FX-20: invalidate proof when verified file is replaced or symlinked", () => {
	test.skipIf(!ffmpeg)("serves 206 for unchanged A, denies atomic replacement B and symlink swap, returns 416 for invalid range, closes fd on abort", async () => {
		const fileA = path.join(workDir, "video-a.mp4");
		const fileB = path.join(workDir, "video-b.mp4");
		const target = path.join(workDir, "delivered.mp4");
		runFfmpeg(["-f", "lavfi", "-i", "color=red:size=64x64:rate=30:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", fileA]);
		runFfmpeg(["-f", "lavfi", "-i", "color=blue:size=64x64:rate=30:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", fileB]);
		fs.copyFileSync(fileA, target);

		// Verify A
		const v1 = await (await verifyReq(target, { seconds: 1, fps: 30, video: true, audio: false })).json();
		expect(v1.ok).toBe(true);
		expect(v1.proofId).toBeTruthy();

		// Unchanged A returns 206 with exact bytes
		const bytesA = fs.readFileSync(target);
		const r206 = await provenReq(target, { range: "bytes=0-31" });
		expect(r206.status).toBe(206);
		const slice = new Uint8Array(await r206.arrayBuffer());
		expect(slice).toEqual(new Uint8Array(bytesA.subarray(0, 32)));

		// Invalid range returns 416 with content-range
		const r416 = await provenReq(target, { range: `bytes=${bytesA.length + 10}-${bytesA.length + 20}` });
		expect(r416.status).toBe(416);
		expect(r416.headers.get("content-range")).toBe(`bytes */${bytesA.length}`);

		// Aborted/cancelled stream closes cleanly
		const abort = new AbortController();
		const rStream = await provenReq(target, { range: `bytes=0-${bytesA.length - 1}` }, abort.signal);
		expect(rStream.status).toBe(206);
		const reader = rStream.body!.getReader();
		const firstChunk = await reader.read();
		expect(firstChunk.done).toBe(false);
		abort.abort();
		await reader.cancel();

		// Atomically replace target with B at the same path
		const tempB = path.join(workDir, "delivered.tmp.mp4");
		fs.copyFileSync(fileB, tempB);
		fs.renameSync(tempB, target);

		// Replacement is immediately denied until verified again
		const rReplaced = await provenReq(target, { range: "bytes=0-15" });
		expect(rReplaced.status).toBe(404);
		const bodyText = await rReplaced.text();
		expect(bodyText).not.toContain(workDir);
		expect(isProven(target)).toBe(false);

		// Symlink substitution test
		const linkPath = path.join(workDir, "symlink-delivered.mp4");
		fs.symlinkSync(fileA, linkPath);
		const vLink = await (await verifyReq(linkPath, { seconds: 1, fps: 30, video: true, audio: false })).json();
		expect(vLink.ok).toBe(true);
		const rLinkOk = await provenReq(linkPath, { range: "bytes=0-15" });
		expect(rLinkOk.status).toBe(206);
		await rLinkOk.arrayBuffer();

		// Atomically swap symlink target from A to B
		const nextLink = path.join(workDir, "symlink-next.mp4");
		fs.symlinkSync(fileB, nextLink);
		fs.renameSync(nextLink, linkPath);

		const rLinkSwapped = await provenReq(linkPath, { range: "bytes=0-15" });
		expect(rLinkSwapped.status).toBe(404);
		expect(isProven(linkPath)).toBe(false);
		invalidateProven(linkPath);
	});
});
