import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { POST as audioPost } from "@/app/api/audio/[...path]/route";
import { PUT as exportCachePut } from "@/app/api/export/cache/route";
import { POST as exportManifestPost } from "@/app/api/export/manifest/route";
import { POST as exportTranscodePost } from "@/app/api/export/transcode/route";
import { GET as linkPreviewGet, POST as linkPreviewPost } from "@/app/api/link-preview/route";
import { GET as modalGet, POST as modalPost } from "@/app/api/modal/[...path]/route";
import { POST as montagePost } from "@/app/api/montage/[...path]/route";
import { POST as studioPost } from "@/app/api/studio/[...path]/route";
import { GET as voiceSampleGet } from "@/app/api/voice-sample/[id]/route";
import { compactEncodeArgs, isValidCompactRate, rateNumber } from "@/export/compact";
import { safeName, saveToFolder, validateTranscodeJob } from "@/export/server/files";
import { isRenderedFile } from "@/export/server/rendered-file";
import { transcodeArgs } from "@/export/target";
import { loadComponent } from "@/montage/remotion/custom";
import { findForbiddenSandboxPattern, guardLoops } from "@/montage/remotion/sandbox";
import { storeRef, ImageFinds } from "@/montage/server/assets";
import { compileComponent } from "@/montage/server/plan";
import { envIsOurs } from "@/ondevice/server";
import { originalFor } from "@/production/server/originals";
import { sourceSlot } from "@/production/server/store";
import { getDiskCopyHealth, readDiskCopy, resetDiskCopiesForTests, writeDiskCopyNow } from "@/services/storage/disk-copies";
import { VOICE_FILTERS } from "@/studio/server/audio-ai";
import { safeDragName, writeDragCopy } from "@/studio/server/drag-copy";
import { newFile, removeFile } from "@/studio/server/files";
import { hearMap } from "@/studio/server/hear";
import { preflight } from "@/studio/server/pipeline";
import {
	assertPublicHttps,
	fetchPublicWithRedirects,
	isBlockedIp,
	isPublicHttps,
	readResponseBytesLimited,
	ResponseTooLargeError,
	UnsafeUrlError,
} from "@/studio/server/safe-fetch";
import { ytdlpBinary } from "@/studio/server/ytdlp-update";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "audit-111-sec-"));
const prevEnv = {
	STUDIO_DATA_DIR: process.env.STUDIO_DATA_DIR,
	STUDIO_SUPPORT_DIR: process.env.STUDIO_SUPPORT_DIR,
	STUDIO_BIN_DIR: process.env.STUDIO_BIN_DIR,
	LIPSYNC_HOME: process.env.LIPSYNC_HOME,
	MODAL_TEST_URL: process.env.MODAL_TEST_URL,
	MODAL_TEST_KEY: process.env.MODAL_TEST_KEY,
	STUDIO_TEST: process.env.STUDIO_TEST,
};

afterEach(() => {
	resetDiskCopiesForTests();
});

afterAll(() => {
	for (const [k, v] of Object.entries(prevEnv)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	fs.rmSync(scratch, { recursive: true, force: true });
});

describe("SEC-03: rendered-file.ts realpath + strict temp export containment", () => {
	test("accepts a real export file inside <tmpdir>/Gaziyav-export-<pid>-<rand> and rejects symlinks, nested dirs, and sibling dirs", () => {
		const validDir = fs.mkdtempSync(path.join(os.tmpdir(), `Gaziyav-export-${process.pid}-`));
		const badNameDir = fs.mkdtempSync(path.join(os.tmpdir(), "Gaziyav-export-work-"));
		const nestedDir = path.join(validDir, "sub");
		fs.mkdirSync(nestedDir);
		const outsideFile = path.join(scratch, "secret.mp4");
		fs.writeFileSync(outsideFile, "secret");
		const validFile = path.join(validDir, "export");
		fs.writeFileSync(validFile, "rendered-bytes");
		const nestedFile = path.join(nestedDir, "export");
		fs.writeFileSync(nestedFile, "nested");
		const symlinkFile = path.join(validDir, "link.mp4");
		fs.symlinkSync(outsideFile, symlinkFile);
		const symlinkInside = path.join(validDir, "self-link");
		fs.symlinkSync(validFile, symlinkInside);
		const badDirFile = path.join(badNameDir, "export");
		fs.writeFileSync(badDirFile, "wrong-dir");
		try {
			expect(isRenderedFile(validFile)).toBe(true);
			expect(isRenderedFile(symlinkFile)).toBe(false);
			expect(isRenderedFile(symlinkInside)).toBe(false);
			expect(isRenderedFile(nestedFile)).toBe(false);
			expect(isRenderedFile(badDirFile)).toBe(false);
			expect(isRenderedFile(outsideFile)).toBe(false);
			expect(isRenderedFile(validDir)).toBe(false);
			expect(isRenderedFile("")).toBe(false);
		} finally {
			fs.rmSync(validDir, { recursive: true, force: true });
			fs.rmSync(badNameDir, { recursive: true, force: true });
		}
	});
});

describe("SEC-04: SSRF protection, manual redirect validation, and strict media headers in link-preview", () => {
	test("blocks loopback, RFC1918, link-local, CGNAT, ULA, multicast, and IPv4-mapped IPv6 addresses", () => {
		const blocked = [
			"127.0.0.1",
			"127.255.255.254",
			"0.0.0.0",
			"10.0.0.1",
			"172.16.0.1",
			"172.31.255.254",
			"192.168.1.1",
			"169.254.169.254",
			"100.64.0.1",
			"100.127.255.254",
			"224.0.0.1",
			"240.0.0.1",
			"::1",
			"::",
			"fc00::1",
			"fd12:3456::1",
			"fe80::1",
			"fe80::1%en0",
			"ff02::1",
			"::ffff:127.0.0.1",
			"::ffff:169.254.169.254",
			"::ffff:10.0.0.5",
			"::ffff:7f00:1",
			"::ffff:a9fe:a9fe",
			"64:ff9b::127.0.0.1",
		];
		for (const ip of blocked) {
			expect(isBlockedIp(ip)).toBe(true);
		}
		// Public IPs remain allowed
		expect(isBlockedIp("93.184.216.34")).toBe(false);
		expect(isBlockedIp("1.1.1.1")).toBe(false);
		expect(isBlockedIp("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);
	});

	test("assertPublicHttps blocks private DNS resolution and fetchPublicWithRedirects validates every hop and enforces max 5 hops", async () => {
		expect(isPublicHttps("http://example.com/a.mp4")).toBe(false);
		expect(isPublicHttps("https://127.0.0.1/a.mp4")).toBe(false);
		expect(isPublicHttps("https://[::ffff:127.0.0.1]/a.mp4")).toBe(false);
		expect(isPublicHttps("https://localhost/a.mp4")).toBe(false);
		expect(isPublicHttps("https://example.com/a.mp4")).toBe(true);

		// DNS rebinding to link-local metadata IP blocked
		await expect(
			assertPublicHttps("https://rebind.example.com/video.mp4", async () => [{ address: "169.254.169.254", family: 4 }]),
		).rejects.toThrow(UnsafeUrlError);

		// Redirect from public HTTPS -> private IP blocked
		const fakeLookup = async (host: string) => {
			if (host === "public.example.com") return [{ address: "93.184.216.34", family: 4 }];
			if (host === "internal.example.com") return [{ address: "10.0.0.8", family: 4 }];
			return [{ address: "93.184.216.34", family: 4 }];
		};
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
			const u = String(input);
			if (u.startsWith("https://public.example.com/redirect-private")) {
				return new Response(null, { status: 302, headers: { location: "https://internal.example.com/secret" } });
			}
			if (u.startsWith("https://public.example.com/loop")) {
				const n = Number(new URL(u).searchParams.get("n") ?? "0");
				return new Response(null, { status: 302, headers: { location: `https://public.example.com/loop?n=${n + 1}` } });
			}
			return new Response("<html><script>alert(1)</script></html>", {
				status: 200,
				headers: { "content-type": "text/html; charset=utf-8" },
			});
		}) as unknown as typeof fetch);

		try {
			await expect(
				fetchPublicWithRedirects("https://public.example.com/redirect-private", {}, { lookup: fakeLookup }),
			).rejects.toThrow(UnsafeUrlError);

			await expect(
				fetchPublicWithRedirects("https://public.example.com/loop?n=0", {}, { lookup: fakeLookup, maxHops: 5 }),
			).rejects.toThrow(UnsafeUrlError);

			// Valid public fetch returns response
			const okRes = await fetchPublicWithRedirects("https://public.example.com/ok", {}, { lookup: fakeLookup });
			expect(okRes.status).toBe(200);
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("POST/GET /api/link-preview rejects non-HTTPS/private URLs and enforces strict media Content-Type + nosniff + sandbox CSP", async () => {
		const badReq = new Request("http://127.0.0.1:47831/api/link-preview", {
			method: "POST",
			headers: { host: "127.0.0.1:47831", origin: "http://127.0.0.1:47831", "x-studio": "1", "content-type": "application/json" },
			body: JSON.stringify({ urls: ["http://169.254.169.254/latest/meta-data/", "https://127.0.0.1/a.mp4"] }),
		});
		const badRes = await linkPreviewPost(badReq);
		expect(badRes.status).toBe(200);
		expect(await badRes.json()).toEqual({ ids: [null, null] });

		const htmlSpy = spyOn(globalThis, "fetch").mockImplementation((async () => {
			return new Response("<html><body>xss</body></html>", {
				status: 206,
				headers: {
					"content-type": "text/html; charset=utf-8",
					"content-range": "bytes 0-28/29",
					"content-length": "29",
				},
			});
		}) as unknown as typeof fetch);
		// Use a public IP literal so real DNS lookup is skipped and only IP validation runs
		try {
			const regReq = new Request("http://127.0.0.1:47831/api/link-preview", {
				method: "POST",
				headers: { host: "127.0.0.1:47831", origin: "http://127.0.0.1:47831", "x-studio": "1", "content-type": "application/json" },
				body: JSON.stringify({ urls: ["https://93.184.216.34/fake.mp4"] }),
			});
			const regRes = await linkPreviewPost(regReq);
			expect(regRes.status).toBe(200);
			const { ids } = (await regRes.json()) as { ids: Array<string | null> };
			expect(typeof ids[0]).toBe("string");

			const getReq = new Request(`http://127.0.0.1:47831/api/link-preview?id=${encodeURIComponent(ids[0]!)}`, {
				method: "GET",
				headers: { host: "127.0.0.1:47831", range: "bytes=0-28" },
			});
			const res = await linkPreviewGet(getReq);
			expect([200, 206]).toContain(res.status);
			// text/html MUST be downgraded to application/octet-stream with nosniff + sandbox CSP
			expect(res.headers.get("content-type")).toBe("application/octet-stream");
			expect(res.headers.get("x-content-type-options")).toBe("nosniff");
			expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
		} finally {
			htmlSpy.mockRestore();
		}
	});
});

describe("SEC-05: Strict ffmpeg argument / job numeric & rate validation", () => {
	test("rejects filter-graph injection strings and out-of-range values with HTTP 400 / RangeError", async () => {
		const injectionJob = {
			kind: "target",
			target: {
				codec: "h264",
				container: "mp4",
				width: "1920:flags=lanczos,movie=/etc/passwd",
				height: 1080,
				fps: 30,
				color: "sdr",
				bitDepth: 8,
				quality: "high",
				includeAudio: true,
			},
		};
		expect(() => validateTranscodeJob(injectionJob)).toThrow();

		const badCompactRate = {
			target: {
				codec: "h264",
				container: "mp4",
				width: 1280,
				height: 720,
				fps: 30,
				color: "sdr",
				bitDepth: 8,
				quality: "high",
				includeAudio: true,
			},
			compact: {
				codec: "h264",
				width: 1280,
				height: 720,
				rate: "30,movie=/etc/passwd",
				videoBps: 1_000_000,
				audioBps: 96_000,
				mono: false,
				audioMode: "aac",
				keyframes: [0],
				bytes: 1_000_000,
				seconds: 10,
				frames: 300,
			},
		};
		expect(() => validateTranscodeJob(badCompactRate)).toThrow();
		expect(isValidCompactRate("30/0")).toBe(false);
		expect(isValidCompactRate("30,scale=1:1")).toBe(false);
		expect(isValidCompactRate("30000/1001")).toBe(true);
		expect(isValidCompactRate("29.97")).toBe(true);
		expect(Number.isNaN(rateNumber("30/0"))).toBe(true);
		expect(() =>
			transcodeArgs(
				{
					codec: "h264",
					container: "mp4",
					width: Number("1920;evil"),
					height: 1080,
					fps: 30,
					bitrate: 8_000_000,
					color: "sdr",
					bitDepth: 8,
					hardware: false,
				},
				"/tmp/in.mp4",
				"/tmp/out.mp4",
			),
		).toThrow();
		expect(() =>
			compactEncodeArgs(
				{
					input: "/tmp/in.mp4",
					output: "/tmp/out.mp4",
					width: 1280,
					height: 720,
					rate: "30/0",
					videoBps: 1_000_000,
					cuts: [0],
					frames: 300,
					stats: "x265.log",
					audio: { bps: 96_000, channels: 2, profile: 4 },
					encoder: "x265",
				},
				1,
			),
		).toThrow();

		// HTTP route rejects malformed job with 400
		const req = new Request("http://127.0.0.1:47831/api/export/transcode?job=" + encodeURIComponent(JSON.stringify(injectionJob)), {
			method: "POST",
			headers: { host: "127.0.0.1:47831", origin: "http://127.0.0.1:47831", "x-studio": "1" },
			body: "abc",
		});
		const res = await exportTranscodePost(req);
		expect(res.status).toBe(400);
	});

	test("accepts valid target and compact jobs with rational rates", () => {
		const valid = validateTranscodeJob({
			target: {
				codec: "h264",
				container: "mp4",
				width: 1920,
				height: 1080,
				fps: 30,
				bitrate: 8_000_000,
				color: "sdr",
				bitDepth: 8,
				quality: "high",
				includeAudio: true,
			},
			compact: {
				bytes: 5_000_000,
				width: 1920,
				height: 1080,
				rate: "30000/1001",
				audio: true,
				frames: 360,
			},
		});
		expect("target" in valid && valid.compact?.rate).toBe("30000/1001");
	});
});

describe("SEC-06: Montage custom component sandbox hardening & whitespace-agnostic loop guards", () => {
	test("blocks prototype/constructor escapes, unicode escapes, window aliases, dangerous tags/events while allowing valid Remotion components", () => {
		const blockedPayloads = [
			`export default () => { const f = (() => {}).constructor("return process")(); return <div />; }`,
			`export default () => { const p = ({}).__proto__; return <div />; }`,
			`export default () => { const p = Object.prototype; return <div />; }`,
			`export default () => { const f = (()=>{})["constructor"]; return <div />; }`,
			`export default () => { const f = (()=>{})["\\u0063onstructor"]; return <div />; }`,
			`export default () => { const x = \\u{66}etch("https://evil.test"); return <div />; }`,
			`export default () => { const x = self.location; return <div />; }`,
			`export default () => { const x = top.alert; return <div />; }`,
			`export default () => { const x = parent.document; return <div />; }`,
			`export default () => { const x = frames[0]; return <div />; }`,
			`export default () => <div dangerouslySetInnerHTML={{ __html: "<img onerror=alert(1)>" }} />`,
			`export default () => <script>alert(1)</script>`,
			`export default () => <iframe src="https://evil.test" />`,
			`export default () => <svg><foreignObject><div /></foreignObject></svg>`,
			`export default () => <div onClick={() => alert(1)} />`,
		];
		for (const code of blockedPayloads) {
			expect(findForbiddenSandboxPattern(code, "tsx")).not.toBeNull();
			const res = compileComponent(code);
			expect("error" in res).toBe(true);
		}

		// Compiled JS checks also block React.createElement("script"), { onClick: fn }, and non-prologue defineProperty
		expect(findForbiddenSandboxPattern(`React.createElement("script", null, "alert(1)")`, "js")).not.toBeNull();
		expect(findForbiddenSandboxPattern(`React.createElement("div", { onClick: () => 1 })`, "js")).not.toBeNull();
		expect(findForbiddenSandboxPattern(`Object.defineProperty(exports, "__esModule", {value:true}); Object.defineProperty(Object.prototype, "x", {value:1});`, "js")).not.toBeNull();
		expect(loadComponent(`exports.default = () => React.createElement("iframe", { src: "x" });`, "BadIframe")).toBeNull();
		expect(loadComponent(`exports.default = () => (function(){}).constructor("return 1")();`, "BadCtor")).toBeNull();

		// Whitespace-agnostic guardLoops catches for(;;), while(1), do{...}while(1) cleanly as valid JS
		const guarded = guardLoops(`let i = 0; for(;;){i++} while(1){i++} do{i++}while(1);`);
		expect(guarded).toContain("__loopGuard();");
		expect((guarded.match(/__loopGuard\(\);/g) ?? []).length).toBe(3);
		// Must parse as valid JavaScript (do { ... } while(1); must not be corrupted)
		expect(() => new Function("__loopGuard", guarded)).not.toThrow();
		// Idempotent on second call
		expect(guardLoops(guarded)).toBe(guarded);

		// Legitimate Remotion component using CSS `top: 0` compiles and loads cleanly!
		const goodTsx = `
			import React from "react";
			import { useCurrentFrame } from "remotion";
			export default function Card({ title }: { title: string }) {
				const f = useCurrentFrame();
				return <div style={{ position: "absolute", top: 0, left: 10, opacity: f > 0 ? 1 : 0.5 }}>{title}</div>;
			}
		`;
		const compiled = compileComponent(goodTsx);
		expect("js" in compiled).toBe(true);
		if ("js" in compiled) {
			expect(findForbiddenSandboxPattern(compiled.js, "js")).toBeNull();
			const Comp = loadComponent(compiled.js, "Card");
			expect(typeof Comp).toBe("function");
		}
	});
});

describe("SEC-07: Path traversal ('.'/'..') and /.vol/ symlink bypass prevention", () => {
	test("rejects '.' and '..' across export/studio/production/drag-copy filename sanitizers", async () => {
		const prev = process.env.STUDIO_DATA_DIR;
		const prevLipsync = process.env.LIPSYNC_HOME;
		process.env.STUDIO_DATA_DIR = path.join(scratch, "sec07-data");
		process.env.LIPSYNC_HOME = path.join(scratch, "sec07-lipsync");
		try {
			for (const bad of [".", "..", "...", "../evil", "a/b", ""]) {
				expect(safeName(bad)).not.toBe(".");
				expect(safeName(bad)).not.toBe("..");
				expect(/^\.+$/.test(safeName(bad))).toBe(false);

				const drag = safeDragName(bad, "video/mp4");
				expect(drag).not.toBe(".");
				expect(drag).not.toBe("..");
				expect(drag.includes("/")).toBe(false);
			}

			const nf = newFile("..");
			try {
				expect(path.basename(nf.path)).not.toBe("..");
				expect(path.basename(nf.path)).not.toBe(".");
			} finally {
				removeFile(nf.id);
			}

			const slot = sourceSlot("abcdef0123456789", "..");
			expect(path.basename(slot)).not.toBe("..");
			expect(slot.startsWith(path.resolve(process.env.STUDIO_DATA_DIR) + path.sep)).toBe(true);

			const dc = await writeDragCopy({
				key: "item-1",
				body: new Response(new Uint8Array([1, 2, 3])).body,
				name: "..",
				size: 3,
				mime: "video/mp4",
			});
			expect(path.basename(dc.path)).not.toBe("..");
			expect(dc.path.startsWith(path.resolve(process.env.LIPSYNC_HOME, "ai-results", "drag") + path.sep)).toBe(true);
		} finally {
			if (prev === undefined) delete process.env.STUDIO_DATA_DIR;
			else process.env.STUDIO_DATA_DIR = prev;
			if (prevLipsync === undefined) delete process.env.LIPSYNC_HOME;
			else process.env.LIPSYNC_HOME = prevLipsync;
		}
	});

	test("production/originals.ts rejects invalid /.vol/ paths, symlinks to non-media, and files inside Gaziyav data dirs", () => {
		const dataDir = path.join(scratch, "sec07-orig-data");
		const userDir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-111-user-media-"));
		fs.mkdirSync(dataDir, { recursive: true });
		const prev = process.env.STUDIO_DATA_DIR;
		process.env.STUDIO_DATA_DIR = dataDir;
		try {
			const secret = path.join(userDir, "secret.txt");
			fs.writeFileSync(secret, "top-secret");
			const symlinkToSecret = path.join(userDir, "fake.mp4");
			fs.symlinkSync(secret, symlinkToSecret);
			const insideData = path.join(dataDir, "internal.mp4");
			fs.writeFileSync(insideData, "internal");
			const realMedia = path.join(userDir, "real.mp4");
			fs.writeFileSync(realMedia, "real-video");
			const stReal = fs.statSync(realMedia);
			const stSym = fs.statSync(symlinkToSecret);
			const stInside = fs.statSync(insideData);

			expect(originalFor({ path: "/.vol/1/2/../etc/passwd", size: 10, lastModified: Date.now() })).toBeNull();
			expect(originalFor({ path: "/.vol/abc/def", size: 10, lastModified: Date.now() })).toBeNull();
			expect(originalFor({ path: symlinkToSecret, size: stSym.size, lastModified: Math.floor(stSym.mtimeMs) })).toBeNull();
			expect(originalFor({ path: insideData, size: stInside.size, lastModified: Math.floor(stInside.mtimeMs) })).toBeNull();
			expect(originalFor({ path: path.join(os.homedir(), ".ssh", "id_rsa"), size: 10, lastModified: Date.now() })).toBeNull();
			expect(originalFor({ path: realMedia, size: stReal.size, lastModified: Math.floor(stReal.mtimeMs) })).toBe(realMedia);
		} finally {
			if (prev === undefined) delete process.env.STUDIO_DATA_DIR;
			else process.env.STUDIO_DATA_DIR = prev;
			fs.rmSync(userDir, { recursive: true, force: true });
		}
	});
});

describe("SEC-08: Origin guards, X-Forwarded spoofing rejection, and Object.hasOwn guards", () => {
	test("POST /api/export/manifest enforces rejectForeign (requires loopback Host, matching Origin, and X-Studio: 1)", async () => {
		const noStudio = new Request("http://127.0.0.1:47831/api/export/manifest", {
			method: "POST",
			headers: { host: "127.0.0.1:47831", origin: "http://127.0.0.1:47831", "content-type": "application/json" },
			body: JSON.stringify({ id: "x" }),
		});
		expect((await exportManifestPost(noStudio)).status).toBe(403);

		const foreignOrigin = new Request("http://127.0.0.1:47831/api/export/manifest", {
			method: "POST",
			headers: { host: "127.0.0.1:47831", origin: "https://evil.example.com", "x-studio": "1", "content-type": "application/json" },
			body: JSON.stringify({ id: "x" }),
		});
		expect((await exportManifestPost(foreignOrigin)).status).toBe(403);

		const badHost = new Request("http://evil.com/api/export/manifest", {
			method: "POST",
			headers: { host: "evil.com", origin: "http://evil.com", "x-studio": "1", "content-type": "application/json" },
			body: JSON.stringify({ id: "x" }),
		});
		expect((await exportManifestPost(badHost)).status).toBe(403);
	});

	test("/api/modal ignores spoofed X-Forwarded-Host / X-Forwarded-Proto headers", async () => {
		const spoofed = new Request("http://127.0.0.1:47831/api/modal/status", {
			method: "GET",
			headers: {
				host: "127.0.0.1:47831",
				origin: "https://evil.example.com",
				"x-forwarded-host": "evil.example.com",
				"x-forwarded-proto": "https",
			},
		});
		const res = await modalGet(spoofed, { params: Promise.resolve({ path: ["status"] }) });
		expect(res.status).toBe(403);
	});

	test("VOICE_FILTERS / FLICKER_FRAMES / voice-sample reject prototype property names", async () => {
		expect(Object.hasOwn(VOICE_FILTERS, "toString")).toBe(false);
		const audioAiSrc = fs.readFileSync(path.join(import.meta.dir, "..", "..", "studio", "server", "audio-ai.ts"), "utf8");
		expect(audioAiSrc).toContain("Object.hasOwn(VOICE_FILTERS");
		const videoAiSrc = fs.readFileSync(path.join(import.meta.dir, "..", "..", "studio", "server", "video-ai.ts"), "utf8");
		expect(videoAiSrc).toContain("Object.hasOwn(FLICKER_FRAMES");

		const req = new Request("http://127.0.0.1:47831/api/voice-sample/toString", {
			headers: { host: "127.0.0.1:47831" },
		});
		const res = await voiceSampleGet(req, { params: Promise.resolve({ id: "toString" }) });
		expect(res.status).toBe(404);

		const badUriReq = new Request("http://127.0.0.1:47831/api/voice-sample/%E0%A4%A", {
			headers: { host: "127.0.0.1:47831" },
		});
		const badUriRes = await voiceSampleGet(badUriReq, { params: Promise.resolve({ id: "%E0%A4%A" }) });
		expect(badUriRes.status).toBe(400);
	});
});

describe("SEC-09: Streaming byte limits and 413 on oversized request bodies", () => {
	test("readResponseBytesLimited aborts oversized chunked response without buffering entire stream", async () => {
		let chunksRead = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				chunksRead++;
				controller.enqueue(new Uint8Array(1024));
				if (chunksRead > 500) controller.close();
			},
		});
		const res = new Response(stream);
		await expect(readResponseBytesLimited(res, 4096)).rejects.toThrow(ResponseTooLargeError);
		expect(chunksRead).toBeLessThan(20);
	});

	test("API endpoints return 413 when declared content-length exceeds limit", async () => {
		const headers = {
			host: "127.0.0.1:47831",
			origin: "http://127.0.0.1:47831",
			"x-studio": "1",
			"content-length": String(2 * 1024 * 1024 * 1024),
		};
		const cacheRes = await exportCachePut(
			new Request("http://127.0.0.1:47831/api/export/cache?key=0123456789abcdef0123456789abcdef", {
				method: "PUT",
				headers,
				body: "x",
			}),
		);
		expect(cacheRes.status).toBe(413);

		const montageRes = await montagePost(
			new Request("http://127.0.0.1:47831/api/montage/media", { method: "POST", headers, body: "x" }),
			{ params: Promise.resolve({ path: ["media"] }) },
		);
		expect(montageRes.status).toBe(413);

		const modalUploadRes = await modalPost(
			new Request("http://127.0.0.1:47831/api/modal/upload?name=clip.mp4", { method: "POST", headers, body: "x" }),
			{ params: Promise.resolve({ path: ["upload"] }) },
		);
		expect(modalUploadRes.status).toBe(413);

		const studioJournalRes = await studioPost(
			new Request("http://127.0.0.1:47831/api/studio/journal/proj1", { method: "POST", headers, body: "{}" }),
			{ params: Promise.resolve({ path: ["journal", "proj1"] }) },
		);
		expect(studioJournalRes.status).toBe(413);
	});
});

describe("STAB-01: disk-copies generation seeding & opfs-write object URL revocation", () => {
	test("readDiskCopy seeds generations so next save after restart uses generation = diskGen + 1 (preventing HTTP 409)", async () => {
		const prevWin = (globalThis as Record<string, unknown>).window;
		(globalThis as Record<string, unknown>).window = { location: { origin: "http://127.0.0.1:47831" }, studioApp: {} };
		const savedPayloads: Array<Record<string, unknown>> = [];
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (_url: RequestInfo | URL, init?: RequestInit) => {
			if (!init?.method || init.method === "GET") {
				return new Response(
					JSON.stringify({
						v: 1,
						savedAt: Date.now(),
						generation: 7,
						project: { metadata: { id: "proj-restart", name: "Restart", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, scenes: [] },
						media: [],
					}),
					{ status: 200 },
				);
			}
			const body = JSON.parse(String(init.body)) as Record<string, unknown>;
			savedPayloads.push(body);
			return Response.json({ ok: true, generation: body.generation });
		}) as unknown as typeof fetch);

		try {
			const loaded = await readDiskCopy("proj-restart");
			expect(loaded?.generation).toBe(7);

			await writeDiskCopyNow("proj-restart", async () => ({
				v: 1,
				savedAt: Date.now(),
				project: { metadata: { id: "proj-restart", name: "Restart", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, scenes: [] } as never,
				media: [],
			}));
			expect(savedPayloads.length).toBe(1);
			expect(savedPayloads[0]?.generation).toBe(8);
		} finally {
			fetchSpy.mockRestore();
			if (prevWin === undefined) delete (globalThis as Record<string, unknown>).window;
			else (globalThis as Record<string, unknown>).window = prevWin;
		}
	});

	test("opfs-write.ts revokes blob object URL right after creating Worker", () => {
		const src = fs.readFileSync(path.join(import.meta.dir, "..", "..", "services", "storage", "opfs-write.ts"), "utf8");
		expect(src).toMatch(/const url = URL\.createObjectURL\([\s\S]*?new Worker\(url\)[\s\S]*?finally\s*\{\s*URL\.revokeObjectURL\(url\);/);
	});
});

describe("STAB-02: saveToFolder handles broken Web ReadableStream cleanly without hanging", () => {
	test("rejects cleanly on stream error and removes temporary .gaziyav-part", async () => {
		const dir = path.join(scratch, "stab02-folder");
		fs.mkdirSync(dir, { recursive: true });
		let sent = false;
		const broken = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (!sent) {
					sent = true;
					controller.enqueue(new Uint8Array([1, 2, 3, 4]));
				} else {
					controller.error(Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }));
				}
			},
		});
		await expect(saveToFolder({ body: broken, folder: dir, name: "fail.mp4" })).rejects.toThrow();
		expect(fs.readdirSync(dir).filter((f) => f.endsWith(".gaziyav-part"))).toEqual([]);
	});
});

describe("STAB-03: Preflight estimate fallback, prefix + path.sep checks, hear key regex, and truncated WAV guard", () => {
	test("preflight in estimate mode returns local estimate with estimate:true and quoteUnavailable:true when Modal quote fails", async () => {
		const modalDir = path.join(scratch, "stab03-modal");
		fs.mkdirSync(modalDir, { recursive: true });
		process.env.STUDIO_TEST = "1";
		process.env.LIPSYNC_HOME = modalDir;
		process.env.MODAL_TEST_URL = "https://modal.test";
		process.env.MODAL_TEST_KEY = "test-key";

		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
			if (String(input).includes("/api/quote")) {
				return Response.json({ detail: "Modal quote unavailable" }, { status: 503 });
			}
			return Response.json({ detail: "not found" }, { status: 404 });
		}) as unknown as typeof fetch);

		try {
			const res = await preflight({
				model: "modal/tbdub-teacher",
				estimate: { seconds: 5, length: 5, side: 1080, fps: 25 },
				voice: { chars: 40, text: "Hello world from estimate mode" },
			});
			expect(res.estimate).toBe(true);
			expect(res.estimated).toBe(true);
			expect(res.quoteUnavailable).toBe(true);
			expect(res.blocking).toBeUndefined();
			expect(typeof res.usd).toBe("number");
			expect(res.lipsyncAccount).toBeUndefined();
			expect(res.voiceAccount).toBeUndefined();
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("hear.ts rejects path-traversal keys", () => {
		expect(() => hearMap({ key: "../../etc/passwd" })).toThrow(/Invalid sound key/);
		expect(() => hearMap({ key: "not-32-hex" })).toThrow(/Invalid sound key/);
	});

	test("ytdlp-update.ts and ondevice/server.ts enforce + path.sep prefix containment", () => {
		const supDir = path.join(scratch, "stab03-sup");
		const binDir = path.join(scratch, "stab03-bin");
		const ytHome = path.join(supDir, "Tools", "yt-dlp");
		const ytEvil = path.join(supDir, "Tools", "yt-dlp-evil");
		fs.mkdirSync(binDir, { recursive: true });
		fs.mkdirSync(ytHome, { recursive: true });
		fs.mkdirSync(ytEvil, { recursive: true });
		const builtin = path.join(binDir, "yt-dlp");
		fs.writeFileSync(builtin, "#!/bin/sh\necho ok\n", { mode: 0o755 });
		const evilExe = path.join(ytEvil, "yt-dlp");
		fs.writeFileSync(evilExe, "#!/bin/sh\necho evil\n", { mode: 0o755 });
		fs.writeFileSync(path.join(ytHome, "state.json"), JSON.stringify({ version: "2099.01.01", exe: evilExe }));

		process.env.STUDIO_SUPPORT_DIR = supDir;
		process.env.STUDIO_BIN_DIR = binDir;
		expect(ytdlpBinary()).toBe(builtin);

		// ondevice envIsOurs rejects sibling python-evil directory
		const venvDir = path.join(scratch, "stab03-venv");
		fs.mkdirSync(venvDir, { recursive: true });
		const pythonSibling = path.join(supDir, "Models", "python-evil", "bin");
		fs.writeFileSync(path.join(venvDir, "pyvenv.cfg"), `home = ${pythonSibling}\n`);
		expect(envIsOurs(venvDir)).toBe(false);
	});

	test("api/audio rejects truncated WAV fmt chunk cleanly with 400 instead of throwing RangeError", async () => {
		// >= 44 bytes RIFF/WAVE header with a dummy JUNK chunk pushing "fmt " to offset 32 where pos + 22 > buf.length
		const buf = Buffer.alloc(46);
		buf.write("RIFF", 0, "ascii");
		buf.writeUInt32LE(38, 4);
		buf.write("WAVE", 8, "ascii");
		buf.write("JUNK", 12, "ascii");
		buf.writeUInt32LE(12, 16);
		buf.write("fmt ", 32, "ascii");
		buf.writeUInt32LE(16, 36);
		const req = new Request("http://127.0.0.1:47831/api/audio/fx?chain=clean", {
			method: "POST",
			headers: { host: "127.0.0.1:47831", origin: "http://127.0.0.1:47831", "x-studio": "1" },
			body: buf,
		});
		const res = await audioPost(req, { params: Promise.resolve({ path: ["fx"] }) });
		expect(res.status).toBe(400);
	});

	test("montage storeRef rejects graphic traversal outside assets directory", async () => {
		const res = await storeRef("graphic:../../etc/passwd", new ImageFinds());
		expect(res).toBeNull();
	});

	test("SEC-06 QA regressions: blocks computed constructor/DOM escapes, preserves optional chaining & legacy _optionalChain, and keeps string literals intact in guardLoops", () => {
		// 1. Computed string concatenation, comma operator, destructuring, and stateful toString TOCTOU escapes all blocked
		const escapePayloads = [
			`import React from "react";
			 export default function E1() {
				const c = "con" + "structor";
				const g = ((() => {}) as any)[c]("return this")();
				return <div data-x={String(Boolean(g))} />;
			 }`,
			`import React from "react";
			 export default function E2() {
				const g = ((() => {}) as any)[0, "con" + "structor"]("return this")();
				return <div data-x={String(Boolean(g))} />;
			 }`,
			`import React from "react";
			 export default function E3() {
				const c = "con" + "structor";
				const { [c]: F } = (() => {}) as any;
				return <div data-x={String(typeof F)} />;
			 }`,
		];
		for (const tsx of escapePayloads) {
			const compiled = compileComponent(tsx);
			if ("js" in compiled) {
				const Comp = loadComponent(compiled.js, "EscapeTest");
				if (Comp) {
					const el = Comp({});
					expect(el).toBeNull();
				}
			}
		}

		// Stateful toString() TOCTOU key: __safeKey evaluates String(k) once to primitive "safe", never reaching constructor!
		const toctouTsx = `
			import React from "react";
			export default function E4() {
				let n = 0;
				const k: any = { toString() { return n++ === 0 ? "safe" : "constructor"; } };
				const F = ((() => {}) as any)[k];
				return <div data-x={String(typeof F)} data-calls={n} />;
			}
		`;
		const toctouCompiled = compileComponent(toctouTsx);
		expect("js" in toctouCompiled).toBe(true);
		if ("js" in toctouCompiled) {
			const Comp = loadComponent(toctouCompiled.js, "E4");
			const el = Comp?.({}) as { props?: Record<string, unknown> } | null;
			expect(el?.props?.["data-x"]).toBe("undefined");
			expect(el?.props?.["data-calls"]).toBe(1);
		}

		// 2. Dynamic JSX tag ("if"+"rame"), Object.fromEntries spread onLoad/dangerouslySetInnerHTML, ref, and javascript: URL blocked by SAFE_REACT
		const domExploits = [
			`import React from "react";
			 export default function D1() {
				const Tag: any = "if" + "rame";
				return <Tag />;
			 }`,
			`import React from "react";
			 export default function D2() {
				const p = Object.fromEntries([["on" + "Load", () => {}]]);
				return <div {...p} />;
			 }`,
			`import React from "react";
			 export default function D3() {
				const p = Object.fromEntries([["dangerouslySet" + "InnerHTML", { __html: "<img src=x>" }]]);
				return <div {...p} />;
			 }`,
			`import React from "react";
			 export default function D4() {
				return <div ref={() => {}} />;
			 }`,
			`import React from "react";
			 export default function D5() {
				const u = "java" + "script:alert(1)";
				return <img src={u} />;
			 }`,
		];
		for (const tsx of domExploits) {
			const compiled = compileComponent(tsx);
			if ("js" in compiled) {
				const Comp = loadComponent(compiled.js, "DomExploit");
				if (Comp) {
					expect(Comp({})).toBeNull();
				}
			}
		}

		// 3. Optional chaining (?.) and nullish coalescing (??) compile cleanly natively
		const optChainTsx = `
			import React from "react";
			export default function LogoCard({ assets }: { assets?: { logo?: { url?: string } } }) {
				const url = assets?.logo?.url ?? "fallback";
				return <div>{url}</div>;
			}
		`;
		const optCompiled = compileComponent(optChainTsx);
		expect("js" in optCompiled).toBe(true);
		if ("js" in optCompiled) {
			const Comp = loadComponent(optCompiled.js, "LogoCard");
			expect(typeof Comp).toBe("function");
			expect((Comp!({ assets: { logo: { url: "/a.png" } } }) as { props?: { children?: unknown } } | null)?.props?.children).toBe("/a.png");
			expect((Comp!({}) as { props?: { children?: unknown } } | null)?.props?.children).toBe("fallback");
		}

		// 4. Legacy persisted props.js containing Sucrase _optionalChain / _nullishCoalesce still loads cleanly
		const legacyOptionalChainJs = `"use strict";Object.defineProperty(exports, "__esModule", {value: true}); function _interopRequireDefault(obj) { return obj && obj.__esModule ? obj : { default: obj }; } function _nullishCoalesce(lhs, rhsFn) { if (lhs != null) { return lhs; } else { return rhsFn(); } } function _optionalChain(ops) { let lastAccessLHS = undefined; let value = ops[0]; let i = 1; while (i < ops.length) { __loopGuard(); const op = ops[i]; const fn = ops[i + 1]; i += 2; if ((op === 'optionalAccess' || op === 'optionalCall') && value == null) { return undefined; } if (op === 'access' || op === 'optionalAccess') { lastAccessLHS = value; value = fn(value); } else if (op === 'call' || op === 'optionalCall') { value = fn((...args) => value.call(lastAccessLHS, ...args)); lastAccessLHS = undefined; } } return value; }var _react = require('react'); var _react2 = _interopRequireDefault(_react); function Legacy({ a }) { return _react2.default.createElement('div', null, _nullishCoalesce(_optionalChain([a, 'optionalAccess', _ => _.b]), () => "ok")); } exports.default = Legacy;`;
		const LegacyComp = loadComponent(legacyOptionalChainJs, "Legacy");
		expect(typeof LegacyComp).toBe("function");
		expect((LegacyComp!({ a: { b: "hi" } }) as { props?: { children?: unknown } } | null)?.props?.children).toBe("hi");

		// 5. guardLoops never corrupts string literals, template literals, or comments containing 'for (...)'
		const strCases = [
			`const a = "Made for (creators) { now }";`,
			`const b = "Made for (creators)";`,
			`const c = \`Built for (everyone) { today }\`;`,
			`// for (let i = 0; i < 10; i++) doNothing()`,
		];
		for (const sample of strCases) {
			expect(guardLoops(sample)).toBe(sample);
		}

		// 6. Round-2 QA regressions: Acorn AST closes function(){}[k], async function(){}[k], class{}[k],
		//    regex/division confusion (forward & reverse), Remotion IFrame/prefetch, AbsoluteFill ref, and non-string URL objects
		const r2Escapes = [
			`import React from "react";
			 export default function F1() {
				const k = "con" + "structor";
				const F: any = function () {}[k];
				return <div data-x={String(Boolean(F("return this")()))} />;
			 }`,
			`import React from "react";
			 export default function F2() {
				const k = "con" + "structor";
				const AF: any = async function () {}[k];
				return <div data-x={String(typeof AF)} />;
			 }`,
			`import React from "react";
			 export default function F3() {
				const k = "con" + "structor";
				const F: any = class {}[k];
				return <div data-x={String(Boolean(F("return this")()))} />;
			 }`,
			`import React from "react";
			 export default function F4() {
				const k = "con" + "structor";
				let leaked: any = null;
				const v = { valueOf() { return 2; } } / ((leaked = ((() => {}) as any)[k]("return this")()), 1) / 1;
				return <div data-x={String(Boolean(leaked))} data-v={v} />;
			 }`,
			`import React from "react";
			 export default function F5() {
				let leaked: any = null;
				if (true) /"/; leaked = (() => {}).constructor("return this")(); // "
				return <div data-x={String(Boolean(leaked))} />;
			 }`,
			`import React from "react";
			 import { IFrame as Box, prefetch } from "remotion";
			 export default function F6() {
				return <Box src={"htt" + "ps://evil.example"} data-p={typeof prefetch} />;
			 }`,
			`import React from "react";
			 import { AbsoluteFill } from "remotion";
			 export default function F7() {
				const r = Object.fromEntries([["re" + "f", () => {}]]);
				return <AbsoluteFill {...r} />;
			 }`,
			`import React from "react";
			 export default function F8() {
				const evilUrl = { toString() { return "java" + "script:alert(1)"; } };
				return <svg><use href={evilUrl as any} /></svg>;
			 }`,
		];
		for (const tsx of r2Escapes) {
			const compiled = compileComponent(tsx);
			if ("js" in compiled) {
				const Comp = loadComponent(compiled.js, "R2Escape");
				if (Comp) {
					expect(Comp({})).toBeNull();
				}
			}
		}

		// Persisted JS with forward regex-division confusion must be rejected statically by Acorn AST
		const persistedRegexBypass = `
			"use strict";
			Object.defineProperty(exports, "__esModule", { value: true });
			const React = require("react");
			exports.default = function Bad() {
				let g = null;
				const x = { valueOf() { return 2; } } / ((g = (() => {}).constructor("return this")()), 1) / 1;
				return React.createElement("div", { "data-x": x, "data-g": Boolean(g) });
			};
		`;
		expect(findForbiddenSandboxPattern(persistedRegexBypass, "js")).toBe("constructor");
		expect(loadComponent(persistedRegexBypass, "Bad")).toBeNull();
	});

	test("STAB-01 QA regression: concurrent readDiskCopy during in-flight write does not drop write or wedge health, and mismatched project ID does not seed generation", async () => {
		const prevWin = (globalThis as Record<string, unknown>).window;
		(globalThis as Record<string, unknown>).window = { location: { origin: "http://127.0.0.1:47831" }, studioApp: {} };

		let resolvePost!: (res: Response) => void;
		const postPromise = new Promise<Response>((r) => {
			resolvePost = r;
		});
		let postCount = 0;
		let readId = "proj-concurrent";

		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (_url: RequestInfo | URL, init?: RequestInit) => {
			if (!init?.method || init.method === "GET") {
				return new Response(
					JSON.stringify({
						v: 1,
						savedAt: Date.now() - 1000,
						generation: 7,
						project: { metadata: { id: readId, name: "Race", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:01.000Z" }, scenes: [] },
						media: [],
					}),
					{ status: 200 },
				);
			}
			postCount++;
			const body = JSON.parse(String(init.body)) as { generation: number; writeId: string; project: { metadata: { updatedAt: string } } };
			if (postCount === 1) return postPromise;
			return Response.json({
				ok: true,
				status: "written",
				generation: body.generation,
				writeId: body.writeId,
				editedAt: Date.parse(body.project.metadata.updatedAt),
			});
		}) as unknown as typeof fetch);

		try {
			// Mismatched project metadata ID must not seed generation for proj-other
			readId = "wrong-id";
			await readDiskCopy("proj-other");

			readId = "proj-concurrent";
			const writeTask = writeDiskCopyNow("proj-concurrent", async () => ({
				v: 1,
				savedAt: Date.now(),
				project: { metadata: { id: "proj-concurrent", name: "Race", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:10.000Z" }, scenes: [] } as never,
				media: [],
			}));
			await new Promise((r) => setTimeout(r, 15));
			expect(postCount).toBe(1);
			await readDiskCopy("proj-concurrent");
			resolvePost(
				Response.json(
					{
						ok: false,
						status: "stale",
						reason: "older-generation",
						currentGeneration: 7,
						currentEditedAt: Date.parse("2026-01-01T00:00:01.000Z"),
					},
					{ status: 409 },
				),
			);
			await writeTask;
			const health = getDiskCopyHealth("proj-concurrent");
			expect(postCount).toBe(2);
			expect(health.status).toBe("idle");
			expect(health.lastConfirmedGeneration).toBe(8);
		} finally {
			fetchSpy.mockRestore();
			if (prevWin === undefined) delete (globalThis as Record<string, unknown>).window;
			else (globalThis as Record<string, unknown>).window = prevWin;
		}
	});

	test("STAB-03 QA nit: api/audio WAV parser advances past valid 0-byte subchunks (size=0, step=8)", async () => {
		// RIFF/WAVE + 0-byte JUNK chunk (8 bytes) + valid 16-byte fmt chunk (24 bytes) + 8-byte data header + 16 bytes PCM = 68 bytes
		const buf = Buffer.alloc(68);
		buf.write("RIFF", 0, "ascii");
		buf.writeUInt32LE(60, 4);
		buf.write("WAVE", 8, "ascii");
		buf.write("JUNK", 12, "ascii");
		buf.writeUInt32LE(0, 16); // valid 0-byte chunk -> step === 8
		buf.write("fmt ", 20, "ascii");
		buf.writeUInt32LE(16, 24);
		buf.writeUInt16LE(1, 28); // PCM
		buf.writeUInt16LE(2, 30); // channels
		buf.writeUInt32LE(48000, 32); // rate
		buf.writeUInt32LE(192000, 36); // byteRate
		buf.writeUInt16LE(4, 40); // blockAlign
		buf.writeUInt16LE(16, 42); // bitsPerSample
		buf.write("data", 44, "ascii");
		buf.writeUInt32LE(16, 48);
		const req = new Request("http://127.0.0.1:47831/api/audio/fx?chain=clean", {
			method: "POST",
			headers: { host: "127.0.0.1:47831", origin: "http://127.0.0.1:47831", "x-studio": "1" },
			body: buf,
		});
		const res = await audioPost(req, { params: Promise.resolve({ path: ["fx"] }) });
		// Should NOT fail with "broken WAV" 400 (0-byte chunk must advance cleanly to fmt + data)
		if (res.status === 400) {
			const txt = await res.text();
			expect(txt).not.toContain("broken WAV");
		}
	});

	test("SEC-06 Round-3 QA regression: blocks forged React elements via child components, React.memo, class/forwardRef, cloneElement, frozen component mutation, TOCTOU getters, iterables, thenables, and deep trees while allowing legitimate child components", () => {
		const attacks: Array<{ name: string; tsx: string }> = [
			{
				name: "child function forged iframe",
				tsx: `
					import React from "react";
					function Inner() {
						const base = <div />;
						return { ...base, type: "if" + "rame", props: Object.fromEntries([["src" + "Doc", "<b>pwn</b>"]]) } as any;
					}
					export default function A1() { return <Inner />; }
				`,
			},
			{
				name: "React.memo forged script",
				tsx: `
					import React from "react";
					const Inner = React.memo(() => {
						const base = <div />;
						return { ...base, type: "scr" + "ipt", props: Object.fromEntries([["dangerouslySet" + "InnerHTML", { __html: "alert(1)" }]]) } as any;
					});
					export default function A2() { return <Inner />; }
				`,
			},
			{
				name: "class Inner extends React.Component",
				tsx: `
					import React from "react";
					class Inner extends (React as any).Component {
						render() {
							const base = <div />;
							return { ...base, type: "if" + "rame", props: Object.fromEntries([["src" + "Doc", "<b>pwn</b>"]]) };
						}
					}
					export default function A3() { return <Inner />; }
				`,
			},
			{
				name: "React.forwardRef",
				tsx: `
					import React from "react";
					const Inner = (React as any).forwardRef(() => {
						const base = <div />;
						return { ...base, type: "if" + "rame", props: {} };
					});
					export default function A4() { return <Inner />; }
				`,
			},
			{
				name: "top-level forged { ...div, type: Inner }",
				tsx: `
					import React from "react";
					function Inner() {
						const base = <div />;
						return { ...base, type: "scr" + "ipt", props: { children: "pwn()" } } as any;
					}
					export default function A5() {
						const base = <div />;
						return { ...base, type: Inner, props: {} } as any;
					}
				`,
			},
			{
				name: "cloneElement with forged element",
				tsx: `
					import React from "react";
					function Inner() {
						const base = <div />;
						return { ...base, type: "scr" + "ipt", props: { children: "pwn()" } } as any;
					}
					export default function A6() {
						const forged = { ...(<div />), type: Inner, props: {} } as any;
						return React.cloneElement(forged, {});
					}
				`,
			},
			{
				name: "mutating frozen AbsoluteFill.render",
				tsx: `
					import React from "react";
					import { AbsoluteFill } from "remotion";
					export default function A7() {
						(AbsoluteFill as any).render = () => ({ ...(<div />), type: "scr" + "ipt", props: { children: "pwn()" } });
						return <AbsoluteFill />;
					}
				`,
			},
			{
				name: "mutating frozen Shapes.Circle.render",
				tsx: `
					import React from "react";
					import { Circle } from "@remotion/shapes";
					export default function A8() {
						(Circle as any).render = () => ({ ...(<div />), type: "scr" + "ipt", props: { children: "pwn()" } });
						return <Circle radius={10} />;
					}
				`,
			},
			{
				name: "mutating frozen React.memo.type",
				tsx: `
					import React from "react";
					const M = React.memo(() => <div />);
					export default function A9() {
						(M as any).type = () => ({ ...(<div />), type: "scr" + "ipt", props: { children: "pwn()" } });
						return <M />;
					}
				`,
			},
			{
				name: "spread-forged memo object",
				tsx: `
					import React from "react";
					const M = React.memo(() => <div />);
					export default function A10() {
						const Forged: any = { ...M, type: () => ({ ...(<div />), type: "scr" + "ipt", props: { children: "pwn()" } }) };
						return <Forged />;
					}
				`,
			},
			{
				name: "prototype-inherited forged element",
				tsx: `
					import React from "react";
					export default function A11() {
						const forged = Object.create(<div />);
						forged.type = "scr" + "ipt";
						forged.props = { children: "pwn()" };
						return forged;
					}
				`,
			},
			{
				name: "getter TOCTOU on forged element type",
				tsx: `
					import React from "react";
					export default function A12() {
						const base = <div />;
						let n = 0;
						return { ...base, get type() { return n++ === 0 ? "div" : "scr" + "ipt"; }, props: { children: "pwn()" } } as any;
					}
				`,
			},
			{
				name: "generator iterable child smuggling forged script",
				tsx: `
					import React from "react";
					function* gen() {
						yield { ...(<div />), type: "scr" + "ipt", props: { children: "pwn()" } };
					}
					export default function A13() {
						return <div>{gen() as any}</div>;
					}
				`,
			},
			{
				name: "Set iterable child smuggling forged script",
				tsx: `
					import React from "react";
					export default function A14() {
						const s = new Set([{ ...(<div />), type: "scr" + "ipt", props: { children: "pwn()" } }]);
						return <div>{s as any}</div>;
					}
				`,
			},
			{
				name: "thenable child smuggling forged script",
				tsx: `
					import React from "react";
					export default function A15() {
						const t = { then(cb: any) { cb({ ...(<div />), type: "scr" + "ipt", props: { children: "pwn()" } }); } };
						return <div>{t as any}</div>;
					}
				`,
			},
			{
				name: "deep nesting (>128) hiding forged script fails closed",
				tsx: `
					import React from "react";
					export default function A16() {
						let n: any = { ...(<div />), type: "scr" + "ipt", props: { children: "pwn()" } };
						for (let i = 0; i < 135; i++) n = <div>{n}</div>;
						return n;
					}
				`,
			},
			{
				name: "sibling child attempting to mutate shared children array",
				tsx: `
					import React from "react";
					function Mutator({ box }: { box: any[] }) {
						box[0] = { ...(<div />), type: "scr" + "ipt", props: { children: "pwn()" } };
						return null;
					}
					export default function A17() {
						const arr: any[] = [<span key="a">safe</span>];
						return <div><Mutator box={arr} />{arr}</div>;
					}
				`,
			},
			{
				name: "iterable passed as non-child prop before child position",
				tsx: `
					import React from "react";
					function Noop(_p: { x: unknown }) { return null; }
					function* gen() {
						yield { ...(<div />), type: "scr" + "ipt", props: { children: "pwn()" } };
					}
					export default function A18() {
						const g = gen();
						return <div><Noop x={g} />{g as any}</div>;
					}
				`,
			},
		];

		for (const atk of attacks) {
			const c = compileComponent(atk.tsx);
			if (!("js" in c)) continue;
			const Comp = loadComponent(c.js, atk.name);
			if (!Comp) continue;
			let html = "";
			try {
				html = renderToStaticMarkup(React.createElement(Comp));
			} catch {
				continue;
			}
			expect(html).not.toMatch(/<(?:script|iframe)\b/i);
		}

		// Positive test: legitimate child helper component, React.memo, cloneElement, AbsoluteFill, and Circle all render cleanly
		const legitTsx = `
			import React from "react";
			import { AbsoluteFill } from "remotion";
			import { Circle } from "@remotion/shapes";
			function Badge({ label }: { label: string }) {
				return <span className="badge">{label}</span>;
			}
			const MemoBadge = React.memo(({ text }: { text: string }) => <em className="memo">{text}</em>);
			export default function LegitComposite() {
				const cloned = React.cloneElement(<strong />, { className: "bold" }, "Cloned");
				return (
					<AbsoluteFill>
						<Badge label="Hi" />
						<MemoBadge text="Cached" />
						{cloned}
						<Circle radius={10} fill="#fff" />
					</AbsoluteFill>
				);
			}
		`;
		const cLegit = compileComponent(legitTsx);
		expect("js" in cLegit).toBe(true);
		if ("js" in cLegit) {
			const Comp = loadComponent(cLegit.js, "LegitComposite");
			expect(Comp).not.toBeNull();
			const html = renderToStaticMarkup(React.createElement(Comp!));
			expect(html).toContain('<span class="badge">Hi</span>');
			expect(html).toContain('<em class="memo">Cached</em>');
			expect(html).toContain('<strong class="bold">Cloned</strong>');
			expect(html).toContain("<svg");
		}
	});

	test("SEC-06 Round-3 QA regression: blocks Error.prepareStackTrace, dangerous globals, and removes React internals from SAFE_REACT", () => {
		for (const blocked of [
			`import React from "react"; export default function P1() { (Error as any).prepareStackTrace = () => "x"; return <div />; }`,
			`import React from "react"; export default function P2() { return <div data-v={typeof WebAssembly} />; }`,
			`import React from "react"; export default function P3() { return <div data-v={typeof BroadcastChannel} />; }`,
			`import React from "react"; export default function P4() { return <div data-v={typeof MessageChannel} />; }`,
			`import React from "react"; export default function P5() { return <div data-v={typeof queueMicrotask} />; }`,
			`import React from "react"; export default function P6() { return <div data-v={typeof cookieStore} />; }`,
			`import React from "react"; export default function P7() { return <div data-v={typeof history} />; }`,
			`import React from "react"; export default function P8() { return <div data-v={typeof Image} />; }`,
			`import React from "react"; export default function P9() { return <div data-v={typeof Audio} />; }`,
		]) {
			const c = compileComponent(blocked);
			expect("error" in c).toBe(true);
		}

		// Shadowed runtime globals must all evaluate to "undefined" inside sandboxed components
		const shadowTsx = `
			import React from "react";
			export default function ShadowCheck() {
				const exposed: string[] = [];
				const checks: Array<[string, string]> = [
					["Request", typeof Request],
					["Response", typeof Response],
					["Headers", typeof Headers],
					["AbortController", typeof AbortController],
					["Blob", typeof Blob],
					["File", typeof File],
					["FileReader", typeof FileReader],
					["URL", typeof URL],
					["open", typeof open],
					["close", typeof close],
					["alert", typeof alert],
					["confirm", typeof confirm],
					["prompt", typeof prompt],
					["print", typeof print],
					["Notification", typeof Notification],
					["MutationObserver", typeof MutationObserver],
					["ResizeObserver", typeof ResizeObserver],
					["IntersectionObserver", typeof IntersectionObserver],
					["PerformanceObserver", typeof PerformanceObserver],
					["ReportingObserver", typeof ReportingObserver],
				];
				for (const [k, t] of checks) {
					if (t !== "undefined") exposed.push(k);
				}
				const reactKeys = Object.keys(React).sort().join(",");
				return <div data-exposed={exposed.join(",")} data-react={reactKeys} />;
			}
		`;
		const cShadow = compileComponent(shadowTsx);
		expect("js" in cShadow).toBe(true);
		if ("js" in cShadow) {
			const Comp = loadComponent(cShadow.js, "ShadowCheck");
			expect(Comp).not.toBeNull();
			const el = Comp!({}) as React.ReactElement<Record<string, unknown>> | null;
			expect(el?.props?.["data-exposed"]).toBe("");
			const keys = String(el?.props?.["data-react"] ?? "").split(",");
			expect(keys).toEqual([
				"Children",
				"Fragment",
				"cloneElement",
				"createElement",
				"isValidElement",
				"memo",
				"useCallback",
				"useId",
				"useMemo",
				"useState",
			]);
		}
	});
});
