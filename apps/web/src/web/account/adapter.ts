// Browser account/model settings behind the app's existing /api/fal response shape. Execution and connection checks use
// only the same-origin Modal proxy; this module has no account host, credential field or provider-key storage.
import { apiOf, chosenModel, FAL_TASKS, type FalTask, modelsFor } from "@/fal/models";
import { failure, json, jsonBody, matches, pageLang, type Route } from "../answer";
import type { WebAiAdapter } from "../lipsync/adapter";
import type { Provider } from "../lipsync/provider";
import { type Lang, say, WebLipError } from "../lipsync/sentences";
import { migrateModelId } from "../models";

export const CHOICES_SLOT = "gz-web-fal-models";
const KEYS = { modal: true, fal: false, wavespeed: false, kie: false, argo: false } as const;

type KV = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const store = (): KV | null => {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
};

/** Saved picks migrate to exact Modal ids. Unknown hosted ids are explicitly dropped, never submitted to the proxy. */
export function readChoices(kv: KV | null = store()): Partial<Record<FalTask, string>> {
	let saved: Record<string, unknown>;
	try {
		const parsed = JSON.parse(kv?.getItem(CHOICES_SLOT) ?? "{}") as unknown;
		saved = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
	} catch {
		saved = {};
	}
	const out: Partial<Record<FalTask, string>> = {};
	for (const { id: task } of FAL_TASKS) {
		const value = typeof saved[task] === "string" ? saved[task] : "";
		if (!value) continue;
		if (task === "llm") {
			if (/^[\w.-]+\/[\w.:-]+$/.test(value)) out[task] = value;
			continue;
		}
		const migrated = migrateModelId(value, task);
		if (migrated) out[task] = migrated;
	}
	try {
		if (JSON.stringify(saved) !== JSON.stringify(out)) kv?.setItem(CHOICES_SLOT, JSON.stringify(out));
	} catch {}
	return out;
}

const ROUTES: Route[] = [
	["GET", /^\/api\/fal\/status$/],
	["GET", /^\/api\/fal\/balance$/],
	["POST", /^\/api\/fal\/model$/],
	["POST", /^\/api\/fal\/check$/],
];

export function createAccount(d: { provider: Provider; kv?: KV | null; lang?: () => Lang }) {
	const kv = d.kv === undefined ? store() : d.kv;
	const lang = d.lang ?? pageLang;
	const choices = () => readChoices(kv);
	const none = { key: false, hint: null, spent: { total: 0, byTask: {} } };

	async function status() {
		const connection = await d.provider.statusConnection().catch((error: unknown) => ({ connected: false, name: "Gaziyav Modal", error: (error as Error)?.message || "Modal is not reachable." }));
		const picks = choices();
		return {
			key: connection.connected,
			hint: null,
			choices: Object.fromEntries(FAL_TASKS.map((t) => [t.id, t.id === "llm" ? chosenModel(t.id, picks, KEYS).id : migrateModelId(picks[t.id] ?? "", t.id) ?? modelsFor(t.id, KEYS)[0]?.id ?? ""])),
			models: FAL_TASKS.filter((task) => task.id !== "llm").flatMap((task) => modelsFor(task.id, KEYS)),
			spent: { total: 0, byTask: {} },
			kie: none,
			argo: none,
			empty: {},
		};
	}

	async function choose(b: { task?: string; id?: string }) {
		const task = FAL_TASKS.find((t) => t.id === b.task)?.id;
		const id = String(b.id ?? "").trim();
		if (!task || !id || task === "llm") throw new WebLipError("web.bad_model");
		const migrated = migrateModelId(id, task);
		const model = migrated ? modelsFor(task, KEYS).find((item) => item.id === migrated) : undefined;
		if (!model || apiOf(model) !== "modal") throw new WebLipError("web.model_app_only");
		try {
			kv?.setItem(CHOICES_SLOT, JSON.stringify({ ...choices(), [task]: migrated }));
		} catch {}
		return status();
	}

	async function check(): Promise<{ ok: boolean; error?: string }> {
		try {
			const connection = await d.provider.statusConnection();
			if (!connection.connected) return { ok: false, error: say("web.no_key", lang()) };
			return await d.provider.checkConnection();
		} catch (error) {
			return { ok: false, error: (error as Error)?.message || say("web.network", lang()) };
		}
	}

	const adapter: WebAiAdapter = {
		handles: (path, method) => matches(ROUTES, path, method),
		async answer(path, init) {
			const head = path.split("?")[0].split("/")[3];
			try {
				if (head === "status") return json(await status());
				if (head === "balance") return json({ balance: null });
				if (head === "model") return json(await choose(await jsonBody(init)));
				if (head === "check") return json(await check());
				return json({ error: "Unknown request" }, 404);
			} catch (error) {
				return failure(error, lang());
			}
		},
	};
	return { adapter, choices, status };
}

export type Account = ReturnType<typeof createAccount>;
