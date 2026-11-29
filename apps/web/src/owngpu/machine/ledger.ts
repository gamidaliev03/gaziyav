// The ledger (docs/OWN-GPU.md §7, §11): own-gpu.json in the app's data folder. The intent of a rent is written — with
// fsync — BEFORE the rent call, so a crash between «rented» and «the id is saved» still leaves the label for the sweep;
// every step after it updates the record; a session is moved to `done` with its accounting only when the host said the
// instance is gone. Mode 600, temp file + fsync + rename. It keeps the session's own token and certificate pin (to take
// a running machine back after the server restarted); never the Vast key, a prompt or a file.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sessionUsd } from "./session";

export interface SessionRec {
	id: string;
	label: string;
	/** «my»: a computer of one's own (§14.2), never billed. */
	host: "vast" | "my";
	/** «kept»: the instance is STOPPED with its models on its disk, billed at its storage rate until keptUntil. */
	state: "intent" | "rented" | "ready" | "returning" | "gone" | "kept";
	keptUntil?: number;
	diskGb?: number;
	offer: { id: string; host: string; card: string; cls: string; usdHour: number; downUsdGb: number; upUsdGb: number; machine?: string };
	instanceId?: string;
	/** When the intent was written (ms). */
	createdAt: number;
	rentedAt?: number;
	readyAt?: number;
	destroyedAt?: number;
	address?: { host: string; port: number };
	fp?: string;
	token?: string;
	/** Bytes INTO the machine (the packs from the internet, the app's uploads) and OUT of it (results): billed per byte. */
	downBytes: number;
	upBytes: number;
	balanceBefore?: number;
	balanceAfter?: number;
	/** GPU seconds per job of this session (for the per-job split). */
	jobs: Record<string, number>;
	why?: string;
	usd?: number;
	flight?: boolean;
	unguarded?: boolean;
}

export interface LedgerData {
	v: 1;
	install: string;
	open: SessionRec[];
	done: SessionRec[];
}

const KEEP_DONE = 200;

/** The local calendar day of a time, «2026-11-28». */
export function dayOf(ms: number): string {
	const d = new Date(ms);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export class Ledger {
	data: LedgerData;
	constructor(private readonly file: string | null) {
		this.data = Ledger.read(file);
	}

	static read(file: string | null): LedgerData {
		const fresh = (): LedgerData => ({ v: 1, install: crypto.randomBytes(4).toString("hex"), open: [], done: [] });
		if (!file) return fresh();
		try {
			const j = JSON.parse(fs.readFileSync(file, "utf8")) as LedgerData;
			if (j?.v === 1 && typeof j.install === "string" && /^[0-9a-f]{8}$/.test(j.install)) return { ...j, open: j.open ?? [], done: j.done ?? [] };
		} catch {}
		return fresh();
	}

	get install(): string {
		return this.data.install;
	}

	/** Written with fsync: on disk before this returns. */
	write(): void {
		if (!this.file) return;
		fs.mkdirSync(path.dirname(this.file), { recursive: true });
		const tmp = `${this.file}.${process.pid}.tmp`;
		const fd = fs.openSync(tmp, "w", 0o600);
		try {
			fs.writeSync(fd, JSON.stringify(this.data));
			fs.fsyncSync(fd);
		} finally {
			fs.closeSync(fd);
		}
		fs.renameSync(tmp, this.file);
		try {
			const dir = fs.openSync(path.dirname(this.file), "r");
			fs.fsyncSync(dir);
			fs.closeSync(dir);
		} catch {}
	}

	/** Saves the install id the first time (the label prefix must not change between runs). */
	ensureSaved(): void {
		if (this.file && !fs.existsSync(this.file)) this.write();
	}

	intent(rec: SessionRec): SessionRec {
		this.data.open.push(rec);
		this.write();
		return rec;
	}

	get(id: string): SessionRec | undefined {
		return this.data.open.find((s) => s.id === id);
	}

	update(id: string, patch: Partial<SessionRec>): SessionRec | undefined {
		const s = this.get(id);
		if (!s) return undefined;
		Object.assign(s, patch);
		this.write();
		return s;
	}

	/** The host confirmed the instance is gone (or it was never rented): the session is booked and moved to `done`. */
	close(id: string, patch: Partial<SessionRec>, now: number): SessionRec | undefined {
		const s = this.get(id);
		if (!s) return undefined;
		Object.assign(s, patch, { state: "gone" as const });
		s.destroyedAt ??= now;
		s.usd = s.rentedAt ? sessionUsd(s, s.destroyedAt) : 0;
		delete s.token;
		this.data.open = this.data.open.filter((x) => x !== s);
		this.data.done.push(s);
		while (this.data.done.length > KEEP_DONE) this.data.done.shift();
		this.write();
		return s;
	}

	/** Dollars of the own card on the local day of `now`: finished sessions of the day + what the open ones cost so far. */
	today(now: number): number {
		const day = dayOf(now);
		let usd = 0;
		for (const s of this.data.done) if (s.destroyedAt && dayOf(s.destroyedAt) === day) usd += s.usd ?? 0;
		for (const s of this.data.open) if (s.rentedAt) usd += sessionUsd(s, now);
		return Math.round(usd * 10000) / 10000;
	}

	/** The open record of a label (the sweep's question). */
	byLabel(label: string): SessionRec | undefined {
		return this.data.open.find((s) => s.label === label);
	}
}
