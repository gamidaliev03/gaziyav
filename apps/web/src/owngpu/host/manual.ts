// «My machine» (docs/OWN-GPU.md §14.2): any computer with an NVIDIA card is a host. The worker there was started by one
// command (gaziyav-gpu-worker/run-my-machine.sh / .ps1) and printed an invite line; pasted into the Vast.ai row's field,
// this host stands behind the same Host interface as vast.ts — with no renting, no clock and no bill: one «offer» at
// $0 an hour, a «rent» that only takes a session label, «live» = the first address of the invite that answers, and a
// destroy that does nothing (the computer keeps running until its owner closes the window).
import net from "node:net";
import type { Invite } from "./invite";
import type { Boot, Host, Live, Need, Offer, Rented } from "./types";

export const MY_MACHINE_ID = "my-machine";

/** A TCP connect that says whether something listens there (no byte is written). */
export function reach(addr: { host: string; port: number }, timeoutMs = 3000): Promise<boolean> {
	return new Promise((resolve) => {
		const s = net.connect({ host: addr.host, port: addr.port });
		const done = (ok: boolean) => {
			clearTimeout(t);
			s.destroy();
			resolve(ok);
		};
		const t = setTimeout(() => done(false), timeoutMs);
		s.once("connect", () => done(true));
		s.once("error", () => done(false));
	});
}

export interface ManualOptions {
	invite: () => Invite | null;
	/** Tests inject their own reachability. */
	reach?: (addr: { host: string; port: number }) => Promise<boolean>;
	now?: () => number;
}

export class ManualHost implements Host {
	readonly manual = true;
	/** The card the worker named in its health (set by the controller once it answered): the row's «connected · RTX 4090». */
	card?: string;
	vramMb?: number;
	/** On a crew's card (§14.3): how many are on it and this app's own share, from the worker's health. */
	crew?: { people: number; shareUsd?: number; usdHour?: number };
	constructor(private readonly o: ManualOptions) {}

	noteCrew(c: unknown): void {
		const v = c as { people?: unknown; usdHour?: unknown; me?: { shareUsd?: unknown } } | undefined;
		if (!v || typeof v.people !== "number") return;
		this.crew = {
			people: v.people,
			...(typeof v.me?.shareUsd === "number" ? { shareUsd: v.me.shareUsd } : {}),
			...(typeof v.usdHour === "number" ? { usdHour: v.usdHour } : {}),
		};
	}

	key(): boolean {
		return !!this.o.invite();
	}

	pin(): string | undefined {
		return this.o.invite()?.fp;
	}

	inviteToken(): string | undefined {
		return this.o.invite()?.token;
	}

	noteCard(card: string | undefined, vramMb: number | undefined): void {
		if (card) this.card = card;
		if (vramMb) this.vramMb = vramMb;
	}

	/** No balance on a computer of one's own: the balance guard is skipped (the daily cap still holds, at $0). */
	async check(): Promise<{ ok: boolean; usd?: number; words?: string }> {
		return this.o.invite() ? { ok: true } : { ok: false, words: "Paste the invite line of My machine again." };
	}

	/** One «offer»: the computer itself, at $0 an hour. */
	async offers(_need: Need): Promise<Offer[]> {
		const i = this.o.invite();
		if (!i) return [];
		return [
			{
				id: MY_MACHINE_ID,
				host: `my:${i.fp.slice(0, 12)}`,
				machine: MY_MACHINE_ID,
				card: this.card ?? "My machine",
				cards: 1,
				vramMb: this.vramMb ?? 0,
				usdHour: 0,
				downMbps: 1000,
				downUsdGb: 0,
				upUsdGb: 0,
				diskGb: 100000,
				reliability: 1,
				datacenter: true,
				country: "",
				rentableSeconds: 365 * 86400,
			},
		];
	}

	/** Nothing is rented: the session only gets its label (the ledger keeps it as for a rented card). */
	async rent(offer: Offer, boot: Boot): Promise<Rented> {
		return {
			id: MY_MACHINE_ID,
			label: boot.label,
			offer,
			createdAt: (this.o.now ?? Date.now)(),
		};
	}

	/** Running at the first address of the invite that answers; «starting» while none does (the worker is not up yet). */
	async live(id: string): Promise<Live> {
		const i = this.o.invite();
		if (!i) return { id, state: "gone", error: "no invite" };
		const probe = this.o.reach ?? reach;
		for (const a of i.addrs)
			if (await probe(a))
				return {
					id,
					state: "running",
					address: { host: a.host, port: a.port },
					usdHour: 0,
				};
		return { id, state: "starting", usdHour: 0 };
	}

	/** No leftovers can bill on a computer of one's own: the sweep finds nothing here. */
	async mine(_labelPrefix: string): Promise<Live[]> {
		return [];
	}

	/** The computer is not destroyed: it keeps running until its owner closes the worker's window. */
	async destroy(_id: string): Promise<void> {}
}

/**
 * The host of the moment: «My machine» while the field holds an invite line, Vast.ai while it holds a key. One machine
 * at a time per install, as in this build.
 */
export class PickHost implements Host {
	constructor(
		private readonly vast: Host,
		readonly my: ManualHost,
	) {}
	private get h(): Host {
		return this.my.key() ? this.my : this.vast;
	}
	get manual(): boolean {
		return this.my.key();
	}
	pin = () => (this.my.key() ? this.my.pin() : undefined);
	inviteToken = () => (this.my.key() ? this.my.inviteToken() : undefined);
	noteCard = (card: string | undefined, vramMb: number | undefined) => this.my.noteCard(card, vramMb);
	noteCrew = (c: unknown) => this.my.noteCrew(c);
	key = () => this.h.key();
	check = () => this.h.check();
	offers = (need: Need, o?: { fresh?: boolean }) => this.h.offers(need, o);
	volumeOffers = (machine: string, sizeGb: number) => (this.my.key() ? Promise.resolve([]) : (this.h.volumeOffers?.(machine, sizeGb) ?? Promise.resolve([])));
	volumes = () => (this.my.key() ? Promise.resolve([]) : (this.h.volumes?.() ?? Promise.resolve([])));
	deleteVolume = (id: string) => (this.h.deleteVolume?.(id) ?? Promise.resolve());
	rent = (offer: Offer, boot: Boot) => this.h.rent(offer, boot);
	live = (id: string) => (id === MY_MACHINE_ID ? this.my.live(id) : this.vast.live(id));
	mine = (prefix: string) => this.h.mine(prefix);
	stop = (id: string) => (id === MY_MACHINE_ID ? Promise.resolve() : (this.vast.stop?.(id) ?? Promise.resolve()));
	start = (id: string) => (id === MY_MACHINE_ID ? Promise.resolve() : (this.vast.start?.(id) ?? Promise.resolve()));
	logs = (id: string, tail?: number) => (id === MY_MACHINE_ID ? Promise.resolve("") : (this.vast.logs?.(id, tail) ?? Promise.resolve("")));
	destroy = (id: string) => (id === MY_MACHINE_ID ? this.my.destroy(id) : this.vast.destroy(id));
}
