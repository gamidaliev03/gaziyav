import { checkKey, chooseModel, falBalance, globalChoices, keyHint, keysNow, modelChoices, spent } from "@/fal/server";
import { chosenModel, FAL_TASKS, type FalTask, modelsFor } from "@/fal/models";
import { explain, StudioError } from "@/studio/server/errors";
import { fetchModalVoicePreset, getModalVoiceJob, hasModalKey, listModalVoicePresets, makeModalVoicePresetSample } from "@/modal/provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };
const json = (data: unknown, status = 200) => Response.json(data, { status });
const none = { key: false, hint: null, spent: { total: 0, byTask: {} } };

function forbidden(req: Request): Response | null {
	const host = (req.headers.get("host") ?? "").toLowerCase();
	if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return json({ error: "Request refused" }, 403);
	const origin = req.headers.get("origin");
	if (origin && origin !== `http://${host}`) return json({ error: "Request refused" }, 403);
	if (req.method !== "GET" && req.headers.get("x-studio") !== "1") return json({ error: "Request refused" }, 403);
	return null;
}

function status() {
	const choices = modelChoices();
	const keys = keysNow();
	return {
		key: (keys.backend === "wavespeed" ? keys.wavespeed : keys.modal) === true,
		backend: keys.backend,
		modal: keys.modal,
		wavespeed: keys.wavespeed,
		hint: keyHint(),
		choices: Object.fromEntries(FAL_TASKS.map((task) => [task.id, chosenModel(task.id, choices, keys).id])),
		appChoices: Object.fromEntries(FAL_TASKS.map((task) => [task.id, chosenModel(task.id, globalChoices(), keys).id])),
		models: FAL_TASKS.filter((task) => task.id !== "llm").flatMap((task) => modelsFor(task.id, keys)),
		spent: spent(),
		kie: none,
		argo: none,
		empty: {},
	};
}

export async function GET(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const [head] = (await ctx.params).path;
	try {
		if (head === "status") return json(status());
		if (head === "voice-presets") {
			const query = new URL(req.url).searchParams;
			const job = query.get("job");
			if (job) return json(await getModalVoiceJob(job));
			const sample = query.get("sample");
			if (sample) return await fetchModalVoicePreset(sample);
			// Without Modal there are no presets, and that is not a failure: the picker keeps the voices it ships with.
			if (!hasModalKey()) return json({ total: 0, items: [] });
			return json(await listModalVoicePresets(query.get("language") === "russian" ? "russian" : "english"));
		}
		if (head === "balance") return json({ balance: await falBalance() });
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return json({ error: explain(error) }, 400);
	}
}

export async function POST(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const [head] = (await ctx.params).path;
	try {
		if (head === "check") return json(await checkKey());
		if (head === "voice-presets") {
			if (keysNow().backend === "wavespeed") throw new StudioError("Voice samples are available from the bundled library.");
			const body = (await req.json()) as { preset?: string };
			return json(await makeModalVoicePresetSample(String(body.preset ?? "")));
		}
		if (head === "model") {
			const body = (await req.json()) as { task?: string; id?: string };
			const task = FAL_TASKS.find((item) => item.id === body.task)?.id as FalTask | undefined;
			const id = String(body.id ?? "").trim();
			if (!task || !id) throw new StudioError("Pick a model.");
			if (task !== "llm" && !modelsFor(task, keysNow()).some((model) => model.id === id)) throw new StudioError("This model isn't offered for that.");
			if (task === "llm") throw new StudioError("Choose the text agent in its own settings.");
			chooseModel(task, id);
			return json(status());
		}
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return json({ error: error instanceof StudioError ? error.message : explain(error) }, 400);
	}
}
