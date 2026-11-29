"use client";

// The «Vast.ai» row of Settings → Services → API keys (docs/OWN-GPU.md §11; the owner, 28.11): the key (Paste / Replace /
// Remove through the app's key channel, like every other row); beside it THE CHARGING SWITCH — on: a card is rented now and
// money is charged (the start ring with its percent); off: the card is destroyed, Vast confirms it, nothing is charged —
// it turns by itself when a job starts the card and on the idle return, with one quiet line why; the live balance (what
// is left, about how many hours of this card, amber when low, Vast's billing page); «Check» (the real flight under a hard
// cap, its price said before the press, one verdict line per step); and behind one quiet ⋯ the settings and the details
// (the steps of the last checks and the last calls to Vast, never a key). No code words, no conditions for the owner:
// the key and the money are all he gives; the only sentence about the key is Vast refusing it, with a button to its page.
// The same field takes the invite line of «My machine» (§14.2: a computer with an NVIDIA card running the worker): told
// apart by its shape, the row then reads «My machine · connected · <card>» and has nothing to rent, check or set.
// Settings mounts <OwnGpuRow /> in its list of keys.
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Segmented } from "@/components/ui/segmented";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { isInvite, parseInvite } from "../host/invite";
import { FALLBACK_RATE } from "../price";
import { stateWords, useMachineRing } from "./machine-line";
import { Ring } from "./start-ring";
import { type OwnPrefs, useOwn, useOwnStatus } from "./own-status";

type GzBridge = { invoke: (channel: string, ...args: unknown[]) => Promise<{ ok: boolean; error?: string }> };
const gz = () => (typeof window === "undefined" ? undefined : (window as unknown as { studioApp?: { gz?: GzBridge } }).studioApp?.gz);

/** Where a key is made (Vast.ai → Account → Keys). */
const KEYS_URL = "https://cloud.vast.ai/manage-keys/";
const WHY: Record<string, string> = {
	job: "Turned on for a job.",
	user: "Turned on by hand.",
	check: "Turned on for the check.",
	idle: "Turned off after the idle time: nothing is charged.",
	quit: "Turned off when the app closed.",
	sleep: "Turned off while the Mac slept.",
	cap: "Turned off at today's limit.",
};
const money = (v: number): string => (!Number.isFinite(v) ? "$—" : v <= 0 ? "$0.00" : v < 0.01 ? "< $0.01" : `$${v.toFixed(2)}`);
/** The flight's price when the host layer has no offer to say it: the fast card's rate for about four minutes, twice (two machines). */
const FLIGHT_USD = Math.round(((FALLBACK_RATE.fast * 8) / 60) * 100) / 100;

/** The row's «Card» (§4): Auto (the smallest that runs the model), Fast (32 GB), Powerful (96 GB). */
const CARDS: Array<{ id: OwnPrefs["card"]; label: string }> = [
	{ id: "auto", label: "Auto" },
	{ id: "fast", label: "Fast · 32 GB" },
	{ id: "big", label: "Powerful · 96 GB" },
];
const CEILINGS: Array<{ id: keyof OwnPrefs["capUsdHour"]; label: string }> = [
	{ id: "light", label: "24 GB" },
	{ id: "fast", label: "32 GB" },
	{ id: "big", label: "96 GB" },
];
const IDLE: OwnPrefs["idleMinutes"][] = [2, 5, 10, 20];

export function OwnGpuRow() {
	const t = useT();
	const status = useOwnStatus();
	const [value, setValue] = useState("");
	const [busy, setBusy] = useState<"key" | "check" | "flight" | "switch" | null>(null);
	const [line, setLine] = useState<{ ok: boolean; usd?: number; words?: string; keyPage?: boolean; card?: string } | null>(null);
	const [flight, setFlight] = useState<string[] | null>(null);
	const [askOff, setAskOff] = useState(false);
	const [invite, setInvite] = useState<{ line?: string; words?: string } | null>(null);
	/** The card list shown when the card is turned on (the mode it was turned on to, applied after the pick). */
	const [pick, setPick] = useState<{ mode: "auto" | "hold" } | null>(null);
	// (a flight already run on this account: its lines stay in the row)
	// only a check running now or the one just run in this window: an old check's lines (an old balance, old cards) read as
	const shownFlight = status?.flight?.running ? status.flight.lines : flight;
	const [more, setMore] = useState(false);
	const alive = useRef(true);
	useEffect(
		() => () => {
			alive.current = false;
		},
		[],
	);
	const has = !!status?.key;
	/** «My machine» is in the field (an invite line), not a Vast.ai key. */
	const my = has && !!status?.my;

	const check = async () => {
		setBusy("check");
		try {
			const l = await useOwn.getState().check();
			if (alive.current) setLine(l);
		} finally {
			if (alive.current) setBusy(null);
		}
	};
	// a key in: checked once when the row opens (the balance read fresh) and whenever the key changes
	// biome-ignore lint/correctness/useExhaustiveDependencies: the key is the reason to look again
	useEffect(() => {
		setLine(null);
		if (has) void check();
	}, [has, status?.hint]);
	// Vast did not answer: the server checks again by itself; the row follows its answer
	const keyState = line && !line.ok ? line : status?.keyState && !status.keyState.ok ? status.keyState : line;

	const until = async (want: boolean) => {
		for (let i = 0; i < 20; i++) {
			const s = await useOwn.getState().load();
			if (!!s?.key === want) return;
			await new Promise((r) => setTimeout(r, 150));
		}
	};
	const save = async (raw: string) => {
		const key = raw.trim();
		if (!key) return;
		const b = gz();
		if (!b) return toast.error(t("The key can only be saved in the Mac app."));
		if (/\s/.test(key)) return toast.error(t("That doesn't look like a whole key. Copy it again."));
		if (isInvite(key) && !parseInvite(key)) return toast.error(t("That invite line is not whole. Copy it again."));
		setBusy("key");
		try {
			// a held card of the other kind goes back first (a rented one is never left running when My machine comes in)
			if (status && !["off", "failed"].includes(status.machine.state) && isInvite(key) !== my) await useOwn.getState().release();
			const r = await b.invoke("gz:keys:set", "vast", key);
			if (!r.ok) throw new Error(t("That doesn't look like a whole key. Copy it again."));
			if (alive.current) setValue("");
			await until(true);
		} catch (e) {
			toast.error((e as Error).message);
		} finally {
			if (alive.current) setBusy(null);
		}
	};
	// a key typed and left in the field when Settings closes is saved, not dropped in silence
	const pending = useRef("");
	pending.current = value;
	const saver = useRef(save);
	saver.current = save;
	useEffect(
		() => () => {
			const v = pending.current.trim();
			if (v.length >= 8 && !/\s/.test(v)) void saver.current(v);
		},
		[],
	);
	const pasteOrSave = async () => {
		if (value.trim()) return save(value);
		const clip = await navigator.clipboard?.readText?.().catch(() => "");
		if (clip?.trim()) await save(clip);
	};
	const clear = async () => {
		setBusy("key");
		try {
			// a held machine is given back before its key goes
			if (status && !["off", "failed"].includes(status.machine.state)) await useOwn.getState().release();
			await gz()?.invoke("gz:keys:clear", "vast");
			await until(false);
		} finally {
			if (alive.current) setBusy(null);
		}
	};
	const fly = async () => {
		setBusy("flight");
		setFlight(null);
		try {
			const lines = await useOwn.getState().flight();
			if (alive.current) setFlight(lines);
		} catch (e) {
			if (alive.current) setFlight([(e as Error).message]);
		} finally {
			if (alive.current) setBusy(null);
		}
	};

	const m = status?.machine;
	const on = !!status?.charging?.on || (!!m && ["renting", "booting", "ready", "busy", "idle", "returning"].includes(m.state));
	const jobs = status?.charging?.jobs ?? 0;
	const accepted = has && !my && !(keyState && !keyState.ok);
	const word = !has
		? "No key"
		: busy === "check"
			? "Checking…"
			: my
				? line && !line.ok
					? "not answering"
					: line?.ok
						? "connected"
						: "Saved"
				: keyState && !keyState.ok
					? keyState.keyPage
						? "Refused"
						: "Waiting"
					: "Works";
	const tone =
		word === "Works" || word === "connected" ? "bg-emerald-500" : word === "Refused" || word === "not answering" ? "bg-amber-500" : "bg-muted-foreground/40";
	const myCard = line?.card ?? status?.my?.card;
	const cash = status?.money ?? null;
	const balance = cash?.usd ?? line?.usd ?? null;
	const flightUsd = status?.flightUsd ?? FLIGHT_USD;
	const capUsd = status?.flightCapUsd ?? 1;
	const prefs = status?.prefs;
	const setPrefs = (p: Partial<OwnPrefs>) =>
		void useOwn
			.getState()
			.setPrefs(p)
			.catch((e) => toast.error((e as Error).message));
	const w = m ? stateWords(m) : null;
	const ring = useMachineRing(m);
	const turned = status?.charging?.turned;
	const why = turned && Date.now() - turned.at < 30 * 60_000 && turned.why !== "user" ? WHY[turned.why] : undefined;
	const keysPage = status?.keysPage ?? KEYS_URL;
	const flightRunning = busy === "flight" || !!status?.flight?.running;

	return (
		<div className="flex flex-col gap-1 py-1.5" data-service-key="vast" data-own-row data-key-state={word.toLowerCase()}>
			<div className="grid min-h-11 min-w-0 grid-cols-[minmax(0,8.5rem)_minmax(6rem,1fr)_minmax(0,auto)] items-center gap-3">
				<span className="flex min-w-0 items-center gap-2 text-sm">
					<span className={cn("size-2 shrink-0 rounded-full", tone)} />
					{my ? (
						<span className="truncate" data-own-my-machine>
							{t("My machine")}
						</span>
					) : (
						<a
							href={KEYS_URL}
							target="_blank"
							rel="noreferrer"
							className="inline-flex min-h-6 min-w-6 items-center truncate hover:underline"
							title={t("Where to get the key")}
						>
							Vast.ai
						</a>
					)}
				</span>
				<Input
					type="password"
					autoComplete="off"
					spellCheck={false}
					placeholder={has ? (my ? t("My machine") : (status?.hint ?? "")) : t("Paste the Vast.ai key")}
					value={value}
					onChange={(e) => setValue(e.target.value)}
					onKeyDown={(e) => e.key === "Enter" && value.trim() && void save(value)}
					className="h-7 min-w-0 text-xs tabular-nums"
					aria-label={t("{name} key", { name: "Vast.ai" })}
					data-service-key-input="vast"
					data-keep-enter=""
				/>
				<span className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1">
					{accepted && prefs && (
						// the card's mode, one control beside the key: on with a job · held on · off (the same truth everywhere)
						<span
							data-own-switch={on ? "on" : "off"}
							data-own-mode={prefs.mode ?? "hold"}
							title={on ? t("The card is on: money is being charged") : t("The card is off: nothing is charged")}
						>
							<Segmented
								size="sm"
								aria-label={t("Own card")}
								value={prefs.mode === "off" ? "off" : "hold"}
								items={[
									{ value: "hold", label: t("On"), title: t("Stays on with its models until you turn it off or close Gaziyav") },
									{ value: "off", label: t("Off"), title: t("No card: nothing is charged") },
								]}
								itemProps={(v) => ({ "data-own-mode-item": v, disabled: busy === "switch" || flightRunning || m?.state === "returning" })}
								onValueChange={(v) => {
									if (v === "off" && jobs > 0) return setAskOff(true);
									// turned on from off: the cards first (smallest to largest, the recommended one marked); the pick is kept per project
									// …only when there is no machine with this project's models to go back to (the owner, 28.11: ON is one press)
									if (v !== "off" && (prefs.mode ?? "hold") === "off" && !on && !status?.kept && !status?.volume)
										return setPick({ mode: v as "auto" | "hold" });
									setPick(null);
									setBusy("switch");
									void useOwn
										.getState()
										.setPrefs({ mode: v })
										.then(() => useOwn.getState().load())
										.finally(() => alive.current && setBusy(null));
								}}
							/>
						</span>
					)}
					<button
						type="button"
						className="text-muted-foreground hover:text-foreground min-w-[3.5rem] truncate text-right text-xs tabular-nums disabled:pointer-events-none"
						title={keyState?.words}
						disabled={!has || !!busy}
						onClick={() => void check()}
						data-service-key-state="vast"
						data-own-balance={balance ?? ""}
					>
						{busy === "check" && <Spinner className="mr-1 inline size-3" />}
						{my || word !== "Works" ? t(word) : balance !== null ? money(balance) : t(word)}
						{my && word === "connected" && myCard && <span className="ml-1">· {myCard}</span>}
						{my && word === "connected" && status?.my?.crew && status.my.crew.people > 1 && (
							<span className="ml-1">· {t("{n} people on it", { n: status.my.crew.people })}</span>
						)}
					</button>
					{!has && (
						<a
							href={KEYS_URL}
							target="_blank"
							rel="noreferrer"
							className="text-muted-foreground hover:text-foreground inline-flex min-h-6 items-center px-1 text-[11px] underline-offset-2 hover:underline"
							data-service-key-get
						>
							{t("Get a key")}
						</a>
					)}
					<Button size="sm" variant="ghost" className="h-7 px-2" disabled={!!busy} onClick={() => void pasteOrSave()} data-service-key-save="vast">
						{busy === "key" && <Spinner className="size-3" />}
						{has ? t("Replace") : t("Paste")}
					</Button>
					{has && <RemoveVast my={my} disabled={!!busy} onConfirm={() => void clear()} />}
				</span>
			</div>
			{/* where the key is made: Vast's Keys page, a new key as it comes (nothing to choose there); one line beside the field */}
			{!has && (
				<p className="text-muted-foreground pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px] leading-snug">
					{t("Make a key on Vast.ai (Keys → +New) and put money on the account.")}
				</p>
			)}
			{keyState && !keyState.ok && (
				<p className="flex flex-wrap items-center gap-2 pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px] text-amber-500" data-own-key-words>
					<span>{t(keyState.words || "Vast.ai did not accept the key.")}</span>
					{keyState.keyPage && (
						<a
							href={keysPage}
							target="_blank"
							rel="noreferrer"
							className="text-foreground inline-flex min-h-6 items-center underline underline-offset-2"
							data-own-key-page
						>
							{t("Make a new key")}
						</a>
					)}
				</p>
			)}
			{/* the card's state in one plain line: off and nothing charged / starting with its percent / on, its price, today */}
			{accepted && m && w && (
				<div
					className="text-muted-foreground flex min-w-0 items-center gap-2 pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px] tabular-nums"
					data-own-machine={m.state}
					data-own-charging={on ? "on" : "off"}
				>
					{ring && <Ring pct={ring.pct} size={20} />}
					<span className="min-w-0 flex-1 truncate" title={m.words}>
						{ring
							? ring.pct >= 95 && m.state === "booting"
								? // past the usual start: Vast's host is still loading it (never «99 %» for minutes)
									t("The card is starting: Vast's host is slow; after 5 min another card is taken")
								: t("The card is starting… {pct} %", { pct: ring.pct })
							: !on
								? m.state === "failed"
									? t(w.text, w.vars)
									: t("Card off, no money is charged")
								: t(w.text, w.vars)}
						{on && !ring && m.since
							? ` · ${t("on {n} min · {usd}", { n: Math.max(0, Math.round((Date.now() - m.since) / 60000)), usd: money(m.sessionUsd ?? 0) })}`
							: ""}
						{on && m.usdHour ? ` · ${t("rate {usd} an hour", { usd: money(m.usdHour) })}` : ""}
						{on && !ring && status?.models && status.models.of > 0
							? ` · ${t("Models: ready {n} of {m}", { n: status.models.ready, m: status.models.of })}`
							: ""}
						{status?.todayUsd && status.todayUsd > 0 ? ` · ${t("today {usd}", { usd: money(status.todayUsd) })}` : ""}
					</span>
					{/* wish 164 («можно же всегда Cancel нажать»): a start stops at once — what was rented goes, nothing more is charged */}
					{ring && (
						<Button size="sm" variant="ghost" className="h-6 shrink-0 px-2" onClick={() => void useOwn.getState().switchCharging(false)} data-own-cancel-start>
							{t("Cancel")}
						</Button>
					)}
					{m.state === "failed" && m.words?.startsWith("Vast.ai asks this new account") && (
						<a
							href="https://cloud.vast.ai/account/"
							target="_blank"
							rel="noreferrer"
							className="text-foreground inline-flex min-h-6 shrink-0 items-center underline underline-offset-2"
							data-own-verify
						>
							{t("Open Vast.ai account")}
						</a>
					)}
					{m.state === "failed" && m.words === "Vast.ai would not start a card with this key. Make a new key on Vast.ai and paste it here." && (
						<a
							href={keysPage}
							target="_blank"
							rel="noreferrer"
							className="text-foreground inline-flex min-h-6 shrink-0 items-center underline underline-offset-2"
							data-own-key-page
						>
							{t("Make a new key")}
						</a>
					)}
					{/* «Check» (the flight) and «Invite» are not on the row: the self-check runs on every ON; the flight is the connector's own_check */}
					<button
						type="button"
						className="hover:text-foreground inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center px-1"
						onClick={() => setMore((v) => !v)}
						aria-label={t("Own card settings")}
						data-own-more
					>
						⋯
					</button>
				</div>
			)}
			{accepted && pick && (
				<CardPicker
					cards={status?.cards ?? []}
					current={status?.cardName ?? null}
					last={status?.lastCard ?? null}
					onCancel={() => setPick(null)}
					onPick={(name) => {
						const mode = pick.mode;
						setPick(null);
						setBusy("switch");
						void useOwn
							.getState()
							.setCard(name)
							.then(() => useOwn.getState().setPrefs({ mode }))
							.catch((e) => toast.error((e as Error).message))
							.finally(() => alive.current && setBusy(null));
					}}
				/>
			)}
			{/* the card picked for this project and the disk the app chose for its models (with its storage price) */}
			{accepted && !pick && status?.disk && (
				<p
					className="text-muted-foreground flex flex-wrap items-center gap-x-2 pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px] tabular-nums"
					data-own-card-pick={status.cardName ?? "auto"}
					data-own-disk={status.disk.gb}
				>
					<span>{status.cardName ? t("Card: {card}", { card: status.cardName }) : t("Card: chosen by the app")}</span>
					<button
						type="button"
						className="hover:text-foreground inline-flex min-h-6 items-center underline-offset-2 hover:underline"
						onClick={() => setPick({ mode: "hold" })}
						data-own-card-change
					>
						{t("Change")}
					</button>
						{/* no disk / storage line (29.11: «Disk 500 GB» showed the project's plan while 124 GB was rented, and nothing is kept after off) */}
				</p>
			)}
			{invite && (
				<div
					className="text-muted-foreground flex min-w-0 items-center gap-2 pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px]"
					data-own-invite-line
				>
					{invite.line ? (
						<>
							<span className="min-w-0 flex-1 truncate font-mono" title={invite.line}>
								{invite.line}
							</span>
							<button
								type="button"
								className="hover:text-foreground inline-flex min-h-6 shrink-0 items-center underline-offset-2 hover:underline"
								onClick={() =>
									void navigator.clipboard
										?.writeText(invite.line ?? "")
										.then(() => toast.success(t("Copied: paste it into the Vast.ai row of the other Gaziyav.")))
								}
								data-own-invite-copy
							>
								{t("Copy")}
							</button>
						</>
					) : (
						<span>{t(invite.words ?? "")}</span>
					)}
				</div>
			)}
			{my && status?.my?.crew && status.my.crew.people > 1 && (
				<p className="text-muted-foreground pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px] tabular-nums" data-own-crew>
					{t("The card is on, {n} people on it · your share {usd}", { n: status.my.crew.people, usd: money(status.my.crew.shareUsd ?? 0) })}
				</p>
			)}
			{/* the idle reminder while ON (wish 160: «Вы ещё здесь?» — «Да» keeps it, «Нет» or a minute of silence turns it off) */}
			{accepted && status?.reminder && <StillHere offAt={status.reminder.offAt} />}
			{/* wish 157: before ON, which card it will be — the last one with its models, or a new one that downloads them */}
			{accepted && !on && status?.resume && (
				<p className="flex items-center gap-2 pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px]" data-own-resume={status.resume}>
					<span className={cn("size-2 shrink-0 rounded-full", status.resume === "same" ? "bg-emerald-500" : "bg-amber-500")} />
					<span className={status.resume === "same" ? "text-foreground" : "text-amber-500"}>
						{status.resume === "same"
							? t("The last card: the models are there, no download")
							: t("The last card was taken: a new one will download the models ≈ {n} min", { n: status.resumeMinutes ?? 3 })}
					</span>
				</p>
			)}
			{/* what is billing now, in plain words: nothing / the models' storage until a time / the card at its rate */}
			{accepted && status && (
				<p
					className="text-muted-foreground flex flex-wrap items-center gap-x-2 pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px] tabular-nums"
					data-own-billing-now
				>
					<span>
						{on
							? `${t("Card working · {usd} an hour", { usd: money(m?.usdHour ?? 0) })}${status.trafficUsd ? ` · ${t("traffic {usd}", { usd: money(status.trafficUsd) })}` : ""}`
							: status.volume && !status.volume.inUse && status.volume.until
								? t("Models storage · {usd} an hour until {time}", {
										usd: money(status.volume.usdHour ?? 0),
										time: new Date(status.volume.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
									})
								: status.kept
									? t("Models kept on the stopped card · {usd} an hour while Gaziyav is open", { usd: money(status.kept.usdHour) })
									: t("Nothing is being charged")}
						{status.volume ? ` · ${t("Storage: {gb} GB", { gb: status.volume.sizeGb })}` : ""}
					</span>
					{!on && (status.volume || status.kept) && (
						<button
							type="button"
							className="hover:text-foreground inline-flex min-h-6 items-center underline-offset-2 hover:underline"
							onClick={() => void useOwn.getState().forgetModels()}
							data-own-forget
						>
							{t("Delete the saved models")}
						</button>
					)}
				</p>
			)}
			{/* a quiet sentence of the card while it is off (a leftover found and given back at the start, a refusal) */}
			{accepted && m && !on && m.state !== "failed" && m.words && (
				<p className="text-muted-foreground pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px]" data-own-words>
					{t(m.words)}
				</p>
			)}
			{/* why the switch moved by itself (quiet, one line) */}
			{accepted && why && (
				<p className="text-muted-foreground pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px]" data-own-why>
					{t(why)}
				</p>
			)}
			{/* the live balance: what is left, about how many hours of this card; amber when low, with Vast's billing page */}
			{accepted && cash && (
				<p
					className={cn(
						"flex flex-wrap items-center gap-2 pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px] tabular-nums",
						cash.low ? "text-amber-500" : "text-muted-foreground",
					)}
					data-own-money={cash.low ? "low" : "ok"}
				>
					<span>
						{cash.hours !== null
							? t("{usd} left · about {h} h of this card", { usd: money(cash.usd), h: cash.hours })
							: t("{usd} left", { usd: money(cash.usd) })}
						{!on && !cash.coversHour ? ` · ${t("not enough for an hour of the card")}` : ""}
					</span>
					{(cash.low || !cash.coversHour) && (
						<a
							href={cash.billing}
							target="_blank"
							rel="noreferrer"
							className="text-foreground inline-flex min-h-6 items-center underline underline-offset-2"
							data-own-billing
						>
							{t("Add money")}
						</a>
					)}
				</p>
			)}
			{/* My machine: nothing to rent, give back, check or set — the state alone while a job starts or runs there */}
			{my && m && w && ring && (
				<div
					className="text-muted-foreground flex min-w-0 items-center gap-2 pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px] tabular-nums"
					data-own-machine={m.state}
				>
					<Ring pct={ring.pct} size={20} />
					<span className="min-w-0 flex-1 truncate">{`${t("The card is starting")} · ${t(ring.line)}`}</span>
				</div>
			)}
			{shownFlight && shownFlight.length > 0 && (
				<div
					className="text-muted-foreground flex flex-col pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px] leading-snug"
					data-own-flight-result
				>
					{shownFlight.map((l, i) => (
						<span key={`${i}-${l}`}>{t(l)}</span>
					))}
				</div>
			)}
			{/* the ledger-vs-balance drift is not shown: Vast posts its charges minutes late, so the figure only alarmed (29.11
			    «differ by 189 %»); it stays in the status for Claude */}
			{has && !my && more && prefs && (
				<div className="flex flex-col gap-1.5 pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px]" data-own-prefs>
					<Choice
						title={t("Remind when idle")}
						value={String(prefs.remindMinutes ?? 10)}
						options={[
							{ id: "5", label: t("{n} min", { n: 5 }) },
							{ id: "10", label: t("{n} min", { n: 10 }) },
							{ id: "20", label: t("{n} min", { n: 20 }) },
						]}
						onChange={(v) => setPrefs({ remindMinutes: Number(v) as 5 | 10 | 20 })}
						attr="remind"
					/>
					<p className="text-muted-foreground leading-snug">
						{t("Turned off or with Gaziyav closed, the card and its disk are deleted: nothing is charged. The next ON takes a new card.")}
					</p>
					{/* the start trace, the card's log and the calls stay in the status for Claude (diag): never on screen (the owner, 28.11) */}
				</div>
			)}
			<AlertDialog open={askOff} onOpenChange={setAskOff}>
				<AlertDialogContent data-own-off-dialog>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("Turn the card off now?")}</AlertDialogTitle>
						<AlertDialogDescription>{t("{n} jobs are running on it; they stop, and what they made so far is lost.", { n: jobs })}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel data-own-off-cancel>{t("Cancel")}</AlertDialogCancel>
						<AlertDialogAction data-own-off-go onClick={() => void useOwn.getState().setPrefs({ mode: "off" })}>
							{t("Turn off")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

/** «⋯ → Details»: the steps of the last check and key check and the last calls to Vast, in plain words (never a key). */
function Details({ status }: { status: ReturnType<typeof useOwnStatus> }) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const d = status?.diag;
	if (!d) return null;
	const steps = [...(d.check?.steps ?? []).map((s) => ({ ...s, of: "key" })), ...(d.flight?.steps ?? []).map((s) => ({ ...s, of: "check" }))];
	return (
		<div className="flex flex-col gap-0.5" data-own-details>
			<button
				type="button"
				className="text-muted-foreground hover:text-foreground w-fit underline-offset-2 hover:underline"
				onClick={() => setOpen((v) => !v)}
				data-own-details-toggle
			>
				{t("Details")}
			</button>
			{open && (
				<div className="text-muted-foreground flex flex-col gap-0.5 tabular-nums">
					{steps.map((s, i) => (
						<span
							key={`${s.of}-${i}`}
						>{`${t(s.step)} · ${t(s.verdict)}${s.line ? ` · ${t(s.line)}` : ""}${s.status ? ` · ${s.status}${s.code ? ` ${s.code}` : ""}` : ""}`}</span>
					))}
					{d.flight && !d.flight.running && d.flight.destroyed !== undefined && (
						<span>
							{d.flight.destroyed === true
								? t("The card of the check is gone, confirmed by Vast.ai.")
								: t("Vast.ai has not confirmed the return yet; the card switches itself off within 10 minutes.")}
						</span>
					)}
					{d.start?.trace?.length ? <span className="pt-1">{t("Last start")}</span> : null}
					{d.start?.trace?.map((l, i) => (
						<span key={`s-${i}`} className="font-mono">
							{l}
						</span>
					))}
					{d.start?.log ? <pre className="max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[10px]">{d.start.log}</pre> : null}
					{d.calls.slice(-8).map((c, i) => (
						<span key={`c-${i}`}>{`Vast.ai · ${c.call} · ${c.status || t("no answer")}${c.code ? ` ${c.code}` : ""} · ${c.ms} ms`}</span>
					))}
				</div>
			)}
		</div>
	);
}

/** The cards on offer now, smallest to largest: price, about how long a picture and a 5-s clip take, which models run. */
function CardPicker({
	cards,
	current,
	last,
	onPick,
	onCancel,
}: {
	cards: NonNullable<ReturnType<typeof useOwnStatus>>["cards"] & object;
	current: string | null;
	last?: string | null;
	onPick: (name: string | null) => void;
	onCancel: () => void;
}) {
	const t = useT();
	const minutes = (s: number) => (s < 90 ? t("{n} s", { n: Math.max(1, Math.round(s)) }) : t("{n} min", { n: Math.round(s / 60) }));
	const rec = cards.find((c) => c.recommended)?.card ?? null;
	const [sel, setSel] = useState<string | null>(current ?? rec);
	// the list comes from the offers read in the background: the first one after a few seconds
	const chosen = sel ?? (cards.length ? rec : null);
	return (
		<div className="flex flex-col gap-1 pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px] tabular-nums" data-own-card-picker>
			<span className="text-muted-foreground">{t("Which card to turn on")}</span>
			{cards.length === 0 && <span className="text-muted-foreground">{t("Looking at the cards on offer…")}</span>}
			{cards.map((c) => {
				const full = c.models.filter((m) => m.fit === "full");
				const slow = c.models.filter((m) => m.fit === "slow");
				const no = c.models.filter((m) => m.fit === "no");
				const need = Math.max(0, ...no.map((m) => m.needGb ?? 0));
				return (
					<button
						type="button"
						key={c.card}
						onClick={() => setSel(c.card)}
						className={cn(
							"flex flex-col items-start rounded-md border px-2 py-1 text-left",
							chosen === c.card ? "border-foreground/40 bg-muted" : "border-transparent hover:bg-muted/60",
						)}
						data-own-card-option={c.card}
						aria-pressed={chosen === c.card}
					>
						<span className="text-foreground">
							{c.card} · {c.vramGb} {t("GB")} · ≈ {money(c.usdHour)} {t("an hour")}
							{c.setupMinutes ? ` · ${t("models ≈ {n} min", { n: c.setupMinutes })}` : ""}
							{c.recommended ? ` · ${t("recommended")}` : ""}
							{last === c.card ? ` · ${t("used last time")}` : ""}
						</span>
						<span className="text-muted-foreground">
							{[
								c.pictureSeconds ? t("picture ≈ {time}", { time: minutes(c.pictureSeconds) }) : "",
								c.videoSeconds ? t("5-s video ≈ {time}", { time: minutes(c.videoSeconds) }) : "",
							]
								.filter(Boolean)
								.join(" · ")}
						</span>
						<span
							className="text-muted-foreground"
							title={[...full, ...slow].map((m) => (m.seconds ? `${m.title} ≈ ${minutes(m.seconds)}` : m.title)).join(", ")}
						>
							{t("runs {n} models", { n: full.length })}
							{slow.length
								? ` · ${t("{n} slowly: {names}", { n: slow.length, names: slow.map((m) => `${m.title} ≈ ${minutes(m.seconds ?? 0)}`).join(", ") })}`
								: ""}
							{no.length ? ` · ${t("{n} do not fit: a card from {gb} GB is needed", { n: no.length, gb: need || 48 })}` : ""}
						</span>
					</button>
				);
			})}
			{cards.length > 0 && <span className="text-muted-foreground">{t("Cards under 16 GB are not offered: a video takes hours on them.")}</span>}
			<span className="flex items-center gap-2 pt-0.5">
				<Button size="sm" className="h-7 px-3" onClick={() => onPick(chosen)} data-own-card-go>
					{t("Turn on")}
				</Button>
				<Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => onPick(null)} data-own-card-auto>
					{t("Let the app choose")}
				</Button>
				<Button size="sm" variant="ghost" className="h-7 px-2" onClick={onCancel}>
					{t("Cancel")}
				</Button>
			</span>
		</div>
	);
}

function StillHere({ offAt }: { offAt: number | null }) {
	const t = useT();
	const [, tick] = useState(0);
	useEffect(() => {
		const timer = window.setInterval(() => tick((n) => n + 1), 1000);
		return () => window.clearInterval(timer);
	}, []);
	const left = offAt ? Math.max(0, Math.ceil((offAt - Date.now()) / 1000)) : null;
	return (
		<div className="flex flex-wrap items-center gap-2 pl-[min(9.25rem,25%)] min-w-0 max-w-full break-words text-[11px] tabular-nums" data-own-reminder>
			<span>{t("The card is on. Are you still here?")}</span>
			{left !== null && <span className="text-muted-foreground">{t("off in {n} s", { n: left })}</span>}
			<Button size="sm" className="h-6 px-2" onClick={() => void useOwn.getState().snooze()} data-own-reminder-keep>
				{t("Yes")}
			</Button>
			<Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => void useOwn.getState().pause()} data-own-reminder-off>
				{t("No")}
			</Button>
		</div>
	);
}

function Choice({
	title,
	value,
	options,
	onChange,
	attr,
}: {
	title: string;
	value: string;
	options: Array<{ id: string; label: string }>;
	onChange: (v: string) => void;
	attr: string;
}) {
	return (
		<span className="flex flex-wrap items-center gap-1">
			<span className="text-muted-foreground w-36 shrink-0">{title}</span>
			{options.map((o) => (
				<button
					key={o.id}
					type="button"
					className={cn("rounded px-1.5 py-0.5", o.id === value ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground")}
					onClick={() => o.id !== value && onChange(o.id)}
					data-own-pref={attr}
					data-own-pref-value={o.id}
					aria-pressed={o.id === value}
				>
					{o.label}
				</button>
			))}
		</span>
	);
}

function RemoveVast({ disabled, onConfirm, my }: { disabled: boolean; onConfirm: () => void; my: boolean }) {
	const t = useT();
	return (
		<AlertDialog>
			<AlertDialogTrigger asChild>
				<Button size="sm" variant="ghost" className="h-7 px-2" disabled={disabled} data-service-key-clear="vast">
					{t("Remove")}
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent data-key-remove-dialog>
				<AlertDialogHeader>
					<AlertDialogTitle>{my ? t("Remove My machine?") : t("Remove the {provider} key?", { provider: "Vast.ai" })}</AlertDialogTitle>
					<AlertDialogDescription>
						{my
							? t("To use it after this, paste its invite line again.")
							: t("It is never shown again: to use {provider} after this, paste the key again from {site}.", { provider: "Vast.ai", site: "cloud.vast.ai" })}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel data-key-remove-cancel>{t("Cancel")}</AlertDialogCancel>
					<AlertDialogAction data-key-remove-go onClick={onConfirm}>
						{t("Remove")}
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
