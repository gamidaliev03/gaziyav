import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { useAppPrefs } from "@/settings/app-prefs";
import { hasUnsavedCredentialDrafts, useCredentialDrafts } from "@/settings/credential-drafts";
import { parseModalDailyLimit, serviceCredential } from "@/settings/modal-shared";
import { useDraft } from "@/settings/settings-dialog";

const MODAL_SRC = fs.readFileSync(path.resolve(import.meta.dir, "../modal-connection.tsx"), "utf8");
const GENERATION_SRC = fs.readFileSync(path.resolve(import.meta.dir, "../generation-settings.tsx"), "utf8");

function extract(source: string, start: string, end: string): string {
	const begin = source.indexOf(start);
	const finish = source.indexOf(end, begin);
	if (begin < 0 || finish < 0) {
		throw new Error(`Unable to locate source anchors: ${start} .. ${end}`);
	}
	return source.slice(begin, finish);
}

function compileCallback<T>(code: string, name: string, scope: Record<string, unknown>): T {
	const js = new Bun.Transpiler({ loader: "ts", target: "bun" }).transformSync(code);
	return new Function(...Object.keys(scope), `${js}\nreturn ${name};`)(...Object.values(scope)) as T;
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const noop = () => {};
const flush = async () => {
	for (let i = 0; i < 16; i++) await Promise.resolve();
};

function setModalDraft(label: string) {
	useCredentialDrafts.getState().setModalTokenId(`ak-SYNTHETIC-${label}`);
	useCredentialDrafts.getState().setModalTokenSecret(`as-SYNTHETIC-${label}`);
}

const MODAL_CONNECT_CODE = extract(MODAL_SRC, "\tconst connect = async () => {", "\n\tconst finishPairing =");
const MODAL_DISCONNECT_CODE = extract(MODAL_SRC, "\tconst disconnect = async () => {", "\n\tconst saveLimit =");
const GENERATION_RUN_CODE = extract(GENERATION_SRC, "\tconst run = async (", "\n\tuseEffect(() => { void run(load, true);");
const GENERATION_SELECT_CODE = extract(GENERATION_SRC, "\tconst select = (backend: GenerationBackend) =>", "\n\tconst saveKey =");
const GENERATION_SAVE_CODE = extract(GENERATION_SRC, "\tconst saveKey = (remove = false) =>", "\n\treturn (");

function createModalConnectHarness(stagePromise: Promise<{ ok: boolean; pending?: string; error?: string }>) {
	const alive = { current: true };
	const opSeq = { current: 0 };
	let finishCalls = 0;
	const failures: unknown[] = [];
	const connect = compileCallback<() => Promise<void>>(MODAL_CONNECT_CODE, "connect", {
		useCredentialDrafts,
		parseModalDailyLimit,
		serviceCredential,
		DEFAULT_MODAL_DAILY_LIMIT: 0.8,
		limit: "5",
		alive,
		opSeq,
		t: (s: string) => s,
		gz: () => ({ invoke: () => stagePromise }),
		setError: noop,
		setNotice: noop,
		setSetupStage: noop,
		setPhase: noop,
		setView: noop,
		fail: (cause: unknown) => {
			failures.push(cause);
		},
		finishPairing: async () => {
			finishCalls += 1;
		},
	});
	return {
		connect,
		alive,
		opSeq,
		finishCalls: () => finishCalls,
		failures: () => failures,
	};
}

function createModalDisconnectHarness(clearTokensPromise: Promise<boolean>) {
	const alive = { current: true };
	const opSeq = { current: 0 };
	let disconnectCalls = 0;
	let notice = "";
	const failures: unknown[] = [];
	const disconnect = compileCallback<() => Promise<void>>(MODAL_DISCONNECT_CODE, "disconnect", {
		useCredentialDrafts,
		alive,
		opSeq,
		lang: "en",
		t: (s: string) => s,
		gz: () => ({ invoke: async () => ({ ok: true }) }),
		clearTokens: () => clearTokensPromise,
		servicesCall: async () => {
			disconnectCalls += 1;
			return { configured: false, credentials: false, ready: false, spent: null, limit: 0.8 };
		},
		setPhase: noop,
		setError: noop,
		setNotice: (value: string) => {
			notice = value;
		},
		setView: noop,
		fail: (cause: unknown) => {
			failures.push(cause);
		},
	});
	return {
		disconnect,
		alive,
		opSeq,
		disconnectCalls: () => disconnectCalls,
		notice: () => notice,
		failures: () => failures,
	};
}

function createWaveSpeedSaveHarness(options: {
	validation?: Promise<unknown>;
	bridgeResult?: Promise<{ ok: boolean; error?: string }>;
	lang?: "en" | "ru";
}) {
	const alive = { current: true };
	const opSeq = { current: 0 };
	let bridgeInvocations = 0;
	let lastBridgeChannel = "";
	let keyNotice = "";
	let error = "";
	let providerError = false;
	const saveKey = compileCallback<(remove?: boolean) => void>(`${GENERATION_RUN_CODE}\n${GENERATION_SAVE_CODE}`, "saveKey", {
		useCredentialDrafts,
		serviceCredential,
		alive,
		opSeq,
		lang: options.lang ?? "en",
		t: (s: string) => s,
		setProviderError: (v: boolean) => {
			providerError = v;
		},
		setProviderNotice: noop,
		setKeyNotice: (v: string) => {
			keyNotice = v;
		},
		setBusy: noop,
		setError: (v: string) => {
			error = v;
		},
		setBalanceQuery: noop,
		bridge: () => ({
			invoke: async (channel: string) => {
				bridgeInvocations += 1;
				lastBridgeChannel = channel;
				return options.bridgeResult ?? { ok: true };
			},
		}),
		servicesCall: (route: string) => {
			if (route === "/wavespeed-account") return options.validation ?? Promise.resolve({ balance: 1 });
			return Promise.resolve({});
		},
		fetchMode: async () => ({ backend: "wavespeed", waveSpeedKeyHint: "....IC-A" }),
		load: async () => {},
		refreshViews: async () => {},
	});
	return {
		saveKey,
		alive,
		opSeq,
		bridgeInvocations: () => bridgeInvocations,
		lastBridgeChannel: () => lastBridgeChannel,
		keyNotice: () => keyNotice,
		error: () => error,
		providerError: () => providerError,
	};
}

afterEach(() => {
	useCredentialDrafts.getState().clearAll();
	useDraft.getState().clear();
	useAppPrefs.getState().reset();
});

describe("QA-REVIEW-01: Credential draft session/revision ownership", () => {
	test("store clearModal / clearWaveSpeed enforce session and revision ownership while isolating providers", () => {
		const session1 = useCredentialDrafts.getState().startSession();
		setModalDraft("A");
		useCredentialDrafts.getState().setWaveSpeedKey("ws-SYNTHETIC-A");

		const modalToken = {
			session: useCredentialDrafts.getState().session,
			revision: useCredentialDrafts.getState().modalRevision,
		};
		const waveToken = {
			session: useCredentialDrafts.getState().session,
			revision: useCredentialDrafts.getState().waveSpeedRevision,
		};
		expect(modalToken.session).toBe(session1);

		// Same-session edit bumps modalRevision only; stale modalToken must not clear newer Modal draft or touch WaveSpeed
		useCredentialDrafts.getState().setModalTokenSecret("as-SYNTHETIC-B");
		expect(useCredentialDrafts.getState().clearModal(modalToken)).toBe(false);
		expect(useCredentialDrafts.getState().modalTokenId).toBe("ak-SYNTHETIC-A");
		expect(useCredentialDrafts.getState().modalTokenSecret).toBe("as-SYNTHETIC-B");
		expect(useCredentialDrafts.getState().waveSpeedKey).toBe("ws-SYNTHETIC-A");

		// Matching WaveSpeed token clears WaveSpeed only and leaves Modal untouched
		expect(useCredentialDrafts.getState().clearWaveSpeed(waveToken)).toBe(true);
		expect(useCredentialDrafts.getState().waveSpeedKey).toBe("");
		expect(useCredentialDrafts.getState().modalTokenId).toBe("ak-SYNTHETIC-A");
		expect(useCredentialDrafts.getState().modalTokenSecret).toBe("as-SYNTHETIC-B");

		// New Settings session (clearAll + startSession) rejects stale tokens even when user retypes identical string A
		const updatedModalToken = {
			session: useCredentialDrafts.getState().session,
			revision: useCredentialDrafts.getState().modalRevision,
		};
		useCredentialDrafts.getState().clearAll();
		const session2 = useCredentialDrafts.getState().startSession();
		expect(session2).toBeGreaterThan(session1);
		expect(hasUnsavedCredentialDrafts()).toBe(false);

		setModalDraft("A");
		expect(useCredentialDrafts.getState().clearModal(updatedModalToken)).toBe(false);
		expect(useCredentialDrafts.getState().modalTokenId).toBe("ak-SYNTHETIC-A");
		expect(useCredentialDrafts.getState().modalTokenSecret).toBe("as-SYNTHETIC-A");

		// Memory-only invariant: drafts never appear in app-prefs or Settings preference drafts
		expect(JSON.stringify(useAppPrefs.getState())).not.toContain("SYNTHETIC");
		expect(JSON.stringify(useDraft.getState())).not.toContain("SYNTHETIC");
	});

	test("Modal Connect: normal same-session submit clears only Modal draft and keeps WaveSpeed draft intact", async () => {
		setModalDraft("A");
		useCredentialDrafts.getState().setWaveSpeedKey("ws-SYNTHETIC-KEEP");
		const stage = deferred<{ ok: boolean; pending?: string }>();
		const harness = createModalConnectHarness(stage.promise);

		const pending = harness.connect();
		stage.resolve({ ok: true, pending: "pair-A" });
		await pending;

		expect(useCredentialDrafts.getState().modalTokenId).toBe("");
		expect(useCredentialDrafts.getState().modalTokenSecret).toBe("");
		expect(useCredentialDrafts.getState().waveSpeedKey).toBe("ws-SYNTHETIC-KEEP");
		expect(harness.finishCalls()).toBe(1);
		expect(harness.failures()).toEqual([]);
	});

	test("Modal Connect: deferred success and failure after close/reopen preserve new session draft B", async () => {
		// Deferred success
		setModalDraft("A");
		const stageSuccess = deferred<{ ok: boolean; pending?: string }>();
		const h1 = createModalConnectHarness(stageSuccess.promise);
		const p1 = h1.connect();

		h1.alive.current = false;
		h1.opSeq.current += 1;
		useCredentialDrafts.getState().clearAll();
		useCredentialDrafts.getState().startSession();
		setModalDraft("B");

		stageSuccess.resolve({ ok: true, pending: "pair-A" });
		await p1;

		expect(useCredentialDrafts.getState().modalTokenId).toBe("ak-SYNTHETIC-B");
		expect(useCredentialDrafts.getState().modalTokenSecret).toBe("as-SYNTHETIC-B");
		expect(h1.finishCalls()).toBe(0);
		expect(h1.failures()).toEqual([]);

		// Deferred failure (rejected promise + { ok: false })
		useCredentialDrafts.getState().clearAll();
		setModalDraft("A2");
		const stageReject = deferred<{ ok: boolean; pending?: string }>();
		const h2 = createModalConnectHarness(stageReject.promise);
		const p2 = h2.connect();

		h2.alive.current = false;
		h2.opSeq.current += 1;
		useCredentialDrafts.getState().clearAll();
		setModalDraft("B2");

		stageReject.reject(new Error("transient bridge failure"));
		await p2;

		expect(useCredentialDrafts.getState().modalTokenId).toBe("ak-SYNTHETIC-B2");
		expect(useCredentialDrafts.getState().modalTokenSecret).toBe("as-SYNTHETIC-B2");
		expect(h2.failures()).toEqual([]);
	});

	test("Modal Connect counterexample: same-session edit during pending submit is never wiped by stale resolution", async () => {
		setModalDraft("A");
		const stage = deferred<{ ok: boolean; pending?: string }>();
		const harness = createModalConnectHarness(stage.promise);

		const pending = harness.connect();
		// Same Settings session (alive=true, seq unchanged), but user edited the draft while pending
		useCredentialDrafts.getState().setModalTokenId("ak-SYNTHETIC-EDITED");
		stage.resolve({ ok: true, pending: "pair-A" });
		await pending;

		expect(useCredentialDrafts.getState().modalTokenId).toBe("ak-SYNTHETIC-EDITED");
		expect(useCredentialDrafts.getState().modalTokenSecret).toBe("as-SYNTHETIC-A");
	});

	test("Modal Disconnect: clears own draft in current session, but late completion after close/reopen or edit preserves newer draft", async () => {
		// Same-session disconnect clears own stale Modal draft
		setModalDraft("OLD");
		const clearNow = deferred<boolean>();
		const h1 = createModalDisconnectHarness(clearNow.promise);
		const p1 = h1.disconnect();
		clearNow.resolve(true);
		await p1;
		expect(useCredentialDrafts.getState().modalTokenId).toBe("");
		expect(useCredentialDrafts.getState().modalTokenSecret).toBe("");
		expect(h1.disconnectCalls()).toBe(1);
		expect(h1.notice()).toContain("applied now");

		// Close -> reopen -> type B -> late disconnect completion must not wipe B or invoke /modal disconnect
		setModalDraft("OLD2");
		const clearLate = deferred<boolean>();
		const h2 = createModalDisconnectHarness(clearLate.promise);
		const p2 = h2.disconnect();

		h2.alive.current = false;
		h2.opSeq.current += 1;
		useCredentialDrafts.getState().clearAll();
		setModalDraft("B");

		clearLate.resolve(true);
		await p2;

		expect(useCredentialDrafts.getState().modalTokenId).toBe("ak-SYNTHETIC-B");
		expect(useCredentialDrafts.getState().modalTokenSecret).toBe("as-SYNTHETIC-B");
		expect(h2.disconnectCalls()).toBe(0);
		expect(h2.failures()).toEqual([]);

		// Same-session edit while disconnect is pending preserves newer input B
		useCredentialDrafts.getState().clearAll();
		setModalDraft("OLD3");
		const clearEdited = deferred<boolean>();
		const h3 = createModalDisconnectHarness(clearEdited.promise);
		const p3 = h3.disconnect();
		setModalDraft("B3");
		clearEdited.resolve(true);
		await p3;

		expect(useCredentialDrafts.getState().modalTokenId).toBe("ak-SYNTHETIC-B3");
		expect(useCredentialDrafts.getState().modalTokenSecret).toBe("as-SYNTHETIC-B3");
	});

	test("WaveSpeed Save/Remove: normal submit clears only WaveSpeed; late completion after close/reopen or same-session edit preserves B", async () => {
		// Positive control: clears WaveSpeed draft only, keeps Modal drafts intact
		setModalDraft("KEEP-MODAL");
		useCredentialDrafts.getState().setWaveSpeedKey("ws-SYNTHETIC-A");
		const hOk = createWaveSpeedSaveHarness({});
		hOk.saveKey(false);
		await flush();

		expect(useCredentialDrafts.getState().waveSpeedKey).toBe("");
		expect(useCredentialDrafts.getState().modalTokenId).toBe("ak-SYNTHETIC-KEEP-MODAL");
		expect(useCredentialDrafts.getState().modalTokenSecret).toBe("as-SYNTHETIC-KEEP-MODAL");
		expect(hOk.bridgeInvocations()).toBe(1);
		expect(hOk.lastBridgeChannel()).toBe("gz:keys:set");
		expect(hOk.keyNotice()).toBe("WaveSpeed key saved — applied now.");

		// Deferred validation success after close -> reopen -> B must not invoke bridge or clear B
		useCredentialDrafts.getState().clearAll();
		useCredentialDrafts.getState().setWaveSpeedKey("ws-SYNTHETIC-A");
		const validation = deferred<{ balance: number }>();
		const hClosedVal = createWaveSpeedSaveHarness({ validation: validation.promise });
		hClosedVal.saveKey(false);

		hClosedVal.alive.current = false;
		hClosedVal.opSeq.current += 1;
		useCredentialDrafts.getState().clearAll();
		useCredentialDrafts.getState().setWaveSpeedKey("ws-SYNTHETIC-B");

		validation.resolve({ balance: 1 });
		await flush();

		expect(useCredentialDrafts.getState().waveSpeedKey).toBe("ws-SYNTHETIC-B");
		expect(hClosedVal.bridgeInvocations()).toBe(0);
		expect(hClosedVal.keyNotice()).toBe("");
		expect(hClosedVal.error()).toBe("");

		// Deferred bridge completion after close -> reopen -> B must not clear B
		useCredentialDrafts.getState().clearAll();
		useCredentialDrafts.getState().setWaveSpeedKey("ws-SYNTHETIC-A2");
		const bridgeCall = deferred<{ ok: boolean }>();
		const hClosedBridge = createWaveSpeedSaveHarness({ bridgeResult: bridgeCall.promise });
		hClosedBridge.saveKey(false);
		await flush();
		expect(hClosedBridge.bridgeInvocations()).toBe(1);

		hClosedBridge.alive.current = false;
		hClosedBridge.opSeq.current += 1;
		useCredentialDrafts.getState().clearAll();
		useCredentialDrafts.getState().setWaveSpeedKey("ws-SYNTHETIC-B2");

		bridgeCall.resolve({ ok: true });
		await flush();

		expect(useCredentialDrafts.getState().waveSpeedKey).toBe("ws-SYNTHETIC-B2");
		expect(hClosedBridge.keyNotice()).toBe("");

		// Deferred failure after close -> reopen -> B must not clear B or set error
		useCredentialDrafts.getState().clearAll();
		useCredentialDrafts.getState().setWaveSpeedKey("ws-SYNTHETIC-A3");
		const failVal = deferred<unknown>();
		const hFail = createWaveSpeedSaveHarness({ validation: failVal.promise });
		hFail.saveKey(false);

		hFail.alive.current = false;
		hFail.opSeq.current += 1;
		useCredentialDrafts.getState().clearAll();
		useCredentialDrafts.getState().setWaveSpeedKey("ws-SYNTHETIC-B3");

		failVal.reject(new Error("503 Service Unavailable"));
		await flush();

		expect(useCredentialDrafts.getState().waveSpeedKey).toBe("ws-SYNTHETIC-B3");
		expect(hFail.error()).toBe("");

		// Same-session concurrent edit counterexample during pending WaveSpeed save preserves B
		useCredentialDrafts.getState().clearAll();
		useCredentialDrafts.getState().setWaveSpeedKey("ws-SYNTHETIC-A4");
		const bridgeEdit = deferred<{ ok: boolean }>();
		const hEdit = createWaveSpeedSaveHarness({ bridgeResult: bridgeEdit.promise });
		hEdit.saveKey(false);
		await flush();

		// User edits the key in the same open Settings session before bridge responds
		useCredentialDrafts.getState().setWaveSpeedKey("ws-SYNTHETIC-EDITED");
		bridgeEdit.resolve({ ok: true });
		await flush();

		expect(useCredentialDrafts.getState().waveSpeedKey).toBe("ws-SYNTHETIC-EDITED");

		// Same-session concurrent edit during pending WaveSpeed remove preserves new key B
		useCredentialDrafts.getState().clearAll();
		const removeBridge = deferred<{ ok: boolean }>();
		const hRemove = createWaveSpeedSaveHarness({ bridgeResult: removeBridge.promise });
		hRemove.saveKey(true);
		await flush();
		expect(hRemove.lastBridgeChannel()).toBe("gz:keys:clear");

		useCredentialDrafts.getState().setWaveSpeedKey("ws-SYNTHETIC-AFTER-REMOVE");
		removeBridge.resolve({ ok: true });
		await flush();

		expect(useCredentialDrafts.getState().waveSpeedKey).toBe("ws-SYNTHETIC-AFTER-REMOVE");
	});
});

function createProviderSwitchHarness(options: {
	lang?: "en" | "ru";
	initialView?: { backend: "modal" | "wavespeed"; waveSpeedKeyHint: string | null };
	servicesCall: (route: string, body?: unknown) => Promise<unknown>;
	refreshViews?: () => Promise<void>;
}) {
	const alive = { current: true };
	const opSeq = { current: 0 };
	let view: { backend: "modal" | "wavespeed"; waveSpeedKeyHint: string | null } | null = options.initialView ?? {
		backend: "modal",
		waveSpeedKeyHint: null,
	};
	let busy = false;
	let error = "";
	let providerError = false;
	let providerNotice = "";
	let keyNotice = "";
	const providerName = (backend: "modal" | "wavespeed") => (backend === "wavespeed" ? "WaveSpeed" : "Modal");

	const compiled = compileCallback<{
		select: (backend: "modal" | "wavespeed") => void;
		saveKey: (remove?: boolean) => void;
	}>(
		`${GENERATION_RUN_CODE}\n${GENERATION_SELECT_CODE}\n${GENERATION_SAVE_CODE}\nconst __api = { select, saveKey };`,
		"__api",
		{
			useCredentialDrafts,
			serviceCredential,
			alive,
			opSeq,
			lang: options.lang ?? "en",
			t: (s: string) => s,
			providerName,
			setView: (next: { backend: "modal" | "wavespeed"; waveSpeedKeyHint: string | null }) => {
				view = next;
			},
			setBusy: (v: boolean) => {
				busy = v;
			},
			setError: (v: string) => {
				error = v;
			},
			setProviderError: (v: boolean) => {
				providerError = v;
			},
			setProviderNotice: (v: string) => {
				providerNotice = v;
			},
			setKeyNotice: (v: string) => {
				keyNotice = v;
			},
			setBalanceQuery: noop,
			bridge: () => ({ invoke: async () => ({ ok: true }) }),
			servicesCall: options.servicesCall,
			fetchMode: async () => view ?? { backend: "modal", waveSpeedKeyHint: null },
			load: async () => {},
			refreshViews: options.refreshViews ?? (async () => {}),
		},
	);

	const providerStatusGate = GENERATION_SRC.match(/\{(providerNotice && !providerError) && \(/)?.[1];
	const providerErrorGate = GENERATION_SRC.match(/\{(providerError && error) && <div role="alert"/)?.[1];
	const keyStatusGate = GENERATION_SRC.match(/\{(keyNotice && !keyError) && \(/)?.[1];
	if (!providerStatusGate || !providerErrorGate || !keyStatusGate) {
		throw new Error("Expected GenerationSettings feedback render gates not found");
	}

	const snapshot = () => {
		const keyError = !providerError ? error : "";
		return {
			view,
			busy,
			error,
			providerError,
			providerNotice,
			keyNotice,
			keyError,
			rendersProviderStatus: Boolean(
				new Function("providerNotice", "providerError", `return ${providerStatusGate}`)(providerNotice, providerError),
			),
			rendersProviderAlert: Boolean(
				new Function("providerError", "error", `return ${providerErrorGate}`)(providerError, error),
			),
			rendersKeyStatus: Boolean(new Function("keyNotice", "keyError", `return ${keyStatusGate}`)(keyNotice, keyError)),
		};
	};

	return {
		...compiled,
		alive,
		opSeq,
		snapshot,
	};
}

describe("QA-REVIEW-02: AI provider switch feedback separates section scope from error state", () => {
	test("successful switch to WaveSpeed and Modal renders role=status confirmation in both EN and RU without error state", async () => {
		for (const [lang, expectedWs, expectedModal] of [
			["en", "Using WaveSpeed — applied now.", "Using Modal — applied now."],
			["ru", "Выбран WaveSpeed — применено сразу.", "Выбран Modal — применено сразу."],
		] as const) {
			const h = createProviderSwitchHarness({
				lang,
				servicesCall: async (_route, body) => ({
					backend: (body as { backend: "modal" | "wavespeed" }).backend,
					waveSpeedKeyHint: null,
				}),
				// Even if secondary refreshViews rejects after POST /generation succeeded, confirmation must stay green
				refreshViews: async () => {
					throw new Error("transient refresh hiccup");
				},
			});

			h.select("wavespeed");
			await flush();
			let s = h.snapshot();
			expect(s.view?.backend).toBe("wavespeed");
			expect(s.providerError).toBe(false);
			expect(s.error).toBe("");
			expect(s.providerNotice).toBe(expectedWs);
			expect(s.rendersProviderStatus).toBe(true);
			expect(s.rendersProviderAlert).toBe(false);
			expect(s.busy).toBe(false);

			h.select("modal");
			await flush();
			s = h.snapshot();
			expect(s.view?.backend).toBe("modal");
			expect(s.providerError).toBe(false);
			expect(s.error).toBe("");
			expect(s.providerNotice).toBe(expectedModal);
			expect(s.rendersProviderStatus).toBe(true);
			expect(s.rendersProviderAlert).toBe(false);
		}
	});

	test("503 failure clears prior success notice, renders role=alert error without optimistic backend change, and recovers cleanly on next success", async () => {
		let shouldFail = false;
		const h = createProviderSwitchHarness({
			lang: "en",
			servicesCall: async (_route, body) => {
				if (shouldFail) throw new Error("503 Service Unavailable");
				return { backend: (body as { backend: "modal" | "wavespeed" }).backend, waveSpeedKeyHint: null };
			},
		});

		// First switch succeeds
		h.select("wavespeed");
		await flush();
		expect(h.snapshot().view?.backend).toBe("wavespeed");
		expect(h.snapshot().rendersProviderStatus).toBe(true);

		// Next switch fails with 503
		shouldFail = true;
		h.select("modal");
		await flush();
		const failed = h.snapshot();
		expect(failed.view?.backend).toBe("wavespeed");
		expect(failed.providerNotice).toBe("");
		expect(failed.providerError).toBe(true);
		expect(failed.error).toBe("503 Service Unavailable");
		expect(failed.rendersProviderStatus).toBe(false);
		expect(failed.rendersProviderAlert).toBe(true);
		// Provider 503 must not bleed into WaveSpeed key error state
		expect(failed.keyError).toBe("");

		// Recovery switch succeeds and restores role=status without error styling
		shouldFail = false;
		h.select("modal");
		await flush();
		const recovered = h.snapshot();
		expect(recovered.view?.backend).toBe("modal");
		expect(recovered.providerError).toBe(false);
		expect(recovered.error).toBe("");
		expect(recovered.providerNotice).toBe("Using Modal — applied now.");
		expect(recovered.rendersProviderStatus).toBe(true);
		expect(recovered.rendersProviderAlert).toBe(false);
	});

	test("WaveSpeed key error stays scoped to WaveSpeed and never flips provider section into error state", async () => {
		const h = createProviderSwitchHarness({
			lang: "en",
			servicesCall: async (route, body) => {
				if (route === "/generation") {
					return { backend: (body as { backend: "modal" | "wavespeed" }).backend, waveSpeedKeyHint: null };
				}
				throw new Error("Invalid WaveSpeed key");
			},
		});

		h.select("wavespeed");
		await flush();
		expect(h.snapshot().rendersProviderStatus).toBe(true);

		// Saving an invalid WaveSpeed key fails inside WaveSpeed section only
		useCredentialDrafts.getState().setWaveSpeedKey("short");
		h.saveKey(false);
		await flush();

		const afterKeyErr = h.snapshot();
		expect(afterKeyErr.providerError).toBe(false);
		expect(afterKeyErr.rendersProviderAlert).toBe(false);
		expect(afterKeyErr.rendersProviderStatus).toBe(true);
		expect(afterKeyErr.keyError).toContain("whole key");
		expect(afterKeyErr.rendersKeyStatus).toBe(false);
	});

	test("reordered and post-close provider responses are ignored and never corrupt newer state", async () => {
		const first = deferred<{ backend: "wavespeed"; waveSpeedKeyHint: null }>();
		const second = deferred<{ backend: "modal"; waveSpeedKeyHint: null }>();
		let calls = 0;
		const h = createProviderSwitchHarness({
			lang: "en",
			servicesCall: () => {
				calls += 1;
				return calls === 1 ? first.promise : second.promise;
			},
		});

		h.select("wavespeed");
		h.select("modal");
		second.resolve({ backend: "modal", waveSpeedKeyHint: null });
		await flush();
		expect(h.snapshot().view?.backend).toBe("modal");
		expect(h.snapshot().providerNotice).toBe("Using Modal — applied now.");
		expect(h.snapshot().rendersProviderStatus).toBe(true);

		// Late stale rejection from request 1 must not clobber request 2's confirmed success
		first.reject(new Error("503 stale failure"));
		await flush();
		const afterLateReject = h.snapshot();
		expect(afterLateReject.view?.backend).toBe("modal");
		expect(afterLateReject.providerError).toBe(false);
		expect(afterLateReject.error).toBe("");
		expect(afterLateReject.providerNotice).toBe("Using Modal — applied now.");
		expect(afterLateReject.rendersProviderStatus).toBe(true);

		// Post-close completion never emits a success notice or mutates view
		const closedReq = deferred<{ backend: "wavespeed"; waveSpeedKeyHint: null }>();
		const hClosed = createProviderSwitchHarness({
			lang: "ru",
			servicesCall: () => closedReq.promise,
		});
		hClosed.select("wavespeed");
		hClosed.alive.current = false;
		hClosed.opSeq.current += 1;
		closedReq.resolve({ backend: "wavespeed", waveSpeedKeyHint: null });
		await flush();

		const closedState = hClosed.snapshot();
		expect(closedState.view?.backend).toBe("modal");
		expect(closedState.providerNotice).toBe("");
		expect(closedState.rendersProviderStatus).toBe(false);
		expect(closedState.rendersProviderAlert).toBe(false);
	});

	test("wires accessible role=status for success notices and role=alert for real errors in GenerationSettings", () => {
		expect(GENERATION_SRC).toContain('role="status"');
		expect(GENERATION_SRC).toContain("data-generation-status");
		expect(GENERATION_SRC).toContain('role="alert"');
		expect(GENERATION_SRC).toContain("data-generation-error");
		expect(GENERATION_SRC).toContain("data-wavespeed-status");
		expect(GENERATION_SRC).toContain('role={keyError ? "alert" : "status"}');
		expect(GENERATION_SRC).toContain('data-wavespeed-error={keyError ? "" : undefined}');
	});
});

