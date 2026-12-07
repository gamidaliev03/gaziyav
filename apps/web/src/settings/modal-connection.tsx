"use client";

// Settings → Services → Modal: the ONE cloud connection for every generative model. The two tokens go through the same
// encrypted Mac key channel as the other service keys. A replacement is verified locally before saving it.
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { Group } from "./parts";
import {
	DEFAULT_MODAL_DAILY_LIMIT,
	MODAL_TOKEN_ID_KEY,
	MODAL_TOKEN_SECRET_KEY,
	type ModalPhase,
	type ModalView,
	parseModalDailyLimit,
	serviceCredential,
} from "./modal-shared";
import { servicesCall } from "./services-store";

type GzBridge = {
	invoke: (
		channel: string,
		...args: unknown[]
	) => Promise<{ ok: boolean; error?: string }>;
};
const gz = () =>
	typeof window === "undefined"
		? undefined
		: (window as unknown as { studioApp?: { gz?: GzBridge } }).studioApp?.gz;
const money = (value: number | null): string =>
	value === null || !Number.isFinite(value)
		? "$—"
		: value > 0 && value < 0.01
			? "< $0.01"
			: `$${value.toFixed(2)}`;
const message = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);

async function credentialsArrived(): Promise<ModalView | null> {
	for (let attempt = 0; attempt < 20; attempt++) {
		const view = await servicesCall<ModalView>("/modal");
		if (view.credentials) return view;
		await new Promise((resolve) => setTimeout(resolve, 150));
	}
	return null;
}

async function clearTokens(bridge: GzBridge): Promise<boolean> {
	const results = await Promise.all([
		bridge.invoke("gz:keys:clear", MODAL_TOKEN_ID_KEY),
		bridge.invoke("gz:keys:clear", MODAL_TOKEN_SECRET_KEY),
	]);
	return results.every((result) => result.ok);
}

async function saveTokens(
	bridge: GzBridge,
	id: string,
	secret: string,
): Promise<boolean> {
	const savedId = await bridge.invoke("gz:keys:set", MODAL_TOKEN_ID_KEY, id);
	if (!savedId.ok) return false;
	const savedSecret = await bridge.invoke(
		"gz:keys:set",
		MODAL_TOKEN_SECRET_KEY,
		secret,
	);
	if (savedSecret.ok) return true;
	await clearTokens(bridge);
	return false;
}

export function ModalConnection() {
	const t = useT();
	const alive = useRef(true);
	const [view, setView] = useState<ModalView | null>(null);
	const [phase, setPhase] = useState<ModalPhase>("checking");
	const [error, setError] = useState("");
	const [tokenId, setTokenId] = useState("");
	const [tokenSecret, setTokenSecret] = useState("");
	const [limit, setLimit] = useState(String(DEFAULT_MODAL_DAILY_LIMIT));
	const [billing, setBilling] = useState<{ metered: number | null; billed: number | null; error?: string } | null>(null);
	const [checkingBilling, setCheckingBilling] = useState(false);
	const savingLimit = useRef(false);
	const [limitBusy, setLimitBusy] = useState(false);
	const busy = phase === "checking" || phase === "deploying";
	const reloadBilling = useCallback(async () => {
		setCheckingBilling(true);
		try {
			const summary = await servicesCall<NonNullable<typeof billing>>("/modal-billing");
			if (alive.current) setBilling(summary);
		} catch (error) {
			if (alive.current) setBilling({ metered: null, billed: null, error: message(error) });
		} finally {
			if (alive.current) setCheckingBilling(false);
		}
	}, []);
	useEffect(() => {
		if (view?.ready && view.credentials) void reloadBilling();
		else if (!view?.configured) setBilling(null);
	}, [view?.ready, view?.credentials, view?.configured, reloadBilling]);

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	const verify = useCallback(
		async (
			action: "check" | "connect",
			nextPhase: "checking" | "deploying",
			redeploy = false,
			dailyLimit?: number,
		) => {
			if (!alive.current) return;
			setPhase(nextPhase);
			setError("");
			try {
				const next = await servicesCall<ModalView>("/modal", {
					action,
					redeploy,
					dailyLimit,
				}, action === "connect" ? 46 * 60_000 : 95_000);
				if (!alive.current) return;
				setView(next);
				setLimit(String(next.limit));
				setPhase(next.ready ? "ready" : "disconnected");
			} catch (cause) {
				if (!alive.current) return;
				setPhase("error");
				setError(message(cause));
			}
		},
		[],
	);

	useEffect(() => {
		let canceled = false;
		void (async () => {
			try {
				const current = await servicesCall<ModalView>("/modal");
				if (canceled) return;
				setView(current);
				setLimit(String(current.limit));
				if (current.configured && current.deployed !== false) await verify("check", "checking");
				else setPhase("disconnected");
			} catch (cause) {
				if (canceled) return;
				setPhase("error");
				setError(message(cause));
			}
		})();
		return () => { canceled = true; };
	}, [verify]);

	const fail = useCallback((cause: unknown) => {
		if (!alive.current) return;
		setPhase("error");
		setError(message(cause));
	}, []);

	const connect = async () => {
		const dailyLimit = parseModalDailyLimit(limit);
		const id = serviceCredential(tokenId);
		const secret = serviceCredential(tokenSecret);
		if (!id || !secret) return setError(t("That doesn't look like a whole key. Copy it again."));
		if (dailyLimit === null)
			return setError(t("Enter a daily limit of 0 or more."));
		const bridge = gz();
		if (!bridge)
			return fail(new Error(t("The key can only be saved in the Mac app.")));
		setError("");
		if (view?.credentials) {
			setPhase("checking");
			try {
				await servicesCall("/modal", { action: "verify-credentials", tokenId: id, tokenSecret: secret });
			} catch (cause) {
				if (!alive.current) return;
				setPhase(view.ready ? "ready" : "error");
				setError(message(cause));
				return;
			}
		}
		if (!alive.current) return;
		setPhase("deploying");
		try {
			// Replacing a pair must not verify the previous managed deployment. Clear the old local link before the new pair arrives.
			if (view?.configured) {
				if (!(await clearTokens(bridge)))
					throw new Error(t("Modal could not be disconnected. Try again."));
				await servicesCall<ModalView>("/modal", { action: "disconnect" });
			}
			if (!(await saveTokens(bridge, id, secret)))
				throw new Error(
					t("That doesn't look like a whole key. Copy it again."),
				);
			if (!alive.current) return;
			setTokenId("");
			setTokenSecret("");
			setView({
				configured: true,
				credentials: true,
				ready: false,
				spent: null,
				limit: dailyLimit,
				tokenIdHint: null,
				tokenSecretHint: null,
			});
			const arrived = await credentialsArrived();
			if (!arrived)
				throw new Error(
					t(
						"The tokens were saved, but the Mac app has not shared them yet. Retry.",
					),
				);
			if (alive.current) setView(arrived);
			await verify("connect", "deploying", true, dailyLimit);
		} catch (cause) {
			fail(cause);
		}
	};

	const disconnect = async () => {
		const bridge = gz();
		if (!bridge)
			return fail(new Error(t("The key can only be saved in the Mac app.")));
		setPhase("checking");
		setError("");
		try {
			if (!(await clearTokens(bridge)))
				throw new Error(t("Modal could not be disconnected. Try again."));
			const next = await servicesCall<ModalView>("/modal", {
				action: "disconnect",
			});
			if (!alive.current) return;
			// The shell announces cleared keys a moment later; the user's Disconnect takes effect in this view immediately.
			setView({
				...next,
				configured: false,
				credentials: false,
				ready: false,
				spent: null,
				tokenIdHint: null,
				tokenSecretHint: null,
			});
			setTokenId("");
			setTokenSecret("");
			setPhase("disconnected");
		} catch (cause) {
			fail(cause);
		}
	};

	const saveLimit = async () => {
		if (!view || busy || savingLimit.current) return;
		const dailyLimit = parseModalDailyLimit(limit);
		if (dailyLimit === null)
			return setError(t("Enter a daily limit of 0 or more."));
		if (dailyLimit === view.limit) {
			setError("");
			return setLimit(String(view.limit));
		}
		savingLimit.current = true;
		setLimitBusy(true);
		try {
			const next = await servicesCall<ModalView>("/modal", {
				action: "limit",
				dailyLimit,
			});
			if (!alive.current) return;
			setView(next);
			setLimit(String(next.limit));
			setError("");
			setPhase(next.ready ? "ready" : "disconnected");
		} catch (cause) {
			if (alive.current) setError(message(cause));
		} finally {
			savingLimit.current = false;
			if (alive.current) setLimitBusy(false);
		}
	};

	const status =
		phase === "checking"
			? "Checking…"
			: phase === "deploying"
				? "Deploying…"
				: phase === "ready"
					? "Ready"
					: phase === "error"
						? view?.configured ? "Connection check failed · keys saved" : "Connection error"
						: view?.credentials ? "Setup pending · keys saved" : "Not connected";
	const tone =
		phase === "ready"
			? "bg-emerald-500"
			: phase === "error"
				? "bg-amber-500"
				: "bg-muted-foreground/40";
	return (
		<Group title="Modal" id="modal">
			<div
				className="flex flex-col gap-3 py-3"
				data-modal-connection
				data-modal-state={phase}
			>
				<div className="flex items-center justify-between gap-3">
					<div className="flex min-w-0 items-center gap-2 text-sm">
						<span className={cn("size-2 shrink-0 rounded-full", tone)} />
						<span className="font-medium">Modal</span>
						<span
							className="text-muted-foreground truncate text-xs"
							data-modal-status
						>
							{busy && <Spinner className="mr-1 inline size-3" />}
							{t(status)}
						</span>
					</div>
					<span
						className="text-muted-foreground shrink-0 text-xs tabular-nums"
						data-modal-spent
					>
						{t("Spent today: {spent} / {limit}", {
							spent: money(view?.spent ?? null),
							limit: money(view?.limit ?? DEFAULT_MODAL_DAILY_LIMIT),
						})}
					</span>
				</div>
				<p className="text-muted-foreground text-xs leading-snug">
					{t(
						"One private deployment for every AI model. Tokens are stored by the Mac app and are never shown.",
					)}
				</p>
			<div className="flex flex-col gap-1 border-t border-border/60 pt-2 text-xs" data-modal-billing>
				<div className="flex items-center justify-between gap-2">
					<a href="https://modal.com/settings/usage" target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground hover:underline">{t("Modal balance and invoices")}</a>
					{view?.credentials && <Button variant="ghost" size="sm" onClick={() => void reloadBilling()} disabled={checkingBilling}>{t("Refresh")}</Button>}
				</div>
				{billing?.metered != null && <div className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
					<span>{t("This month: {amount}", { amount: money(billing.metered) })}</span>
					<span>{t("Billed by Modal: {amount}", { amount: money(billing.billed) })}</span>
				</div>}
				{billing?.error && <span className="text-muted-foreground">{t(billing.error)}</span>}
			</div>
				<div className="grid grid-cols-2 gap-3 @max-[34rem]:grid-cols-1">
					<label
						className="flex min-w-0 flex-col gap-1 text-xs"
						htmlFor="modal-token-id"
					>
						<span className="text-muted-foreground">{t("Modal token ID")}</span>
						<Input
							id="modal-token-id"
							type="password"
							autoComplete="off"
							spellCheck={false}
							value={tokenId}
							onChange={(event) => setTokenId(event.target.value)}
							placeholder={view?.tokenIdHint ?? t("Paste token ID")}
							disabled={busy}
							className="h-8 text-xs"
							data-modal-token-id
							data-keep-enter=""
						/>
					</label>
					<label
						className="flex min-w-0 flex-col gap-1 text-xs"
						htmlFor="modal-token-secret"
					>
						<span className="text-muted-foreground">
							{t("Modal token secret")}
						</span>
						<Input
							id="modal-token-secret"
							type="password"
							autoComplete="off"
							spellCheck={false}
							value={tokenSecret}
							onChange={(event) => setTokenSecret(event.target.value)}
							placeholder={view?.tokenSecretHint ?? t("Paste token secret")}
							disabled={busy}
							className="h-8 text-xs"
							data-modal-token-secret
							data-keep-enter=""
						/>
					</label>
				</div>
				<div className="flex flex-wrap items-end justify-between gap-3">
					<label
						className="flex flex-col gap-1 text-xs"
						htmlFor="modal-daily-limit"
					>
						<span className="text-muted-foreground">
							{t("Daily spend limit")}
						</span>
						<span className="flex items-center gap-2">
							<Input
								id="modal-daily-limit"
								type="number"
								min={0}
								step={0.1}
								value={limit}
								onChange={(event) => setLimit(event.target.value)}
								onBlur={() => void saveLimit()}
								onKeyDown={(event) => {
									if (event.key !== "Enter") return;
									event.preventDefault();
									event.stopPropagation();
									event.currentTarget.blur();
								}}
								disabled={busy || limitBusy}
								className="h-8 w-24 text-right tabular-nums"
								data-modal-limit
								data-keep-enter=""
							/>
							<span className="text-muted-foreground">$</span>
						</span>
					</label>
					<div className="flex items-center gap-1">
						<Button
							size="sm"
							onClick={() => void connect()}
							disabled={busy || !tokenId.trim() || !tokenSecret.trim()}
							data-modal-connect
						>
							{t("Connect")}
						</Button>
						{view?.configured && (
							<Button
								size="sm"
								variant="ghost"
								onClick={() => void (view.credentials && (view.updateAvailable || view.deployed === false) ? verify("connect", "deploying", !!view.updateAvailable) : verify("check", "checking"))}
								disabled={busy}
								data-modal-retry
							>
								{t(view.updateAvailable && view.credentials ? "Update Modal" : view.credentials && view.deployed === false ? "Finish setup" : "Retry")}
							</Button>
						)}
						{phase === "error" && view?.deployed && view.credentials && (
							<Button size="sm" variant="ghost" onClick={() => void verify("connect", "deploying", true)} data-modal-restore>
								{t("Redeploy Modal")}
							</Button>
						)}
						{view?.configured && (
							<AlertDialog>
								<AlertDialogTrigger asChild>
									<Button size="sm" variant="ghost" disabled={busy} data-modal-disconnect>{t("Disconnect")}</Button>
								</AlertDialogTrigger>
								<AlertDialogContent>
									<AlertDialogHeader>
										<AlertDialogTitle>{t("Disconnect Modal?")}</AlertDialogTitle>
										<AlertDialogDescription>{t("This removes the saved Modal keys from this Mac. Your downloaded results stay in the project.")}</AlertDialogDescription>
									</AlertDialogHeader>
									<AlertDialogFooter>
										<AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
										<AlertDialogAction data-modal-disconnect-confirm onClick={() => void disconnect()}>{t("Disconnect")}</AlertDialogAction>
									</AlertDialogFooter>
								</AlertDialogContent>
							</AlertDialog>
						)}
					</div>
				</div>
				{error && (
					<p
						className="text-xs leading-snug text-amber-500"
						role="alert"
						data-modal-error
					>
						{t(error)}
					</p>
				)}
			</div>
		</Group>
	);
}
