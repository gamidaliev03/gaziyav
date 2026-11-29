// The card list shown when the own card is turned on (the owner, 28.11: «предложил выбрать карту — 3090, 4090, 5090 и
// прочее, от меньшего к большему, подписав рядом прайс примерный и как это повлияет на время генерации и качество») and
// the disk the app picks by itself («дисковое пространство ты сам подбери оптимально, чтоб влезли все наши модели»).
// Pure: the offers come from the shared cache (never a Vast call of its own), the models from the catalog.
import { type CardClass, classFor, ownCatalog, OWN_FAL_MODELS, OWN_TABLE_SECONDS, ownGenModel } from "./catalog";
import { CLASS_RANK, classOf } from "./host/offers";
import { fitsCard, ramNeedGb, slowOn, SPEED, unitSecondsOn } from "./speed";
import type { Offer } from "./host/types";

/** ComfyUI, the worker and the system image on the card's disk (GB). */
const BASE_GB = 25;

export interface OwnModelFit {
	id: string;
	title: string;
	/**
	 * Wish 163 — every card runs the same flagship files: «full» in a sensible time; «slow» it runs, but one picture / clip
	 * takes past the sensible time; «no» a backend that cannot stream from RAM needs more memory (`needGb`).
	 */
	fit: "full" | "slow" | "no";
	/** ≈ seconds of one unit on this card (one picture, one clip, one second of output, 1000 characters). */
	seconds?: number;
	needGb?: number;
}
export interface CardChoice {
	card: string;
	cls: CardClass;
	vramGb: number;
	/** The cheapest offer of this card seen now (dollars an hour). */
	usdHour: number;
	offers: number;
	/** ≈ seconds of one picture / one 5-s clip of the project's models (or the usual ones) on this card. */
	pictureSeconds?: number;
	videoSeconds?: number;
	models: OwnModelFit[];
	recommended?: boolean;
	/** ≈ minutes until this project's models are on the card (its measured line, else the offer's). */
	setupMinutes?: number;
	/** The host RAM the project's models need on this card (GB) and the most the offers seen have. */
	ramGb?: number;
}

const allIds = (): string[] => [...ownCatalog().map((m) => m.ws.id), ...Object.keys(OWN_TABLE_SECONDS)];
const titleOf = (id: string) => ownGenModel(id)?.ws.title ?? OWN_FAL_MODELS.find((m) => m.id === id)?.title ?? id.replace(/^own\//, "");

/** The classes a model runs on and its download on each. */
function classesOf(id: string): {
	classes: CardClass[];
	own?: CardClass;
	gb: Partial<Record<CardClass, number>>;
	packs: Partial<Record<CardClass, string[]>>;
} {
	const gen = ownGenModel(id);
	if (gen)
		return {
			classes: gen.meta.classes,
			own: classFor(gen.meta),
			gb: gen.meta.downloadGb,
			packs: gen.meta.packs,
		};
	const row = OWN_TABLE_SECONDS[id];
	return row
		? {
				classes: [row.cls],
				own: row.cls,
				gb: { [row.cls]: row.downloadGb },
				packs: { [row.cls]: row.packs },
			}
		: { classes: [], gb: {}, packs: {} };
}

/** How a model fits a card (wish 163): memory for a backend that cannot stream, then its time there. */
export function fitOnCard(id: string, card: string, vramGb: number): Pick<OwnModelFit, "fit" | "seconds" | "needGb"> {
	const gen = ownGenModel(id);
	if (!gen) return classesOf(id).classes.length ? { fit: "full" } : { fit: "no" };
	if (!fitsCard(gen.meta, vramGb)) return { fit: "no", ...(gen.meta.minVramGb ? { needGb: gen.meta.minVramGb } : {}) };
	const sec = unitSecondsOn(gen.meta, card, vramGb);
	return { fit: slowOn(gen.meta, card, vramGb) ? "slow" : "full", ...(sec ? { seconds: Math.round(sec) } : {}) };
}
/** By class (its reference card): kept for the callers that know no card. */
export function fitOn(id: string, cls: CardClass): OwnModelFit["fit"] {
	const ref = { light: ["RTX 4090", 24], fast: ["RTX 5090", 32], big: ["RTX PRO 6000", 96] } as const;
	return fitOnCard(id, ref[cls][0], ref[cls][1]).fit;
}

/** The build of a model a card of class `cls` takes (wish 163: every class has the same files). */
function buildOn(id: string, cls: CardClass): CardClass | null {
	const { classes } = classesOf(id);
	if (classes.includes(cls)) return cls;
	const fits = classes.filter((c) => CLASS_RANK[c] <= CLASS_RANK[cls]);
	return fits.length ? fits.reduce((a, c) => (CLASS_RANK[c] > CLASS_RANK[a] ? c : a), fits[0]) : null;
}

/**
 * The disk for a card of class `cls`: every model the project may use (its own picks; none picked → the whole list)
 * at the build that card takes, plus ComfyUI and the system, plus a quarter for outputs and updates; rounded up to 50 GB.
 */
/** Room for trying other models (downloaded when first used) on the default disk (the lead, 28.11). */
export const TRY_ROOM_GB = 30;

/**
 * The disk for a card of class `cls`. Default: the models chosen per job in Settings → Services (`ids`) and the ones
 * this project already used (`used`) that run on that card, plus TRY_ROOM_GB for others; `all`: every model of the list.
 * Plus ComfyUI and the system, plus a quarter, rounded up to 50 GB.
 */
export function diskPlanGb(
	cls: CardClass,
	ids: string[],
	o: { used?: string[]; all?: boolean; room?: number; base?: number } = {},
): { gb: number; modelsGb: number; models: number } {
	const list = o.all ? allIds() : [...new Set([...ids, ...(o.used ?? [])])];
	// a pack shared by several models (a text encoder, a VAE) lands once: each model's download is split over its packs
	const packs = new Map<string, number>();
	let n = 0;
	for (const id of list) {
		const b = buildOn(id, cls);
		if (!b) continue;
		const m = classesOf(id);
		const names = m.packs[b]?.length ? (m.packs[b] as string[]) : [id];
		const each = (m.gb[b] ?? 0) / names.length;
		for (const p of names) packs.set(p, Math.max(packs.get(p) ?? 0, each));
		n++;
	}
	const modelsGb = [...packs.values()].reduce((a, x) => a + x, 0);
	const room = o.room ?? (o.all ? 0 : TRY_ROOM_GB);
	const base = o.base ?? BASE_GB;
	const gb = Math.min(
		2000,
		Math.max(o.room === 0 ? 20 : 100, Math.ceil(((modelsGb + base + room) * 1.1) / (o.room === 0 ? 10 : 50)) * (o.room === 0 ? 10 : 50)),
	);
	return { gb, modelsGb: Math.round(modelsGb), models: n };
}

function secondsOn(id: string | undefined, card: string, vramGb: number): number | undefined {
	const gen = id ? ownGenModel(id) : undefined;
	const s = gen ? unitSecondsOn(gen.meta, card, vramGb) : undefined;
	return s ? Math.round(s) : undefined;
}

/**
 * The cards on offer now (from the cached offers), smallest to largest, each with its price, its time for the project's
 * picture and video models and which of the project's models it runs. The recommended one: the cheapest that runs every
 * picked model in full; else the largest there is.
 */
export function cardChoices(
	offers: Offer[],
	picks: { image?: string; video?: string; ids: string[] },
	opts: { mbpsOf?: (offer: Offer) => number | undefined; gbOf?: (cls: CardClass) => number } = {},
): CardChoice[] {
	const by = new Map<string, CardChoice>();
	const ids = picks.ids.length ? picks.ids : allIds();
	// the project's picture / video models, else the first of the list that runs on that card
	const first = (kind: "image" | "video", cls: CardClass) => ownCatalog().find((m) => m.ws.kind === kind && buildOn(m.ws.id, cls))?.ws.id;
	for (const o of offers) {
		const cls = classOf(o.card, o.vramMb);
		if (!cls) continue;
		// the host's measured line (MB/s), else 60 % of the offer's own figure
		const speed = (opts.mbpsOf?.(o) ?? (o.downMbps > 0 ? (o.downMbps / 8) * 0.6 : 0)) || 0;
		const mins = speed > 0 && opts.gbOf ? Math.max(1, Math.round((opts.gbOf(cls) * 1000) / speed / 60 + 1)) : undefined;
		const have = by.get(o.card);
		if (have) {
			have.offers++;
			if (o.usdHour < have.usdHour) have.usdHour = o.usdHour;
			if (mins !== undefined && (have.setupMinutes === undefined || mins < have.setupMinutes)) have.setupMinutes = mins;
			continue;
		}
		by.set(o.card, {
			card: o.card,
			cls,
			vramGb: Math.round(o.vramMb / 1024),
			usdHour: o.usdHour,
			offers: 1,
			pictureSeconds: secondsOn(picks.image ?? first("image", cls), o.card, o.vramMb / 1024),
			videoSeconds: secondsOn(picks.video ?? first("video", cls), o.card, o.vramMb / 1024),
			// every model of the list, so a model that does not fit (or is too slow on) this card is dark everywhere, not only
			models: allIds().map((id) => ({
				id,
				title: titleOf(id),
				...fitOnCard(id, o.card, o.vramMb / 1024),
			})),
			...(() => {
				const r = Math.max(
					0,
					...ids.map((id) => {
						const m = ownGenModel(id)?.meta;
						return m ? ramNeedGb(m, o.vramMb / 1024) : 0;
					}),
				);
				return r ? { ramGb: r } : {};
			})(),
			...(mins !== undefined ? { setupMinutes: mins } : {}),
		});
	}
	const list = [...by.values()].sort((a, b) => a.vramGb - b.vramGb || (SPEED[a.card] ?? 1) - (SPEED[b.card] ?? 1) || a.usdHour - b.usdHour);
	// «Auto» (wish 163): the cheapest card on which the project's picks all run in a sensible time; with none picked, the
	// cheapest card that runs the most models in a sensible time
	const byPrice = [...list].sort((a, b) => a.usdHour - b.usdHour);
	const fullCount = (c: CardChoice) => c.models.filter((m) => m.fit === "full").length;
	const rec = picks.ids.length
		? (byPrice.find((c) => picks.ids.every((id) => c.models.find((m) => m.id === id)?.fit === "full")) ?? list.at(-1))
		: byPrice.find((c) => fullCount(c) >= Math.max(...list.map(fullCount)) - 1);
	if (rec) rec.recommended = true;
	return list;
}
