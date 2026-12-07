"use client";

// The AI tab and the Audio tab as places, not as a tree (the owner, 17.11: «чтоб удобно, понятно и дружелюбно, а не как
// древо»). AI is one shelf of big cards — each says what it makes in one line and opens full width, with a way back;
// nothing hides behind a second column. Audio is one row of names at the top and one tool under it, so the voice grid has
// the whole panel's width. Both keep the store's section (`sections[tab]`), so a place is remembered like before.
import { ArrowLeft01Icon, ArrowShrink02Icon, Settings01Icon, SquareArrowUpRight02Icon, WorkflowSquare03Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hint } from "@/components/ui/tooltip";
import { openAiWindow, useAiWindows } from "./ai-windows-store";
import { DEMO } from "@/demo/flag";
import { openCanvas } from "@/nodes/components/open-canvas";
import { openFalSettings } from "@/fal/client";
import { useState, type ReactNode } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@/components/ui/icon";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { smartFilter } from "@/search/smart";
import { useAssetsPanelStore, type Tab } from "./assets-panel-store";

/** «Canvas» (wish 108): the node canvas over the editor, its empty board starting with the tool open here. Not in the browser edition (no app server to run nodes). */
function CanvasButton({ where }: { where: "shelf" | "tool" }) {
	const t = useT();
	if (DEMO) return null;
	return (
		<button
			type="button"
			onClick={() => openCanvas()}
			data-hub-canvas={where}
			aria-label={t("Node canvas")}
			title={where === "tool" ? t("Node canvas") : undefined}
			className="text-muted-foreground hover:bg-accent hover:text-foreground flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors"
		>
			<HugeiconsIcon icon={WorkflowSquare03Icon} className="size-4" />
			{/* in a tool's header the name folds away first when the row is short (the icon and its tooltip stay) */}
			<span className={where === "tool" ? "hidden @[26rem]/hub:inline" : undefined}>{t("Node canvas")}</span>
		</button>
	);
}

export interface Tool {
	key: string;
	label: string;
	/** One line: what it makes. */
	line?: string;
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
	const shown = smartFilter({
		items: tools,
		query,
		fields: (tool) => [t(tool.label), tool.label, tool.line ?? "", t(tool.line ?? ""), tool.keywords ?? "", tool.key],
	});
	if (!open) {
		return (
			<div className="flex h-full min-h-0 flex-1 flex-col" data-materials={tab}>
				<div className="scrollbar-hidden min-h-0 flex-1 overflow-y-auto px-2 pt-2 pb-4">
					<div className="flex items-center gap-2 pb-1.5">
						<span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px]">{t("What would you like to make?")}</span>
						{tab === "avatar" && <CanvasButton where="shelf" />}
					</div>
					{tab === "avatar" && <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
						placeholder={t("Find an AI tool")} aria-label={t("Find an AI tool")} className="mb-2 h-8 text-xs" />}
					<div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-2" data-hub-grid>
						{shown.map((tool) => (
							<button
								key={tool.key}
								type="button"
								data-nav-item={tool.key}
								data-hub-card={tool.key}
								onClick={() => setSection(tab, tool.key)}
								className="group bg-card hover:bg-accent focus-visible:ring-ring flex min-w-0 items-start gap-3 rounded-lg border p-3 text-left outline-none transition-colors focus-visible:ring-2"
							>
								<span className="bg-primary/10 text-primary grid size-8 shrink-0 place-items-center rounded-md">
									<HugeiconsIcon icon={tool.icon} className="size-4" />
								</span>
								<span className="flex min-w-0 flex-1 flex-col gap-1">
									<span className="flex min-w-0 items-center gap-2">
										<span className="min-w-0 truncate text-[13px] leading-4 font-semibold" title={t(tool.label)}>{t(tool.label)}</span>
										{tool.badge && <span className="text-muted-foreground shrink-0 text-[11px] leading-4">{t(tool.badge)}</span>}
									</span>
									{tool.line && <span className="text-muted-foreground line-clamp-2 text-[11px] leading-4">{t(tool.line)}</span>}
								</span>
							</button>
						))}
					</div>
					{!shown.length && <p className="text-muted-foreground p-3 text-xs">{t("No matching AI tools")}</p>}
					<button
						type="button"
						onClick={openFalSettings}
						data-hub-key
						className="text-muted-foreground hover:text-foreground mt-3 flex min-h-6 w-full items-center gap-1.5 rounded-lg px-1 py-1 text-left text-[11px] leading-snug transition-colors"
					>
						<HugeiconsIcon icon={Settings01Icon} className="size-3.5 shrink-0" />
						{t("Connect an AI service")}
					</button>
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
	return (
		<div className="flex h-full min-h-0 flex-1 flex-col" data-materials={tab} data-materials-section={tool.key}>
			<div className="@container/hub flex h-10 shrink-0 items-center gap-1 border-b px-1" data-hub-header>
				<Hint label={t("All AI tools")} side="bottom">
					<button
						type="button"
						data-hub-back
						aria-label={t("All AI tools")}
						onClick={onBack}
						className="text-muted-foreground hover:bg-accent hover:text-foreground flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors"
					>
						<HugeiconsIcon icon={ArrowLeft01Icon} className="size-4" />
						<span className="hidden @[18rem]/hub:inline">{t("All AI tools")}</span>
					</button>
				</Hint>
				<span className="flex min-w-0 flex-1 items-center gap-1.5 px-1 text-xs font-medium" data-hub-title>
					<HugeiconsIcon icon={tool.icon} className="text-muted-foreground size-4 shrink-0" />
					<span className="truncate" title={t(tool.label)}>{t(tool.label)}</span>
				</span>
				{tab === "avatar" && <CanvasButton where="tool" />}
				{canWindow && (
					<Hint label={windowed ? t("Bring back") : t("Open in a window")} side="bottom">
						<button
							type="button"
							aria-label={windowed ? t("Bring back") : t("Open in a window")}
							data-hub-window={windowed ? "open" : ""}
							onClick={() => (windowed ? useAiWindows.getState().close(tool.key) : openAiWindow(tool.key))}
							className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-7 shrink-0 place-items-center rounded-md transition-colors"
						>
							<HugeiconsIcon icon={windowed ? ArrowShrink02Icon : SquareArrowUpRight02Icon} className="size-4" />
						</button>
					</Hint>
				)}
			</div>
			<div className="relative min-h-0 min-w-0 flex-1">
				{windowed ? (
					<div className="flex flex-col items-center gap-2 px-3 pt-6 text-center" data-hub-windowed={tool.key}>
						<span className="text-muted-foreground text-xs">{t("Opened in a window")}</span>
						<Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => useAiWindows.getState().close(tool.key)} data-hub-bring-back>
							{t("Bring back")}
						</Button>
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
			<div className="scrollbar-hidden flex shrink-0 items-center gap-1 overflow-x-auto border-b pr-2 pl-0.5 py-1.5">
				{tools.map((tool) => (
					<button
						key={tool.key}
						type="button"
						data-nav-item={tool.key}
						aria-current={tool.key === current ? "true" : undefined}
						onClick={() => setSection(tab, tool.key)}
						className={cn(
							"relative flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
							tool.key === current ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
						)}
					>
						{t(tool.label)}
						{tool.badge && <span className="bg-primary text-primary-foreground rounded-[3px] px-[3px] text-[8px] leading-[11px] font-bold">{tool.badge}</span>}
					</button>
				))}
			</div>
			<div className="relative min-h-0 min-w-0 flex-1">
				<div className="absolute inset-0 flex flex-col">{render(current)}</div>
			</div>
		</div>
	);
}
