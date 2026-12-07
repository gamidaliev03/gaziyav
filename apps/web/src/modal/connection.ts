import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { serviceKey } from "@/studio/server/providers/services";
import { studioHome } from "@/studio/server/settings";
import { StudioError } from "@/studio/server/errors";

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

export function modalTokenPair(value?: string): ModalTokenPair | null {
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

function readManaged(): ModalConnection | null {
	try {
		const data = JSON.parse(fs.readFileSync(file(), "utf8")) as { baseUrl?: unknown; studioKey?: unknown };
		const baseUrl = String(data.baseUrl ?? "").replace(/\/$/, "");
		const studioKey = String(data.studioKey ?? "");
		if (/^https:\/\/[\w.-]+\.modal\.run$/.test(baseUrl) && studioKey) return { baseUrl, studioKey, source: "managed" };
	} catch {}
	return null;
}

export function modalConnection(): ModalConnection | null {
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

export function saveModalConnection(connection: { baseUrl: string; studioKey: string }): ModalConnection {
	fs.mkdirSync(studioHome(), { recursive: true });
	const target = file();
	fs.writeFileSync(`${target}.tmp`, JSON.stringify({ ...connection, updatedAt: Date.now() }), { mode: 0o600 });
	fs.renameSync(`${target}.tmp`, target);
	return { ...connection, source: "managed" };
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
	const { deployModalStudio } = await import("./manager");
	const made = await deployModalStudio(pair, { dayCapUsd: options.dayCapUsd ?? Number(process.env.MODAL_DAILY_CAP_USD ?? 0.8), existingKey: current?.studioKey });
	const latest = modalTokenPair();
	if (generation !== connectionGeneration || latest?.id !== pair.id || latest?.secret !== pair.secret) {
		throw new StudioError("The Modal credentials changed during deployment. Connect again.");
	}
	return saveModalConnection(made);
}
