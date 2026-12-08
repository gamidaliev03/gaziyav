import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { serviceKey } from "@/studio/server/providers/services";
import { studioHome } from "@/studio/server/settings";
import { StudioError } from "@/studio/server/errors";
import { parseModalDailyLimit, type ModalSetupStage } from "@/settings/modal-shared";

export interface ModalConnection {
	baseUrl: string;
	studioKey: string;
	source: "env" | "managed" | "test";
}

export interface ModalTokenPair {
	id: string;
	secret: string;
}

const file = () => path.join(studioHome(), "modal-connection.json");
let connectionGeneration = 0;
let setupStage: ModalSetupStage | undefined;

export function modalSetupStage(): ModalSetupStage | undefined {
	return setupStage;
}

async function withModalSetup<T>(work: (setStage: (stage: ModalSetupStage) => void) => Promise<T>): Promise<T> {
	if (setupStage) throw new StudioError("A Modal deployment is already in progress. Try again when it finishes.");
	setupStage = "runtime";
	try {
		return await work(stage => { setupStage = stage; });
	} finally {
		setupStage = undefined;
	}
}

type StagedModalPair = ModalTokenPair & { dailyLimit?: number };
type PairingStore = { pending?: string; pairs: Record<string, StagedModalPair> };

function pairingStore(): PairingStore {
	const raw = serviceKey("modal-pairing");
	return raw ? JSON.parse(raw) : { pairs: {} };
}

export function pendingModalPairing(): { pendingPairing?: string; pendingDailyLimit?: number } {
	const { pending, pairs } = pairingStore();
	if (!pending || pending === readManaged()?.pairingId || !Object.hasOwn(pairs, pending)) return {};
	const dailyLimit = parseModalDailyLimit(pairs[pending].dailyLimit);
	return { pendingPairing: pending, pendingDailyLimit: dailyLimit ?? undefined };
}

export async function promoteModalPairing(pending: string, expectedDailyLimit?: number) {
	if (!/^[a-f0-9-]{36}$/.test(pending)) throw new StudioError("Modal credentials changed. Retry.");
	const effective = modalConnection();
	if (effective && effective.source !== "managed") throw new StudioError("An externally configured Modal connection is active.");
	const active = readManaged();
	if (active?.pairingId === pending) {
		// The pairing committed and the UI still holds the previous form, for example after a lost reply.
		if (expectedDailyLimit !== undefined && expectedDailyLimit !== active.dailyLimit) throw new StudioError("Modal setup changed. Check its daily spend limit and try again.");
		return withModalSetup(async onStatus => {
			onStatus("verify");
			const { modalStats, verifyModalConnection } = await import("./provider");
			const [checked, stats] = await Promise.all([verifyModalConnection(active), modalStats(active)]);
			assertModalConnection(active);
			return { ...checked, stats };
		});
	}
	let store = pairingStore();
	// The renderer IPC acknowledgement and the utility-process key notification use different ports.
	for (let n = 0; n < 20 && (!store.pairs[pending] || (expectedDailyLimit !== undefined && store.pairs[pending].dailyLimit !== expectedDailyLimit)); n++) {
		await new Promise(resolve => setTimeout(resolve, 50));
		store = pairingStore();
	}
	const pair = Object.hasOwn(store.pairs, pending) ? store.pairs[pending] : null;
	if (!pending || !pair || pending !== store.pending) throw new StudioError("Modal credentials changed. Retry.");
	const dayCapUsd = parseModalDailyLimit(pair.dailyLimit);
	if (dayCapUsd === null) throw new StudioError("Confirm the daily spend limit to finish Modal setup.");
	if (expectedDailyLimit !== undefined && expectedDailyLimit !== dayCapUsd) throw new StudioError("Modal setup changed. Check its daily spend limit and try again.");
	const generation = connectionGeneration;
	return withModalSetup(async onStatus => {
		const { deployModalStudio } = await import("./manager");
		const made = await deployModalStudio({ id: pair.id, secret: pair.secret }, { dayCapUsd, onStatus });
		onStatus("verify");
		if (!/^https:\/\/[\w.-]+\.modal\.run$/.test(made.baseUrl) || !made.studioKey) throw new StudioError("Modal connected, but its health check failed.");
		const candidate: ModalConnection = { ...made, source: "managed" };
		const { modalStats, setModalDailyLimit, verifyModalConnection } = await import("./provider");
		const assertCurrentPairing = () => {
			const latest = pairingStore();
			if (generation !== connectionGeneration || latest.pending !== pending || latest.pairs[pending]?.dailyLimit !== dayCapUsd) {
				throw new StudioError("Modal setup changed. Check its daily spend limit and try again.");
			}
		};
		const checked = await verifyModalConnection(candidate);
		let stats = await modalStats(candidate);
		assertCurrentPairing();
		// Reusing an existing deployment leaves its previous configuration intact.
		if (stats.daily_cap_usd !== dayCapUsd) {
			stats = await setModalDailyLimit(dayCapUsd, candidate);
			assertCurrentPairing();
		}
		saveModalConnection(made, pending, dayCapUsd);
		connectionGeneration++;
		// A crash before cleanup leaves the selected pair readable on the next launch.
		const port = (process as unknown as { parentPort?: { postMessage: (message: unknown) => void } }).parentPort;
		try { port?.postMessage({ type: "modal-pair-promoted", pending }); } catch {}
		return { ...checked, stats };
	});
}

export function modalTokenPair(value?: string): ModalTokenPair | null {
	const binding = value === undefined ? readManaged()?.pairingId : undefined;
	if (binding) {
		const pair = pairingStore().pairs[binding];
		return pair ? { id: pair.id, secret: pair.secret } : null;
	}
	const id = serviceKey("modal-token-id").trim();
	const secret = serviceKey("modal-token-secret").trim();
	const text = value !== undefined ? value.trim() : id && secret ? JSON.stringify({ id, secret }) : serviceKey("modal").trim();
	if (!text) return null;
	try {
		const parsed = JSON.parse(text) as { id?: unknown; secret?: unknown; token_id?: unknown; token_secret?: unknown };
		const id = String(parsed.id ?? parsed.token_id ?? "").trim();
		const secret = String(parsed.secret ?? parsed.token_secret ?? "").trim();
		if (id && secret) return { id, secret };
	} catch {}
	const split = text.indexOf(":");
	if (split > 0) {
		const id = text.slice(0, split).trim();
		const secret = text.slice(split + 1).trim();
		if (id && secret) return { id, secret };
	}
	// One pasted field may hold the two Modal tokens on separate lines or separated by whitespace.
	const parts = text.split(/\s+/).filter(Boolean);
	if (parts.length === 2) return { id: parts[0], secret: parts[1] };
	return null;
}

function readManaged(): (ModalConnection & { pairingId?: string; dailyLimit?: number }) | null {
	try {
		const data = JSON.parse(fs.readFileSync(file(), "utf8")) as { baseUrl?: unknown; studioKey?: unknown; pairingId?: unknown; dailyLimit?: unknown };
		const baseUrl = String(data.baseUrl ?? "").replace(/\/$/, "");
		const studioKey = String(data.studioKey ?? "");
		if (/^https:\/\/[\w.-]+\.modal\.run$/.test(baseUrl) && studioKey) {
			return {
				baseUrl,
				studioKey,
				source: "managed",
				pairingId: typeof data.pairingId === "string" ? data.pairingId : undefined,
				dailyLimit: parseModalDailyLimit(data.dailyLimit) ?? undefined,
			};
		}
	} catch {}
	return null;
}

export function modalConnection(): (ModalConnection & { dailyLimit?: number }) | null {
	if (process.env.STUDIO_TEST === "1" && process.env.MODAL_TEST_URL) {
		return { baseUrl: process.env.MODAL_TEST_URL.replace(/\/$/, ""), studioKey: process.env.MODAL_TEST_KEY ?? "test", source: "test" };
	}
	const baseUrl = String(process.env.MODAL_STUDIO_URL ?? "").replace(/\/$/, "");
	const studioKey = String(process.env.MODAL_STUDIO_KEY ?? process.env.STUDIO_KEY ?? "");
	if (baseUrl && studioKey) return { baseUrl, studioKey, source: "env" };
	return readManaged();
}

export function hasModalConnection(): boolean {
	return !!modalConnection() || !!modalTokenPair();
}

export function modalAccountMark(connection = modalConnection()): string | null {
	if (!connection) return null;
	const { origin, pathname } = new URL(connection.baseUrl);
	return createHash("sha256").update(`modal-workspace\n${origin}${pathname}`).digest("hex");
}

/** A workspace can rotate its editor key without changing its billing account. */
export function modalPairingMark(connection = modalConnection()): string | null {
	return connection ? createHash("sha256").update(`modal-status\n${connection.baseUrl}\n${connection.studioKey}`).digest("hex") : null;
}

/** Ignore responses for an account that was disconnected or replaced while the request was in flight. */
export function assertModalConnection(expected: ModalConnection): void {
	const current = modalConnection();
	if (current?.source !== expected.source || current.baseUrl !== expected.baseUrl || current.studioKey !== expected.studioKey) {
		throw new StudioError("Modal credentials changed. Retry.");
	}
}

export function managedModalDailyLimit(): number | undefined {
	const current = modalConnection();
	return current?.source === "managed" ? current.dailyLimit : undefined;
}

export function saveManagedModalDailyLimit(dailyLimit: number): boolean {
	if (modalConnection()?.source !== "managed") return false;
	const current = readManaged();
	if (!current) return false;
	saveModalConnection(current, current.pairingId, dailyLimit);
	return true;
}

export function saveModalConnection(
	{ baseUrl, studioKey }: { baseUrl: string; studioKey: string },
	pairingId = readManaged()?.pairingId,
	dailyLimit = readManaged()?.dailyLimit,
): ModalConnection {
	fs.mkdirSync(studioHome(), { recursive: true });
	const target = file();
	const temp = `${target}.${randomUUID()}.tmp`;
	try {
		const fd = fs.openSync(temp, "wx", 0o600);
		try {
			fs.writeFileSync(fd, JSON.stringify({ baseUrl, studioKey, pairingId, dailyLimit, updatedAt: Date.now() }));
			fs.fsyncSync(fd);
		} finally { fs.closeSync(fd); }
		fs.renameSync(temp, target);
	} finally { fs.rmSync(temp, { force: true }); }
	return { baseUrl, studioKey, source: "managed" };
}

export function clearModalConnection() {
	fs.rmSync(file(), { force: true });
	connectionGeneration++;
}

export async function ensureModalConnection(options: { forceDeploy?: boolean; dayCapUsd?: number; deployIfMissing?: boolean } = {}): Promise<ModalConnection> {
	const current = modalConnection();
	if (current && (!options.forceDeploy || current.source !== "managed")) return current;
	const pair = modalTokenPair();
	if (!pair) throw new StudioError("Connect Modal first: Settings → Services.");
	if (options.deployIfMissing === false && !options.forceDeploy) throw new StudioError("Modal has not been deployed. Connect it in Settings → Services.");
	const generation = connectionGeneration;
	return withModalSetup(async onStatus => {
		const { deployModalStudio } = await import("./manager");
		const made = await deployModalStudio(pair, { dayCapUsd: options.dayCapUsd ?? Number(process.env.MODAL_DAILY_CAP_USD ?? 0.8), existingKey: current?.studioKey, onStatus });
		onStatus("verify");
		const { verifyModalConnection } = await import("./provider");
		await verifyModalConnection({ ...made, source: "managed" });
		const latest = modalTokenPair();
		if (generation !== connectionGeneration || latest?.id !== pair.id || latest?.secret !== pair.secret) {
			throw new StudioError("The Modal credentials changed during deployment. Connect again.");
		}
		return saveModalConnection(made);
	});
}
