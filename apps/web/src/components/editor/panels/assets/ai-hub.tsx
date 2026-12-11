"use client";

// The AI tab and the Audio tab as places, not as a tree (the owner, 17.11: «чтоб удобно, понятно и дружелюбно, а не как
// древо»). AI is one shelf of big cards — each says what it makes in one line and opens full width, with a way back;
// nothing hides behind a second column. Audio is one row of names at the top and one tool under it, so the voice grid has
// the whole panel's width. Both keep the store's section (`sections[tab]`), so a place is remembered like before.
import { ArrowLeft01Icon, ArrowRight01Icon, ArrowShrink02Icon, Search01Icon, Settings01Icon, SparklesIcon, SquareArrowUpRight02Icon, WorkflowSquare03Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hint } from "@/components/ui/tooltip";
import { openAiWindow, useAiWindows } from "./ai-windows-store";
import { DEMO } from "@/demo/flag";
import { openCanvas } from "@/nodes/components/open-canvas";
import { openFalSettings, useFal, useKeys } from "@/fal/client";
import { usePoint } from "@/cloud/client";
import { useEffect, useState, type ReactNode } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@/components/ui/icon";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { smartFilter } from "@/search/smart";
import { useAssetsPanelStore, type Tab } from "./assets-panel-store";

export type ToolAccent = "amber" | "violet" | "emerald" | "rose" | "sky";

/** Restrained D1 Studio AI accent palette (calm --gz-ai tokens, zero error-like rose or neon rainbow clutter). */
const CALM_AI_STYLE = {
	icon: "bg-[var(--gz-ai-soft)] text-[var(--gz-ai)] border-[var(--gz-ai-border)]",
	chip: "bg-[var(--gz-ai-soft)] text-[var(--gz-ai)] border-[var(--gz-ai-border)]",
	hover: "hover:border-[var(--gz-ai-border)]",
	dot: "bg-[var(--gz-ai)]",
} as const;

export const TOOL_ACCENT_STYLES: Record<
	ToolAccent,
	{ icon: string; chip: string; hover: string; dot: string }
> = {
	amber: {
		icon: "bg-[var(--gz-accent-soft)] text-primary border-[var(--gz-accent-border)]",
		chip: "bg-[var(--gz-accent-soft)] text-foreground border-[var(--gz-accent-border)]",
		hover: "hover:border-[var(--gz-accent-border)]",
		dot: "bg-primary",
	},
	violet: { ...CALM_AI_STYLE },
	emerald: {
		icon: "bg-[var(--gz-ai-soft)] text-[var(--gz-ai)] border-[var(--gz-ai-border)]",
		chip: "bg-[var(--gz-s1)] text-muted-foreground border-[var(--gz-line)]",
		hover: "hover:border-[var(--gz-ai-border)]",
		dot: "bg-[var(--gz-ai)]",
	},
	rose: { ...CALM_AI_STYLE },
	sky: {
		icon: "bg-[var(--gz-ai-soft)] text-[var(--gz-ai)] border-[var(--gz-ai-border)]",
		chip: "bg-[var(--gz-s1)] text-muted-foreground border-[var(--gz-line)]",
		hover: "hover:border-[var(--gz-ai-border)]",
		dot: "bg-[var(--gz-ai)]",
	},
};

export function toolAccentStyle(accent?: ToolAccent) {
	return TOOL_ACCENT_STYLES[accent ?? "amber"];
}

export function resolveAiEngineStatus(
	keys: ReturnType<typeof useKeys>,
	point: ReturnType<typeof usePoint.getState>["status"],
): { service: "WaveSpeed" | "Modal" | null; connected: boolean } {
	if (keys?.backend === "wavespeed") {
		const connected = Boolean(keys.wavespeed || (point?.connected && point.backend === "wavespeed"));
		return connected ? { service: "WaveSpeed", connected: true } : { service: null, connected: false };
	}
	if (keys?.backend === "modal") {
		const connected = Boolean(keys.modal || (point?.connected && point.backend === "modal"));
		return connected ? { service: "Modal", connected: true } : { service: null, connected: false };
	}
	// Fallback only when no active backend is explicitly selected yet.
	if (point?.connected && point.backend === "wavespeed") return { service: "WaveSpeed", connected: true };
	if (point?.connected && point.backend === "modal") return { service: "Modal", connected: true };
	if (keys?.wavespeed) return { service: "WaveSpeed", connected: true };
	if (keys?.modal) return { service: "Modal", connected: true };
	return { service: null, connected: false };
}

function useAiEngineStatus(): { service: "WaveSpeed" | "Modal" | null; connected: boolean } {
	const keys = useKeys();
	const point = usePoint((s) => s.status);
	useEffect(() => {
		if (!DEMO && typeof window !== "undefined" && !useFal.getState().status) {
			void useFal.getState().refresh();
		}
	}, []);
	return resolveAiEngineStatus(keys, point);
}

/** «Canvas» (wish 108): the node canvas over the editor, its empty board starting with the tool open here. Not in the browser edition (no app server to run nodes). */
function CanvasButton({ where }: { where: "shelf" | "tool" }) {
	const t = useT();
	if (DEMO) return null;
	if (where === "shelf") {
		return (
			<button
				type="button"
				onClick={() => openCanvas()}
				data-hub-canvas="shelf"
				aria-label={t("Node canvas")}
				className="group focus-visible:ring-ring mb-2.5 flex w-full min-w-0 items-center gap-3 rounded-xl border border-[var(--gz-ai-border)] bg-[var(--gz-s2)] p-3 text-left outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] hover:bg-[var(--gz-ai-soft)] focus-visible:ring-2 motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none"
			>
				<span className="grid size-9 shrink-0 place-items-center rounded-lg border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
					<HugeiconsIcon icon={WorkflowSquare03Icon} className="size-4" />
				</span>
				<span className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
						<span className="text-foreground min-w-0 break-words hyphens-auto text-[13px] leading-4 font-semibold">{t("Node canvas")}</span>
						<span className="shrink-0 rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-0.5 text-[10px] leading-3 font-medium text-[var(--gz-ai)]">
							{t("Workflow")}
						</span>
					</span>
					<span className="text-muted-foreground line-clamp-2 text-[11px] leading-4">
						{t("Build visual AI pipelines (Image → Video → Lipsync)")}
					</span>
				</span>
				<HugeiconsIcon
					icon={ArrowRight01Icon}
					className="text-muted-foreground group-hover:text-foreground size-4 shrink-0 transition-transform duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] motion-safe:group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:translate-x-0 [[data-gz-motion=reduced]_&]:transition-none [[data-gz-motion=reduced]_&]:translate-x-0 [[data-gz-motion=reduced]_&]:group-hover:translate-x-0"
				/>
			</button>
		);
	}
	return (
		<button
			type="button"
			onClick={() => openCanvas()}
			data-hub-canvas={where}
			aria-label={t("Node canvas")}
			title={t("Node canvas")}
			className="text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground focus-visible:ring-ring flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] focus-visible:ring-2 motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none"
		>
			<HugeiconsIcon icon={WorkflowSquare03Icon} className="size-4" />
			{/* in a tool's header the name folds away first when the row is short (the icon and its tooltip stay) */}
			<span className="hidden @[26rem]/hub:inline">{t("Node canvas")}</span>
		</button>
	);
}

export interface Tool {
	key: string;
	label: string;
	/** One line: what it makes. */
	line?: string;
	/** Concise capability chip on the studio card. */
	chip?: string;
	/** Subtle semantic studio accent palette. */
	accent?: ToolAccent;
	keywords?: string;
	icon: IconSvgElement;
	badge?: "AI" | "New";
}

/** AI: a shelf of tools. A tool takes the whole panel; «All AI tools» brings the shelf back. */
export function ToolHub({ tab, tools, render }: { tab: Tab; tools: Tool[]; render: (section: string) => ReactNode }) {
	const t = useT();
	const stored = useAssetsPanelStore((s) => s.sections[tab]);
	const setSection = useAssetsPanelStore((s) => s.setSection);
	const open = tools.find((tool) => tool.key === stored);
	const [query, setQuery] = useState("");
	const engine = useAiEngineStatus();
	const shown = smartFilter({
		items: tools,
		query,
		fields: (tool) => [t(tool.label), tool.label, tool.line ?? "", t(tool.line ?? ""), tool.chip ?? "", t(tool.chip ?? ""), tool.keywords ?? "", tool.key],
	});
	if (!open) {
		return (
			<div className="flex h-full min-h-0 flex-1 flex-col" data-materials={tab}>
				<div className="scrollbar-hidden min-h-0 flex-1 overflow-y-auto px-2.5 pt-2.5 pb-4">
					<div className="mb-2 flex min-w-0 flex-wrap items-center justify-between gap-2">
						<div className="flex min-w-0 items-center gap-1.5">
							<span className="grid size-6 shrink-0 place-items-center rounded-md border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
								<HugeiconsIcon icon={SparklesIcon} className="size-3.5" />
							</span>
							<div className="flex min-w-0 flex-col">
								<span className="text-foreground truncate text-[13px] leading-4 font-semibold tracking-tight">{t("AI Studio")}</span>
								<span className="text-muted-foreground truncate text-[11px] leading-3.5">{t("What would you like to make?")}</span>
							</div>
						</div>
						<button
							type="button"
							onClick={openFalSettings}
							data-hub-key
							title={t("AI service settings")}
							className={cn(
								"focus-visible:ring-ring inline-flex h-7 max-w-full shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium text-foreground outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] focus-visible:ring-2 motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none",
								engine.connected
									? engine.service === "WaveSpeed"
										? "border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] hover:brightness-105"
										: "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] hover:brightness-105"
									: "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] hover:brightness-105",
							)}
						>
							<span
								className={cn(
									"size-1.5 shrink-0 rounded-full",
									engine.connected
										? engine.service === "WaveSpeed"
											? "bg-constructive"
											: "bg-[var(--gz-ai)]"
										: "bg-caution",
								)}
							/>
							<span className="truncate">{engine.service ?? t("Connect AI")}</span>
							<HugeiconsIcon icon={Settings01Icon} className="size-3 shrink-0 opacity-75" />
						</button>
					</div>
					{tab === "avatar" && (
						<div className="relative mb-2.5">
							<HugeiconsIcon
								icon={Search01Icon}
								className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
							/>
							<Input
								type="search"
								value={query}
								onChange={(event) => setQuery(event.target.value)}
								placeholder={t("Find an AI tool")}
								aria-label={t("Find an AI tool")}
								className="h-8 rounded-lg border-[var(--gz-input-border)] bg-[var(--gz-well)] pl-8 text-xs focus-visible:border-[var(--gz-ai)]"
							/>
						</div>
					)}
					{tab === "avatar" && <CanvasButton where="shelf" />}
					<div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13.5rem),1fr))] gap-2" data-hub-grid>
						{shown.map((tool) => {
							const style = toolAccentStyle(tool.accent);
							return (
								<button
									key={tool.key}
									type="button"
									data-nav-item={tool.key}
									data-hub-card={tool.key}
									onClick={() => setSection(tab, tool.key)}
									className={cn(
										"group focus-visible:ring-ring flex min-w-0 items-start gap-3 rounded-xl border border-[var(--gz-line)] bg-[var(--gz-s2)] p-3 text-left outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] hover:bg-[var(--gz-hover)] focus-visible:ring-2 motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none",
										style.hover,
									)}
								>
									<span className={cn("grid size-9 shrink-0 place-items-center rounded-lg border transition-transform duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] motion-safe:group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:scale-100 [[data-gz-motion=reduced]_&]:transition-none [[data-gz-motion=reduced]_&]:scale-100 [[data-gz-motion=reduced]_&]:group-hover:scale-100", style.icon)}>
										<HugeiconsIcon icon={tool.icon} className="size-4" />
									</span>
									<span className="flex min-w-0 flex-1 flex-col gap-1">
										<span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
											<span className="text-foreground min-w-0 break-words hyphens-auto text-[13px] leading-4 font-semibold" title={t(tool.label)}>
												{t(tool.label)}
											</span>
											{tool.chip && (
												<span className={cn("shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] leading-3 font-medium", style.chip)}>
													{t(tool.chip)}
												</span>
											)}
											{tool.badge && <span className="text-muted-foreground shrink-0 text-[11px] leading-4">{t(tool.badge)}</span>}
										</span>
										{tool.line && <span className="text-muted-foreground line-clamp-2 text-[11px] leading-4">{t(tool.line)}</span>}
									</span>
									<HugeiconsIcon
										icon={ArrowRight01Icon}
										className="text-muted-foreground size-3.5 shrink-0 self-center opacity-0 transition-[opacity,transform] duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] motion-safe:group-hover:translate-x-0.5 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none motion-reduce:translate-x-0 [[data-gz-motion=reduced]_&]:transition-none [[data-gz-motion=reduced]_&]:translate-x-0 [[data-gz-motion=reduced]_&]:group-hover:translate-x-0"
									/>
								</button>
							);
						})}
					</div>
					{!shown.length && (
						<p data-gz-empty="" className="text-muted-foreground rounded-xl border border-[var(--gz-line)] bg-[var(--gz-s2)] p-3 text-xs">
							{t("No matching AI tools")}
						</p>
					)}
				</div>
			</div>
		);
	}
	return <OpenTool tab={tab} tool={open} render={render} onBack={() => setSection(tab, "")} />;
}

/**
 * An open tool: its header row (back to the shelf · the tool's name · the node canvas · «Open in a window»), then the
 * tool. The header follows the one rule of header rows: the way back, the title, the tools; what does not fit folds
 * (the title truncates first), the tools stay whole. In its own window the panel keeps one quiet row with «Bring back».
 */
function OpenTool({ tab, tool, render, onBack }: { tab: Tab; tool: Tool; render: (section: string) => ReactNode; onBack: () => void }) {
	const t = useT();
	const windowed = useAiWindows((s) => s.open.includes(tool.key));
	const canWindow = tab === "avatar" && !DEMO;
	const style = toolAccentStyle(tool.accent);
	const engine = useAiEngineStatus();
	return (
		<div className="flex h-full min-h-0 flex-1 flex-col" data-materials={tab} data-materials-section={tool.key}>
			<div className="@container/hub flex h-10 shrink-0 items-center gap-1.5 border-b border-[var(--gz-divider)] bg-[var(--gz-s1)] px-1.5" data-hub-header>
				<Hint label={t("All AI tools")} side="bottom">
					<button
						type="button"
						data-hub-back
						aria-label={t("All AI tools")}
						onClick={onBack}
						className="text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground focus-visible:ring-ring flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] font-medium outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] focus-visible:ring-2 motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none"
					>
						<HugeiconsIcon icon={ArrowLeft01Icon} className="size-4" />
						<span className="hidden @[18rem]/hub:inline">{t("All AI tools")}</span>
					</button>
				</Hint>
				<span className="flex min-w-0 flex-1 items-center gap-1.5 px-1 text-xs font-semibold" data-hub-title>
					<span className={cn("grid size-6 shrink-0 place-items-center rounded-md border", style.icon)}>
						<HugeiconsIcon icon={tool.icon} className="size-3.5" />
					</span>
					<span className="truncate" title={t(tool.label)}>{t(tool.label)}</span>
				</span>
				{tab === "avatar" && (
					<Hint label={engine.service ? `${engine.service} · ${t("AI service settings")}` : t("Connect AI")} side="bottom">
						<button
							type="button"
							onClick={openFalSettings}
							data-hub-tool-engine={engine.service ? engine.service.toLowerCase() : "none"}
							aria-label={engine.service ? `${engine.service} — ${t("AI service settings")}` : t("Connect AI")}
							className={cn(
								"focus-visible:ring-ring hidden h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 text-[10px] font-medium text-foreground outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] focus-visible:ring-2 @[22rem]/hub:inline-flex motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none",
								engine.connected
									? engine.service === "WaveSpeed"
										? "border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] hover:brightness-105"
										: "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] hover:brightness-105"
									: "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] hover:brightness-105",
							)}
						>
							<span
								className={cn(
									"size-1.5 shrink-0 rounded-full",
									engine.connected
										? engine.service === "WaveSpeed"
											? "bg-constructive"
											: "bg-[var(--gz-ai)]"
										: "bg-caution",
								)}
							/>
							<span className="truncate">{engine.service ?? t("Connect AI")}</span>
						</button>
					</Hint>
				)}
				{tab === "avatar" && <CanvasButton where="tool" />}
				{canWindow && (
					<Hint label={windowed ? t("Bring back") : t("Open in a window")} side="bottom">
						<button
							type="button"
							aria-label={windowed ? t("Bring back") : t("Open in a window")}
							data-hub-window={windowed ? "open" : ""}
							onClick={() => (windowed ? useAiWindows.getState().close(tool.key) : openAiWindow(tool.key))}
							className="text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground focus-visible:ring-ring grid size-7 shrink-0 cursor-pointer place-items-center rounded-md outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] focus-visible:ring-2 motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none"
						>
							<HugeiconsIcon icon={windowed ? ArrowShrink02Icon : SquareArrowUpRight02Icon} className="size-4" />
						</button>
					</Hint>
				)}
			</div>
			<div className="relative min-h-0 min-w-0 flex-1">
				{windowed ? (
					<div className="flex h-full items-center justify-center p-4" data-hub-windowed={tool.key}>
						<div className="border-[var(--gz-panel-edge,var(--border))] bg-[var(--gz-s2)] flex w-full max-w-xs flex-col items-center gap-3 rounded-xl border p-5 text-center shadow-2xs">
							<span className={cn("grid size-10 place-items-center rounded-xl border", style.icon)}>
								<HugeiconsIcon icon={tool.icon} className="size-5" />
							</span>
							<div className="flex flex-col gap-1">
								<span className="text-foreground text-xs font-semibold">{t("Opened in a window")}</span>
								<span className="text-muted-foreground text-[11px] leading-snug">
									{t("Your draft stays synced between panel and window")}
								</span>
							</div>
							<Button
								size="sm"
								variant="outline"
								className="h-8 gap-1.5 rounded-lg px-3 text-xs font-medium"
								onClick={() => useAiWindows.getState().close(tool.key)}
								data-hub-bring-back
							>
								<HugeiconsIcon icon={ArrowShrink02Icon} className="size-3.5 shrink-0" />
								<span>{t("Bring back")}</span>
							</Button>
						</div>
					</div>
				) : (
					<div className="absolute inset-0 flex flex-col">{render(tool.key)}</div>
				)}
			</div>
		</div>
	);
}

/** Audio: one row of names (Music · Sound effects · Voice · Yours) and the tool under it, full width. */
export function ToolRow({ tab, tools, render }: { tab: Tab; tools: Tool[]; render: (section: string) => ReactNode }) {
	const t = useT();
	const stored = useAssetsPanelStore((s) => s.sections[tab]);
	const setSection = useAssetsPanelStore((s) => s.setSection);
	const current = tools.some((tool) => tool.key === stored) ? (stored as string) : tools[0].key;
	return (
		<div className="flex h-full min-h-0 flex-1 flex-col" data-materials={tab} data-materials-section={current}>
			<div className="scrollbar-hidden flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--gz-divider)] py-1.5 pr-2 pl-1.5">
				{tools.map((tool) => (
					<button
						key={tool.key}
						type="button"
						data-nav-item={tool.key}
						aria-current={tool.key === current ? "true" : undefined}
						onClick={() => setSection(tab, tool.key)}
						className={cn(
							"focus-visible:ring-ring relative flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] focus-visible:ring-2 motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none",
							tool.key === current
								? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground"
								: "border-transparent text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground",
						)}
					>
						{t(tool.label)}
						{tool.badge && (
							<span
								className={cn(
									"rounded-[3px] px-1 text-[8px] leading-[12px] font-semibold",
									tool.badge === "AI"
										? "border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]"
										: "bg-primary text-primary-foreground",
								)}
							>
								{tool.badge}
							</span>
						)}
					</button>
				))}
			</div>
			<div className="relative min-h-0 min-w-0 flex-1">
				<div className="absolute inset-0 flex flex-col">{render(current)}</div>
			</div>
		</div>
	);
}
