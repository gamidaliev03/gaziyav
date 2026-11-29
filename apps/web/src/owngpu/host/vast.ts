// Vast.ai behind the Host interface (docs/OWN-GPU.md §4; facts: docs/maps-1127/owngpu-market.md §1). Every request is
// the one the official client sends (vast-ai/vast-cli vast.py @ 50c16ea5, 24.11.2026) and docs.vast.ai's REST reference
// prints (read 28.11.2026; the table is in docs/maps-1127/owngpu-reports/stage2.md):
//   user      GET    /api/v0/users/current                      (CLI: show user; the money left is `credit`, else `balance`)
//   search    POST   /api/v0/bundles/                           (CLI: search offers, the body is the query itself)
//   rent      PUT    /api/v0/asks/{id}/                         (CLI: create instance; the instance id is `new_contract`)
//   show      GET    /api/v0/instances/{id}/?owner=me           (CLI: show instance; {"instances": null} once gone)
//   list      GET    /api/v1/instances/?select_filters…&limit=25 (CLI: show instances; v0 /instances/ is deprecated there)
//             then   /api/v0/instances/?owner=me, then /api/v0/instances/ — tried by themselves, in that order
//   destroy   DELETE /api/v0/instances/{id}/  body {}            (CLI: destroy instance)
// Bearer key on every call, polled no faster than every 2.5 s; 429 (plain text, no Retry-After at Vast) backs off by
// itself. A 401 is the key; a 403 is a refusal of THAT call only (the caller decides whether it matters — a refused list
// never fails the key, only a refused rent is told to the user). Every call is noted for the diagnostics without the
// and http.ts `routed()`, so the self-tests' stand-in (STUDIO_FAKE_NET → GaziyavShell/test/fake-vast.mjs) gets them.
import { routed } from "@/studio/server/http";
import { fromVast, vastQuery } from "./offers";
import { type BalanceCheck, type Boot, type Host, type HostCall, HostError, type Live, type Need, type Offer, type Rented } from "./types";

export const VAST_API = "https://console.vast.ai/api/v0";
/** Statuses that never become `running` (Vast's own API notes): destroy and take the next offer. */
export const DEAD_STATUSES = ["exited", "unknown", "offline"];
/**
 * We never stop a machine, so a stopped one (an interruptible card outbid, §14.5) is as good as gone — and a stopped
 * instance bills its disk for ever: it is destroyed at once.
 */
export const STOPPED_STATUSES = ["stopped", "inactive"];
/** Vast's page where a key is made (docs.vast.ai «Manage API keys»: Keys page → API Keys → +New; full access by default). */
export const VAST_KEYS_PAGE = "https://cloud.vast.ai/manage-keys/";
/** Vast's page where money is added. */
export const VAST_BILLING_PAGE = "https://cloud.vast.ai/billing/";

export interface VastOptions {
	key: () => string | null;
	base?: string;
	fetch?: (input: string, init?: RequestInit) => Promise<Response>;
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
	/** Least milliseconds between two reads of the instances (show / list). */
	pollGapMs?: number;
	/** Milliseconds per attempt. */
	timeoutMs?: number;
	/** Each call as the diagnostics keep it (no key, no token, no body). */
	onCall?: (c: HostCall) => void;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * One gate for every Vast call of the app (real run 2, 28.11: a dozen searches in one second → 429 on nearly all).
 * Calls go out one after another, at least GAP_MS apart, whichever VastHost instance sends them.
 */
export const VAST_GAP_MS = 700;
const gate: { tail: Promise<void>; last: number } = ((globalThis as { __gzVastGate?: { tail: Promise<void>; last: number } }).__gzVastGate ??= {
	tail: Promise.resolve(),
	last: 0,
});
/** Offers per query, shared by every price label, estimate and start (a few minutes), and the search in flight. */
export const OFFERS_TTL_MS = 3 * 60_000;
/** The app's Vast host (the last one made): its cached offers are the card list's (no Vast call of its own). */
let current: VastHost | null = null;
/** The offers last read (every query), without asking Vast: for the card list and the price labels. */
export function cachedOffers(): Offer[] {
	return current?.cachedOffers() ?? [];
}
type Json = Record<string, unknown>;
type Answer = { status: number; json: Json; readable: boolean };

/** The CLI's query string: `k=quote_plus(json.dumps(v))` (strings as they are). */
const query = (q: Record<string, unknown>) =>
	Object.entries(q)
		.map(([k, v]) => `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v)).replace(/%20/g, "+")}`)
		.join("&");

export class VastHost implements Host {
	private readonly o: Required<Omit<VastOptions, "base" | "onCall">> & {
		base: string;
		onCall?: (c: HostCall) => void;
	};
	private last: Record<string, number> = {};
	/** The raw money fields of the last user read (amounts only, for the diagnostics). */
	lastUser?: { credit: unknown; balance: unknown };
	/** Offers per query (shared by every caller of this host) and the search in flight per query. */
	private offerCache = new Map<string, { at: number; list: Offer[] }>();
	private offerFlight = new Map<string, Promise<Offer[]>>();
	cachedOffers(): Offer[] {
		const seen = new Map<string, Offer>();
		for (const v of this.offerCache.values()) for (const o of v.list) seen.set(o.id, o);
		return [...seen.values()];
	}
	/** Which list request answered last (the next sweep starts with it). */
	private listWay = 0;
	constructor(o: VastOptions) {
		this.o = {
			base: o.base ?? VAST_API,
			fetch: o.fetch ?? ((input, init) => fetch(input, init)),
			now: o.now ?? Date.now,
			sleep: o.sleep ?? realSleep,
			pollGapMs: o.pollGapMs ?? 2500,
			timeoutMs: o.timeoutMs ?? 30_000,
			key: o.key,
			onCall: o.onCall,
		};
		current = this;
	}

	key(): boolean {
		return !!this.o.key();
	}

	/** The origin of the API (the v1 list lives beside v0). */
	private get origin(): string {
		return this.o.base.replace(/\/api\/v\d+\/?$/, "");
	}

	/**
	 * One request. `repeat`: a call that does nothing twice (reads, destroy) is repeated on a dropped connection and 5xx;
	 * the rent is not (a second rent would be a second machine) — only on 429, which surely did nothing. `url`: a full
	 * path from the origin (the v1 list) instead of one under the v0 base.
	 */
	private async req(call: string, method: string, p: string, body?: unknown, o: { repeat?: boolean; pace?: string; url?: boolean } = {}): Promise<Answer> {
		const key = this.o.key();
		if (!key) throw new HostError("key", "No Vast.ai key");
		for (let attempt = 1; ; attempt++) {
			if (o.pace) {
				const wait = (this.last[o.pace] ?? -Infinity) + this.o.pollGapMs - this.o.now();
				if (wait > 0) await this.o.sleep(wait);
				this.last[o.pace] = this.o.now();
			}
			await this.turn();
			const t0 = this.o.now();
			let res: Response | undefined;
			try {
				res = await this.o.fetch(routed(`${o.url ? this.origin : this.o.base}${p}`), {
					method,
					headers: {
						Authorization: `Bearer ${key}`,
						Accept: "application/json",
						...(body !== undefined ? { "Content-Type": "application/json" } : {}),
					},
					body: body !== undefined ? JSON.stringify(body) : undefined,
					signal: AbortSignal.timeout(this.o.timeoutMs),
				});
			} catch {
				this.note(call, 0, "no answer", t0);
				if (o.repeat && attempt < 4) {
					await this.o.sleep(1000 * 2 ** attempt);
					continue;
				}
				throw new HostError("net", "Vast.ai did not answer");
			}
			const text = await res.text().catch(() => "");
			let json: Json = {};
			let readable = !text;
			try {
				const v = text ? JSON.parse(text) : {};
				if (v && typeof v === "object" && !Array.isArray(v)) {
					json = v as Json;
					readable = true;
				}
			} catch {}
			const code = typeof json.error === "string" ? json.error : res.status === 429 ? "too_frequent" : undefined;
			const said = res.status >= 400 ? String(json.msg ?? json.message ?? json.detail ?? (readable ? "" : text)).slice(0, 160) : "";
			this.note(call, res.status, code, t0, said);
			if (res.status === 429 && attempt < 8) {
				// no Retry-After at Vast (docs «Rate Limits and Errors»): 2, 4, 8, 16, 30… s, a random part so waiting calls
				// do not come back together
				await this.o.sleep(Math.min(30_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 1000));
				continue;
			}
			if (res.status === 429) throw new HostError("busy", "Vast.ai is busy", 429, code);
			if (res.status >= 500 && o.repeat && attempt < 4) {
				await this.o.sleep(1000 * 2 ** attempt);
				continue;
			}
			if (res.status === 401) throw new HostError("key", "Vast.ai did not accept the key", 401, code);
			if (res.status === 403) throw new HostError("denied", `Vast.ai refused ${call}: ${String(json.msg ?? json.message ?? "").slice(0, 160)}`, 403, code);
			if (res.status === 402) throw new HostError("money", "The Vast.ai balance is too small", 402, code);
			return { status: res.status, json, readable };
		}
	}

	/** Waits for this call's turn at the app-wide gate (one call at a time, VAST_GAP_MS apart). */
	private async turn(): Promise<void> {
		const before = gate.tail;
		let free!: () => void;
		gate.tail = new Promise<void>((r) => {
			free = r;
		});
		await before;
		try {
			// (never more than one gap: a clock of another kind before must not hold a call)
			const wait = Math.min(VAST_GAP_MS, gate.last + VAST_GAP_MS - this.o.now());
			if (wait > 0) await this.o.sleep(wait);
		} finally {
			gate.last = this.o.now();
			free();
		}
	}

	private note(call: string, status: number, code: string | undefined, t0: number, msg = "") {
		try {
			this.o.onCall?.({
				call,
				status,
				...(code ? { code } : {}),
				...(msg ? { msg } : {}),
				ms: Math.max(0, this.o.now() - t0),
				at: this.o.now(),
			});
		} catch {}
	}

	async check(): Promise<BalanceCheck> {
		try {
			// the CLI's path has no trailing slash; the reference prints the same
			let a = await this.req("user", "GET", "/users/current", undefined, {
				repeat: true,
			});
			if (a.status === 404 || a.status === 405)
				a = await this.req("user", "GET", "/users/current/", undefined, {
					repeat: true,
				});
			if (a.status >= 400)
				return {
					ok: false,
					words: "Vast.ai did not answer.",
					fault: "net",
					status: a.status,
				};
			const usd = moneyLeft(a.json);
			if (!a.readable) return { ok: true, fault: "unreadable", status: a.status };
			this.lastUser = { credit: a.json.credit, balance: a.json.balance };
			return { ok: true, ...(usd !== undefined ? { usd } : {}) };
		} catch (error) {
			if (error instanceof HostError && error.fault === "key")
				return {
					ok: false,
					words: "Vast.ai did not accept the key.",
					fault: "key",
					status: error.status,
					code: error.code,
				};
			// the key is known but the balance may not be read with it (a key made for some calls only): the key is fine
			if (error instanceof HostError && error.fault === "denied") return { ok: true, fault: "denied", status: 403, code: error.code };
			if (error instanceof HostError)
				return {
					ok: false,
					words: "Vast.ai did not answer.",
					fault: error.fault,
					status: error.status,
					code: error.code,
				};
			return { ok: false, words: "Vast.ai did not answer.", fault: "net" };
		}
	}

	/**
	 * The offers for `need`: one search per query in flight for the whole app, the answer kept OFFERS_TTL_MS for every
	 * caller; when Vast is busy the last answer (≤ 15 min) stands in. `fresh`: the start's own read (the cache is younger
	 * than a minute or it is read again).
	 */
	async offers(need: Need, o: { fresh?: boolean } = {}): Promise<Offer[]> {
		const q = vastQuery(need);
		const k = JSON.stringify(q);
		const hit = this.offerCache.get(k);
		const age = hit ? this.o.now() - hit.at : Number.POSITIVE_INFINITY;
		// the start's read is always a new search (a rent from a cached list hits «no_such_ask»: real run 3)
		if (hit && !o.fresh && age < OFFERS_TTL_MS) return hit.list;
		const flying = this.offerFlight.get(k);
		if (flying && !o.fresh) return flying;
		const run = (async () => {
			try {
				const { status, json } = await this.req("search", "POST", "/bundles/", q, { repeat: true });
				if (status >= 400) throw new HostError("net", `Vast.ai search answered ${status}`, status, typeof json.error === "string" ? json.error : undefined);
				const list = (Array.isArray(json.offers) ? (json.offers as Json[]) : [])
					.map(fromVast)
					.filter((x): x is NonNullable<ReturnType<typeof fromVast>> => !!x);
				this.offerCache.set(k, { at: this.o.now(), list });
				return list;
			} catch (error) {
				if (hit && !o.fresh && age < 15 * 60_000) return hit.list;
				throw error;
			} finally {
				this.offerFlight.delete(k);
			}
		})();
		this.offerFlight.set(k, run);
		return run;
	}

	async rent(offer: Offer, boot: Boot): Promise<Rented> {
		// the CLI's body: env as {"-p 8443:8443": "1", NAME: value}, runtype "args" with the args list for the entrypoint
		const env: Record<string, string> = {
			...boot.env,
			[`-p ${boot.port}:${boot.port}`]: "1",
		};
		// docs.vast.ai «Creating Instances with the API» → Entrypoint Behavior: with runtype «args» the image's own
		// ENTRYPOINT is kept and the args are passed TO it — Vast's base images (vastai/comfy) parse them as flags and
		// ignore unknown ones («Warning: Unknown flag»), so the bootstrap would never run. With an SSH runtype Vast's own
		// entrypoint replaces the image's and runs `onstart` (≤ 4048 characters, the reference's limit) after it has
		// initialised: the bootstrap goes there, in the background, its words in a log on the machine.
		const body = {
			client_id: "me",
			image: boot.image,
			// never more disk than the host has (disk is shown, not a filter — the owner, 29.11): the oldest model makes room
			disk: offer.diskGb > 0 ? Math.max(20, Math.min(boot.diskGb, Math.floor(offer.diskGb) - 2)) : boot.diskGb,
			label: boot.label,
			env,
			runtype: "ssh_direct",
			onstart: onstartOf(boot.args),
			target_state: "running",
			cancel_unavail: true,
			// the cheap seat: an interruptible rent at its bid (dollars an hour), the CLI's «price»
			...(offer.bid ? { price: offer.bid } : {}),
			// a local volume (the CLI's --create-volume / --link-volume with --mount-path): the models outlive this card
			...(boot.volume
				? {
						volume_info: {
							mount_path: boot.volume.mountPath,
							create_new: !!boot.volume.create,
							volume_id: Number(boot.volume.create ?? boot.volume.link),
							...(boot.volume.create ? { name: boot.volume.name, size: boot.volume.sizeGb } : {}),
						},
					}
				: {}),
		};
		const createdAt = this.o.now();
		let a: Answer;
		try {
			a = await this.req("rent", "PUT", `/asks/${encodeURIComponent(offer.id)}/`, body);
		} catch (error) {
			// 403 on a rent: «not your own» offers (a host's machine) are taken, the rest is the key (proven on THIS call)
			if (error instanceof HostError && error.fault === "denied" && /not your own|own machines/i.test(error.message))
				throw new HostError("taken", "The offer was taken", 403, error.code);
			throw error;
		}
		const { status, json } = a;
		if (status === 404 || status === 410) throw new HostError("taken", "The offer was taken", status, typeof json.error === "string" ? json.error : undefined);
		const id = json.new_contract;
		if (status >= 400 || json.success === false || id === undefined || id === null) {
			const msg = String(json.msg ?? json.error ?? "");
			if (/no longer available|not available|unavailable|already rented|no_such_ask|resources_unavailable/i.test(`${msg} ${String(json.error ?? "")}`))
				throw new HostError("taken", "The offer was taken", status, typeof json.error === "string" ? json.error : undefined);
			if (/balance|credit|insufficient/i.test(msg)) throw new HostError("money", "The Vast.ai balance is too small", status);
			if (/verif|confirm.*email|email.*confirm/i.test(msg))
				throw new HostError("refused", `Vast.ai refused the rent: ${msg.slice(0, 120)}`, status, typeof json.error === "string" ? json.error : undefined);
			throw new HostError("refused", `Vast.ai refused the rent (${status}${msg ? `: ${msg.slice(0, 160)}` : ""})`, status, typeof json.error === "string" ? json.error : undefined);
		}
		return { id: String(id), label: boot.label, offer, createdAt };
	}

	/** Volume offers on one machine (the CLI's «search volumes», its default filters), cheapest storage first. */
	async volumeOffers(machine: string, sizeGb: number): Promise<Array<{ id: string; storageUsdGbMonth?: number }>> {
		const q = { verified: { eq: true }, external: { eq: false }, disk_space: { gte: sizeGb }, machine_id: { eq: Number(machine) }, order: [["storage_cost", "asc"]], limit: 8, allocated_storage: sizeGb };
		const { status, json } = await this.req("volume search", "POST", "/volumes/search/", q, { repeat: true });
		if (status >= 400) throw new HostError("net", `Vast.ai volume search answered ${status}`, status);
		const rows = Array.isArray(json.offers) ? (json.offers as Json[]) : [];
		return rows.filter((r) => r.id !== undefined).map((r) => ({ id: String(r.id), ...(typeof r.storage_cost === "number" ? { storageUsdGbMonth: r.storage_cost } : {}) }));
	}

	/** This account's local volumes (the CLI's «show volumes»: GET /volumes?owner=me&type=local_volume). */
	async volumes(): Promise<Array<{ id: string; name: string; machine: string; sizeGb: number; status?: string }>> {
		const { status, json } = await this.req("volumes", "GET", `/volumes?${query({ owner: "me", type: "local_volume" })}`, undefined, { repeat: true });
		if (status >= 400) throw new HostError("net", `Vast.ai volumes answered ${status}`, status);
		const rows = Array.isArray(json.volumes) ? (json.volumes as Json[]) : [];
		return rows.map((r) => ({ id: String(r.id), name: String(r.label ?? r.name ?? ""), machine: String(r.machine_id ?? ""), sizeGb: Number(r.disk_space ?? 0), ...(typeof r.status === "string" ? { status: r.status } : {}) }));
	}

	/** Deletes a volume (the CLI's «delete volume»: DELETE /volumes/?id=): every card using it must be destroyed first. */
	async deleteVolume(id: string): Promise<void> {
		const { status } = await this.req("volume delete", "DELETE", `/volumes/?${query({ id: Number(id) })}`, undefined, { repeat: true });
		if (status >= 400 && status !== 404) throw new HostError("net", `Vast.ai did not delete the volume (${status})`, status);
	}

	async live(id: string): Promise<Live> {
		const { status, json, readable } = await this.req("show", "GET", `/instances/${encodeURIComponent(id)}/?owner=me`, undefined, {
			repeat: true,
			pace: "instances",
		});
		if (status === 404 || status === 410) return { id, state: "gone" };
		if (status >= 400) throw new HostError("net", `Vast.ai answered ${status}`, status);
		if (!readable) throw new HostError("unreadable", "Vast.ai's answer could not be read", status);
		// a destroyed instance answers {"instances": null}
		if ("instances" in json && !json.instances) return { id, state: "gone" };
		const inst = (json.instances ?? json.instance ?? json) as Json | null;
		if (!inst || (typeof inst === "object" && Object.keys(inst).length === 0)) return { id, state: "gone" };
		if (Array.isArray(inst)) {
			const one = (inst as Json[]).find((i) => String(i.id) === String(id));
			return one ? liveOf(one, id) : { id, state: "gone" };
		}
		return liveOf(inst, id);
	}

	/**
	 * This install's instances by label. The ways, each tried by itself when the one before is refused, missing or
	 * unreadable: the CLI's paged v1 list, the v0 list with owner=me, the bare v0 list. A 401 stops at once (the key);
	 * when every way fails the last refusal is thrown and the caller falls back on its own ledger.
	 */
	async mine(labelPrefix: string): Promise<Live[]> {
		const ways = [() => this.listV1(), () => this.listV0("/instances/?owner=me"), () => this.listV0("/instances/")];
		let lastError: unknown = null;
		for (let i = 0; i < ways.length; i++) {
			const at = (this.listWay + i) % ways.length;
			try {
				const rows = await ways[at]();
				this.listWay = at;
				return rows
					.map((r) => {
						try {
							return liveOf(r, String(r.id ?? ""));
						} catch {
							return null;
						}
					})
					.filter((l): l is Live => !!l && !!l.id && !!l.label && l.label.startsWith(labelPrefix));
			} catch (error) {
				if (error instanceof HostError && error.fault === "key") throw error;
				lastError = error;
			}
		}
		throw lastError instanceof HostError ? lastError : new HostError("unreadable", "Vast.ai's list could not be read");
	}

	private async listV1(): Promise<Json[]> {
		const rows: Json[] = [];
		const params: Record<string, unknown> = {
			select_filters: {},
			order_by: [{ col: "id", dir: "asc" }],
			limit: 25,
		};
		for (let page = 0; page < 40; page++) {
			const { status, json, readable } = await this.req("list", "GET", `/api/v1/instances/?${query(params)}`, undefined, {
				repeat: true,
				pace: "instances",
				url: true,
			});
			if (status >= 400) throw new HostError(status === 404 || status === 405 ? "unreadable" : "net", `Vast.ai list answered ${status}`, status);
			if (!readable || !Array.isArray(json.instances ?? [])) throw new HostError("unreadable", "Vast.ai's list could not be read", status);
			rows.push(...((json.instances as Json[] | undefined) ?? []).filter((r) => r && typeof r === "object"));
			const next = json.next_token;
			if (typeof next !== "string" || !next) return rows;
			params.after_token = next;
		}
		return rows;
	}

	private async listV0(p: string): Promise<Json[]> {
		const { status, json, readable } = await this.req("list v0", "GET", p, undefined, { repeat: true, pace: "instances" });
		if (status >= 400) throw new HostError("net", `Vast.ai list answered ${status}`, status);
		if (!readable || !Array.isArray(json.instances)) throw new HostError("unreadable", "Vast.ai's list could not be read", status);
		return (json.instances as Json[]).filter((r) => r && typeof r === "object");
	}

	/** The CLI's `vastai stop instance`: PUT /instances/{id}/ {state:"stopped"} (the reference's «manage instance»). */
	async stop(id: string): Promise<void> {
		const { status, json } = await this.req("stop", "PUT", `/instances/${encodeURIComponent(id)}/`, { state: "stopped" }, { repeat: true });
		if (status >= 400 || json.success === false) throw new HostError("net", `Vast.ai did not stop the instance (${status})`, status);
	}

	/** The CLI's `vastai start instance`: PUT /instances/{id}/ {state:"running"}; it may then wait in «scheduling». */
	async start(id: string): Promise<void> {
		const { status, json } = await this.req("start", "PUT", `/instances/${encodeURIComponent(id)}/`, { state: "running" }, { repeat: true });
		if (status === 404 || status === 410) throw new HostError("taken", "The kept instance is gone", status);
		// 200 with {error: "resources_unavailable"}: the host's GPU is rented by someone else (real run 3)
		const code = typeof json.error === "string" ? json.error : undefined;
		if (code || json.success === false || status >= 400)
			throw new HostError(
				code && /unavailable/i.test(code) ? "taken" : "net",
				`Vast.ai did not start the instance (${status}${code ? ` ${code}` : ""})`,
				status,
				code,
			);
	}

	/**
	 * The instance's own log (the CLI's `vastai show logs`: PUT /instances/request_logs/{id}/ {tail} → a result_url the
	 * log is fetched from once it is written). Its last lines, at most 4000 characters; "" when it could not be had.
	 */
	async logs(id: string, tail = 80): Promise<string> {
		const { status, json } = await this.req("logs", "PUT", `/instances/request_logs/${encodeURIComponent(id)}/`, { tail: String(tail) });
		const url = typeof json.result_url === "string" ? json.result_url : "";
		if (status >= 400 || !url) return "";
		for (let i = 0; i < 20; i++) {
			await this.o.sleep(i ? 1000 : 300);
			const r = await this.o.fetch(routed(url), { signal: AbortSignal.timeout(10_000) }).catch(() => null);
			if (r?.ok) {
				const text = (await r.text().catch(() => "")).replace(/\n\s*\n/g, "\n");
				return text.slice(-4000);
			}
		}
		return "";
	}

	async destroy(id: string): Promise<void> {
		const { status, json } = await this.req("destroy", "DELETE", `/instances/${encodeURIComponent(id)}/`, {}, { repeat: true });
		if (status === 404 || status === 410) return; // already gone
		if (status >= 400 || json.success === false) throw new HostError("net", `Vast.ai did not confirm the destroy (${status})`, status);
	}
}

/** The bootstrap as the instance's onstart: started in the background so Vast's entrypoint goes on. */
export const onstartOf = (boot: string) => `(${boot}) > /var/log/gz-boot.log 2>&1 &`;
/** Characters the onstart wrapper adds to the bootstrap line (the whole must stay within 4048). */
export const ONSTART_EXTRA = onstartOf("").length;

/**
 * The money left on the account. The CLI shows two fields, `credit` (the console's credit) and `balance`; which one
 * carries the prepaid money is not said in the reference, so the larger of the two readable ones is taken (a debt shows
 * as a negative `balance`; the prepaid money as `credit`). Both raw values are kept in the diagnostics.
 */
export function moneyLeft(json: Json): number | undefined {
	const vals = ["credit", "balance"]
		.map((k) => {
			const raw = json[k];
			return typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : Number.NaN;
		})
		.filter((n) => Number.isFinite(n));
	if (!vals.length) return undefined;
	return Math.round(Math.max(...vals) * 100) / 100;
}

/** An instance record of show / list → Live. The external port of 8443 is read from Docker's map (flight: confirm). */
export function liveOf(inst: Json, id: string, port = 8443): Live {
	const actual = String(inst.actual_status ?? inst.cur_state ?? "").toLowerCase();
	const label = typeof inst.label === "string" ? inst.label : undefined;
	const usdHour = typeof inst.dph_total === "number" ? inst.dph_total : undefined;
	if (DEAD_STATUSES.includes(actual)) return { id, state: "gone", error: actual, label, usdHour };
	const intended = String(inst.intended_status ?? "").toLowerCase();
	if (STOPPED_STATUSES.includes(actual) || (intended === "stopped" && actual !== "loading" && actual !== "running"))
		return { id, state: "gone", error: "stopped", label, usdHour };
	if (actual !== "running") return { id, state: "starting", label, usdHour };
	const ip = typeof inst.public_ipaddr === "string" ? inst.public_ipaddr.trim() : "";
	const mapped = mappedPort(inst.ports, port);
	return {
		id,
		state: ip && mapped ? "running" : "starting",
		address: ip && mapped ? { host: ip, port: mapped } : undefined,
		label,
		usdHour,
	};
}

/** `ports` as Docker gives it ({"8443/tcp":[{HostIp, HostPort}]}) or a plain number map; null while it is not there. */
export function mappedPort(ports: unknown, inner: number): number | null {
	if (!ports || typeof ports !== "object") return null;
	const entry = (ports as Record<string, unknown>)[`${inner}/tcp`] ?? (ports as Record<string, unknown>)[String(inner)];
	const first = Array.isArray(entry) ? (entry.find((e) => e && typeof e === "object" && !String((e as Json).HostIp ?? "").includes(":")) ?? entry[0]) : entry;
	const raw = first && typeof first === "object" ? (first as Json).HostPort : first;
	const n = Number(raw);
	return Number.isInteger(n) && n > 0 && n < 65536 ? n : null;
}
