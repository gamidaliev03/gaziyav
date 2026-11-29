// The own card (docs/OWN-GPU.md §8, §11) on the app's own server:
//   GET  /api/own/status    → { key, hint, machine (MachineView), balance, prefs, todayUsd, lastSession, flight, flightUsd, proven }
//   POST /api/own/start     { cls? }  → warm up by hand («Start now»); answers when the card is ready, or with its sentence
//   POST /api/own/release   → «Give back»
//   POST /api/own/prefs     { card?, hosts?, idleMinutes?, dayCapUsd? } → the row's settings
//   POST /api/own/check     → the key: its balance and whether it may manage instances
//   POST /api/own/flight    → the flight («Check»): starts, answers at once; its three lines come in status
//   POST /api/own/card      { name | null } → the card for this project (the list shown on ON)
//   POST /api/own/switch    { on } → the charging switch: on = a card is started now; off = destroyed and confirmed gone
//   POST /api/own/wake      → the shell's ping after the server started (the sweep, the take-back after a restart)
import { explain } from "@/studio/server/errors";
import { checkKey, forgetModels, makeVoiceLibrary, pauseCard, snooze, inviteLine, prefs, release, setCard, setPrefs, startFlight, status, switchCharging, wakeUp, warmUp } from "@/owngpu";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };

const json = (data: unknown, status = 200) => Response.json(data, { status });

// Same guard as /api/studio: only the app's own window (and the shell on loopback); writes must carry X-Studio.
function forbidden(req: Request): Response | null {
	const host = (req.headers.get("host") ?? "").toLowerCase();
	if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return json({ error: "Request refused" }, 403);
	const origin = req.headers.get("origin");
	if (origin && origin !== `http://${host}`) return json({ error: "Request refused" }, 403);
	if (req.method !== "GET" && req.headers.get("x-studio") !== "1") return json({ error: "Request refused" }, 403);
	return null;
}

/**
 * POST /api/own/try { model, input, files?: { <input>: <absolute path under the temp folder> }, output?, timeoutSeconds? }
 * One own-card job outside any project (the own-card engineer's proof that a model works on a real card): the files are
 * sent like a tool's, the result lands in a temp folder; a failure answers with the card's own log tail. Nothing of a
 * project is read or written. The card must be ON (the switch), as for any job.
 */
async function tryModel(body: Record<string, unknown>, signal: AbortSignal) {
	const fs = await import("node:fs");
	const os = await import("node:os");
	const path = await import("node:path");
	const { runOwn, uploadToOwn, fetchOwnResult } = await import("@/owngpu/provider");
	const model = String(body.model ?? "");
	if (!/^own\/[\w.#-]+$/.test(model)) return { ok: false, error: "model" };
	const input = { ...((body.input as Record<string, unknown>) ?? {}) };
	const tmp = fs.realpathSync(os.tmpdir());
	for (const [k, f] of Object.entries((body.files as Record<string, string>) ?? {})) {
		const real = (() => {
			try {
				return fs.realpathSync(String(f));
			} catch {
				return "";
			}
		})();
		if (!real || !(real.startsWith(`${tmp}/`) || real.startsWith("/private/tmp/")) || !fs.statSync(real).isFile()) return { ok: false, error: `file ${k}` };
		input[k] = await uploadToOwn(real, signal);
	}
	const output = body.output === "image" || body.output === "audio" ? body.output : "video";
	const t0 = Date.now();
	const stages: string[] = [];
	try {
		const answer = await runOwn(model, input, output, {
			signal,
			timeoutSeconds: Number(body.timeoutSeconds) || 1500,
			onStatus: (s: string) => {
				if (stages.at(-1) !== s) stages.push(s);
			},
		} as Parameters<typeof runOwn>[3]);
		const urls = [answer.video?.url, answer.audio?.url, answer.image?.url, ...(answer.images ?? []).map((x) => x.url)].filter((u): u is string => !!u);
		const dir = fs.mkdtempSync(path.join(tmp, "gz-own-try-"));
		const files: string[] = [];
		for (const [i, u] of urls.entries()) files.push(await fetchOwnResult(u, path.join(dir, `${i}.${output === "image" ? "png" : output === "audio" ? "wav" : "mp4"}`), signal));
		return { ok: true, model, seconds: Math.round((Date.now() - t0) / 1000), files, stages: stages.slice(-12) };
	} catch (error) {
		const log = await (await import("@/owngpu")).cardLog(120).catch(() => null);
		return { ok: false, model, seconds: Math.round((Date.now() - t0) / 1000), error: explain(error), stages: stages.slice(-12), log };
	}
}

export async function GET(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const route = (await ctx.params).path.join("/");
	try {
		if (route === "status") return json(await status({ fresh: new URL(req.url).searchParams.get("fresh") === "1" }));
		if (route === "card-log") return json(await (await import("@/owngpu")).cardLog(Number(new URL(req.url).searchParams.get("lines")) || 300));
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return json({ error: explain(error) }, 400);
	}
}

export async function POST(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const route = (await ctx.params).path.join("/");
	try {
		const body = ((await req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
		if (route === "try") return json(await tryModel(body, req.signal));
		if (route === "start") {
			const cls = ["light", "fast", "big"].includes(String(body.cls)) ? (body.cls as "light" | "fast" | "big") : "fast";
			await warmUp(cls);
			return json({ ok: true, ...(await status()) });
		}
		if (route === "release") {
			await release("user");
			return json({ ok: true, ...(await status()) });
		}
		if (route === "prefs") {
			setPrefs(body);
			return json({ ok: true, prefs: prefs() });
		}
		if (route === "check") return json(await checkKey());
		if (route === "flight") return json(await startFlight());
		if (route === "invite") return json(await inviteLine(typeof body.name === "string" ? body.name : ""));
		if (route === "switch") return json({ ...(await switchCharging(body.on === true)), ...(await status()) });
		// the card picked in the list shown on ON (remembered for the open project); null: the app's choice
		if (route === "voice-library/make")
			return json(await makeVoiceLibrary({ ids: Array.isArray(body.ids) ? body.ids.map(String) : undefined, signal: req.signal, ...(typeof body.shipTo === "string" ? { shipTo: body.shipTo } : {}) }));
		if (route === "pause") {
			await pauseCard();
			return json(await status());
		}
		if (route === "snooze") {
			snooze();
			return json(await status());
		}
		if (route === "forget-models") return json({ ...(await forgetModels()), ...(await status()) });
		if (route === "card") {
			await setCard(typeof body.name === "string" && body.name ? body.name : null);
			return json(await status());
		}
		if (route === "wake") return json({ ok: true, machine: wakeUp() });
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return json({ error: explain(error) }, 400);
	}
}
