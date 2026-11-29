// A library row whose catalog has no wave: the wave is made once from the file when it is on this Mac, kept on disk
// beside the favourites, answered at once from then on (also after a restart) and merged into the index. A file that
// has not come down yet makes nothing; an unknown id is left out; a sound found on the web keeps the wave the page made.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { barsOf, isBars } from "@/library/bars";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-peaks-"));
const lib = path.join(tmp, "app", "library", "Sound Effects");
const SHIPPED = barsOf(new Float32Array(480).fill(0.2));
const ffmpeg = (spawnSync("/bin/sh", ["-lc", "command -v ffmpeg"], { encoding: "utf8" }).stdout || "").trim() || [path.join(os.homedir(), ".local/bin/ffmpeg"), "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((f) => fs.existsSync(f)) || "";
const saved: Record<string, string | undefined> = {};

/** A mono 16-bit wav: a tone that fades out (`loudFirst`) or fades in. */
function wav(seconds: number, loudFirst: boolean): Buffer {
	const rate = 8000;
	const n = Math.round(seconds * rate);
	const data = Buffer.alloc(n * 2);
	for (let i = 0; i < n; i++) {
		const level = loudFirst ? 1 - i / n : i / n;
		data.writeInt16LE(Math.round(Math.sin(i / 4) * level * 30000), i * 2);
	}
	const head = Buffer.alloc(44);
	head.write("RIFF", 0);
	head.writeUInt32LE(36 + data.length, 4);
	head.write("WAVEfmt ", 8);
	head.writeUInt32LE(16, 16);
	head.writeUInt16LE(1, 20);
	head.writeUInt16LE(1, 22);
	head.writeUInt32LE(rate, 24);
	head.writeUInt32LE(rate * 2, 28);
	head.writeUInt16LE(2, 32);
	head.writeUInt16LE(16, 34);
	head.write("data", 36);
	head.writeUInt32LE(data.length, 40);
	return Buffer.concat([head, data]);
}
const heights = (p: string) => Array.from(atob(p), (c) => c.charCodeAt(0));

beforeAll(async () => {
	for (const key of ["STUDIO_BIN_DIR", "STUDIO_SUPPORT_DIR", "LIPSYNC_HOME", "STUDIO_DATA_DIR", "STUDIO_MEDIA_HOSTS", "STUDIO_KADR_DIR"]) saved[key] = process.env[key];
	fs.mkdirSync(path.join(tmp, "app", "bin"), { recursive: true });
	fs.mkdirSync(lib, { recursive: true });
	// the app's own tools folder: its ffmpeg is this Mac's
	if (ffmpeg) fs.symlinkSync(ffmpeg, path.join(tmp, "app", "bin", "ffmpeg"));
	fs.writeFileSync(path.join(lib, "wave-here.wav"), wav(1, true));
	fs.writeFileSync(path.join(lib, "wave-broken.wav"), "this is not a sound");
	fs.writeFileSync(
		path.join(lib, "library.json"),
		JSON.stringify([
			{ id: "wave-here", title: "Here", group: "G", file: "wave-here.wav", dur: 1 },
			{ id: "wave-broken", title: "Broken", group: "G", file: "wave-broken.wav", dur: 1 },
			{ id: "wave-away", title: "Away", group: "G", file: "wave-away.mp3", dur: 2, bytes: 10, sha256: "0".repeat(64), url: "http://127.0.0.1:9/never.mp3" },
			{ id: "wave-shipped", title: "Shipped", group: "G", file: "wave-shipped.mp3", dur: 2, peaks: SHIPPED, url: "http://127.0.0.1:9/never2.mp3" },
		]),
	);
	process.env.STUDIO_BIN_DIR = path.join(tmp, "app", "bin");
	process.env.STUDIO_SUPPORT_DIR = path.join(tmp, "support");
	process.env.LIPSYNC_HOME = path.join(tmp, "support");
	process.env.STUDIO_DATA_DIR = path.join(tmp, "data");
	process.env.STUDIO_MEDIA_HOSTS = "";
	delete process.env.STUDIO_KADR_DIR;
	// the index as this test's catalog says (another test file may have built it from its own)
	(await import("@/library/server/index-store")).resetLibraryIndex();
	(await import("@/library/server/peaks")).reloadPeaks();
});

afterAll(async () => {
	(await import("@/library/server/peaks")).reloadPeaks();
	for (const [key, value] of Object.entries(saved)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	(await import("@/library/server/index-store")).resetLibraryIndex();
	fs.rmSync(tmp, { recursive: true, force: true });
});

const req = (url: string, init?: RequestInit) => new Request(`http://localhost:47821${url}`, { ...init, headers: { host: "localhost:47821", "x-studio": "1", ...(init?.headers ?? {}) } });
const ctx = (...p: string[]) => ({ params: Promise.resolve({ path: p }) });

describe("waves that the catalog does not carry", () => {
	test("the catalog has the row without a wave", async () => {
		const { getLibraryIndex } = await import("@/library/server/index-store");
		const items = getLibraryIndex().items;
		expect(items.find((i) => i.id === "ks-wave-here")?.peaks).toBeUndefined();
		expect(items.find((i) => i.id === "ks-wave-shipped")?.peaks).toBe(SHIPPED);
		expect(items.find((i) => i.id === "ks-wave-away")?.remote).toBe(true);
	});

	test.skipIf(!ffmpeg)("a file on this Mac: its wave is made from the file (the loud start is the tall end)", async () => {
		const { peaksFor, peaksStats } = await import("@/library/server/peaks");
		const before = peaksStats.count;
		const answer = await peaksFor(["ks-wave-here"], 20_000);
		const p = answer.peaks["ks-wave-here"];
		expect(isBars(p)).toBe(true);
		const h = heights(p);
		expect(h[0]).toBe(255);
		expect(h[47]).toBeLessThan(40);
		expect(answer.pending).toEqual([]);
		expect(answer.absent).toEqual([]);
		expect(peaksStats.count).toBe(before + 1);
	});

	test.skipIf(!ffmpeg)("asked again: answered from what was kept, the file is not read again — also after a restart", async () => {
		const { peaksFor, peaksStats, reloadPeaks } = await import("@/library/server/peaks");
		const before = peaksStats.count;
		const first = (await peaksFor(["ks-wave-here"])).peaks["ks-wave-here"];
		reloadPeaks();
		const kept = JSON.parse(fs.readFileSync(path.join(tmp, "data", "library", "peaks.json"), "utf8"));
		expect(kept["ks-wave-here"]).toEqual({ p: first, n: fs.statSync(path.join(lib, "wave-here.wav")).size });
		expect((await peaksFor(["ks-wave-here"])).peaks["ks-wave-here"]).toBe(first);
		expect(peaksStats.count).toBe(before);
	});

	test.skipIf(!ffmpeg)("many requests for one file make one wave", async () => {
		const { peaksFor, peaksStats, reloadPeaks } = await import("@/library/server/peaks");
		reloadPeaks();
		fs.rmSync(path.join(tmp, "data", "library", "peaks.json"), { force: true });
		const before = peaksStats.count;
		const answers = await Promise.all([1, 2, 3, 4].map(() => peaksFor(["ks-wave-here"], 20_000)));
		expect(new Set(answers.map((a) => a.peaks["ks-wave-here"])).size).toBe(1);
		expect(peaksStats.count).toBe(before + 1);
	});

	test.skipIf(!ffmpeg)("the index carries the kept wave; the catalog's own wave is never replaced", async () => {
		const { withKeptPeaks, peaksFor } = await import("@/library/server/peaks");
		const { getLibraryIndex } = await import("@/library/server/index-store");
		const kept = (await peaksFor(["ks-wave-here"])).peaks["ks-wave-here"];
		const items = withKeptPeaks(getLibraryIndex()).items;
		expect(items.find((i) => i.id === "ks-wave-here")?.peaks).toBe(kept);
		expect(items.find((i) => i.id === "ks-wave-shipped")?.peaks).toBe(SHIPPED);
		expect(items.find((i) => i.id === "ks-wave-away")?.peaks).toBeUndefined();
		const { GET } = await import("@/app/api/library/[...path]/route");
		const index = (await (await GET(req("/api/library/index"), ctx("index"))).json()) as { items: Array<{ id: string; peaks?: string }> };
		expect(index.items.find((i) => i.id === "ks-wave-here")?.peaks).toBe(kept);
	});

	test.skipIf(!ffmpeg)("the file was replaced by another under the same name: its wave is made again", async () => {
		const { peaksFor, peaksStats } = await import("@/library/server/peaks");
		const old = (await peaksFor(["ks-wave-here"])).peaks["ks-wave-here"];
		fs.writeFileSync(path.join(lib, "wave-here.wav"), wav(1.5, false));
		const before = peaksStats.count;
		const now = (await peaksFor(["ks-wave-here"], 20_000)).peaks["ks-wave-here"];
		expect(peaksStats.count).toBe(before + 1);
		expect(now).not.toBe(old);
		expect(heights(now)[47]).toBe(255);
	});

	test("a file that is not on this Mac yet, a row with the catalog's wave, an unknown id", async () => {
		const { peaksFor, peaksStats } = await import("@/library/server/peaks");
		const before = peaksStats.count;
		const answer = await peaksFor(["ks-wave-away", "ks-wave-shipped", "ks-nobody", "openverse:nobody"]);
		expect(answer.absent).toEqual(["ks-wave-away"]);
		expect(answer.pending).toEqual([]);
		expect(answer.peaks).toEqual({ "ks-wave-shipped": SHIPPED });
		expect(peaksStats.count).toBe(before);
	});

	test.skipIf(!ffmpeg)("a file that is not a sound is left out, and nothing is kept for it", async () => {
		const { peaksFor, flushPeaks } = await import("@/library/server/peaks");
		const answer = await peaksFor(["ks-wave-broken"], 20_000);
		expect(answer).toEqual({ peaks: {}, pending: [], absent: [] });
		flushPeaks();
		expect(JSON.parse(fs.readFileSync(path.join(tmp, "data", "library", "peaks.json"), "utf8"))["ks-wave-broken"]).toBeUndefined();
	});

	test.skipIf(!ffmpeg)("a wave still being made when the answer is due comes with the next one", async () => {
		const { peaksFor, reloadPeaks } = await import("@/library/server/peaks");
		reloadPeaks();
		fs.rmSync(path.join(tmp, "data", "library", "peaks.json"), { force: true });
		const hurried = await peaksFor(["ks-wave-here"], 0);
		expect(hurried.peaks).toEqual({});
		expect(hurried.pending).toEqual(["ks-wave-here"]);
		const later = await peaksFor(["ks-wave-here"], 20_000);
		expect(isBars(later.peaks["ks-wave-here"])).toBe(true);
		expect(later.pending).toEqual([]);
	});
});

describe("the library's API", () => {
	test.skipIf(!ffmpeg)("GET peaks answers the rows asked for", async () => {
		const { GET } = await import("@/app/api/library/[...path]/route");
		const res = await GET(req("/api/library/peaks?ids=ks-wave-here,ks-wave-away,ks-nobody"), ctx("peaks"));
		expect(res.status).toBe(200);
		const answer = (await res.json()) as { peaks: Record<string, string>; pending: string[]; absent: string[] };
		expect(isBars(answer.peaks["ks-wave-here"])).toBe(true);
		expect(answer.absent).toEqual(["ks-wave-away"]);
		expect(Object.keys(answer.peaks)).toEqual(["ks-wave-here"]);
	});

	test("a sound found on the web keeps the wave the page made; anything else is refused", async () => {
		const { GET, POST } = await import("@/app/api/library/[...path]/route");
		const post = async (body: unknown) => (await (await POST(req("/api/library/peaks", { method: "POST", body: JSON.stringify(body) }), ctx("peaks"))).json()) as { ok: boolean };
		const p = barsOf(new Float32Array(960).map((_, i) => Math.sin(i / 3) * (i / 960)));
		expect((await post({ id: "openverse:0a1b-2c3d", peaks: p })).ok).toBe(true);
		expect((await post({ id: "ks-wave-away", peaks: p })).ok).toBe(false);
		expect((await post({ id: "openverse:0a1b-2c3d", peaks: "<script>" })).ok).toBe(false);
		expect((await post({ id: "../../etc:passwd/x", peaks: p })).ok).toBe(false);
		const answer = (await (await GET(req(`/api/library/peaks?ids=${encodeURIComponent("openverse:0a1b-2c3d")},openverse:other`), ctx("peaks"))).json()) as { peaks: Record<string, string> };
		expect(answer.peaks).toEqual({ "openverse:0a1b-2c3d": p });
		const { reloadPeaks } = await import("@/library/server/peaks");
		reloadPeaks();
		const again = (await (await GET(req(`/api/library/peaks?ids=${encodeURIComponent("openverse:0a1b-2c3d")}`), ctx("peaks"))).json()) as { peaks: Record<string, string> };
		expect(again.peaks["openverse:0a1b-2c3d"]).toBe(p);
	});

	test("a request from another site is refused", async () => {
		const { GET } = await import("@/app/api/library/[...path]/route");
		const res = await GET(new Request("http://localhost:47821/api/library/peaks?ids=ks-wave-here", { headers: { host: "evil.example" } }), ctx("peaks"));
		expect(res.status).toBe(403);
	});
});
