// Settings → Services for the page (the app's own window only, like the other local APIs):
//   GET  /api/services                 → { rows, options: {row: [...]}, use: {row: option id}, keys: {service: {key, hint}} }
//   POST /api/services/use   { row, option }  → the new state
//   POST /api/services/default { job, option } → the new state: Settings' default of a job («Defaults»)
//   POST /api/services/project { projectId: string|null, picks? } → the new state: the open project's own defaults
//   GET  /api/services/balance?service=wavespeed|kie → { usd: number|null }
//   (the state also carries keyRows — «API keys» — and jobs — «Defaults» — and project: the open project's scope)
//   POST /api/services/check { service } | { option }  → { ok, ru, en }: one human line
//   GET  /api/services/model-voices[?model=<id>]  → { models: [{ id, title, platform, clone, languages, voices }] }: each speech
//        model's own ready voices and languages — the one list the pickers and Claude's connector read
//   GET  /api/services/voices          → { voices: [] }: no service has voices of its own here (a voice belongs to a voice model)
import { explain, StudioError } from "@/studio/server/errors";
import { HIDDEN_WITHOUT_KEY, isAbility, optionOf, optionsOf, ROWS, SERVICES } from "@/studio/server/providers/registry";
import { choose, chosen, keysReady, keysView, readChoices, serviceKey, usable } from "@/studio/server/providers/services";
import { checkFree, checkService } from "@/studio/server/providers/check";
import { emptyView } from "@/ai/empty";
import { falModel, modelsFor } from "@/fal/models";
import { languagesOf, voicesOf } from "@/fal/model-voices";
import { platformOf } from "@/wavespeed/voice-platforms";
import { jobRows, keyRows, setDefault, validPicks } from "@/studio/server/providers/defaults";
import { projectScope, setProjectScope } from "@/studio/server/project-scope";
import { wavespeedBalance } from "@/wavespeed/server";
import { kieCredits } from "@/kie/server";
import { CREDIT_USD } from "@/kie/catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path?: string[] }> };
const json = (data: unknown, status = 200) => Response.json(data, { status });

function forbidden(req: Request): Response | null {
	const host = (req.headers.get("host") ?? "").toLowerCase();
	if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return json({ error: "Request refused" }, 403);
	const origin = req.headers.get("origin");
	if (origin && origin !== `http://${host}`) return json({ error: "Request refused" }, 403);
	if (req.method !== "GET" && req.headers.get("x-studio") !== "1") return json({ error: "Request refused" }, 403);
	return null;
}

function state() {
	const saved = readChoices();
	return {
		rows: ROWS,
		services: SERVICES,
		options: Object.fromEntries(ROWS.map((r) => [r.id, optionsOf(r.id).map((o) => ({ ...o, usable: usable(o) })).filter((o) => !(o.provider && HIDDEN_WITHOUT_KEY.has(o.provider) && !o.usable))])),
		// What each row is set to (his choice, kept even while its key is out), and what it runs on now.
		use: Object.fromEntries(ROWS.map((r) => [r.id, saved[r.id] ?? "gaziyav"])),
		live: Object.fromEntries(ROWS.map((r) => [r.id, chosen(r.id).id])),
		keys: keysView(),
		// a service whose account had no money left (cleared by a run that works, a new key or a check)
		empty: emptyView(),
		keyRows: keyRows(),
		jobs: jobRows(),
		project: projectScope(),
	};
}

/** A balance in dollars, where the service reports one (null: no key, no answer). */
async function balanceOf(service: string): Promise<number | null> {
	if (!serviceKey(service)) return null;
	try {
		if (service === "wavespeed") return await wavespeedBalance();
		if (service === "kie") return (await kieCredits()) * CREDIT_USD;
	} catch {}
	return null;
}

export async function GET(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const [head] = (await ctx.params).path ?? [];
	const q = new URL(req.url).searchParams;
	try {
		await keysReady();
		if (!head) return json(state());
		if (head === "balance") return json({ usd: await balanceOf(String(q.get("service") ?? "")) });
		// Every speech model's own voices and languages — the ONE list the pickers and the connector read
		// (wavespeed/voice-platforms.ts): ?model=<id> gives one model, none gives all of them. A model lists its platform's
		// ready voices and no other platform's; `clone` says whether a voice can be added for it and for how much.
		if (head === "model-voices") {
			const ids = q.get("model") ? [String(q.get("model"))] : [...new Set(modelsFor("tts").map((m) => m.id))];
			return json({
				models: ids.map((id) => {
					const platform = platformOf(id);
					return {
						id,
						title: falModel(id)?.title ?? id,
						platform: platform?.id ?? null,
						platformTitle: platform?.title ?? null,
						clone: platform?.clone ? { usd: platform.clone.usd } : null,
						languages: languagesOf(id).map((l) => ({ code: l.code, ru: l.ru, en: l.en })),
						voices: voicesOf(id).map((v) => ({ id: v.id, name: v.name, voice: v.voice })),
					};
				}),
			});
		}
		// no «service» voices (svc:…) are offered anywhere: a voice is a ready voice of the picked voice model or one added for it
		if (head === "voices") return json({ voices: [] });
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return json({ error: error instanceof StudioError ? error.message : explain(error) }, 400);
	}
}

export async function POST(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const [head] = (await ctx.params).path ?? [];
	try {
		const body = (await req.json().catch(() => ({}))) as { row?: unknown; option?: unknown; service?: unknown; job?: unknown; projectId?: unknown; picks?: unknown };
		await keysReady();
		if (head === "use") {
			if (!isAbility(body.row)) throw new StudioError("This service isn't offered for that.");
			choose(body.row, String(body.option ?? "gaziyav"));
			return json(state());
		}
		if (head === "default") {
			setDefault(body.job, body.option);
			return json(state());
		}
		if (head === "project") {
			const id = typeof body.projectId === "string" && body.projectId ? body.projectId : null;
			setProjectScope(id ? { projectId: id, picks: validPicks(body.picks) } : null);
			return json(state());
		}
		if (head === "check") {
			if (typeof body.service === "string") return json(await checkService(body.service));
			const row = isAbility(body.row) ? body.row : null;
			const option = row ? optionOf(row, String(body.option ?? "")) : undefined;
			if (!row || !option) return json({ ok: false, ru: "Такого варианта нет.", en: "There is no such option." });
			if (option.provider) return json(await checkService(option.provider));
			if (option.id === "gaziyav" && option.keys.length) {
				const lines = await Promise.all(option.keys.map((k) => checkService(k)));
				return json(lines.find((l) => l.ok) ?? lines[0]);
			}
			if (option.id === "gaziyav" && row === "translate") return json({ ok: true, ru: "Работает через Gaziyav AI — Claude из чата.", en: "Works through Gaziyav AI — the chat's Claude." });
			if (option.id === "gaziyav" && row !== "image-search" && row !== "video-search" && row !== "web-search") return json({ ok: true, ru: "Работает на этом Mac, без ключа.", en: "Works on this Mac, with no key." });
			return json(await checkFree(option.id === "gaziyav" ? (row === "image-search" || row === "video-search" ? "commons" : "wikipedia") : option.id));
		}
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return json({ error: error instanceof StudioError ? error.message : explain(error) }, 400);
	}
}
