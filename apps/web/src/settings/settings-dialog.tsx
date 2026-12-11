"use client";

// Settings (⌘, · Gaziyav → Settings…) as in CapCut 9.5 (docs/capcut/settings/*.jpg): Draft · Edit · Performance ·
// General across the top, then AI (AI on this Mac · API keys · Connect Claude). As in CapCut, changes wait for Save and
// Cancel drops them; immediate actions (provider setup, cache clears, downloads, chat setup) are labeled Applied now.
import { HugeiconsIcon, type IconSvgElement } from "@/components/ui/icon";
import {
	DashboardSpeed01Icon,
	Delete02Icon,
	Folder01Icon,
	FolderOpenIcon,
	Message01Icon,
	PaintBoardIcon,
	Scissor01Icon,
	Settings01Icon,
	Share08Icon,
	SparklesIcon,
} from "@hugeicons/core-free-icons";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { create } from "zustand";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type AppPrefs, CACHE_LIMITS_GB, LOUDNESS_TARGETS, PROJECT_FRAME_RATES, useAppPrefs } from "./app-prefs";
import { PointMark } from "@/components/brand/point-mark";
import { type LangChoice, setLanguage, useLang, useT } from "@/i18n";
import { LanguageList } from "@/i18n/language-choice";
import { cn } from "@/utils/ui";
import { type SettingsSection, useSettingsStore } from "./settings-store";
import { AiSection } from "./ai-section";
import { useCredentialDrafts } from "./credential-drafts";
import { Group, Help, ImmediateBadge, SettingRow, useSettingHelpId, useSettingLabelId, useSettingsT } from "./parts";
import {
	formatNumericSettingError,
	formatNumericSettingValue,
	type NumericSettingId,
	parseSettingNumber,
	SETTING_NUMBER_SPECS,
} from "./setting-number";
import { ProjectDefaultsSync } from "./project-defaults";
import { OndeviceSlot } from "./ondevice-slot";
import { ClaudeSection } from "@/mcp/claude-section";
import { CodexSection } from "@/mcp/codex-section";
import { ShareSettings } from "@/share/components/share-settings";
import { LibraryRow } from "@/ondevice/components/ondevice-dialogs";
import {
	type BuildCacheInfo,
	type ContentCacheInfo,
	clearContentCache,
	clearExportCache,
	readContentCacheInfo,
	readExportCacheInfo,
} from "@/export/build/cache-client";
import { buildExportOn } from "@/export/build/switch";
import { AppearanceSection } from "@/themes/appearance-section";
import { useThemeStore } from "@/themes/store";
import type { ThemeState } from "@/themes/engine";

const FAMILY_SETTINGS: { CallSettings: () => null; WorkshopThemeRow: () => null } | null = null;

const SECTIONS: Array<{ id: SettingsSection; label: string; icon: IconSvgElement }> = [
	{ id: "general", label: "General", icon: Settings01Icon },
	{ id: "appearance", label: "Themes", icon: PaintBoardIcon },
	{ id: "projects", label: "Projects", icon: Folder01Icon },
	{ id: "edit", label: "Edit", icon: Scissor01Icon },
	{ id: "performance", label: "Performance", icon: DashboardSpeed01Icon },
	{ id: "ai", label: "Services", icon: SparklesIcon },
	...(FAMILY_SETTINGS ? [] : [{ id: "claude" as const, label: "Claude / Codex", icon: Message01Icon }]),
	{ id: "share", label: "Share", icon: Share08Icon },
	...(FAMILY_SETTINGS ? [{ id: "calls" as const, label: "Calls", icon: Message01Icon }] : []),
];

const NUMERIC_FIELD_ORDER: readonly NumericSettingId[] = ["step-frames", "image-duration"];

type Draft = Partial<AppPrefs> & { language?: LangChoice; theme?: string };
type RawNumbers = Partial<Record<NumericSettingId, string>>;

interface SettingsDraftState {
	draft: Draft;
	rawNumbers: RawNumbers;
	set: (patch: Draft) => void;
	setRawNumber: (id: NumericSettingId, raw: string) => void;
	clearRawNumber: (id: NumericSettingId) => void;
	clear: () => void;
}

/** What was changed in the window and not saved yet (ordinary preferences + raw numeric text, never secrets). */
export const useDraft = create<SettingsDraftState>((set) => ({
	draft: {},
	rawNumbers: {},
	set: (patch) => set((state) => ({ draft: { ...state.draft, ...patch } })),
	setRawNumber: (id, raw) => set((state) => ({ rawNumbers: { ...state.rawNumbers, [id]: raw } })),
	clearRawNumber: (id) =>
		set((state) => {
			if (!(id in state.rawNumbers)) return state;
			const next = { ...state.rawNumbers };
			delete next[id];
			return { rawNumbers: next };
		}),
	clear: () => set({ draft: {}, rawNumbers: {} }),
}));

/** Finds the first invalid raw numeric field in DOM order so Save can block commit and focus it (QA-03). */
export function firstInvalidNumericSetting(rawNumbers: RawNumbers): NumericSettingId | null {
	for (const id of NUMERIC_FIELD_ORDER) {
		const raw = rawNumbers[id];
		if (raw === undefined) continue;
		const parsed = parseSettingNumber(SETTING_NUMBER_SPECS[id], raw);
		if (!parsed.ok) return id;
	}
	return null;
}

/** The saved settings with the window's unsaved changes on top; `setPrefs` changes the draft. */
function usePrefs() {
	const saved = useAppPrefs();
	const draft = useDraft((state) => state.draft);
	const { language: _language, theme: _theme, ...prefs } = draft;
	return { ...saved, ...prefs, setPrefs: (patch: Partial<AppPrefs>) => useDraft.getState().set(patch) };
}

const studio = () => (window as unknown as { studioApp?: { reveal?: (file: string) => void; setTheme?: (t: string) => void } }).studioApp;

export function SettingsDialog() {
	const t = useSettingsT();
	const open = useSettingsStore((s) => s.open);
	const section = useSettingsStore((s) => s.section);
	const { setOpen, setSection } = useSettingsStore.getState();
	const { theme: currentTheme, setTheme } = useTheme();
	const setThemeRef = useRef(setTheme);
	setThemeRef.current = setTheme;
	const originalAppearance = useRef<{ state: ThemeState; mode: string } | null>(null);
	const [hasAppearancePreview, setHasAppearancePreview] = useState(false);
	const savingRef = useRef(false);
	const [saving, setSaving] = useState(false);
	const pendingErrorFocusRef = useRef<NumericSettingId | null>(null);
	const wasOpenRef = useRef(false);

	const previewAppearance = () => {
		if (!originalAppearance.current) {
			originalAppearance.current = { state: useThemeStore.getState().state, mode: currentTheme ?? "system" };
		}
		setHasAppearancePreview(true);
	};

	const revertSession = useCallback(() => {
		const appearance = originalAppearance.current;
		originalAppearance.current = null;
		setHasAppearancePreview(false);
		if (appearance) {
			useThemeStore.getState().set(appearance.state);
			setThemeRef.current(appearance.mode);
			studio()?.setTheme?.(appearance.mode);
		}
		useDraft.getState().clear();
		useCredentialDrafts.getState().clearAll();
		pendingErrorFocusRef.current = null;
	}, []);

	const aliased = section === "ondevice" ? "performance" : section === "pointagent" ? "claude" : section === "services" ? "ai" : section;
	const hasDraft = useDraft((s) => Object.keys(s.draft).length > 0 || Object.keys(s.rawNumbers).length > 0);
	const current = SECTIONS.some((s) => s.id === aliased) ? aliased : "general";
	const immediate = !hasDraft && !hasAppearancePreview && (current === "ai" || current === "claude");
	const panel = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (open) {
			if (!wasOpenRef.current) {
				useCredentialDrafts.getState().startSession();
			}
			wasOpenRef.current = true;
			savingRef.current = false;
			setSaving(false);
		} else if (wasOpenRef.current) {
			// Handles external/system close (setOpen(false)) as well as Cancel/Escape/close icon.
			wasOpenRef.current = false;
			revertSession();
		}
	}, [open, revertSession]);

	useEffect(() => {
		return () => {
			if (wasOpenRef.current || originalAppearance.current) {
				revertSession();
			}
		};
	}, [revertSession]);

	useEffect(() => {
		const body = panel.current?.querySelector<HTMLElement>("[data-settings-body]");
		if (!open || !body) return;
		body.scrollTop = 0;
		if (section === "ondevice") body.querySelector('[data-settings-group="ondevice"]')?.scrollIntoView({ block: "start" });
	}, [open, section]);

	useEffect(() => {
		const targetId = pendingErrorFocusRef.current;
		if (!open || !targetId || current !== "edit") return;
		const focusField = () => {
			const input = panel.current?.querySelector<HTMLElement>(`[data-setting="${targetId}"]`);
			if (!input) return;
			pendingErrorFocusRef.current = null;
			input.scrollIntoView?.({ block: "nearest" });
			input.focus();
		};
		focusField();
		if (pendingErrorFocusRef.current) {
			const frame = window.requestAnimationFrame(focusField);
			return () => window.cancelAnimationFrame(frame);
		}
	}, [open, current]);

	// Outside the Mac app (no menu bar) ⌘, opens Settings from the keyboard.
	useEffect(() => {
		if ((window as unknown as { studioApp?: unknown }).studioApp) return;
		const onKey = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && e.key === ",") {
				e.preventDefault();
				useSettingsStore.setState({ open: true });
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	const close = () => {
		revertSession();
		setOpen(false);
	};

	const save = () => {
		if (savingRef.current) return;
		const draftState = useDraft.getState();
		const invalidId = firstInvalidNumericSetting(draftState.rawNumbers);
		if (invalidId) {
			pendingErrorFocusRef.current = invalidId;
			if (current !== "edit") {
				setSection("edit");
			} else {
				const input = panel.current?.querySelector<HTMLElement>(`[data-setting="${invalidId}"]`);
				if (input) {
					pendingErrorFocusRef.current = null;
					input.scrollIntoView?.({ block: "nearest" });
					input.focus();
				}
			}
			return;
		}
		savingRef.current = true;
		setSaving(true);
		// Commit raw valid numeric text if any remained normalized in rawNumbers
		const numericPatch: Partial<AppPrefs> = {};
		for (const id of NUMERIC_FIELD_ORDER) {
			const raw = draftState.rawNumbers[id];
			if (raw === undefined) continue;
			const parsed = parseSettingNumber(SETTING_NUMBER_SPECS[id], raw);
			if (parsed.ok) {
				if (id === "step-frames") numericPatch.stepFrames = parsed.value;
				else numericPatch.imageSeconds = parsed.value;
			}
		}
		const { language, theme, ...prefs } = { ...draftState.draft, ...numericPatch };
		// Clear session refs before closing so revertSession cannot undo the committed save or run twice.
		wasOpenRef.current = false;
		originalAppearance.current = null;
		setHasAppearancePreview(false);
		useDraft.getState().clear();
		useCredentialDrafts.getState().clearAll();
		pendingErrorFocusRef.current = null;

		if (Object.keys(prefs).length > 0) useAppPrefs.getState().setPrefs(prefs);
		if (prefs.cacheLimitGb != null) {
			void fetch("/api/settings/storage", {
				method: "POST",
				headers: { "x-studio": "1", "content-type": "application/json" },
				body: JSON.stringify({ limitBytes: prefs.cacheLimitGb * 1_000_000_000 }),
			}).then((response) => {
				if (!response.ok) throw new Error();
			}).catch(() => toast.error(t("Couldn't clear the cache.")));
		}
		if (language) setLanguage(language);
		if (theme) {
			setTheme(theme);
			studio()?.setTheme?.(theme);
		}
		setOpen(false);
	};

	const closeForChat = () => {
		const active = useSettingsStore.getState();
		if (!active.open || (active.section !== "claude" && active.section !== "pointagent")) return false;
		const draftState = useDraft.getState();
		if (originalAppearance.current || Object.keys(draftState.draft).length > 0 || Object.keys(draftState.rawNumbers).length > 0) return false;
		close();
		return true;
	};

	return (
		<>
		{/* the open project's own defaults, told to the server (Project settings → Services) */}
		<ProjectDefaultsSync />
		<Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
			<DialogContent
				layout="custom"
				data-settings
				className="@container/settings flex h-[min(41rem,90dvh)] w-[min(52rem,calc(var(--gz-editor-w,100vw)-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-2xl p-0"
			>
				<DialogHeader className="shrink-0 gap-3">
				<DialogTitle>{t("Settings")}</DialogTitle>
				<DialogDescription className="sr-only">{t("Settings")}</DialogDescription>
				</DialogHeader>
				<div ref={panel} className="flex min-h-0 flex-1 flex-col @min-[40rem]/settings:flex-row">
					<nav aria-label={t("Settings")} data-settings-tabs className="shrink-0 border-b px-4 pb-2 @min-[40rem]/settings:w-52 @min-[40rem]/settings:overflow-y-auto @min-[40rem]/settings:border-r @min-[40rem]/settings:border-b-0 @min-[40rem]/settings:px-2 @min-[40rem]/settings:pt-2">
						<Select value={current} onValueChange={(value) => setSection(value as SettingsSection)}>
							<SelectTrigger data-settings-picker={current} aria-label={t("Settings")} className="w-full @min-[40rem]/settings:hidden"><SelectValue /></SelectTrigger>
							<SelectContent>
								{SECTIONS.map((s) => <SelectItem key={s.id} value={s.id} data-settings-option={s.id}>{t(s.label)}</SelectItem>)}
							</SelectContent>
						</Select>
						<div className="hidden flex-col gap-0.5 @min-[40rem]/settings:flex">
							{SECTIONS.map((s) => (
								<button
									type="button"
									key={s.id}
									data-settings-section={s.id}
									aria-current={current === s.id ? "page" : undefined}
									onClick={() => setSection(s.id)}
									className={cn(
										"focus-visible:ring-ring flex items-center gap-2 rounded-lg px-2.5 py-2 text-start text-sm transition-colors outline-none focus-visible:ring-2",
										current === s.id ? "bg-foreground/10 text-foreground font-medium" : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
									)}
								>
									<HugeiconsIcon
										icon={s.icon}
										aria-hidden="true"
										className={cn("size-4 shrink-0", current === s.id ? "text-foreground" : "text-muted-foreground")}
									/>
									<span className="min-w-0 truncate">{t(s.label)}</span>
								</button>
							))}
						</div>
					</nav>
				<DialogBody className="scrollbar-thin min-h-0 min-w-0 flex-1 overflow-y-auto" data-settings-body>
					{current === "projects" && <DraftSection />}
					{current === "edit" && <EditSection />}
					{current === "performance" && <PerformanceSection />}
					{current === "general" && <GeneralSection />}
					{current === "appearance" && <AppearanceSection onPreview={previewAppearance} />}
					{current === "ai" && <AiSection />}
					{current === "claude" && (
						<section className="flex flex-col gap-5" data-settings-group="claude">
							<div className="flex flex-wrap items-center justify-between gap-2" data-settings-commit-scope="immediate">
								<p className="text-muted-foreground text-xs">
									{t("Chat connection and setup apply immediately — Cancel does not undo them.")}
								</p>
								<ImmediateBadge id="claude" />
							</div>
							<ClaudeSection />
							<CodexSection onOpenChat={closeForChat} />
						</section>
					)}
					{current === "share" && <ShareSettings />}
					{current === "calls" && FAMILY_SETTINGS && <FAMILY_SETTINGS.CallSettings />}
				</DialogBody>
				</div>
				<DialogFooter className="shrink-0 flex-nowrap justify-end gap-2" data-settings-footer>
					{!immediate && (
						<Button variant="outline" className="min-w-24" onClick={close} disabled={saving} data-settings-cancel>
							{t("Cancel")}
						</Button>
					)}
					<Button className="min-w-24" onClick={save} disabled={saving} data-settings-save>
						{t(immediate ? "Done" : "Save")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
		</>
	);
}

function CheckRow({ id, checked, onChange, children, help }: { id: string; checked: boolean; onChange: (checked: boolean) => void; children: ReactNode; help?: string }) {
	const helpId = useId();
	const labelText = typeof children === "string" ? children : undefined;
	return (
		<div className="flex items-start gap-2 pt-1">
			<Checkbox
				id={id}
				data-setting={id}
				checked={checked}
				aria-describedby={help ? helpId : undefined}
				onCheckedChange={(value) => onChange(value === true)}
			/>
			<Label htmlFor={id} className="min-w-0 text-sm leading-snug font-normal">
				{children}
			</Label>
			{help && (
				<>
					<span id={helpId} className="sr-only" data-settings-help-desc="">
						{help}
					</span>
					<Help label={labelText}>{help}</Help>
				</>
			)}
		</div>
	);
}


/** A path in CapCut's grey box, with the folder button (shows it in Finder). */
function PathBox({ path, onReveal }: { path?: string; onReveal?: () => void }) {
	const rowHelpId = useSettingHelpId();
	return (
		<div className="flex items-center gap-2">
			<p className="bg-foreground/[0.05] min-w-0 flex-1 truncate rounded-md px-2.5 py-1.5 font-mono text-xs" title={path} data-settings-path>
				{path ?? "…"}
			</p>
			{onReveal && (
				<Button
					size="icon"
					variant="outline"
					className="size-7 shrink-0"
					onClick={onReveal}
					title="Show in Finder"
					aria-label="Show in Finder"
					aria-describedby={rowHelpId}
					data-settings-reveal
				>
					<HugeiconsIcon icon={FolderOpenIcon} className="size-3.5" />
				</Button>
			)}
		</div>
	);
}

/** A size and CapCut's bin beside it (clears at once — explicitly labeled Applied now). */
function SizeWithBin({
	size,
	onClear,
	kind,
	status,
	error,
	stale,
	busy,
	onRetry,
}: {
	size: string;
	onClear: () => void;
	kind: "cache" | "media" | "export";
	status?: string;
	error?: string;
	stale?: boolean;
	busy?: boolean;
	onRetry?: () => void;
}) {
	const t = useSettingsT();
	const rowHelpId = useSettingHelpId();
	// the words are the control's only name (title / aria-label): without t() a Russian window showed them in English
	const label = t(kind === "cache" ? "Clear cache" : kind === "media" ? "Clear downloaded media" : "Clear export cache");
	return (
		<div className="flex flex-col gap-1">
			<div className="flex flex-wrap items-center gap-2">
				<span
					className="text-muted-foreground text-sm tabular-nums"
					data-settings-size={kind}
					data-settings-size-stale={stale ? "true" : undefined}
				>
					{size}
					{stale && (
						<span className="text-amber-600 dark:text-amber-400 ml-1.5 text-xs">
							({t("may be out of date")})
						</span>
					)}
				</span>
				<Button
					size="icon"
					variant="ghost"
					className="size-7"
					disabled={busy}
					onClick={onClear}
					title={label}
					aria-label={label}
					aria-describedby={rowHelpId}
					data-settings-bin={kind}
				>
					<HugeiconsIcon icon={Delete02Icon} className="size-3.5" />
				</Button>
				<ImmediateBadge id={`clear-${kind}`} />
			</div>
			{status && (
				<p className="text-emerald-600 dark:text-emerald-400 text-xs" role="status" data-settings-clear-status={kind}>
					{status}
				</p>
			)}
			{error && (
				<div className="text-destructive flex flex-wrap items-center gap-2 text-xs" role="alert" data-settings-clear-error={kind}>
					<span>{error}</span>
					{onRetry && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="h-6 px-2 text-xs"
							disabled={busy}
							onClick={onRetry}
							data-settings-clear-retry={kind}
						>
							{t("Try again")}
						</Button>
					)}
				</div>
			)}
		</div>
	);
}

/** SelectTrigger that links its aria-describedby to the enclosing SettingRow help text (QA-05). */
function SettingSelectTrigger(props: React.ComponentProps<typeof SelectTrigger>) {
	const rowHelpId = useSettingHelpId();
	const describedBy = [props["aria-describedby"], rowHelpId].filter(Boolean).join(" ") || undefined;
	return <SelectTrigger {...props} aria-describedby={describedBy} />;
}

/**
 * A numeric preference field with unit after it («10 frames», «5 s»). Keeps raw user text separate from committed
 * preferences, validates via the shared parser, discloses invalid edits inline with range + unit + aria-invalid
 * without silently replacing the user's input on blur, and retains the previous valid value until corrected or
 * explicitly reverted (QA-03).
 */
function NumberField({ id, value, onChange }: { id: NumericSettingId; value: number; onChange: (value: number) => void }) {
	const t = useSettingsT();
	const lang = useLang((s) => s.lang);
	const spec = SETTING_NUMBER_SPECS[id];
	const rowLabelId = useSettingLabelId();
	const rowHelpId = useSettingHelpId();
	const inputRef = useRef<HTMLInputElement>(null);
	const rawText = useDraft((s) => s.rawNumbers[id]);
	const displayed = rawText ?? formatNumericSettingValue(spec, value);
	const parsed = rawText === undefined ? null : parseSettingNumber(spec, rawText);
	const isInvalid = parsed !== null && !parsed.ok;
	const errorId = `${id}-error`;
	const errorText = isInvalid ? formatNumericSettingError(spec, parsed.reason, lang) : undefined;
	const describedBy = [isInvalid ? errorId : undefined, rowHelpId].filter(Boolean).join(" ") || undefined;
	const unitLabel = t(spec.unit);
	const validDisplay = formatNumericSettingValue(spec, value);

	return (
		<div className="flex flex-col gap-1">
			<div className="flex flex-wrap items-center gap-2">
				{/* A text field with a decimal keyboard: a number input dropped the «.» while typing «2.5» and kept «25» (check-flow A6, 06.11). */}
				<Input
					ref={inputRef}
					type="text"
					inputMode={spec.integer ? "numeric" : "decimal"}
					size="sm"
					className={cn("w-20 tabular-nums", isInvalid && "border-destructive focus-visible:ring-destructive")}
					value={displayed}
					aria-labelledby={rowLabelId}
					aria-invalid={isInvalid ? "true" : undefined}
					aria-describedby={describedBy}
					data-setting={id}
					onChange={(event) => {
						const raw = event.target.value;
						useDraft.getState().setRawNumber(id, raw);
						const result = parseSettingNumber(spec, raw);
						if (result.ok) onChange(result.value);
					}}
					onBlur={() => {
						const currentRaw = useDraft.getState().rawNumbers[id];
						if (currentRaw === undefined) return;
						const result = parseSettingNumber(spec, currentRaw);
						if (result.ok) {
							onChange(result.value);
							useDraft.getState().clearRawNumber(id);
						}
					}}
				/>
				<span className="text-sm">{unitLabel}</span>
				{isInvalid && (
					<Button
						type="button"
						size="sm"
						variant="ghost"
						className="h-7 px-2 text-xs"
						data-setting-revert={id}
						onClick={() => {
							useDraft.getState().clearRawNumber(id);
							inputRef.current?.focus();
						}}
					>
						{t("Revert to {value} {unit}", { value: validDisplay, unit: unitLabel })}
					</Button>
				)}
			</div>
			{isInvalid && errorText && (
				<p id={errorId} role="alert" className="text-destructive text-xs leading-snug" data-setting-error={id}>
					{errorText}
				</p>
			)}
		</div>
	);
}

function GeneralSection() {
	const t = useT();
	const { theme } = useTheme();
	const savedLang = useLang((s) => s.choice);
	const draft = useDraft((s) => s.draft);
	const prefs = usePrefs();
	const lang = draft.language ?? savedLang;
	const shownTheme = draft.theme ?? theme;
	const desktop = typeof window !== "undefined" && !!(window as unknown as { studioApp?: unknown }).studioApp;
	return (
		<div data-settings-general className="flex flex-col gap-6">
			<section className="flex flex-col gap-2.5" data-settings-language>
				<h3 className="text-[0.95rem] font-medium">{t("Language")}</h3>
				{/* every language in its own name (src/i18n/language-choice.tsx); applied with Save, like the rest */}
				<div className="bg-foreground/[0.04] rounded-xl p-1.5">
					<LanguageList value={lang} onChange={(value) => useDraft.getState().set({ language: value })} />
				</div>
			</section>
			<section className="flex flex-col gap-2.5" data-settings-notifications>
				<h3 className="text-[0.95rem] font-medium">{t("Notifications")}</h3>
				<div className="bg-foreground/[0.04] rounded-xl px-3.5 py-2.5">
					<CheckRow id="notifications" checked={prefs.notifications} onChange={(on) => prefs.setPrefs({ notifications: on })} help={t("When an export finishes while Gaziyav is in the background.")}>
						{t("Allow Gaziyav to send you notifications")}
					</CheckRow>
				</div>
			</section>
			{desktop && (
				<section className="flex flex-col gap-2.5" data-settings-haptics>
					<h3 className="text-[0.95rem] font-medium">{t("Trackpad feedback")}</h3>
					<div className="bg-foreground/[0.04] rounded-xl px-3.5 py-2.5">
						<CheckRow id="trackpad-feedback" checked={prefs.trackpadFeedback} onChange={(on) => prefs.setPrefs({ trackpadFeedback: on })} help={t("Follows the Mac's own setting: System Settings → Trackpad → Force Click and haptic feedback.")}>
							{t("A light tap under the finger when a clip snaps, a guide aligns or a trim reaches its end")}
						</CheckRow>
					</div>
				</section>
			)}
			{FAMILY_SETTINGS && (
				<section className="flex flex-col gap-2.5">
					<h3 className="text-[0.95rem] font-medium">{t("Appearance")}</h3>
					<div className="bg-foreground/[0.05] flex w-fit items-center rounded-full p-1" role="radiogroup" aria-label={t("Appearance")}>
						{(["dark", "light", "system"] as const).map((mode) => (
							// biome-ignore lint/a11y/useSemanticElements: a pill switch (buttons, not radio inputs)
							<button
								key={mode}
								type="button"
								role="radio"
								aria-checked={shownTheme === mode}
								data-theme-choice={mode}
								onClick={() => useDraft.getState().set({ theme: mode })}
								className={cn(
									"h-8 rounded-full px-4 text-sm transition-colors",
									shownTheme === mode ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
								)}
							>
								{t(mode)}
							</button>
						))}
					</div>
					<FAMILY_SETTINGS.WorkshopThemeRow />
				</section>
			)}
			<section className="flex flex-col gap-3">
				<h3 className="text-[0.95rem] font-medium">{t("About")}</h3>
				<div className="bg-foreground/[0.03] ring-foreground/[0.06] flex items-center gap-4 rounded-xl p-4 ring-1">
					<PointMark className="size-10" pointClassName="text-popover" />
					<div className="flex min-w-0 flex-col">
						<span className="font-display text-sm font-semibold tracking-[-0.03em]">
							Gaziyav <AppVersion />
						</span>
					</div>
				</div>
				<Credits />
			</section>
		</div>
	);
}

/** The installed version next to the name (product review 04.11 №19: About showed none). */
function AppVersion() {
	const [version, setVersion] = useState("");
	useEffect(() => {
		let alive = true;
		fetch("/api/version")
			.then((r) => (r.ok ? r.json() : null))
			.then((j) => {
				if (alive && j?.version) setVersion(String(j.version));
			})
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, []);
	return version ? <span className="text-muted-foreground font-normal" data-app-version>{version}</span> : null;
}

/** Open-source licenses and the services Gaziyav can connect to (the only other place providers are named). */
function Credits() {
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	return (
		<div ref={ref} className="flex flex-col gap-2">
			<button type="button" onClick={() => setOpen(!open)} className="text-muted-foreground hover:text-foreground w-fit text-sm underline-offset-4 hover:underline">
				{open ? "Hide credits and licenses" : "Credits and licenses"}
			</button>
			{open && (
				<div className="text-muted-foreground flex flex-col gap-3 text-xs leading-relaxed">
					<p>
						Built on OpenCut (MIT license, © OpenCut contributors). Fonts: Golos Text and Unbounded and the caption fonts (SIL Open Font
						License). Transitions: GL Transitions (MIT). Emoji: Fluent Emoji (MIT, Microsoft). Speech recognition: whisper.cpp (MIT). Media
						tools: FFmpeg (LGPL), yt-dlp (Unlicense). AI layers rendered with Remotion. On-device lipsync: MuseTalk (MIT). On-device voices:
						Qwen3-TTS (Apache 2.0). Retouch: GFPGAN 1.4
						(Apache 2.0) and the BiSeNet face parser (MIT). ML runtimes: MLX (MIT), PyTorch (BSD), ONNX Runtime (MIT).
						Settings → Services, its voices and the extra music and sounds: from OpenFilm (MIT license, © OpenFilm contributors; its
						sounds and music CC0 1.0).
					</p>
					<p>
						Gaziyav AI works in the cloud: what you ask it is sent there to be answered. Web images come from Wikimedia Commons, under its
						terms.
					</p>
				</div>
			)}
		</div>
	);
}

type StorageReport = { support: string; data: string; total: number };

/** CapCut's sizes: «630.67MB», «0B» — the unit in the window's language («630.67 МБ», the glossary's units). */
const SIZE_UNITS = { B: "{n}B", KB: "{n}KB", MB: "{n}MB", GB: "{n}GB" } as const;
const formatSize = (bytes: number, t: (text: string, values?: Record<string, string | number>) => string) => {
	const [n, unit] =
		bytes === 0
			? (["0", "B"] as const)
			: bytes < 1_000_000
				? ([(bytes / 1000).toFixed(2), "KB"] as const)
				: bytes < 1_000_000_000
					? ([(bytes / 1_000_000).toFixed(2), "MB"] as const)
					: ([(bytes / 1_000_000_000).toFixed(2), "GB"] as const);
	return t(SIZE_UNITS[unit], { n });
};

/** The cache sizes from the app (and clearing them). */
function useStorage() {
	const [report, setReport] = useState<StorageReport | null>(null);
	const [error, setError] = useState(false);
	// false when the app folder could not be read (a full or unavailable disk): the caller says so instead of «Cache cleared»
	const refresh = useCallback(async (body?: { olderThanDays?: number; limitBytes?: number }) => {
		try {
			const response = await fetch("/api/settings/storage", {
				method: body ? "POST" : "GET",
				headers: { "x-studio": "1", ...(body ? { "content-type": "application/json" } : {}) },
				body: body ? JSON.stringify(body) : undefined,
			});
			if (!response.ok) throw new Error(String(response.status));
			const next = (await response.json()) as StorageReport;
			if (!next || typeof next.support !== "string") throw new Error("bad report");
			setReport(next);
			setError(false);
			return true;
		} catch {
			setError(true);
			return false;
		}
	}, []);
	useEffect(() => {
		void refresh();
	}, [refresh]);
	return { report, error, refresh };
}

/** The content cloud's cache: music, sounds, stickers and graphics downloaded on use (and clearing it). */
function useCloudCache() {
	const [info, setInfo] = useState<ContentCacheInfo | null>(null);
	const [stale, setStale] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const refresh = useCallback(async () => {
		setBusy(true);
		try {
			const res = await readContentCacheInfo();
			if (res.ok && res.info) {
				setInfo(res.info);
				setStale(false);
				setError(undefined);
				return res;
			}
			setStale(true);
			setError(res.error ?? "Couldn't read downloaded media size.");
			return res;
		} finally {
			setBusy(false);
		}
	}, []);
	const clear = useCallback(async () => {
		setBusy(true);
		setError(undefined);
		try {
			const res = await clearContentCache();
			if (res.info) setInfo(res.info);
			if (!res.ok) {
				setStale(true);
				setError(res.error ?? "Couldn't clear downloaded media.");
			} else if (res.refreshFailed) {
				setStale(true);
				setError(res.error ?? "Cleared, but couldn't read the updated size.");
			} else {
				setStale(false);
				setError(undefined);
			}
			return res;
		} finally {
			setBusy(false);
		}
	}, []);
	useEffect(() => {
		void refresh();
	}, [refresh]);
	return { info, stale, busy, error, refresh, clear };
}

/** The stretches of exported films kept for the next export (export/build): their size, and clearing them. */
function useExportCache() {
	const [info, setInfo] = useState<BuildCacheInfo | null>(null);
	const [stale, setStale] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const infoRef = useRef<BuildCacheInfo | null>(null);
	infoRef.current = info;
	const refresh = useCallback(async () => {
		setBusy(true);
		try {
			const res = await readExportCacheInfo();
			if (res.ok && res.info) {
				setInfo(res.info);
				setStale(false);
				setError(undefined);
				return res;
			}
			setStale(true);
			setError(res.error ?? "Couldn't read export cache size.");
			return res;
		} finally {
			setBusy(false);
		}
	}, []);
	const clear = useCallback(async () => {
		setBusy(true);
		setError(undefined);
		try {
			const res = await clearExportCache({ previous: infoRef.current });
			if (res.info) setInfo(res.info);
			if (!res.ok) {
				setStale(true);
				setError(res.error ?? "Couldn't clear export cache.");
			} else if (res.refreshFailed) {
				setStale(true);
				setError(res.error ?? "Cleared, but couldn't read the updated size.");
			} else {
				setStale(false);
				setError(undefined);
			}
			return res;
		} finally {
			setBusy(false);
		}
	}, []);
	useEffect(() => {
		void refresh();
	}, [refresh]);
	return { info, stale, busy, error, refresh, clear };
}

/** CapCut's Draft tab: where projects are kept, the cache and how long it stays, the user's own library folder. */
function DraftSection() {
	const t = useSettingsT();
	const prefs = usePrefs();
	const { report, error: storageError, refresh } = useStorage();
	const cloud = useCloudCache();
	const exported = useExportCache();
	const [clearStatus, setClearStatus] = useState<Partial<Record<"cache" | "media" | "export", string>>>({});
	const reveal = studio()?.reveal;
	return (
		<div data-settings-projects className="flex flex-col gap-6">
			<Group title="Folders" id="folders">
				<SettingRow label="Save to" help="Projects, their media and versions are kept in the app's folder on this Mac.">
					{/* the folder shown is the one the button shows: it used to display `support` but open `data` (…/Studio) */}
					<PathBox path={report?.support} onReveal={reveal && report ? () => reveal(report.support) : undefined} />
				</SettingRow>
				{/* The user's own folder of music, sounds, graphics and fonts: where the app's media lives, not under AI. */}
				<LibraryRow />
			</Group>
			{/* The app folder could not be read (moved, unavailable, the disk full): said, with the way to try again — the
			    «…» sizes alone were a dead end. */}
			{storageError && (
				<div className="text-destructive bg-destructive/10 flex items-center gap-3 rounded-md px-3 py-2 text-xs" role="alert" data-settings-storage-error>
					<p className="min-w-0 flex-1">{t("Couldn't read the app folder and the cache sizes. The disk may be full or the folder unavailable.")}</p>
					<Button variant="outline" size="sm" className="h-7 shrink-0 text-xs" onClick={() => void refresh()} data-settings-storage-retry>
						{t("Try again")}
					</Button>
				</div>
			)}
			<Group title="Disk space" id="disk">
				<SettingRow label="Cache">
					<RadioGroup
						value={prefs.cacheDays == null ? "keep" : "auto"}
						onValueChange={(value) => prefs.setPrefs({ cacheDays: value === "keep" ? null : (prefs.cacheDays ?? 30) })}
						className="gap-2"
						aria-label={t("Cache")}
					>
						<div className="flex items-center gap-2">
							<RadioGroupItem value="keep" id="cache-keep" data-setting="cache-keep" />
							<Label htmlFor="cache-keep" className="text-sm font-normal">
								{t("Don't delete")}
							</Label>
						</div>
						<div className="flex items-center gap-2">
							<RadioGroupItem value="auto" id="cache-auto" data-setting="cache-auto" />
							<Label htmlFor="cache-auto" className="text-sm font-normal">
								{t("Auto delete cache older than")}
							</Label>
							<Select value={String(prefs.cacheDays ?? 30)} onValueChange={(value) => prefs.setPrefs({ cacheDays: Number(value) })}>
								<SelectTrigger size="sm" className="w-20" aria-label={t("Days")} data-setting="cache-days">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{[7, 15, 30, 60, 90].map((days) => (
										<SelectItem key={days} value={String(days)}>
											{days}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<span className="text-sm">{t("days")}</span>
						</div>
					</RadioGroup>
				</SettingRow>
				<SettingRow label="Keep the cache under" help="When the cache passes this size, what was used longest ago is deleted to make room for the new.">
					<Select
						value={prefs.cacheLimitGb == null ? "none" : String(prefs.cacheLimitGb)}
						onValueChange={(value) => {
							const gb = value === "none" ? null : Number(value);
							prefs.setPrefs({ cacheLimitGb: gb });
						}}
					>
						<SettingSelectTrigger size="sm" className="w-28" aria-label={t("Keep the cache under")} data-setting="cache-limit">
							<SelectValue />
						</SettingSelectTrigger>
						<SelectContent>
							{CACHE_LIMITS_GB.map((gb) => (
								<SelectItem key={gb} value={String(gb)}>
									{t("{n} GB", { n: gb })}
								</SelectItem>
							))}
							<SelectItem value="none">{t("No limit")}</SelectItem>
						</SelectContent>
					</Select>
				</SettingRow>
				<SettingRow label="Cache size" help="AI layer and AI effect renders, speech transcripts, unsaved exports. They are made again when needed.">
					<SizeWithBin
						size={report ? formatSize(report.total, t) : "…"}
						kind="cache"
						status={clearStatus.cache}
						onClear={async () => {
							// a failed clear must not say «Cache cleared» (the error line above says what happened)
							setClearStatus((prev) => ({ ...prev, cache: undefined }));
							if (await refresh({})) {
								const done = t("Cache cleared");
								setClearStatus((prev) => ({ ...prev, cache: done }));
								toast.success(done);
							}
						}}
					/>
				</SettingRow>
				<SettingRow label="Downloaded media" help="Music, sounds and graphics from the library, kept after their first use. When it is full, the oldest make room; they download again when needed.">
					<SizeWithBin
						size={cloud.info ? `${formatSize(cloud.info.bytes, t)} / ${formatSize(cloud.info.limit, t)}` : "…"}
						kind="media"
						status={clearStatus.media}
						error={cloud.error}
						stale={cloud.stale}
						busy={cloud.busy}
						onRetry={() => void cloud.refresh()}
						onClear={async () => {
							setClearStatus((prev) => ({ ...prev, media: undefined }));
							const res = await cloud.clear();
							if (!res.ok) return;
							if (res.partial) {
								const freed = formatSize(res.freedBytes ?? 0, t);
								const retained = formatSize(res.remainingBytes ?? res.protectedBytes ?? 0, t);
								const msg = t("Freed {freed}, retained {retained}", { freed, retained });
								setClearStatus((prev) => ({ ...prev, media: msg }));
								toast.success(msg);
								return;
							}
							const done = res.refreshFailed
								? t("Downloaded media cleared (size unavailable)")
								: t("Downloaded media cleared");
							setClearStatus((prev) => ({ ...prev, media: done }));
							toast.success(done);
						}}
					/>
				</SettingRow>
				{/* (only while exports are made as a build — export/build/switch.ts — or something of it is still kept) */}
				{(buildExportOn() || (exported.info?.bytes ?? 0) > 0) && (
					<SettingRow label="Export cache" help="Parts of films you exported, kept on this Mac: an interrupted export goes on from where it stopped, and after a small change only what changed is rendered again. When it is full, the parts used longest ago make room. Clearing it loses nothing: the next export renders everything once.">
						<SizeWithBin
							size={exported.info ? `${formatSize(exported.info.bytes, t)} / ${formatSize(exported.info.limit, t)}` : "…"}
							kind="export"
							status={clearStatus.export}
							error={exported.error}
							stale={exported.stale}
							busy={exported.busy}
							onRetry={() => void exported.refresh()}
							onClear={async () => {
								setClearStatus((prev) => ({ ...prev, export: undefined }));
								const res = await exported.clear();
								if (!res.ok) return;
								if (res.partial) {
									const freed = formatSize(res.freedBytes ?? 0, t);
									const retained = formatSize(res.remainingBytes ?? res.protectedBytes ?? 0, t);
									const msg = t("Freed {freed}, retained {retained}", { freed, retained });
									setClearStatus((prev) => ({ ...prev, export: msg }));
									toast.success(msg);
									return;
								}
								const done = res.refreshFailed
									? t("Export cache cleared (size unavailable)")
									: t("Export cache cleared");
								setClearStatus((prev) => ({ ...prev, export: done }));
								toast.success(done);
							}}
						/>
					</SettingRow>
				)}
			</Group>
		</div>
	);
}

/** CapCut's Edit tab, its rows in its order: the many-frames step, picture length, loudness, new projects' rate, the chime. */
function EditSection() {
	const t = useT();
	const prefs = usePrefs();
	return (
		<div data-settings-edit className="flex flex-col gap-6">
			<Group title="Timeline" id="timeline">
				<SettingRow label="Step forward or back many" help="The big step of the playhead (⇧← / ⇧→) and the big nudge of the selected clips.">
					<NumberField id="step-frames" value={prefs.stepFrames} onChange={(value) => prefs.setPrefs({ stepFrames: value })} />
				</SettingRow>
				<SettingRow label="Image duration" help="How long a picture lasts on the timeline when it is added.">
					<NumberField id="image-duration" value={prefs.imageSeconds} onChange={(value) => prefs.setPrefs({ imageSeconds: value })} />
				</SettingRow>
			</Group>
			<Group title="New projects" id="new-projects">
				<SettingRow label="Frame rate" help="New projects start with it (Project settings change it for one project).">
					<Select value={String(prefs.projectFps)} onValueChange={(value) => prefs.setPrefs({ projectFps: Number(value) })}>
						<SettingSelectTrigger size="sm" className="w-40" data-setting="project-fps">
							<SelectValue />
						</SettingSelectTrigger>
						<SelectContent>
							{PROJECT_FRAME_RATES.map((fps) => (
								<SelectItem key={fps} value={String(fps)} data-setting-option={fps}>
									{fps}.00 fps
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</SettingRow>
			</Group>
			<Group title="Sound" id="sound">
				<SettingRow label="Target loudness" help="Export → More options → Even loudness brings the sound to this level.">
					<Select value={String(prefs.targetLufs)} onValueChange={(value) => prefs.setPrefs({ targetLufs: Number(value) })}>
						<SettingSelectTrigger size="sm" className="w-60" data-setting="target-loudness">
							<SelectValue />
						</SettingSelectTrigger>
						<SelectContent>
							{LOUDNESS_TARGETS.map((target) => (
								<SelectItem key={target.value} value={String(target.value)} data-setting-option={target.value}>
									{t(target.label)}
								</SelectItem>
							))}
							{/* a target of one's own, set where the loudness meter is (sound/targets.ts) */}
							{!LOUDNESS_TARGETS.some((target) => target.value === prefs.targetLufs) && (
								<SelectItem value={String(prefs.targetLufs)} data-setting-option={prefs.targetLufs}>
									{t("Custom ({n} LUFS)", { n: String(prefs.targetLufs).replace("-", "−") })}
								</SelectItem>
							)}
						</SelectContent>
					</Select>
				</SettingRow>
				<SettingRow label="Sound for export">
					<CheckRow id="export-sound" checked={prefs.exportSound} onChange={(on) => prefs.setPrefs({ exportSound: on })}>
						{t("Send a notification sound when export is complete")}
					</CheckRow>
				</SettingRow>
			</Group>
		</div>
	);
}

/** CapCut's Performance tab: hardware encoding. (No proxy row: what a heavy or foreign format needs to play is made
 * on import by itself, media/processing.ts — perf round B, the owner: no «proxy / not proxy» to think about.) */
function PerformanceSection() {
	const t = useSettingsT();
	const prefs = usePrefs();
	return (
		<div data-settings-performance className="flex flex-col gap-6">
			<Group title="Export" id="export">
				<SettingRow label="Encode and decode">
					<CheckRow
						id="hardware-encoding"
						checked={prefs.hardwareEncoding}
						onChange={(on) => prefs.setPrefs({ hardwareEncoding: on })}
						help={t("Exports are encoded by the Mac's media engine (H.264, HEVC, ProRes). Off: by the processor — slower, for checking a problem file.")}
					>
						{t("Speed up hardware encoding")}
					</CheckRow>
				</SettingRow>
			</Group>
			{/* the models that run on this Mac (captions, pauses, cleanup, voice fixes): their list, sizes and downloads */}
			<section className="flex flex-col gap-2.5" data-settings-group="ondevice">
				<div className="flex flex-wrap items-center justify-between gap-2" data-settings-commit-scope="immediate">
					<p className="text-muted-foreground text-xs">
						{t("Model downloads and removals apply immediately.")}
					</p>
					<ImmediateBadge id="ondevice" />
				</div>
				<OndeviceSlot />
			</section>
		</div>
	);
}
