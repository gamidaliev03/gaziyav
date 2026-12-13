import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { parseModalDailyLimit, parseStrictModalDailyLimit } from "@/settings/modal-shared";
import {
	canonicalModalIdempotencyKey,
	fetchModalResult,
	ModalTerminalError,
	runModal,
	setModalDailyLimit,
} from "../provider";

// Load modal-studio/web/connection.js directly as ES module (vanilla JS shared with browser).
const connectionModPath = path.resolve(import.meta.dir, "../../../../../modal-studio/web/connection.js");

interface WebConnectionError extends Error {
	code?: string;
	status?: number;
}

interface WebConnectionClient {
	base: string;
	key: string;
	get: (path: string, options?: RequestInit) => Promise<unknown>;
	post: (path: string, body: unknown, options?: RequestInit) => Promise<unknown>;
}

interface WebDraftResult {
	ok: boolean;
	stale: boolean;
	error?: WebConnectionError;
}

interface WebConnectionController {
	getSettings: () => { base: string; key: string };
	getRevision: () => number;
	activeClient: () => WebConnectionClient;
	cachedMediaUrl: (asset: { rel?: string; url?: string }, action?: string) => string;
	resolveMediaUrl: (asset: { rel?: string; url?: string }, action?: string, opts?: { forceRefresh?: boolean; signal?: AbortSignal }) => Promise<string>;
	revokeGrants: (opts?: { grantId?: string | null; all?: boolean }) => Promise<unknown>;
	testDraft: (draft: { base: string; key: string }, opts?: { confirmKeyOnOriginChange?: boolean }) => Promise<WebDraftResult>;
	saveDraft: (draft: { base: string; key: string }, opts?: { confirmKeyOnOriginChange?: boolean }) => Promise<WebDraftResult>;
}

interface ConnectionModule {
	LS_SETTINGS: string;
	readStoredSettings: (storage: Storage) => { base: string; legacyKey: string; hasLegacyStoredKey: boolean };
	sanitizeGraphPayload: (payload: unknown) => unknown;
	createConnectionController: (opts: {
		initialSettings?: { base: string; key: string };
		storage?: Storage | null;
		fetchImpl?: typeof fetch;
		currentOrigin?: string;
		onCommit?: (committed: { settings: { base: string; key: string }; health?: unknown; catalog: { models: Array<{ id: string }> } }) => void;
	}) => WebConnectionController;
}

async function loadWebConnection(): Promise<ConnectionModule> {
	return (await import(connectionModPath)) as ConnectionModule;
}

function loadDesktopProviderKeysValidators() {
	const target = path.resolve(import.meta.dir, "../../../../../desktop/modules/provider-keys.js");
	const source = fs.readFileSync(target, "utf8");
	const mod = { exports: {} as Record<string, unknown> };
	const stubRequire = (specifier: string) => {
		if (specifier === "node:fs") return fs;
		if (specifier === "node:crypto") return crypto;
		if (specifier === "node:path") return path;
		if (specifier === "electron") {
			return {
				app: { getPath: () => os.tmpdir() },
				ipcMain: { handle: () => {} },
				safeStorage: {
					isEncryptionAvailable: () => false,
					encryptString: (s: string) => Buffer.from(s),
					decryptString: (b: Buffer) => b.toString(),
				},
			};
		}
		if (specifier === "./seal") {
			return { make: () => ({ read: () => null, write: () => {} }) };
		}
		throw new Error(`Unexpected require in provider-keys.js: ${specifier}`);
	};
	const wrapper = vm.runInNewContext(`(function(exports, require, module, __filename, __dirname) {\n${source}\n})`, {
		Buffer,
		console,
		process,
	});
	wrapper(mod.exports, stubRequire, mod, target, path.dirname(target));
	return mod.exports as {
		validDailyLimit: (value: unknown) => boolean;
		parseDailyLimit: (value: unknown) => number | null;
	};
}

class MemoryStorage implements Storage {
	private map = new Map<string, string>();
	get length() {
		return this.map.size;
	}
	clear() {
		this.map.clear();
	}
	key(index: number) {
		return [...this.map.keys()][index] ?? null;
	}
	getItem(key: string) {
		return this.map.get(key) ?? null;
	}
	setItem(key: string, value: string) {
		this.map.set(key, String(value));
	}
	removeItem(key: string) {
		this.map.delete(key);
	}
	dump() {
		return Object.fromEntries(this.map.entries());
	}
}

describe("SVC-08: strict shared money contract across modal-shared, desktop provider-keys, and modal provider", () => {
	test("rejects booleans, non-finite values, negative values, underflow, and fractional cents consistently", () => {
		const desktop = loadDesktopProviderKeysValidators();
		const invalidValues: unknown[] = [
			false,
			true,
			null,
			undefined,
			"",
			"abc",
			0.003,
			"0.003",
			0.805,
			"0.805",
			1.239,
			-0.01,
			-1,
			-0,
			"-0",
			"0x10",
			"1e-324",
			Number.NaN,
			Number.POSITIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
			1e20,
			{ unlimited: false },
			{ unlimited: true, daily_cap_usd: 1 },
		];
		for (const value of invalidValues) {
			expect(parseStrictModalDailyLimit(value)).toBeNull();
			expect(desktop.validDailyLimit(value)).toBe(false);
			if (typeof value !== "object" || value === null || !(value as { unlimited?: unknown }).unlimited) {
				expect(desktop.parseDailyLimit(value)).toBeNull();
			}
		}

		// Valid exact cents and explicit unlimited choice
		expect(parseStrictModalDailyLimit(0.8)).toEqual({ mode: "capped", cents: 80, usd: 0.8, unlimited: false });
		expect(parseStrictModalDailyLimit("0.80")).toEqual({ mode: "capped", cents: 80, usd: 0.8, unlimited: false });
		expect(parseStrictModalDailyLimit(12.5)).toEqual({ mode: "capped", cents: 1250, usd: 12.5, unlimited: false });
		expect(parseStrictModalDailyLimit(0)).toEqual({ mode: "unlimited", cents: 0, usd: 0, unlimited: true });
		expect(parseStrictModalDailyLimit({ unlimited: true })).toEqual({ mode: "unlimited", cents: 0, usd: 0, unlimited: true });

		expect(desktop.validDailyLimit(0.8)).toBe(true);
		expect(desktop.validDailyLimit(12.5)).toBe(true);
		expect(desktop.validDailyLimit(0)).toBe(true);
		expect(desktop.parseDailyLimit({ unlimited: true })).toBe(0);

		// Legacy parseModalDailyLimit still rejects booleans, negative zero, hex, underflow, unsafe numbers
		expect(parseModalDailyLimit(false)).toBeNull();
		expect(parseModalDailyLimit(true)).toBeNull();
		expect(parseModalDailyLimit(-0)).toBeNull();
		expect(parseModalDailyLimit("-0")).toBeNull();
		expect(parseModalDailyLimit("0x10")).toBeNull();
		expect(parseModalDailyLimit(0.003)).toBeNull();
		expect(parseModalDailyLimit(1e20)).toBeNull();
	});

	test("setModalDailyLimit blocks malformed or fractional-cent values before any HTTP request and supports explicit unlimited", async () => {
		const seenBodies: unknown[] = [];
		const fake = Bun.serve({
			port: 0,
			fetch: async (req) => {
				const body = await req.json();
				seenBodies.push(body);
				if (body.unlimited === true) return Response.json({ daily_cap_usd: 0, daily_cap_unlimited: true });
				return Response.json({ daily_cap_usd: body.daily_cap_usd, daily_cap_unlimited: false });
			},
		});
		const conn = { baseUrl: fake.url.href.replace(/\/$/, ""), studioKey: "fixture-key", source: "test" as const };
		try {
			await expect(setModalDailyLimit(0.003, conn)).rejects.toThrow("whole cents");
			await expect(setModalDailyLimit(0.805, conn)).rejects.toThrow("whole cents");
			await expect(setModalDailyLimit(false as unknown as number, conn)).rejects.toThrow("whole cents");
			expect(seenBodies).toEqual([]);

			await setModalDailyLimit(0.8, conn);
			await setModalDailyLimit({ unlimited: true }, conn);
			expect(seenBodies).toEqual([{ daily_cap_usd: 0.8 }, { unlimited: true }]);
		} finally {
			fake.stop(true);
		}
	});
});

describe("SVC-10 & SVC-11: Modal Studio web client credential hygiene and isolated connection testing", () => {
	const SENTINEL_A = "SENTINEL_KEY_WORKSPACE_A_771199";
	const SENTINEL_B = "SENTINEL_KEY_WORKSPACE_B_882200";

	test("SVC-10: workspace credential never appears in media URLs, download URLs, localStorage, diagnostics, or exported graphs", async () => {
		const web = await loadWebConnection();
		const storage = new MemoryStorage();
		// Seed legacy localStorage entry containing raw key
		storage.setItem(web.LS_SETTINGS, JSON.stringify({ base: "https://workspace-a.example", key: SENTINEL_A }));

		const loaded = web.readStoredSettings(storage);
		expect(loaded.hasLegacyStoredKey).toBe(true);
		expect(loaded.base).toBe("https://workspace-a.example");

		const requestLogs: Array<{ url: string; method: string; headerKey: string | null }> = [];
		const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			const headers = new Headers(init?.headers);
			requestLogs.push({ url, method: init?.method ?? "GET", headerKey: headers.get("x-studio-key") });
			if (url.endsWith("/api/health")) return Response.json({ ok: true, mode: "modal" });
			if (url.endsWith("/api/connection")) return Response.json({ ok: true });
			if (url.endsWith("/api/catalog")) return Response.json({ models: [{ id: "h3-image-quick" }], gpus: { L40S: {} } });
			if (url.endsWith("/api/media-grant")) {
				const body = JSON.parse(String(init?.body ?? "{}"));
				const prefix = body.action === "download" ? "/api/download/" : "/api/files/";
				return Response.json({
					grant: `mg1.opaque.${body.action}.token`,
					grant_id: `gid-${body.action}`,
					url: `${prefix}${body.rel}?grant=mg1.opaque.${body.action}.token`,
					expires_at: Math.floor(Date.now() / 1000) + 120,
				});
			}
			if (url.endsWith("/api/media-grant/revoke")) return Response.json({ ok: true });
			return Response.json({ detail: `Error mentioning ${SENTINEL_A}` }, { status: 500 });
		};

		const controller = web.createConnectionController({
			initialSettings: { base: loaded.base, key: loaded.legacyKey },
			storage,
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});

		// Saving removes legacy raw key from localStorage and only persists base URL
		const saved = await controller.saveDraft({ base: "https://workspace-a.example", key: SENTINEL_A });
		expect(saved.ok).toBe(true);
		const persistedRaw = JSON.stringify(storage.dump());
		expect(persistedRaw).not.toContain(SENTINEL_A);
		expect(persistedRaw).toContain("https://workspace-a.example");

		// Image/video view URL and download URL use scoped grants, never embedding SENTINEL_A
		const imgUrl = await controller.resolveMediaUrl({ rel: "out/j1/pic.png" }, "view");
		const vidUrl = await controller.resolveMediaUrl({ rel: "out/j1/clip.mp4" }, "view");
		const dlUrl = await controller.resolveMediaUrl({ rel: "out/j1/clip.mp4" }, "download");
		for (const u of [imgUrl, vidUrl, dlUrl]) {
			expect(u).not.toContain(SENTINEL_A);
			expect(u).not.toContain("key=");
			expect(u).toContain("grant=mg1.");
		}
		// None of the network request URLs leaked the sentinel key
		for (const entry of requestLogs) {
			expect(entry.url).not.toContain(SENTINEL_A);
		}

		// Revocation clears cached grants
		await controller.revokeGrants({ all: true });
		expect(controller.cachedMediaUrl({ rel: "out/j1/pic.png" }, "view")).toBe("");

		// Diagnostics redact sentinel key
		await expect(controller.activeClient().get("/api/broken")).rejects.toThrow("[redacted]");
		try {
			await controller.activeClient().get("/api/broken");
		} catch (error) {
			expect(String(error)).not.toContain(SENTINEL_A);
		}

		// Exported graph strips query parameters (keys or grants) from asset URLs
		const exported = web.sanitizeGraphPayload({
			nodes: [
				{
					id: "n1",
					result: [{ rel: "out/j1/pic.png", url: `/api/files/out/j1/pic.png?key=${SENTINEL_A}` }],
					inputs: { images: [{ rel: "uploads/ref.png", url: "/api/files/uploads/ref.png?grant=mg1.secret" }] },
				},
			],
			edges: [],
		});
		const exportedJson = JSON.stringify(exported);
		expect(exportedJson).not.toContain(SENTINEL_A);
		expect(exportedJson).not.toContain("?key=");
		expect(exportedJson).not.toContain("?grant=");
	});

	test("SVC-11: failed Test, out-of-order responses, and origin-change key reuse leave active workspace A untouched", async () => {
		const web = await loadWebConnection();
		const storage = new MemoryStorage();
		let committedCatalogs: string[] = [];
		const sentRequests: Array<{ url: string; key: string | null }> = [];

		let releaseSlowTest!: () => void;
		const slowTestGate = new Promise<void>((resolve) => { releaseSlowTest = resolve; });

		const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			const key = new Headers(init?.headers).get("x-studio-key");
			sentRequests.push({ url, key });

			if (url.startsWith("https://workspace-a.example")) {
				if (url.endsWith("/api/health")) return Response.json({ ok: true, mode: "modal" });
				if (url.endsWith("/api/connection")) return key === SENTINEL_A ? Response.json({ ok: true }) : new Response("denied", { status: 401 });
				if (url.endsWith("/api/catalog")) return key === SENTINEL_A ? Response.json({ models: [{ id: "model-a" }], gpus: { L40S: {} } }) : new Response("denied", { status: 401 });
				if (url.endsWith("/api/jobs/job-a")) return Response.json({ id: "job-a", status: "done" });
			}
			if (url.startsWith("https://workspace-b.example")) {
				if (url.endsWith("/api/health")) return Response.json({ ok: true, mode: "modal" });
				if (url.endsWith("/api/connection")) return new Response("bad key", { status: 401 });
				if (url.endsWith("/api/catalog")) return new Response("bad key", { status: 401 });
			}
			if (url.startsWith("https://workspace-c.example")) {
				if (url.endsWith("/api/health")) {
					await slowTestGate;
					return Response.json({ ok: true, mode: "modal" });
				}
				if (url.endsWith("/api/connection")) return Response.json({ ok: true });
				if (url.endsWith("/api/catalog")) return Response.json({ models: [{ id: "model-c" }], gpus: { L40S: {} } });
			}
			if (url.startsWith("https://workspace-d.example")) {
				if (url.endsWith("/api/health")) return Response.json({ ok: true, mode: "modal" });
				if (url.endsWith("/api/connection")) return Response.json({ ok: true });
				if (url.endsWith("/api/catalog")) return Response.json({ models: [{ id: "model-d" }], gpus: { L40S: {} } });
			}
			return new Response("not found", { status: 404 });
		};

		const controller = web.createConnectionController({
			initialSettings: { base: "", key: "" },
			storage,
			fetchImpl: fetchImpl as unknown as typeof fetch,
			onCommit: ({ catalog }) => {
				committedCatalogs.push(catalog.models[0].id);
			},
		});

		// Connect workspace A
		const savedA = await controller.saveDraft({ base: "https://workspace-a.example", key: SENTINEL_A });
		expect(savedA.ok).toBe(true);
		expect(committedCatalogs).toEqual(["model-a"]);

		// Repro: type workspace B with invalid key; health=200, catalog/connection=401
		const testB = await controller.testDraft({ base: "https://workspace-b.example", key: SENTINEL_B });
		expect(testB.ok).toBe(false);
		expect(testB.stale).toBe(false);
		// Active settings and localStorage remain bound to workspace A
		expect(controller.getSettings()).toEqual({ base: "https://workspace-a.example", key: SENTINEL_A });
		expect(web.readStoredSettings(storage).base).toBe("https://workspace-a.example");
		// Fetching an A job continues to reach workspace A
		const jobA = await controller.activeClient().get("/api/jobs/job-a");
		expect(jobA).toEqual({ id: "job-a", status: "done" });

		// Origin-change guard: sending workspace A's existing key to workspace D without explicit confirmation is refused BEFORE any network call
		const beforeCount = sentRequests.length;
		const blockedOrigin = await controller.testDraft({ base: "https://workspace-d.example", key: SENTINEL_A });
		expect(blockedOrigin.ok).toBe(false);
		expect(blockedOrigin.error?.code).toBe("origin_changed_key_reuse");
		expect(sentRequests.length).toBe(beforeCount);

		// Successful Test alone changes NO active settings, storage, or catalog
		const testD = await controller.testDraft({ base: "https://workspace-d.example", key: "new-key-d" });
		expect(testD.ok).toBe(true);
		expect(controller.getSettings()).toEqual({ base: "https://workspace-a.example", key: SENTINEL_A });
		expect(committedCatalogs).toEqual(["model-a"]);

		// Out-of-order Save responses: slow Save C starts first, fast Save D finishes second, slow Save C resolves last -> C is ignored as stale
		const saveC = controller.saveDraft({ base: "https://workspace-c.example", key: "key-c" });
		const saveD = controller.saveDraft({ base: "https://workspace-d.example", key: "key-d" });
		expect((await saveD).ok).toBe(true);
		releaseSlowTest();
		const resC = await saveC;
		expect(resC.stale).toBe(true);
		expect(controller.getSettings()).toEqual({ base: "https://workspace-d.example", key: "key-d" });
		expect(committedCatalogs).toEqual(["model-a", "model-d"]);
	});

	test("SVC-R07: stale workspace-A media grant is aborted and discarded after workspace-B save (never combined with B origin)", async () => {
		const web = await loadWebConnection();
		const storage = new MemoryStorage();
		let deliverGrantA!: () => void;
		let grantASignal: AbortSignal | undefined;
		let bGrantCalls = 0;

		const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			if (url === "https://workspace-a.invalid/api/media-grant") {
				grantASignal = init?.signal ?? undefined;
				// Intentionally ignore abort signal to test post-await staleness discard too
				return await new Promise<Response>((resolve) => {
					deliverGrantA = () =>
						resolve(
							Response.json({
								url: "/api/files/uploads/test.png?grant=synthetic-A-grant",
								grant_id: "gid-A",
								expires_at: Math.floor(Date.now() / 1000) + 300,
							}),
						);
				});
			}
			if (url === "https://workspace-b.invalid/api/media-grant") {
				bGrantCalls++;
				return Response.json({
					url: "/api/files/uploads/test.png?grant=synthetic-B-grant",
					grant_id: "gid-B",
					expires_at: Math.floor(Date.now() / 1000) + 300,
				});
			}
			if (url.endsWith("/api/catalog")) return Response.json({ models: [], gpus: {} });
			if (url.endsWith("/api/health") || url.endsWith("/api/connection")) return Response.json({ ok: true });
			return Response.json({ ok: true });
		};

		const controller = web.createConnectionController({
			initialSettings: { base: "https://workspace-a.invalid", key: SENTINEL_A },
			storage,
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const rev0 = controller.getRevision();

		// 1. Begin grant on workspace A, switch to workspace B while in flight, then deliver late A response
		const pendingA = controller.resolveMediaUrl({ rel: "uploads/test.png" }, "view");
		await Promise.resolve();
		const savedB = await controller.saveDraft({ base: "https://workspace-b.invalid", key: SENTINEL_B });
		expect(savedB.ok).toBe(true);
		expect(controller.getRevision()).toBe(rev0 + 1);
		expect(grantASignal?.aborted).toBe(true);

		deliverGrantA();
		const staleResult = await pendingA;
		expect(staleResult).toBe("");
		expect(staleResult).not.toContain("workspace-b.invalid");
		expect(staleResult).not.toContain("synthetic-A-grant");
		// Cache must remain clean for workspace B
		expect(controller.cachedMediaUrl({ rel: "uploads/test.png" }, "view")).toBe("");

		// 2. Resolving on active workspace B issues and caches B's own grant on origin B
		const bUrl = await controller.resolveMediaUrl({ rel: "uploads/test.png" }, "view");
		expect(bUrl).toBe("https://workspace-b.invalid/api/files/uploads/test.png?grant=synthetic-B-grant");
		expect(bGrantCalls).toBe(1);
		expect(controller.cachedMediaUrl({ rel: "uploads/test.png" }, "view")).toBe(bUrl);
	});

	test("SVC-R07: failed save keeps A grant valid, while A->B->A revision bump, revoke race, and cross-origin URL are rejected", async () => {
		const web = await loadWebConnection();
		const storage = new MemoryStorage();
		let deliverGrant!: (resp: Response) => void;
		let rejectB = true;

		const fetchImpl = async (input: string | URL | Request) => {
			const url = String(input);
			if (url === "https://workspace-a.invalid/api/media-grant") {
				return await new Promise<Response>((resolve) => {
					deliverGrant = resolve;
				});
			}
			if (url.startsWith("https://workspace-b.invalid/") && rejectB) {
				if (url.endsWith("/api/health")) return Response.json({ ok: true });
				return new Response("unauthorized", { status: 401 });
			}
			if (url.endsWith("/api/catalog")) return Response.json({ models: [], gpus: {} });
			return Response.json({ ok: true });
		};

		const controller = web.createConnectionController({
			initialSettings: { base: "https://workspace-a.invalid", key: SENTINEL_A },
			storage,
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});

		// 1. Failed saveDraft(B) must NOT invalidate in-flight grant on active workspace A
		const pKeepA = controller.resolveMediaUrl({ rel: "uploads/keep.png" }, "view");
		await Promise.resolve();
		const failedSave = await controller.saveDraft({ base: "https://workspace-b.invalid", key: SENTINEL_B });
		expect(failedSave.ok).toBe(false);
		deliverGrant(Response.json({ url: "/api/files/uploads/keep.png?grant=valid-A", expires_at: Math.floor(Date.now() / 1000) + 300 }));
		expect(await pKeepA).toBe("https://workspace-a.invalid/api/files/uploads/keep.png?grant=valid-A");

		// 2. Switching A -> B -> back to A increments revision so pre-switch in-flight grant from A is still discarded
		rejectB = false;
		const pStaleABA = controller.resolveMediaUrl({ rel: "uploads/aba.png" }, "view");
		await Promise.resolve();
		expect((await controller.saveDraft({ base: "https://workspace-b.invalid", key: SENTINEL_B })).ok).toBe(true);
		expect((await controller.saveDraft({ base: "https://workspace-a.invalid", key: SENTINEL_A })).ok).toBe(true);
		deliverGrant(Response.json({ url: "/api/files/uploads/aba.png?grant=old-rev-A", expires_at: Math.floor(Date.now() / 1000) + 300 }));
		expect(await pStaleABA).toBe("");
		expect(controller.cachedMediaUrl({ rel: "uploads/aba.png" }, "view")).toBe("");

		// 3. Revoking grants while a grant is in flight discards the pre-revoke response
		const pPreRevoke = controller.resolveMediaUrl({ rel: "uploads/rev.png" }, "view");
		await Promise.resolve();
		const revokePromise = controller.revokeGrants({ all: true });
		deliverGrant(Response.json({ url: "/api/files/uploads/rev.png?grant=pre-revoke", expires_at: Math.floor(Date.now() / 1000) + 300 }));
		await revokePromise;
		expect(await pPreRevoke).toBe("");
		expect(controller.cachedMediaUrl({ rel: "uploads/rev.png" }, "view")).toBe("");

		// 4. Cross-origin absolute URL in grant response is rejected
		const pEvil = controller.resolveMediaUrl({ rel: "uploads/evil.png" }, "view");
		await Promise.resolve();
		deliverGrant(Response.json({ url: "https://evil.invalid/api/files/uploads/evil.png?grant=leak", expires_at: Math.floor(Date.now() / 1000) + 300 }));
		expect(await pEvil).toBe("");
	});
});

describe("SVC-12 & Modal polling/cancellation drill", () => {
	let home: string;
	let fakeA: ReturnType<typeof Bun.serve>;
	let fakeB: ReturnType<typeof Bun.serve>;
	let handleA: (req: Request) => Response | Promise<Response>;
	let handleB: (req: Request) => Response | Promise<Response>;
	let prevEnv: Record<string, string | undefined>;
	const envKeys = ["LIPSYNC_HOME", "STUDIO_TEST", "MODAL_TEST_URL", "MODAL_TEST_KEY"];

	beforeEach(() => {
		prevEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
		home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-modal-drill-"));
		process.env.LIPSYNC_HOME = home;
		process.env.STUDIO_TEST = "1";
		handleA = () => new Response("unexpected A", { status: 500 });
		handleB = () => new Response("unexpected B", { status: 500 });
		fakeA = Bun.serve({ port: 0, fetch: (req) => handleA(req) });
		fakeB = Bun.serve({ port: 0, fetch: (req) => handleB(req) });
		process.env.MODAL_TEST_URL = fakeA.url.href.replace(/\/$/, "");
		process.env.MODAL_TEST_KEY = "workspace-a-key";
	});

	afterEach(() => {
		fakeA.stop(true);
		fakeB.stop(true);
		fs.rmSync(home, { recursive: true, force: true });
		for (const k of envKeys) {
			if (prevEnv[k] === undefined) delete process.env[k];
			else process.env[k] = prevEnv[k];
		}
	});

	test("SVC-12: client preserves valid keys, hashes overlength keys without truncation collision, and surfaces 409 conflict without retry", async () => {
		const prefix = "x".repeat(200);
		const k1 = canonicalModalIdempotencyKey(`${prefix}1`);
		const k2 = canonicalModalIdempotencyKey(`${prefix}2`);
		expect(k1).not.toBe(k2);
		expect(k1!.length).toBeLessThanOrEqual(200);
		expect(k2!.length).toBeLessThanOrEqual(200);
		expect(canonicalModalIdempotencyKey("short-key")).toBe("short-key");

		let posts = 0;
		handleA = (req) => {
			if (req.method === "POST" && new URL(req.url).pathname === "/api/jobs") {
				posts++;
				return Response.json({ detail: { code: "idempotency_key_conflict" } }, { status: 409 });
			}
			return new Response("unexpected", { status: 500 });
		};
		await expect(
			runModal("modal/h3-image-quick", { prompt: "conflict" }, "image", { resumeKey: "dup-key" }),
		).rejects.toBeInstanceOf(ModalTerminalError);
		expect(posts).toBe(1);
	});

	test("drill: transient create retry keeps identical key/payload, 429 does not retry, 3 vs 4 poll failures, two observers detach, workspace B ownership guard", async () => {
		// 1. HTTP 429 on create -> strictly 1 POST (no retry)
		let posts429 = 0;
		handleA = () => {
			posts429++;
			return Response.json({ detail: "daily cap reached" }, { status: 429 });
		};
		await expect(
			runModal("modal/h3-image-quick", { prompt: "cap test" }, "image", { resumeKey: "drill-429" }),
		).rejects.toThrow("daily cap reached");
		expect(posts429).toBe(1);

		// 2. Two observers + lost first POST + 3 transient poll failures -> recovers on 4th -> 1 logical job
		const createKeys: string[] = [];
		let polls = 0;
		const payloadBytes = Buffer.from("synthetic-png-bytes-123456");
		const expectedHash = crypto.createHash("sha256").update(payloadBytes).digest("hex");

		handleA = async (req) => {
			const pathname = new URL(req.url).pathname;
			if (req.method === "POST" && pathname === "/api/jobs") {
				const body = (await req.json()) as { meta?: { idempotencyKey?: string } };
				createKeys.push(String(body.meta?.idempotencyKey ?? ""));
				if (createKeys.length === 1) return new Response("gateway lost reply", { status: 502 });
				return Response.json({ id: "job-drill-1", status: "queued" });
			}
			if (req.method === "GET" && pathname === "/api/jobs/job-drill-1") {
				polls++;
				if (polls === 1) return Response.json({ id: "job-drill-1", status: "running", progress: 0.2 });
				if (polls >= 2 && polls <= 4) return new Response("transient", { status: 503 });
				return Response.json({
					id: "job-drill-1",
					status: "done",
					finished_at: Date.now() / 1000,
					outputs: [{ rel: "out/job-drill-1/out.png", bytes: payloadBytes.length }],
				});
			}
			if (req.method === "GET" && pathname === "/api/files/out/job-drill-1/out.png") {
				return new Response(payloadBytes, { status: 200 });
			}
			return new Response("unexpected", { status: 500 });
		};

		const obs1 = runModal("modal/h3-image-quick", { prompt: "shared drill" }, "image", { resumeKey: "drill-shared" });
		const obs2 = runModal("modal/h3-image-quick", { prompt: "shared drill" }, "image", { resumeKey: "drill-shared" });
		const [res1, res2] = await Promise.all([obs1, obs2]);
		expect(res1.job).toBe("job-drill-1");
		expect(res2.job).toBe("job-drill-1");
		expect(createKeys).toEqual(["drill-shared", "drill-shared"]);

		// 3. 4 consecutive transient poll failures -> recoverable, Retry does GET only with 0 new POSTs
		let postCount4 = 0;
		let pollCount4 = 0;
		handleA = (req) => {
			const pathname = new URL(req.url).pathname;
			if (req.method === "POST" && pathname === "/api/jobs") {
				postCount4++;
				return Response.json({ id: "job-drill-4fail", status: "running" });
			}
			if (req.method === "GET" && pathname === "/api/jobs/job-drill-4fail") {
				pollCount4++;
				if (pollCount4 <= 4) return new Response("down", { status: 503 });
				return Response.json({
					id: "job-drill-4fail",
					status: "done",
					finished_at: Date.now() / 1000,
					outputs: [{ rel: "out/job-drill-4fail/out.png", bytes: payloadBytes.length }],
				});
			}
			if (req.method === "GET" && pathname === "/api/files/out/job-drill-4fail/out.png") {
				return new Response(payloadBytes, { status: 200 });
			}
			return new Response("unexpected", { status: 500 });
		};
		await expect(
			runModal("modal/h3-image-quick", { prompt: "4 polls fail" }, "image", { resumeKey: "drill-4fail" }),
		).rejects.toThrow("Retry follows the same job");
		expect(postCount4).toBe(1);

		// Switch to workspace B -> attempting recovery throws reconnect instruction with ZERO calls to B!
		let callsToB = 0;
		handleB = () => {
			callsToB++;
			return Response.json({ id: "should-not-run" });
		};
		process.env.MODAL_TEST_URL = fakeB.url.href.replace(/\/$/, "");
		process.env.MODAL_TEST_KEY = "workspace-b-key";
		await expect(
			runModal("modal/h3-image-quick", { prompt: "4 polls fail" }, "image", { resumeKey: "drill-4fail" }),
		).rejects.toThrow("Reconnect the Modal workspace");
		expect(callsToB).toBe(0);

		// Reconnect workspace A -> recovers with GET only and downloads once with exact checksum
		process.env.MODAL_TEST_URL = fakeA.url.href.replace(/\/$/, "");
		process.env.MODAL_TEST_KEY = "workspace-a-key";
		const recovered = await runModal("modal/h3-image-quick", { prompt: "4 polls fail" }, "image", { resumeKey: "drill-4fail" });
		expect(recovered.job).toBe("job-drill-4fail");
		expect(postCount4).toBe(1);
		const dest = path.join(home, "downloaded.png");
		await fetchModalResult(recovered.images?.[0]?.url, dest);
		const actualHash = crypto.createHash("sha256").update(fs.readFileSync(dest)).digest("hex");
		expect(actualHash).toBe(expectedHash);

		// 4. Two observers detach: aborting first sends 0 cancels; aborting second cancels once
		let cancelCount = 0;
		const c1 = new AbortController();
		const c2 = new AbortController();
		handleA = (req) => {
			const pathname = new URL(req.url).pathname;
			if (req.method === "POST" && pathname === "/api/jobs") {
				return Response.json({ id: "job-drill-detach", status: "running" });
			}
			if (req.method === "GET" && pathname === "/api/jobs/job-drill-detach") {
				return Response.json({ id: "job-drill-detach", status: "running" });
			}
			if (req.method === "POST" && pathname === "/api/jobs/job-drill-detach/cancel") {
				cancelCount++;
				return Response.json({ id: "job-drill-detach", status: "canceled" });
			}
			return new Response("unexpected", { status: 500 });
		};
		const w1 = runModal("modal/h3-image-quick", { prompt: "detach" }, "image", { resumeKey: "drill-detach", signal: c1.signal });
		const w2 = runModal("modal/h3-image-quick", { prompt: "detach" }, "image", { resumeKey: "drill-detach", signal: c2.signal });
		await Bun.sleep(45);
		c1.abort();
		await expect(w1).rejects.toThrow();
		expect(cancelCount).toBe(0);
		c2.abort();
		await expect(w2).rejects.toThrow();
		expect(cancelCount).toBe(1);
	});
});
