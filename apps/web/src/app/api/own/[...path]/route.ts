import { explain, StudioError } from "@/studio/server/errors";
import { fetchModalResult, runModal, uploadToModal } from "@/modal/provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };
const json = (data: unknown, status = 200) => Response.json(data, { status });
const retired = () => json({ error: "The own-card provider was replaced by the single Modal connection." }, 410);

function forbidden(req: Request): Response | null {
	const host = (req.headers.get("host") ?? "").toLowerCase();
	if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return json({ error: "Request refused" }, 403);
	const origin = req.headers.get("origin");
	if (origin && origin !== `http://${host}`) return json({ error: "Request refused" }, 403);
	if (req.method !== "GET" && req.headers.get("x-studio") !== "1") return json({ error: "Request refused" }, 403);
	return null;
}

async function tryModel(body: Record<string, unknown>, signal: AbortSignal) {
	const crypto = await import("node:crypto");
	const fs = await import("node:fs");
	const os = await import("node:os");
	const path = await import("node:path");
	const model = String(body.model ?? "");
	if (!/^(?:own|modal)\/[\w./#-]+$/.test(model)) return { ok: false, error: "model" };
	const input = { ...((body.input as Record<string, unknown>) ?? {}) };
	const tmp = fs.realpathSync(os.tmpdir());
	for (const [key, value] of Object.entries((body.files as Record<string, string>) ?? {})) {
		let real = "";
		try { real = fs.realpathSync(String(value)); } catch {}
		if (!real || !(real.startsWith(`${tmp}/`) || real.startsWith("/private/tmp/")) || !fs.statSync(real).isFile()) return { ok: false, error: `file ${key}` };
		input[key] = await uploadToModal(real, signal);
	}
	const output = body.output === "image" || body.output === "audio" ? body.output : "video";
	const started = Date.now();
	const stages: string[] = [];
	let directory: string | null = null;
	try {
		const answer = await runModal(model, input, output, {
			signal,
			timeoutSeconds: Number(body.timeoutSeconds) || 1200,
			resumeKey: typeof body.resumeKey === "string" ? body.resumeKey : undefined,
			onStatus: (stage) => { if (stages.at(-1) !== stage) stages.push(stage); },
		});
		const urls = [answer.video?.url, answer.audio?.url, answer.image?.url, ...(answer.images ?? []).map((item) => item.url)].filter((url): url is string => !!url);
		directory = fs.mkdtempSync(path.join(tmp, "gz-modal-try-"));
		const files: string[] = [];
		for (const [index, url] of urls.entries()) {
			const dest = path.join(directory, `${index}.${output === "image" ? "png" : output === "audio" ? "wav" : "mp4"}`);
			const part = `${dest}.${process.pid}-${crypto.randomUUID()}.part`;
			try {
				await fetchModalResult(url, part, signal);
				fs.renameSync(part, dest);
			} finally {
				fs.rmSync(part, { force: true });
			}
			files.push(dest);
		}
		return { ok: true, model, seconds: Math.round((Date.now() - started) / 1000), files, stages: stages.slice(-12), usd: answer.usd };
	} catch (error) {
		if (directory) fs.rmSync(directory, { recursive: true, force: true });
		return { ok: false, model, seconds: Math.round((Date.now() - started) / 1000), error: explain(error), stages: stages.slice(-12) };
	}
}

export async function GET(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const route = (await ctx.params).path.join("/");
	if (route === "status") {
		// The own card is retired: the one Modal connection replaced it. The answer says so instead of inventing a
		// machine that is off, a balance and a day's spend.
		return json({
			key: false,
			machine: { state: "off" },
			balance: null,
			prefs: {},
			keyState: { ok: false, words: "The own card was replaced by the single Modal connection: Settings → Services." },
		});
	}
	return retired();
}

export async function POST(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const route = (await ctx.params).path.join("/");
	if (route !== "try") return retired();
	try {
		const body = ((await req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
		return json(await tryModel(body, req.signal));
	} catch (error) {
		return json({ error: error instanceof StudioError ? error.message : explain(error) }, 400);
	}
}
