// The sample a voice card plays (as CapCut plays a voice when you click it):
//   GET /api/voice-sample/<ready id>      → its own short recording (Resources/voices, neutral style)
//   GET /api/voice-sample/vd:<id>        → the prerecorded VoiceDesign sample shipped in the app
//   GET /api/voice-sample/local:<id>      → the sample one of «My voices» was cloned from
//   GET /api/voice-sample/fx:<effect>     → a ready voice through that Voice changer effect (made once, then kept)
//   GET /api/voice-sample/made:<voice id> → the sample made by the voice's first ▶ (generate/voice-samples.ts); POST keeps it
//   GET /api/voice-sample/kept            → the voices whose made sample is kept
//   GET /api/voice-sample/el:<Name>       → ElevenLabs' own preview of that preset voice (fetched once, then kept)
import { readLimitedBytes, RequestBodyTooLarge } from "@/utils/request-body";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { VOICE_FILTERS } from "@/studio/server/audio-ai";
import { myVoice } from "@/studio/server/my-voices";
import { readyVoice } from "@/studio/server/ready-voices";
import { studioHome } from "@/studio/server/settings";
import { findTool, run } from "@/studio/server/tools";
import { ELEVEN_WITH_PREVIEW, elevenPreview } from "@/wavespeed/eleven-previews";
import { bundledVoiceDesignCatalog, bundledVoiceDesignSample } from "@/studio/server/voice-design-samples";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = { ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".aac": "audio/aac" };

function send(file: string, range: string | null, personal: boolean) {
	const bytes = new Uint8Array(fs.readFileSync(file));
	const headers = new Headers({
		"Content-Type": TYPES[path.extname(file).toLowerCase()] ?? "audio/mp4",
		"Cache-Control": personal ? "private, no-store" : "max-age=3600",
		"Accept-Ranges": "bytes",
		"Content-Length": String(bytes.byteLength),
	});
	const requested = range?.match(/^bytes=(\d*)-(\d*)$/);
	if (!requested || (!requested[1] && !requested[2])) return new Response(bytes, { headers });
	const length = bytes.byteLength;
	const start = requested[1] ? Number(requested[1]) : Math.max(0, length - Number(requested[2]));
	const end = requested[1] && requested[2] ? Math.min(length - 1, Number(requested[2])) : length - 1;
	if (start > end) {
		headers.set("Content-Length", "0");
		headers.set("Content-Range", "bytes */" + length);
		return new Response(null, { status: 416, headers });
	}
	headers.set("Content-Length", String(end - start + 1));
	headers.set("Content-Range", "bytes " + start + "-" + end + "/" + length);
	return new Response(bytes.subarray(start, end + 1), { status: 206, headers });
}

async function effectSample(effect: string): Promise<string | null> {
	if (!Object.hasOwn(VOICE_FILTERS, effect)) return null;
	const filter = VOICE_FILTERS[effect];
	const base = readyVoice("ryan", "neutral");
	if (!filter || !base) return null;
	const dir = path.join(studioHome(), "voice-fx-samples");
	const out = path.join(dir, `${effect}.m4a`);
	if (fs.existsSync(out)) return out;
	fs.mkdirSync(dir, { recursive: true });
	const tmp = path.join(dir, `${effect}.${process.pid}-${crypto.randomUUID()}.m4a`);
	let renamed = false;
	try {
		const r = await run(findTool("ffmpeg"), ["-y", "-v", "error", "-i", base.ref, "-af", `aresample=48000,${filter}`, "-c:a", "aac", "-b:a", "128k", tmp], { timeout: 60 });
		if (r.status !== 0 || !fs.existsSync(tmp)) return null;
		fs.renameSync(tmp, out);
		renamed = true;
		return out;
	} finally {
		if (!renamed) fs.rmSync(tmp, { force: true });
	}
}

// «made:<model>|<voice>» (a sample per voice model, 28.11): the model id has «/», the key «|» — both allowed, the file
// name escapes them (a key the old pattern refused was made, paid and never kept: the owner, 29.11 «The sample wasn't kept»)
const MADE = /^made:[\w:.\/|-]{2,200}$/;
const MADE_EXTENSIONS = [".m4a", ".wav", ".mp3"] as const;
const MADE_TYPES: Record<string, (typeof MADE_EXTENSIONS)[number]> = { "audio/mp4": ".m4a", "audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/x-wav": ".wav" };
const madeDir = () => path.join(studioHome(), "voice-made-samples");
const madeFile = (id: string, extension: (typeof MADE_EXTENSIONS)[number] = ".m4a") => path.join(madeDir(), `${id.slice(5).replace(/[^\w.-]/g, (c) => `~${c.charCodeAt(0).toString(16)}~`)}${extension}`);
const madeId = (file: string) => `${file.replace(/\.(m4a|wav|mp3)$/, "").replace(/~([0-9a-f]+)~/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))}`;
const existingMadeFile = (id: string) => MADE_EXTENSIONS.map((extension) => madeFile(id, extension)).find((file) => fs.existsSync(file)) ?? null;
const bundledMadeSample = (id: string) => id.startsWith(`made:${"modal/qwen3-tts"}|vd-`) ? bundledVoiceDesignSample(id.split("|")[1]) : null;
export const hasMadeSample = (id: string) => existingMadeFile(id) !== null || bundledMadeSample(id) !== null;

async function elevenSample(name: string): Promise<string | null> {
	if (!ELEVEN_WITH_PREVIEW.has(name)) return null;
	const dir = path.join(studioHome(), "voice-el-samples");
	const out = path.join(dir, `${name}.mp3`);
	if (fs.existsSync(out)) return out;
	const blob = await elevenPreview(name);
	if (!blob) return null;
	fs.mkdirSync(dir, { recursive: true });
	const tmp = path.join(dir, `${name}.${process.pid}-${crypto.randomUUID()}.mp3`);
	let renamed = false;
	try {
		fs.writeFileSync(tmp, new Uint8Array(await blob.arrayBuffer()));
		fs.renameSync(tmp, out);
		renamed = true;
		return out;
	} finally {
		if (!renamed) fs.rmSync(tmp, { force: true });
	}
}

const MAX_SAMPLE_BYTES = 5_000_000;

export function keepMadeSample(id: string, bytes: Uint8Array, contentType: string): void {
	if (!MADE.test(id)) throw new Error("Not a made sample");
	if (bytes.length < 500 || bytes.length > MAX_SAMPLE_BYTES) throw new Error("Not a sample");
	fs.mkdirSync(madeDir(), { recursive: true });
	const extension = MADE_TYPES[contentType.split(";", 1)[0].toLowerCase()] ?? ".m4a";
	const out = madeFile(id, extension);
	const tmp = `${out}.${process.pid}-${crypto.randomUUID()}`;
	let renamed = false;
	try {
		fs.writeFileSync(tmp, bytes);
		fs.renameSync(tmp, out);
		renamed = true;
	} finally {
		if (!renamed) fs.rmSync(tmp, { force: true });
	}
	for (const other of MADE_EXTENSIONS) if (other !== extension) fs.rmSync(madeFile(id, other), { force: true });
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
	const host = (req.headers.get("host") ?? "").toLowerCase();
	if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return Response.json({ error: "Request refused" }, { status: 403 });
	let id: string;
	try {
		id = decodeURIComponent((await ctx.params).id);
	} catch {
		return Response.json({ error: "Invalid voice sample id" }, { status: 400 });
	}
	if (id === "designs") return Response.json({ samples: bundledVoiceDesignCatalog() });
	if (id === "kept") return Response.json({ ids: fs.existsSync(madeDir()) ? fs.readdirSync(madeDir()).filter((f) => /\.(m4a|wav|mp3)$/.test(f)).map(madeId) : [] });
	let file: string | null = null;
	if (MADE.test(id)) file = existingMadeFile(id) ?? bundledMadeSample(id);
	else if (/^vd:[\w-]{2,160}$/.test(id)) file = bundledVoiceDesignSample(id.slice(3));
	else if (/^local:[\w-]{1,64}$/.test(id)) file = myVoice(id)?.path ?? null;
	else if (/^fx:[a-z]{2,20}$/.test(id)) file = await effectSample(id.slice(3));
	else if (/^el:[A-Za-z]{2,20}$/.test(id)) file = await elevenSample(id.slice(3));
	else if (/^lib:[a-z0-9-]{2,40}$/.test(id)) file = (await import("@/owngpu/voice-library-files")).librarySample(id.slice(4));
	else if (/^[a-z_]{2,20}$/.test(id)) file = readyVoice(id, "neutral")?.ref ?? null;
	if (!file || !fs.existsSync(file)) return Response.json({ error: "No sample for this voice" }, { status: 404 });
	return send(file, req.headers.get("range"), id.startsWith("local:"));
}

/** Keeps the sample made by a voice's first ▶ (its original audio type), for every project. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
	const host = (req.headers.get("host") ?? "").toLowerCase();
	if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || req.headers.get("x-studio") !== "1") return Response.json({ error: "Request refused" }, { status: 403 });
	let id: string;
	try {
		id = decodeURIComponent((await ctx.params).id);
	} catch {
		return Response.json({ error: "Invalid voice sample id" }, { status: 400 });
	}
	if (!MADE.test(id)) return Response.json({ error: "Not a made sample" }, { status: 400 });
	try {
		const bytes = await readLimitedBytes(req, MAX_SAMPLE_BYTES);
		keepMadeSample(id, bytes, req.headers.get("content-type") ?? "");
	} catch (error) {
		if (error instanceof RequestBodyTooLarge) return Response.json({ error: "Not a sample" }, { status: 413 });
		throw error;
	}
	return Response.json({ ok: true });
}
