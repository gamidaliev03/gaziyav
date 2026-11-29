// The guards' numbers and sentences (docs/OWN-GPU.md §7, §12). Each closes one way money could leak. Pure.
import { startCost } from "../host/offers";
import type { Offer } from "../host/types";

export const G = {
	/** The app renews the machine's lease this often. */
	leaseEveryMs: 30_000,
	/** The lease the machine is given (it destroys itself when nobody renews it and no job runs). */
	leaseSeconds: 600,
	/** The flight's shortened lease (§11: the machine must return itself). */
	flightLeaseSeconds: 60,
	/** Rent → ready, then this host is destroyed and the next offer taken (twice). */
	startLimitMs: 12 * 60_000,
	/** Rent → the instance running: a host that has not brought it up by then is dropped and the next offer taken (29.11: an
	 *  RTX 4090 stood «loading» 9.5 min at «99 %», then went offline; a good host runs it in about 2.5 min). */
	loadLimitMs: 5 * 60_000,
	/** The card runs with its address but nothing answers the handshake: after this long it is given up (and one other is tried). */
	helloLimitMs: 90_000,
	/** After a start failed on every try, no job starts a card again for this long by itself (only a press of the user). */
	failedHoldMs: 15 * 60_000,
	/** A kept card started again must run within this long (Vast: >30 s in «scheduling» means its GPU was rented). */
	resumeLimitMs: 75_000,
	/** Further offers tried after the first one fails to start. */
	retries: 1,
	/** An unanswered idle reminder turns the card off after this (the models stay on their volume). */
	// wish 160: no answer for a minute → OFF by itself (the pause: the models stay on the stopped card)
	remindAnswerMs: 60_000,
	/** The most the ON preload puts on the card by itself (GB); the rest downloads on its first use. */
	preloadCapGb: 40,
	/** Free refusals (the offer was taken) a start goes through, and in how long, before it says so. */
	freeTries: 8,
	freeWindowMs: 75_000,
	/** Taken offers (404 / 410) skipped without counting as a try. */
	takenSkips: 6,
	/** The machine's own session limit, on its own clock. */
	maxSeconds: 8 * 3600,
	/** The sweep of leftovers by label. */
	sweepEveryMs: 10 * 60_000,
	/** No answer from the worker for this long → ask the host whether the machine is still there. */
	silentMs: 60_000,
	/** No answer from a machine the host still runs for this long → give it back (nothing can be done on it). */
	deafMs: 5 * 60_000,
	/** Polls of the host while the instance starts (Vast: no faster than 2.5 s). */
	pollHostMs: 3000,
	/** Polls of the worker's health while it prepares or loads packs. */
	pollHealthMs: 2000,
	/** The balance must cover the start and this much of the card. */
	balanceHours: 0.25,
	/** Idle return with «and give back», and on a host that cannot return itself. */
	shortIdleMin: 2,
	/** An intent older than this with no instance id is looked for by its label only. */
	intentStaleMs: 3 * 60_000,
	/** «My machine»: the invite's computer must answer within this (its generator may take longer to be ready). */
	myReachMs: 60_000,
	/** Self-tests only (index.ts, STUDIO_TEST=1): the idle return in minutes, instead of the row's setting. */
	idleOverrideMin: 0,
	/** «Hold»: after this long without a job one quiet line says the card is still on (it is never turned off unsaid). */
	holdRemindMs: 30 * 60_000,
	/** While ON, the worker's own last-resort session limit (the app never ends it by its clock). */
	holdMaxSeconds: 24 * 3600,
};

/** Seconds between the destroy's attempts: 2, 4, 8, 15, 30, then every 60 s. */
export const destroyBackoffMs = (attempt: number) => [2, 4, 8, 15, 30, 60][Math.min(attempt, 5)] * 1000;

/** Dollars the balance must hold before renting this offer for `downloadGb` of packs. */
export function balanceNeeded(o: Offer, downloadGb: number, measuredMBps?: number): number {
	return Math.round((startCost(o, downloadGb, measuredMBps) + G.balanceHours * o.usdHour) * 100) / 100;
}

const usd = (x: number) => `$${x < 1 ? x.toFixed(2) : x.toFixed(2).replace(/\.00$/, "")}`;

/** The sentences of §12 (the Russian lines are in i18n/ru-1127-owngpu.ts). */
export const W = {
	noOffer: (verifiedAllowed: boolean) =>
		verifiedAllowed ? "No free card that fits right now." : "No free card that fits right now. In Services you can allow any verified host.",
	balance: (have: number, need: number) => `The Vast.ai balance is ${usd(have)}: starting takes about ${usd(need)}.`,
	dayCap: (cap: number) => `Today's limit for the own card (${usd(cap)}) is reached.`,
	overCap: (cap: number, cheapest: number) => `No card under ${usd(cap)} an hour right now; the cheapest is ${usd(cheapest)} an hour.`,
	key: "Vast.ai did not accept the key.",
	/** Vast refused the rent itself with this key (403 on the rent call): one sentence, the row adds the button to Vast's page. */
	keyRent: "Vast.ai would not start a card with this key. Make a new key on Vast.ai and paste it here.",
	noKey: "Add your Vast.ai key first: Settings → Services.",
	noAnswer: "Vast.ai did not answer.",
	notStarted: "No card started this time; nothing is rented now. Turn it on again.",
	/** The idle reminder was not answered: the card went off by itself. */
	autoOff: "The card stood idle and was turned off by itself; your models are kept, ON brings it back quickly.",
	/** A new Vast account that must confirm its email (or finish its profile) before it may rent: the row adds the link. */
	verify: "Vast.ai asks this new account to confirm its email first: open Vast.ai → Account, confirm it, then turn the card on again.",
	/** A model with no build for the card that is on (one card per session: it is never swapped for a job). */
	doesNotFit: (card: string) => `This model does not fit on ${card}: pick a bigger card in Settings → Services.`,
	/** The stopped card's keep time passed with no own-card job: deleted (one quiet line in the row). */
	keptUnused: (hours: number) => `The models were deleted: the card was not used for ${hours} h.`,
	/** Every fitting offer was taken by others while renting (nothing was paid). */
	allTaken: "Every fitting card was taken by others just now; nothing is rented. Turn it on again in a minute.",
	/** Vast kept answering «too many requests» while the card was being found (real run 2). */
	/** The card picked for the project is not on offer now (nothing is rented). */
	noCard: (card: string) => `No ${card} is free right now; pick another card in Settings → Services or let the app choose.`,
	busy: "Vast.ai was too busy to find a card just now; nothing is rented. Turn it on again in a minute.",
	/** A start stopped by itself (not by the owner's switch): why, in one line. */
	stopped: (why: string) => `The start was stopped (${why}); nothing is rented now.`,
	keptGone: "The saved copy of the models was not available (its card was taken); a new card was rented.",
	unreachable: "The rented card did not answer on its port, and neither did another one; both were given back and nothing is rented now.",
	lost: "The card was lost; started again on another one",
	gone: "The card was lost.",
	unguarded: "This host cannot return itself",
	packs: "The models could not be loaded on this card.",
	slept: "The card was given back while the Mac slept.",
	leftover: "A card left from the last session was given back.",
	notConfirmed: "Vast.ai has not confirmed the return yet; the card switches itself off within 10 minutes.",
	session: "The card worked 8 hours and was given back.",
	notRunning: "The own card is not running.",
	modeOff: "The own card is off. Turn it on in Settings → Services, the Vast.ai row.",
	holdIdle: (min: number) => `The card has stood without a job for ${min} min; it stays on until you turn it off.`,
	bigger: "A bigger card is needed; it starts when the jobs on this one end.",
};

export const usdWords = usd;
