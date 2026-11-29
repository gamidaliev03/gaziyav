// The sample a voice card plays (as CapCut plays a voice when you click it):
//   GET /api/voice-sample/<ready id>      → its own short recording (Resources/voices, neutral style)
//   GET /api/voice-sample/local:<id>      → the sample one of «My voices» was cloned from
//   GET /api/voice-sample/fx:<effect>     → a ready voice through that Voice changer effect (made once, then kept)
//   GET /api/voice-sample/made:<voice id> → the sample made by the voice's first ▶ (generate/voice-samples.ts); POST keeps it
//   GET /api/voice-sample/kept            → the voices whose made sample is kept
//   GET /api/voice-sample/el:<Name>       → ElevenLabs' own preview of that preset voice (fetched once, then kept)
import fs from "node:fs";
import path from "node:path";
import { VOICE_FILTERS } from "@/studio/server/audio-ai";
import { myVoice } from "@/studio/server/my-voices";
import { readyVoice } from "@/studio/server/ready-voices";
import { studioHome } from "@/studio/server/settings";
import { findTool, run } from "@/studio/server/tools";
import { ELEVEN_WITH_PREVIEW, elevenPreview } from "@/wavespeed/eleven-previews";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = { ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".aac": "audio/aac" };

function send(file: string) {
	return new Response(new Uint8Array(fs.readFileSync(file)), {
		headers: { "Content-Type": TYPES[path.extname(file).toLowerCase()] ?? "audio/mp4", "Cache-Control": "max-age=3600" },
	});
}

async function effectSample(effect: string): Promise<string | null> {
	const filter = VOICE_FILTERS[effect];
	const base = readyVoice("ryan", "neutral");
	if (!filter || !base) return null;
	const dir = path.join(studioHome(), "voice-fx-samples");
	const out = path.join(dir, `${effect}.m4a`);
	if (fs.existsSync(out)) return out;
	fs.mkdirSync(dir, { recursive: true });
	const tmp = path.join(dir, `${effect}.${process.pid}.m4a`);
	const r = await run(findTool("ffmpeg"), ["-y", "-v", "error", "-i", base.ref, "-af", `aresample=48000,${filter}`, "-c:a", "aac", "-b:a", "128k", tmp], { timeout: 60 });
	if (r.status !== 0 || !fs.existsSync(tmp)) return null;
	fs.renameSync(tmp, out);
	return out;
}

// «made:<model>|<voice>» (a sample per voice model, 28.11): the model id has «/», the key «|» — both allowed, the file
// name escapes them (a key the old pattern refused was made, paid and never kept: the owner, 29.11 «The sample wasn't kept»)
const MADE = /^made:[\w:.\/|-]{2,200}$/;
const madeDir = () => path.join(studioHome(), "voice-made-samples");
const madeFile = (id: string) => path.join(madeDir(), `${id.slice(5).replace(/[^\w.-]/g, (c) => `~${c.charCodeAt(0).toString(16)}~`)}.m4a`);
const madeId = (file: string) => `${file.replace(/\.m4a$/, "").replace(/~([0-9a-f]+)~/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))}`;

async function elevenSample(name: string): Promise<string | null> {
	if (!ELEVEN_WITH_PREVIEW.has(name)) return null;
	const dir = path.join(studioHome(), "voice-el-samples");
	const out = path.join(dir, `${name}.mp3`);
	if (fs.existsSync(out)) return out;
	const blob = await elevenPreview(name);
	if (!blob) return null;
	fs.mkdirSync(dir, { recursive: true });
	const tmp = path.join(dir, `${name}.${process.pid}.mp3`);
	fs.writeFileSync(tmp, new Uint8Array(await blob.arrayBuffer()));
	fs.renameSync(tmp, out);
	return out;
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
	const host = (req.headers.get("host") ?? "").toLowerCase();
	if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return Response.json({ error: "Request refused" }, { status: 403 });
	const id = decodeURIComponent((await ctx.params).id);
	if (id === "kept") return Response.json({ ids: fs.existsSync(madeDir()) ? fs.readdirSync(madeDir()).filter((f) => f.endsWith(".m4a")).map(madeId) : [] });
	let file: string | null = null;
	if (MADE.test(id)) file = madeFile(id);
	else if (/^local:[\w-]{1,64}$/.test(id)) file = myVoice(id)?.path ?? null;
	else if (/^fx:[a-z]{2,20}$/.test(id)) file = await effectSample(id.slice(3));
	else if (/^el:[A-Za-z]{2,20}$/.test(id)) file = await elevenSample(id.slice(3));
	else if (/^lib:[a-z0-9-]{2,40}$/.test(id)) file = (await import("@/owngpu/voice-library-files")).librarySample(id.slice(4));
	else if (/^[a-z_]{2,20}$/.test(id)) file = readyVoice(id, "neutral")?.ref ?? null;
	if (!file || !fs.existsSync(file)) return Response.json({ error: "No sample for this voice" }, { status: 404 });
	return send(file);
}

/** Keeps the sample made by a voice's first ▶ (its bytes; MP4/AAC from the voice job), for every project. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
	const host = (req.headers.get("host") ?? "").toLowerCase();
	if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || req.headers.get("x-studio") !== "1") return Response.json({ error: "Request refused" }, { status: 403 });
	const id = decodeURIComponent((await ctx.params).id);
	if (!MADE.test(id)) return Response.json({ error: "Not a made sample" }, { status: 400 });
	const bytes = new Uint8Array(await req.arrayBuffer());
	if (bytes.length < 500 || bytes.length > 5_000_000) return Response.json({ error: "Not a sample" }, { status: 400 });
	fs.mkdirSync(madeDir(), { recursive: true });
	const out = madeFile(id);
	const tmp = `${out}.${process.pid}`;
	fs.writeFileSync(tmp, bytes);
	fs.renameSync(tmp, out);
	return Response.json({ ok: true });
}
