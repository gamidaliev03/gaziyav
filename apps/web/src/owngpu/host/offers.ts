// Which offer to rent (docs/OWN-GPU.md §4): the filter, the score, the host book's say. Pure: no network, no clock.
//
// Fact read on Vast's public search, 28.11.2026 (no key): datacenter RTX 5090 offers charge $0.004–0.039 per GB of
// download; only one of 63 passes the spec's $0.006 / GB. So the $0.006 ceiling is the FIRST pass; when nothing passes
// it, a second pass allows up to $0.04 / GB — the score already counts the download's dollars, so a dear line only wins
// when it is the only one (report: contractChanges).
import type { HostBook } from "./hostbook";
import type { CardClass, Need, Offer } from "./types";

/**
 * The classes by the card's memory (wish 163, «на любой видюхе»): every card Vast rents from 16 GB up, by memory, not by
 * name. light: 16–30 GB (4060 Ti 16 GB, 4070 Ti, 4080, A4000, 3090, 4090, A5000, L4…), fast: 32–78 GB (5090, A6000,
 * L40S, A100 40 GB…), big: 80 GB and more (A100 80 GB, H100, H200, PRO 6000…). Below 16 GB nothing is offered.
 */
export const CLASS_CARDS: Record<CardClass, { minVramMb: number; maxVramMb: number }> = {
	light: { minVramMb: 15_000, maxVramMb: 31_000 },
	fast: { minVramMb: 31_000, maxVramMb: 79_000 },
	big: { minVramMb: 79_000, maxVramMb: 1_000_000 },
};
/** Ampere and newer (bf16, the image's CUDA 12.8): Vast's compute_cap × 100. */
export const COMPUTE_MIN = 800;
export const CLASS_RANK: Record<CardClass, number> = {
	light: 0,
	fast: 1,
	big: 2,
};
/** A machine of class `have` runs a job that asks for `want`. */
export const classCovers = (have: CardClass, want: CardClass) => CLASS_RANK[have] >= CLASS_RANK[want];
export function classOf(_card: string, vramMb: number): CardClass | null {
	for (const cls of ["big", "fast", "light"] as CardClass[]) if (vramMb >= CLASS_CARDS[cls].minVramMb && vramMb < CLASS_CARDS[cls].maxVramMb) return cls;
	return null;
}

export const LIMITS = {
	reliability: 0.98,
	downMbps: 800,
	downMbpsBigPack: 2000,
	/** Setup speed is the product (real run 3): lines this fast are taken first when there are any. */
	downMbpsPreferred: 1000,
	/** The fastest lines first when any fit (the download is the whole wait: the owner, 28.11). */
	downMbpsBest: 2000,
	/** The relaxed tier's line (a start never dies on an empty strict list). */
	downMbpsRelaxed: 300,
	/** Below this line (Mbit/s) a card is never offered: a 30 GB model would take over 20 minutes to land. */
	downMbpsFloor: 200,
	/** Upload (Mbit/s): results come back from the card. */
	upMbps: 200,
	/** The newest CUDA the host's driver runs well (Vast's cuda_max_good) must reach the image's. */
	cudaMin: 12.8,
	/** The disk's measured speed (MB/s, Vast's disk_bw): the weights land there. */
	diskMBps: 500,
	/** A host whose measured download was slower than this (MB/s) is never rented again (100 MB/s = 800 Mbit/s banned
	 *  good lines and emptied the list; 29.11: only a really dead line, under 15 MB/s, is kept out). */
	slowHostMBps: 15,
	bigPackGb: 60,
	// the download's price per GB is a hard filter (the owner's money, 28.11: a $38.67/TB host ate half his balance);
	// no wider second pass any more
	downUsdGb: 0,
	downUsdGbWide: 0,
	rentableSeconds: 6 * 3600,
	/** Offers within this share of the best score count as near-equal: the host book picks among them. */
	nearEqual: 0.05,
	/** Hours a session is expected to last, for the score (the card's hour price × this + the start cost). */
	sessionHours: 0.75,
};

/** A raw offer of Vast's search (`POST /bundles/`) → the host-neutral Offer; null when a field the app needs is missing. */
export function fromVast(raw: Record<string, unknown>):
	| (Offer & {
			rented?: boolean;
			verified?: boolean;
			deverified?: boolean;
			arm?: boolean;
			ondemand?: boolean;
			ports?: number;
	  })
	| null {
	const n = (k: string) => (typeof raw[k] === "number" && Number.isFinite(raw[k]) ? (raw[k] as number) : Number.NaN);
	const id = raw.id ?? raw.ask_contract_id;
	if (id === undefined || !raw.gpu_name || !Number.isFinite(n("dph_total"))) return null;
	const geo = String(raw.geolocation ?? "");
	const country = /,\s*([A-Z]{2})\s*$/.exec(geo)?.[1] ?? (/^[A-Z]{2}$/.test(geo) ? geo : "");
	const rel = Number.isFinite(n("reliability2")) ? n("reliability2") : n("reliability");
	return {
		id: String(id),
		host: String(raw.host_id ?? ""),
		machine: String(raw.machine_id ?? ""),
		card: String(raw.gpu_name).replace(/_/g, " "),
		cards: Number.isFinite(n("num_gpus")) ? n("num_gpus") : 1,
		vramMb: Number.isFinite(n("gpu_ram")) ? n("gpu_ram") : 0,
		// an interruptible offer is paid at its bid: the least bid that holds, 15 % above the minimum (flight: how often it is lost)
		usdHour: raw.is_bid === true && Number.isFinite(n("min_bid")) ? Math.round(n("min_bid") * 1.15 * 1000) / 1000 : n("dph_total"),
		...(raw.is_bid === true && Number.isFinite(n("min_bid")) ? { bid: Math.round(n("min_bid") * 1.15 * 1000) / 1000 } : {}),
		downMbps: Number.isFinite(n("inet_down")) ? n("inet_down") : 0,
		downUsdGb: Number.isFinite(n("inet_down_cost")) ? n("inet_down_cost") : 1,
		upUsdGb: Number.isFinite(n("inet_up_cost")) ? n("inet_up_cost") : 1,
		diskGb: Number.isFinite(n("disk_space")) ? n("disk_space") : 0,
		reliability: Number.isFinite(rel) ? rel : 0,
		datacenter: raw.hosting_type === 1 || raw.datacenter === true,
		country,
		rentableSeconds: Number.isFinite(n("duration")) ? n("duration") : 0,
		...(Number.isFinite(n("storage_cost")) ? { storageUsdGbMonth: n("storage_cost") } : {}),
		...(Number.isFinite(n("cuda_max_good")) ? { cuda: n("cuda_max_good") } : {}),
		// the share of the machine's GPUs this offer is (below 1: the machine has more of the same card)
		...(Number.isFinite(n("gpu_frac")) ? { gpuFrac: n("gpu_frac") } : {}),
		...(Number.isFinite(n("cpu_ram")) ? { ramMb: n("cpu_ram") } : {}),
		...(Number.isFinite(n("compute_cap")) ? { computeCap: n("compute_cap") } : {}),
		rented: raw.rented === true,
		verified: raw.verification === undefined ? raw.verified !== false : raw.verification === "verified",
		// Vast took the host's check back (it failed Vast's own tests): never rented
		deverified: raw.verification === "deverified",
		// the image is built for x86: an ARM machine (GB10) never starts it
		arm: typeof raw.cpu_arch === "string" && raw.cpu_arch !== "" && raw.cpu_arch !== "amd64",
		ondemand: raw.is_bid !== true,
		ports: Number.isFinite(n("direct_port_count")) ? n("direct_port_count") : 0,
	};
}

type Candidate = Offer & {
	rented?: boolean;
	verified?: boolean;
	deverified?: boolean;
	arm?: boolean;
	ondemand?: boolean;
	ports?: number;
	/** Host RAM (MB, Vast's cpu_ram) and the GPU's compute capability × 100 (wish 163). */
	ramMb?: number;
	computeCap?: number;
};

/** The offers that may be rented for `need`; `wide`: the second pass on the download price. */
export function filterOffers(offers: Candidate[], need: Need, wide = false): Candidate[] {
	const cls = CLASS_CARDS[need.cls];
	const bigPack = need.downloadGb > LIMITS.bigPackGb;
	const base = offers.filter(
		(o) =>
			o.rented !== true &&
			// verified hosts only: both cards that failed and charged him on 29.11 (no answer on the port; an 8 MB/s line)
			// were unverified hosts — «я не должен страдать и переплачивать» comes before a longer list
			o.verified !== false &&
			o.deverified !== true &&
			o.arm !== true &&
			// line only ranks the offers
			(need.economy ? o.ondemand === false : o.ondemand !== false) &&
			o.cards === 1 &&
			o.vramMb >= cls.minVramMb &&
			o.vramMb < cls.maxVramMb &&
			(!need.card || o.card === need.card) &&
			(!need.minVramMb || o.vramMb >= need.minVramMb) &&
			// the host RAM the streamed part of the models needs on this card (wish 163)
			(!need.ramGbAt || ((o as Candidate & { ramMb?: number }).ramMb ?? Number.POSITIVE_INFINITY) >= need.ramGbAt(o.vramMb / 1024) * 1000) &&
			((o as Candidate & { computeCap?: number }).computeCap === undefined ||
				((o as Candidate & { computeCap?: number }).computeCap as number) >= COMPUTE_MIN) &&
			// «Auto»: no card on which a model of the project runs past the sensible time (a picked card is taken as picked)
			(need.card || !need.slowOn || !need.slowOn(o.card, o.vramMb / 1024)) &&
			// the main filter is the free line and the memory/disk (the owner, 29.11); these only keep out the broken ones
			o.reliability >= 0 &&
			o.downUsdGb <= (wide ? LIMITS.downUsdGbWide : LIMITS.downUsdGb) &&
			o.upUsdGb <= LIMITS.downUsdGb &&
			(o.ports === undefined || o.ports >= 1) &&
			((o as Candidate & { cuda?: number }).cuda === undefined || ((o as Candidate & { cuda?: number }).cuda as number) >= LIMITS.cudaMin) &&
			(!need.datacenterOnly || o.datacenter),
	);
	// them (order: verified first, then the faster line, then the score), it never hides a card from the list
	void bigPack;
	return base;
}

/** Dollars of the start: the pack's download at the host's price, plus the card's time while it downloads. */
export function startCost(o: Offer, downloadGb: number, measuredMBps?: number): number {
	const mbps = measuredMBps ? measuredMBps * 8 : o.downMbps;
	const seconds = mbps > 0 ? (downloadGb * 8 * 1000) / mbps : 3600;
	return downloadGb * o.downUsdGb + (seconds / 3600) * o.usdHour;
}

/** The score of §4: the card's hour price × the expected session + the start cost. Lower is better. */
export function scoreOffer(o: Offer, need: Pick<Need, "downloadGb">, book?: HostBook, hours = LIMITS.sessionHours): number {
	return o.usdHour * hours + startCost(o, need.downloadGb, book?.downMBps(o.host));
}

/**
 * The offers in the order to try: the strict download price first, then the wide one; host-book skips out; by score; among
 * near-equal offers a host the book knows to be good goes first.
 */
export function rankOffers(offers: Candidate[], need: Need, book?: HostBook, now = Date.now()): Offer[] {
	// never again a host that measured slower than the floor (its own download, kept in the book)
	// only a host that failed to start twice is left out for a while (book.skip); no speed ban (29.11 «пороги не нужны»)
	const ok = (o: Offer) => !book?.skip(o.host, o.card, now);
	const strict = filterOffers(offers, need).filter(ok);
	const ids = new Set(strict.map((o) => o.id));
	// the dearer lines come after every cheap one (more offers to fall back on when a start fails)
	const wide = filterOffers(offers, need, true).filter((o) => ok(o) && !ids.has(o.id));
	return [...order(strict, need, book), ...order(wide, need, book)];
}

function order(list: Offer[], need: Need, book?: HostBook): Offer[] {
	// the price decides; an unverified host counts 15 % dearer and a line under 1000 Mbit/s 10 % dearer («быстрый
	// желательно»), so a $9.73 verified card never comes before a $0.89 unverified one of the same class
	const weight = (o: Offer) => 1 + ((o as Candidate).verified === false ? 0.15 : 0) + (o.downMbps >= LIMITS.downMbpsPreferred ? 0 : 0.1);
	const scored = list.map((o) => ({ o, s: scoreOffer(o, need, book) * weight(o) })).sort((a, b) => a.s - b.s);
	if (scored.length > 1 && book) {
		const best = scored[0].s;
		const near = scored.filter((x) => x.s <= best * (1 + LIMITS.nearEqual));
		const good = near.filter((x) => book.good(x.o.host));
		if (good.length) {
			const first = good.sort((a, b) => a.s - b.s)[0];
			return [first.o, ...scored.filter((x) => x !== first).map((x) => x.o)];
		}
	}
	return scored.map((x) => x.o);
}

/** The query sent to Vast's search for `need` (filters the host applies itself; rankOffers checks them again). */
export function vastQuery(need: Need): Record<string, unknown> {
	const cls = CLASS_CARDS[need.cls];
	const q: Record<string, unknown> = {
		// the reference's examples write the names with «_», the CLI with spaces: both are asked
		...(need.card ? { gpu_name: { in: [need.card, need.card.replace(/ /g, "_")] } } : {}),
		num_gpus: { eq: 1 },
		gpu_ram: cls.maxVramMb < 1_000_000 ? { gte: cls.minVramMb, lt: cls.maxVramMb } : { gte: cls.minVramMb },
		compute_cap: { gte: COMPUTE_MIN },
		// verified hosts only (29.11: the unverified ones failed after being paid for)
		verified: { eq: true },
		rentable: { eq: true },
		rented: { eq: false },
		external: { eq: false },
		// the relaxed tier never leaves an empty list over a hair: a little less reliability, a shorter rentable window
		direct_port_count: { gte: 1 },
		inet_down_cost: { lte: LIMITS.downUsdGb },
		inet_up_cost: { lte: LIMITS.downUsdGb },
		// the image's CUDA (12.8: the RTX 5090 and the PRO 6000 need it) — a host with an older driver never starts it
		cuda_max_good: { gte: LIMITS.cudaMin },
		// the owner, 29.11: «главный фильтр — чтоб трафик не был платным и для моих основных моделей хватало памяти, RAM и
		// диска» — speed, disk speed and reliability only rank the offers (rankOffers), they never empty the list
		// the cheap seat asks for interruptible offers ("bid" in the reference and the CLI)
		type: need.economy ? "bid" : "ondemand",
		order: [["dph_total", "asc"]],
		// every card of the class's memory range, cheapest first: enough rows that the local filters (RAM, time) leave some
		limit: 400,
		allocated_storage: need.diskGb,
	};
	if (need.datacenterOnly) q.datacenter = { eq: true };
	if (need.machine && /^\d+$/.test(need.machine)) q.machine_id = { eq: Number(need.machine) };
	return q;
}
