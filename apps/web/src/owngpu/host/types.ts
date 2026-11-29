// The host layer of the own card (docs/OWN-GPU.md §4): a small interface so a second host can be added later; Vast.ai
// (host/vast.ts) is the only one built. Exactly the contract of the spec.
export type CardClass = "light" | "fast" | "big";
export interface Offer {
	id: string;
	host: string;
	machine: string;
	card: string;
	cards: number;
	vramMb: number;
	usdHour: number;
	downMbps: number;
	downUsdGb: number;
	upUsdGb: number;
	diskGb: number;
	reliability: number;
	datacenter: boolean;
	country: string;
	rentableSeconds: number;
	/** The cheap seat (§14.5): an interruptible offer — its bid in dollars an hour (what is paid while it is not outbid). */
	bid?: number;
	/** The host's storage price, dollars per GB per month (Vast's `storage_cost`): what a kept disk costs. */
	storageUsdGbMonth?: number;
}
export interface Rented {
	id: string;
	label: string;
	offer: Offer;
	createdAt: number;
}
export interface Live {
	id: string;
	state: "starting" | "running" | "gone";
	address?: { host: string; port: number };
	usdHour?: number;
	error?: string;
	label?: string;
}
export interface Host {
	/** «My machine» (host/manual.ts, §14.2): a computer that is not rented — no offers to rank, no bundle, no clock, no bill. */
	readonly manual?: boolean;
	/** «My machine»: the certificate's sha256 the invite line names (the handshake must show exactly this one). */
	pin?(): string | undefined;
	/** «My machine»: the token the invite line names (the worker there was started with it). */
	inviteToken?(): string | undefined;
	/** «My machine»: the card the worker named, for the row and the machine line. */
	noteCard?(card: string | undefined, vramMb: number | undefined): void;
	key(): boolean;
	/** The balance. `fault`, `status`, `code`: why it could not be read (diagnostics; the words are the row's). */
	check(): Promise<BalanceCheck>;
	/** `fresh`: the start's own read (a shared answer only when it is very recent). */
	offers(need: Need, o?: { fresh?: boolean }): Promise<Offer[]>;
	rent(offer: Offer, boot: Boot): Promise<Rented>;
	live(id: string): Promise<Live>;
	mine(labelPrefix: string): Promise<Live[]>;
	/** Stops the instance: its GPU billing ends, its disk stays (and is billed as storage). */
	stop?(id: string): Promise<void>;
	/** Starts a stopped instance again (it may wait for its GPU: «scheduling»). */
	start?(id: string): Promise<void>;
	/** The instance's own log, its last lines (the host's log endpoint), for a start that failed. */
	logs?(id: string, tail?: number): Promise<string>;
	destroy(id: string): Promise<void>;
	/** Local volumes (Vast): offers on one machine, this account's volumes, delete one (its cards destroyed first). */
	volumeOffers?(machine: string, sizeGb: number): Promise<Array<{ id: string; storageUsdGbMonth?: number }>>;
	volumes?(): Promise<Volume[]>;
	deleteVolume?(id: string): Promise<void>;
}
export interface BalanceCheck {
	ok: boolean;
	usd?: number;
	words?: string;
	fault?: HostFault;
	status?: number;
	code?: string;
}
export interface Need {
	cls: CardClass;
	diskGb: number;
	downloadGb: number;
	datacenterOnly: boolean;
	capUsdHour: number;
	/** The cheap seat (§14.5): interruptible offers instead of on-demand ones. */
	economy?: boolean;
	/** «Keep the models» is on: machines with sibling GPUs are preferred (a restart takes one of them). */
	keep?: boolean;
	/** Only this physical machine (the one that holds the models' volume). */
	machine?: string;
	/** The relaxed tier: lower line / disk / upload thresholds (the CUDA and reliability floors stay). */
	relaxed?: boolean;
	/** One card model only (the owner's pick when turning on, e.g. «RTX 4090»); the search stays the class's (shared). */
	card?: string;
	/** Wish 163: the least card memory (MB) a model of the need runs on (a backend that cannot stream from RAM). */
	minVramMb?: number;
	/** The host RAM (GB) the need's models want on a card of that memory (GB): what streams from RAM. */
	ramGbAt?: (vramGb: number) => number;
	/** A model of the need runs past the sensible time on that card («Auto» leaves it out). */
	slowOn?: (card: string, vramGb: number) => boolean;
}
export interface Boot {
	image: string;
	args: string;
	env: Record<string, string>;
	port: number;
	label: string;
	diskGb: number;
	/** A Vast local volume (the models outlive the card): a new one from a volume offer, or one already made. */
	volume?: { create?: string; link?: string; sizeGb: number; name: string; mountPath: string };
}
/** A local volume of this install (Vast «show volumes»). */
export interface Volume {
	id: string;
	name: string;
	machine: string;
	sizeGb: number;
	status?: string;
}

/** Why a host call failed, as a word the controller acts on (the user never sees these). */
/**
 * `key`: the host does not know the key at all (401). `denied`: the host knows the key but refused THIS call (403) —
 * only a refused rent is ever told to the user. `unreadable`: an answer our parser could not read (never the key's fault).
 */
export type HostFault = "key" | "denied" | "taken" | "busy" | "net" | "refused" | "money" | "unreadable";

export class HostError extends Error {
	constructor(
		readonly fault: HostFault,
		message: string,
		readonly status = 0,
		/** The host's own error code (Vast: `error`, e.g. "auth_error", "invalid_args"): diagnostics only. */
		readonly code?: string,
	) {
		super(message);
		this.name = "HostError";
	}
}

/** One call to the host as the diagnostics keep it: never the key, never a token, never a body. */
export interface HostCall {
	call: string;
	status: number;
	code?: string;
	/** Vast's own message of a refusal (its words, at most 160 characters). */
	msg?: string;
	ms: number;
	at: number;
}
