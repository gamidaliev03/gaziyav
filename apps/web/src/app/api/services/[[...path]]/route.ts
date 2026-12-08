// Settings → Services for the page (the app's own window only, like the other local APIs):
//   GET  /api/services                 → { rows, options: {row: [...]}, use: {row: option id}, keys: {service: {key, hint}} }
//   POST /api/services/use   { row, option }  → the new state
//   POST /api/services/default { job, option } → the new state: Settings' default of a job («Defaults»)
//   POST /api/services/project { projectId: string|null, picks? } → the new state: the open project's own defaults
//   GET  /api/services/balance?service=<id> → { usd: null } (kept for older windows)
//   (the state also carries keyRows — «API keys» — and jobs — «Defaults» — and project: the open project's scope)
//   POST /api/services/check { service } | { option }  → { ok, ru, en }: one human line
//   GET  /api/services/model-voices[?model=<id>]  → { models: [{ id, title, platform, clone, languages, voices }] }: each speech
//        model's own ready voices and languages — the one list the pickers and Claude's connector read
//   GET  /api/services/voices          → { voices: [] }: no service has voices of its own here (a voice belongs to a voice model)
//   GET  /api/services/modal           → secret-free connection state, today's spend and the daily cap
//   POST /api/services/modal           → connect, check, disconnect, limit or a read-only replacement check
import fs from "node:fs";
import path from "node:path";
import { explain, StudioError } from "@/studio/server/errors";
import {
	HIDDEN_WITHOUT_KEY,
	isAbility,
	optionOf,
	optionsOf,
	ROWS,
	SERVICES,
} from "@/studio/server/providers/registry";
import {
	choose,
	chosen,
	keysReady,
	keysView,
	readChoices,
	serviceKeyView,
	usable,
} from "@/studio/server/providers/services";
import { checkFree, checkService } from "@/studio/server/providers/check";
import { emptyView } from "@/ai/empty";
import { generationBackend, saveGenerationBackend, selectFirstWaveSpeed } from "@/ai/backend-settings";
import { MODAL_BACKEND_VERSION, type GenerationBackendView } from "@/ai/generation-backend";
import { falModel, modelsFor } from "@/fal/models";
import { keysNow } from "@/fal/server";
import { languagesOf, voicesOf } from "@/fal/model-voices";
import { platformOf } from "@/wavespeed/voice-platforms";
import {
	jobRows,
	keyRows,
	setDefault,
	validPicks,
} from "@/studio/server/providers/defaults";
import { projectScope, setProjectScope } from "@/studio/server/project-scope";
import { studioHome } from "@/studio/server/settings";
import { assertModalConnection, ensureModalConnection, pendingModalPairing, promoteModalPairing, clearModalConnection, hasModalConnection, managedModalDailyLimit, modalAccountMark, modalConnection, modalSetupStage, modalTokenPair, saveManagedModalDailyLimit } from "@/modal/connection";
import { modalStats, setModalDailyLimit, syncModalVoicePresetSamples, verifyModalConnection } from "@/modal/provider";
import { scheduleModalSpendRecovery } from "@/modal/reconcile-spend";
import {
	DEFAULT_MODAL_DAILY_LIMIT,
	type ModalView,
	modalSpendView,
	parseModalDailyLimit,
	serviceCredential,
} from "@/settings/modal-shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path?: string[] }> };
const json = (data: unknown, status = 200) => Response.json(data, { status });

function forbidden(req: Request): Response | null {
	const host = (req.headers.get("host") ?? "").toLowerCase();
	if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host))
		return json({ error: "Request refused" }, 403);
	const origin = req.headers.get("origin");
	if (origin && origin !== `http://${host}`)
		return json({ error: "Request refused" }, 403);
	if (req.method !== "GET" && req.headers.get("x-studio") !== "1")
		return json({ error: "Request refused" }, 403);
	return null;
}

function state() {
	const saved = readChoices();
	return {
		rows: ROWS,
		services: SERVICES,
		options: Object.fromEntries(
			ROWS.map((r) => [
				r.id,
				optionsOf(r.id)
					.map((o) => ({ ...o, usable: usable(o) }))
					.filter(
						(o) =>
							!(o.provider && HIDDEN_WITHOUT_KEY.has(o.provider) && !o.usable),
					),
			]),
		),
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

const modalPreferencesFile = () =>
	path.join(studioHome(), "modal-preferences.json");
const hint = (value: string): string | null =>
	value.length >= 4 ? `…${value.slice(-4)}` : null;
const generationView = (): GenerationBackendView => ({
	backend: generationBackend(),
	waveSpeedKeyHint: serviceKeyView("wavespeed").hint,
});

function modalDailyLimit(): number {
	const managed = managedModalDailyLimit();
	if (managed !== undefined) return managed;
	try {
		const saved = JSON.parse(
			fs.readFileSync(modalPreferencesFile(), "utf8"),
		) as { dailyLimit?: unknown };
		const limit = parseModalDailyLimit(saved.dailyLimit);
		if (limit !== null) return limit;
	} catch {}
	return (
		parseModalDailyLimit(process.env.MODAL_DAILY_CAP_USD) ??
		DEFAULT_MODAL_DAILY_LIMIT
	);
}

function saveModalDailyLimit(dailyLimit: number): void {
	if (saveManagedModalDailyLimit(dailyLimit)) return;
	fs.mkdirSync(studioHome(), { recursive: true });
	const target = modalPreferencesFile();
	fs.writeFileSync(`${target}.tmp`, JSON.stringify({ dailyLimit }), {
		mode: 0o600,
	});
	fs.renameSync(`${target}.tmp`, target);
}

function modalView(
	ready = false,
	stats: Record<string, unknown> | null = null,
	checked?: Pick<ModalView, "version" | "models" | "modelReadiness">,
): ModalView {
	const pair = modalTokenPair();
	const connection = modalConnection();
	const local = MODAL_BACKEND_VERSION;
	const current = checked?.version;
	const updateAvailable = connection?.source === "managed" && local && current && /^\d+\.\d+\.\d+$/.test(current)
		? local.localeCompare(current, "en", { numeric: true }) > 0
		: false;
	const limit = modalDailyLimit();
	return {
		configured: hasModalConnection(),
		...pendingModalPairing(),
		setupStage: modalSetupStage(),
		deployed: !!connection,
		credentials: !!pair,
		billingAccount: pair && connection?.source === "managed" ? modalAccountMark(connection) ?? undefined : undefined,
		tokenIdHint: pair ? hint(pair.id) : null,
		tokenSecretHint: pair ? hint(pair.secret) : null,
		ready,
		...modalSpendView(stats, limit),
		...(checked?.version ? { version: checked.version } : {}),
		...(updateAvailable ? { updateAvailable: true } : {}),
		...(typeof checked?.models === "number" ? { models: checked.models } : {}),
		...(checked?.modelReadiness ? { modelReadiness: checked.modelReadiness } : {}),
	};
}

async function verifyModal(
	rawLimit: unknown,
	connect: boolean,
	redeploy: boolean,
): Promise<ModalView> {
	const dailyLimit =
		rawLimit === undefined ? modalDailyLimit() : parseModalDailyLimit(rawLimit);
	if (dailyLimit === null) throw new StudioError("Enter 0 or a daily limit of at least $0.01.");
	const connection = await ensureModalConnection({ dayCapUsd: dailyLimit, forceDeploy: redeploy, deployIfMissing: connect });
	const checked = await verifyModalConnection(connection);
	let stats = await modalStats(connection).catch((error) => {
		if (connect && rawLimit !== undefined) throw error;
		return null;
	});
	assertModalConnection(connection);
	if (connect && rawLimit !== undefined) {
		if (stats?.daily_cap_usd !== dailyLimit) {
			stats = await setModalDailyLimit(dailyLimit, connection);
			assertModalConnection(connection);
		}
		saveModalDailyLimit(dailyLimit);
	}
	if (connect) void syncModalVoicePresetSamples().catch(() => {});
	return modalView(true, stats, checked);
}

async function balanceOf(_service: string): Promise<number | null> {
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
		if (head === "modal") {
			void scheduleModalSpendRecovery();
			return json(modalView());
		}
		if (head === "modal-billing") {
			const pair = modalTokenPair();
			const connection = modalConnection();
			const account = connection?.source === "managed" ? modalAccountMark(connection) : null;
			if (!pair || !account) return json({ metered: null, billed: null });
			try {
				const { modalWorkspaceBilling } = await import("@/modal/manager");
				return json({ ...await modalWorkspaceBilling(pair), account });
			} catch (error) {
				return json({ metered: null, billed: null, account, error: explain(error) });
			}
		}
		if (head === "generation") return json(generationView());
		if (head === "wavespeed-account") {
			if (!serviceKeyView("wavespeed").key) return json({ balance: null, error: "Add your WaveSpeed API key." });
			const { checkWavespeedKey } = await import("@/wavespeed/server");
			const account = await checkWavespeedKey();
			return json(account.ok ? { balance: account.balance } : { balance: null, error: account.error });
		}
		if (head === "balance")
			return json({ usd: await balanceOf(String(q.get("service") ?? "")) });
		// Every speech model's own voices and languages — the ONE list the pickers and the connector read
		// (wavespeed/voice-platforms.ts): ?model=<id> gives one model, none gives all of them. A model lists its platform's
		// ready voices and no other platform's; `clone` says whether a voice can be added for it and for how much.
		if (head === "model-voices") {
			const ids = q.get("model")
				? [String(q.get("model"))]
				: modelsFor("tts", keysNow()).map((m) => m.id);
			return json({
				models: ids.map((id) => {
					const platform = platformOf(id);
					return {
						id,
						title: falModel(id)?.title ?? id,
						platform: platform?.id ?? null,
						platformTitle: platform?.title ?? null,
						clone: platform?.clone ? { usd: platform.clone.usd } : null,
						languages: languagesOf(id).map((l) => ({
							code: l.code,
							ru: l.ru,
							en: l.en,
						})),
						voices: voicesOf(id).map((v) => ({
							id: v.id,
							name: v.name,
							voice: v.voice,
						})),
					};
				}),
			});
		}
		// no «service» voices (svc:…) are offered anywhere: a voice is a ready voice of the picked voice model or one added for it
		if (head === "voices") return json({ voices: [] });
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return json(
			{ error: error instanceof StudioError ? error.message : explain(error) },
			400,
		);
	}
}

export async function POST(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const [head] = (await ctx.params).path ?? [];
	try {
		const body = (await req.json().catch(() => ({}))) as {
			row?: unknown;
			option?: unknown;
			service?: unknown;
			job?: unknown;
			projectId?: unknown;
			picks?: unknown;
			action?: unknown;
			backend?: unknown;
			redeploy?: unknown;
			dailyLimit?: unknown;
			key?: unknown;
			tokenId?: unknown;
			tokenSecret?: unknown;
			pending?: unknown;
		};
		await keysReady();
		if (head === "wavespeed-account") {
			const key = serviceCredential(body.key);
			if (!key) throw new StudioError("That doesn't look like a whole key. Copy it again.");
			const { checkWavespeedKey } = await import("@/wavespeed/server");
			const account = await checkWavespeedKey(key, req.signal);
			if (!account.ok) throw new StudioError(account.error);
			return json({ ok: true });
		}
		if (head === "generation") {
			if (body.action === "first-wavespeed-key") {
				if (serviceKeyView("wavespeed").key && !hasModalConnection() && !pendingModalPairing().pendingPairing) selectFirstWaveSpeed();
				return json(generationView());
			}
			if (body.backend !== "modal" && body.backend !== "wavespeed") throw new StudioError("Choose Modal or WaveSpeed.");
			saveGenerationBackend(body.backend);
			return json(generationView());
		}
		if (head === "modal") {
			const action = String(body.action ?? "check");
			if (action === "pair") {
				const dailyLimit = body.dailyLimit === undefined ? undefined : parseModalDailyLimit(body.dailyLimit);
				if (dailyLimit === null) throw new StudioError("Enter 0 or a daily limit of at least $0.01.");
				const { stats, ...checked } = await promoteModalPairing(String(body.pending ?? ""), dailyLimit);
				return json(modalView(true, stats, checked));
			}
			if (action === "verify-credentials") {
				const id = serviceCredential(body.tokenId);
				const secret = serviceCredential(body.tokenSecret);
				if (!id || !secret) throw new StudioError("That doesn't look like a whole key. Copy it again.");
				const { verifyModalCredentials } = await import("@/modal/manager");
				await verifyModalCredentials({ id, secret });
				return json({ ok: true });
			}
			if (action === "disconnect") {
				clearModalConnection();
				return json(modalView());
			}
			if (action === "limit") {
				const dailyLimit = parseModalDailyLimit(body.dailyLimit);
				if (dailyLimit === null) throw new StudioError("Enter 0 or a daily limit of at least $0.01.");
				const connection = modalConnection();
				if (!connection) {
					saveModalDailyLimit(dailyLimit);
					return json(modalView());
				}
				const stats = await setModalDailyLimit(dailyLimit, connection);
				assertModalConnection(connection);
				saveModalDailyLimit(dailyLimit);
				return json(modalView(true, stats));
			}
			if (action === "connect" || action === "check")
				return json(
					await verifyModal(
						body.dailyLimit,
						action === "connect",
						action === "connect" && body.redeploy === true,
					),
				);
			return json({ error: "Unknown request" }, 404);
		}
		if (head === "use") {
			if (!isAbility(body.row))
				throw new StudioError("This service isn't offered for that.");
			choose(body.row, String(body.option ?? "gaziyav"));
			return json(state());
		}
		if (head === "default") {
			setDefault(body.job, body.option);
			return json(state());
		}
		if (head === "project") {
			const id =
				typeof body.projectId === "string" && body.projectId
					? body.projectId
					: null;
			setProjectScope(
				id ? { projectId: id, picks: validPicks(body.picks) } : null,
			);
			return json(state());
		}
		if (head === "check") {
			if (typeof body.service === "string")
				return json(await checkService(body.service));
			const row = isAbility(body.row) ? body.row : null;
			const option = row ? optionOf(row, String(body.option ?? "")) : undefined;
			if (!row || !option)
				return json({
					ok: false,
					ru: "Такого варианта нет.",
					en: "There is no such option.",
				});
			if (option.provider) return json(await checkService(option.provider));
			if (option.id === "gaziyav" && option.keys.length) {
				const lines = await Promise.all(
					option.keys.map((k) => checkService(k)),
				);
				return json(lines.find((l) => l.ok) ?? lines[0]);
			}
			if (option.id === "gaziyav" && row === "translate")
				return json({
					ok: true,
				ru: "Работает через Gaziyav AI с помощником, подключённым в правой панели.",
				en: "Works through Gaziyav AI using the assistant connected in the right sidebar.",
				});
			if (
				option.id === "gaziyav" &&
				row !== "image-search" &&
				row !== "video-search" &&
				row !== "web-search"
			)
				return json({
					ok: true,
					ru: "Работает на этом Mac, без ключа.",
					en: "Works on this Mac, with no key.",
				});
			return json(
				await checkFree(
					option.id === "gaziyav"
						? row === "image-search" || row === "video-search"
							? "commons"
							: "wikipedia"
						: option.id,
				),
			);
		}
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return json(
			{ error: error instanceof StudioError ? error.message : explain(error) },
			400,
		);
	}
}
