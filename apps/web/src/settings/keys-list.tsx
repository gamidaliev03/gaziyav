"use client";

// Settings → Services → «API keys»: one row per service in one row design — the name (a link to where the key is made),
// the key field, the state in a word (with the balance where the service reports one), Paste / Replace, Remove (asks once).
// The keys go to the app (sealed there), never into the page; the server learns them a moment later.
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useFal } from "@/fal/client";
import { useLang, useT } from "@/i18n";
import { OwnGpuRow } from "@/owngpu/components/own-row";
import { cn } from "@/utils/ui";
import type { KeyRowState, KeyState } from "./jobs";
import { Group } from "./parts";
import { balanceOf, type CheckLine, checkKey, servicesCall, type ServicesState, useServices } from "./services-store";

type GzBridge = { invoke: (channel: string, ...args: unknown[]) => Promise<{ ok: boolean; error?: string }> };
const gz = () => (typeof window === "undefined" ? undefined : (window as unknown as { studioApp?: { gz?: GzBridge } }).studioApp?.gz);

/** Two decimals; «< $0.01» under a cent. */
const money = (v: number): string => (!Number.isFinite(v) ? "$—" : v <= 0 ? "$0.00" : v < 0.01 ? "< $0.01" : `$${v.toFixed(2)}`);

/** The test hooks the shell tests have always used on these rows (WaveSpeed: data-fal-*, kie.ai: data-kie-*, stock: data-stock-*). */
type Attrs = Record<string, string>;
function hooks(id: string): { row: Attrs; input: Attrs; save: Attrs; check: Attrs; clear: Attrs; balance: Attrs } {
	if (id === "wavespeed") return { row: { "data-fal-key": "" }, input: { "data-fal-key-input": "" }, save: { "data-fal-save": "" }, check: { "data-fal-check": "" }, clear: { "data-fal-clear": "" }, balance: { "data-fal-balance": "" } };
	if (id === "kie") return { row: { "data-kie-key": "" }, input: { "data-kie-key-input": "" }, save: { "data-kie-save": "" }, check: { "data-kie-check": "" }, clear: { "data-kie-clear": "" }, balance: { "data-kie-balance": "" } };
	if (id === "pexels" || id === "pixabay") return { row: { "data-stock-key": id }, input: { "data-stock-key-input": "" }, save: { "data-stock-key-save": "" }, check: {}, clear: { "data-stock-key-clear": "" }, balance: {} };
	return { row: {}, input: {}, save: {}, check: {}, clear: {}, balance: {} };
}

/** Tavily counts a credit for each check: its row is checked only when asked. */
const CHECK_BY_HAND = new Set(["tavily"]);

const WORDS: Record<KeyState | "saved" | "checking", string> = {
	works: "Works",
	busy: "Works",
	refused: "Refused",
	empty: "No money left",
	offline: "No answer",
	nokey: "No key",
	saved: "Saved",
	checking: "Checking…",
};

export function KeysList() {
	const t = useT();
	const state = useServices((s) => s.state);
	useEffect(() => {
		void useServices.getState().load();
	}, []);
	const rows = state?.keyRows ?? [];
	const spent = rows.reduce((a, r) => a + (r.spent ?? 0), 0);
	const order = (id: string) => rows.findIndex((r) => r.id === id);
	const before = rows.filter((r) => order(r.id) <= order("kie"));
	const after = rows.filter((r) => order(r.id) > order("kie"));
	return (
		<Group
			title="API keys"
			id="keys"
			aside={
				spent > 0 ? (
					<span className="text-muted-foreground text-xs tabular-nums" data-spent-total={spent.toFixed(4)}>
						{t("Spent so far: {usd}", { usd: money(spent) })}
					</span>
				) : undefined
			}
		>
			<div className="flex flex-col divide-y divide-border/50" data-settings-keys>
				{!state && <Spinner className="mx-auto my-3" />}
				{before.map((r) => (
					<KeyRow key={r.id} row={r} />
				))}
				{/* the own card's key (Vast.ai), its own row after kie.ai (owngpu/components/own-row.tsx) */}
				{state && <OwnGpuRow />}
				{after.map((r) => (
					<KeyRow key={r.id} row={r} />
				))}
			</div>
		</Group>
	);
}

/** The server learns a key a moment after the app saved it: wait for it (at most 3 s). */
async function until(id: string, want: boolean): Promise<ServicesState | null> {
	let last: ServicesState | null = null;
	for (let i = 0; i < 20; i++) {
		last = await useServices.getState().load();
		if (!!last?.keyRows.find((r) => r.id === id)?.key === want) break;
		await new Promise((r) => setTimeout(r, 150));
	}
	void useFal.getState().refresh();
	return last;
}

function KeyRow({ row }: { row: KeyRowState }) {
	const t = useT();
	const ru = useLang((s) => s.lang) === "ru";
	const h = hooks(row.id);
	const [value, setValue] = useState("");
	const [busy, setBusy] = useState(false);
	const [line, setLine] = useState<CheckLine | null>(null);
	const [checking, setChecking] = useState(false);
	const [balance, setBalance] = useState<number | null>(null);
	const alive = useRef(true);
	useEffect(
		() => () => {
			alive.current = false;
		},
		[],
	);

	const check = async () => {
		setChecking(true);
		const l = await checkKey(row.id);
		if (!alive.current) return;
		setLine(l);
		if (row.balance) setBalance(typeof l.usd === "number" ? l.usd : await balanceOf(row.id));
		setChecking(false);
	};
	// a key in: checked once when the list opens and whenever the key or the spent sum changes (Tavily only by hand)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the key and a paid job are the reasons to look again
	useEffect(() => {
		setLine(null);
		setBalance(null);
		if (row.key && !CHECK_BY_HAND.has(row.id)) void check();
	}, [row.key, row.hint, row.spent]);

	const save = async (raw: string) => {
		const key = raw.trim();
		if (!key) return;
		const b = gz();
		if (!b) return toast.error(t("The key can only be saved in the Mac app."));
		if (/\s/.test(key)) return toast.error(t("That doesn't look like a whole key. Copy it again."));
		if (alive.current) setBusy(true);
		try {
			const r = await b.invoke("gz:keys:set", row.id, key);
			if (!r.ok) throw new Error(t("That doesn't look like a whole key. Copy it again."));
			if (alive.current) setValue("");
			await until(row.id, true);
		} catch (e) {
			toast.error((e as Error).message);
		} finally {
			if (alive.current) setBusy(false);
		}
	};
	// a key typed and left in the field when Settings closes is saved, not dropped in silence (check-flow A1, 06.11)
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
	// «Paste» with an empty field takes the key from the clipboard
	const pasteOrSave = async () => {
		if (value.trim()) return save(value);
		const clip = await navigator.clipboard?.readText?.().catch(() => "");
		if (clip?.trim()) await save(clip);
	};
	const clear = async () => {
		setBusy(true);
		try {
			await gz()?.invoke("gz:keys:clear", row.id);
			await until(row.id, false);
		} finally {
			if (alive.current) setBusy(false);
		}
	};

	const word: keyof typeof WORDS = !row.key ? "nokey" : checking ? "checking" : row.emptySince && (!line || line.state === "works") ? "empty" : (line?.state ?? "saved");
	const tone = word === "works" || word === "busy" ? "bg-emerald-500" : word === "refused" || word === "empty" || word === "offline" ? "bg-amber-500" : "bg-muted-foreground/40";
	const site = (() => {
		try {
			return new URL(row.keysUrl).host.replace(/^www\./, "");
		} catch {
			return row.name;
		}
	})();
	const detail = line ? (ru ? line.ru : line.en) : undefined;
	return (
		<div className="@container/keys">
		{/* lack of room (the rule, 28.11): under 34rem the actions drop to their own line under the field, never sideways.
		    34rem, not 40: Settings' list is 37.5rem wide (42rem dialog − its insets), where one line still leaves the key
		    field 8.5rem — at 40rem every row of the dialog was two lines */}
		<div className="grid min-h-11 grid-cols-[8.5rem_minmax(0,1fr)_19rem] items-center gap-3 py-1.5 @max-[34rem]/keys:grid-cols-[8.5rem_minmax(0,1fr)] @max-[34rem]/keys:[&>:nth-child(3)]:col-span-2" data-service-key={row.id} data-key-state={word} {...h.row}>
			<span className="flex min-w-0 items-center gap-2 text-sm">
				<span className={cn("size-2 shrink-0 rounded-full", tone)} />
				<a href={row.keysUrl} target="_blank" rel="noreferrer" className="truncate py-1 hover:underline" title={t("Where to get the key")}>
					{row.name}
				</a>
			</span>
			<Input
				type="password"
				autoComplete="off"
				spellCheck={false}
				placeholder={row.key ? (row.hint ?? "") : row.keyless ? t("no key needed; a key lifts limits") : t("Paste the key")}
				value={value}
				onChange={(e) => setValue(e.target.value)}
				onKeyDown={(e) => e.key === "Enter" && value.trim() && void save(value)}
				className="h-7 min-w-0 text-xs tabular-nums"
				aria-label={t("{name} key", { name: row.name })}
				data-service-key-input={row.id}
				// Enter saves THIS key: never the dialog's «Save» (which closed Settings before the key was kept)
				data-keep-enter=""
				{...h.input}
			/>
			<span className="flex min-w-0 items-center justify-end gap-1">
				<button
					type="button"
					className="text-muted-foreground hover:text-foreground min-w-[5.5rem] truncate text-right text-xs tabular-nums disabled:pointer-events-none"
					title={detail}
					disabled={!row.key || checking}
					onClick={() => void check()}
					data-service-key-state={row.id}
					data-service-key-check={row.key ? row.id : undefined}
					{...(row.key ? h.check : {})}
				>
					{checking && <Spinner className="mr-1 inline size-3" />}
					{t(WORDS[word])}
					{row.balance && row.key && word === "works" && (
						<span className="ml-1" title={t("Balance")} {...h.balance}>
							· {balance !== null ? money(balance) : "—"}
						</span>
					)}
				</button>
				{!row.key && !row.keyless && (
					<a href={row.keysUrl} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground px-1 py-1.5 text-[11px] underline-offset-2 hover:underline" data-service-key-get>
						{t("Get a key")}
					</a>
				)}
				<Button size="sm" variant="ghost" className="h-7 px-2" disabled={busy} onClick={() => void pasteOrSave()} data-service-key-save={row.id} {...h.save}>
					{busy && <Spinner className="size-3" />}
					{row.key ? t("Replace") : t("Paste")}
				</Button>
				{row.key && <RemoveKeyButton provider={row.name} site={site} disabled={busy} onConfirm={() => void clear()} attrs={{ "data-service-key-clear": row.id, ...h.clear }} />}
			</span>
		</div>
		</div>
	);
}

/** «Remove» asks once before the key goes (final-B D5, 07.11): it is never shown again. The question's button is data-key-remove-go. */
export function RemoveKeyButton({ provider, site, disabled, onConfirm, attrs }: { provider: string; site: string; disabled: boolean; onConfirm: () => void; attrs?: Record<string, string> }) {
	const t = useT();
	return (
		<AlertDialog>
			<AlertDialogTrigger asChild>
				<Button size="sm" variant="ghost" className="h-7 px-2" disabled={disabled} {...attrs}>
					{t("Remove")}
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent data-key-remove-dialog>
				<AlertDialogHeader>
					<AlertDialogTitle>{t("Remove the {provider} key?", { provider })}</AlertDialogTitle>
					<AlertDialogDescription>{t("It is never shown again: to use {provider} after this, paste the key again from {site}.", { provider, site })}</AlertDialogDescription>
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

/** For callers outside the list: reads the keys again (after a key changed elsewhere). */
export const reloadKeys = () => servicesCall<ServicesState>("").then((s) => useServices.getState().set(s)).catch(() => {});
