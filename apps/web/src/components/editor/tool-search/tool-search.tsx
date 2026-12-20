"use client";

// ⌘K «Find a tool» (docs/EDITOR-MAP.md): type a name in Russian or English — blur, размытие, маска, трекинг, хромакей,
// удалить фон, мерцание… — and Enter opens it where it lives: the section of the selected clip's inspector (the clip
// under the playhead when nothing is selected), the Media tab and section, or applies the effect.
import {
	ClosedCaptionIcon,
	Folder01Icon,
	KeyboardIcon,
	MagicWand01Icon,
	MusicNote01Icon,
	PlayIcon,
	Scissor01Icon,
	Search01Icon,
	Settings01Icon,
	SlidersHorizontalIcon,
	SparklesIcon,
	TextIcon,
	TransitionTopIcon,
	WorkflowSquare01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@/components/ui/icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { revealInspectorSection } from "@/components/editor/panels/properties/reveal";
import { getInspectorSection, sectionAppliesTo } from "@/components/editor/panels/properties/slots";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { invokeAction } from "@/actions/registry";
import { sayWhy, whyNot } from "@/actions/preconditions";
import { withoutNote } from "@/actions/names";
import { getActionShortcutLabel, useKeybindingsStore } from "@/actions/keybindings-store";
import type { TAction, TActionWithOptionalArgs } from "@/actions/types";
import { EditorCore } from "@/core";
import { applyEffectToSelection } from "@/effects/components/apply-effect";
import { useT, t as translate } from "@/i18n";
import { useNeuralSettings } from "@/neural/settings-store";
import type { NeuralFamilyId } from "@/neural/catalog";
import { buildEffectElement, getElementsAtTime } from "@/timeline/element-utils";
import type { TimelineElement } from "@/timeline";
import { cn } from "@/utils/ui";
import { create } from "zustand";
import { findTools, quickTools, type Tool } from "./tools";

function iconForTool(tool: Tool): IconSvgElement {
	if (tool.id === "action:export-project") return TransitionTopIcon;
	if (tool.id === "canvas-open") return WorkflowSquare01Icon;
	if (tool.id === "action:show-captions" || tool.id === "text.captions") return ClosedCaptionIcon;
	if (tool.id === "app-settings" || tool.id === "action:project-settings") return Settings01Icon;
	if (tool.id === "action:show-shortcuts") return KeyboardIcon;
	if (tool.where.startsWith("AI") || tool.where.includes("Editing assistant")) return SparklesIcon;
	if (tool.where.startsWith("Effects") || tool.target.kind === "effect") return MagicWand01Icon;
	if (tool.where.startsWith("Inspector")) return SlidersHorizontalIcon;
	if (tool.where.startsWith("Player")) return PlayIcon;
	if (tool.where.startsWith("Timeline") || tool.where.startsWith("Keyframes")) return Scissor01Icon;
	if (tool.where.startsWith("Audio")) return MusicNote01Icon;
	if (tool.where.startsWith("Text")) return TextIcon;
	if (tool.where.startsWith("Media")) return Folder01Icon;
	return Search01Icon;
}

export const useToolSearch = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({ open: false, setOpen: (open) => set({ open }) }));

type Ref = { trackId: string; elementId: string };

/** The clip a clip tool works on: the selected one, else the clip under the playhead that has the section (top first). */
function clipFor(sections: string[]): { ref: Ref; section: string } | null {
	const editor = EditorCore.getInstance();
	const selected = editor.selection.getSelectedElements();
	const candidates: Ref[] =
		selected.length === 1
			? selected
			: selected.length === 0
				? getElementsAtTime({ tracks: editor.scenes.getActiveScene().tracks, time: editor.playback.getCurrentTime() })
				: [];
	for (const ref of candidates) {
		const [found] = editor.timeline.getElementsWithTracks({ elements: [ref] });
		if (!found) continue;
		for (const id of sections) {
			const section = getInspectorSection(id);
			if (section && sectionAppliesTo(section, found.element as TimelineElement)) return { ref, section: id };
		}
	}
	return null;
}

/** What Enter does with a tool; false when it can't here (the reason is toasted). */
export function runTool(tool: Tool): boolean {
	const editor = EditorCore.getInstance();
	const target = tool.target;
	if (target.kind === "media") {
		const panel = useAssetsPanelStore.getState();
		if (target.section) panel.openSection(target.tab, target.section);
		else panel.setActiveTab(target.tab);
		return true;
	}
	if (target.kind === "run") return target.run();
	if (target.kind === "action") {
		// the same gate as its key: a reason instead of a silent nothing, and ⌘K stays open
		const why = whyNot(target.action as TAction);
		if (why) {
			sayWhy(why);
			return false;
		}
		// run after ⌘K has closed, so the action sees the editor (its focus, its panels) as its key would
		requestAnimationFrame(() => invokeAction(target.action as TActionWithOptionalArgs));
		return true;
	}
	if (target.kind === "effect") {
		if (!editor.project.getActiveOrNull()) return false;
		const applied = applyEffectToSelection({ effectType: target.effectType });
		if (applied > 0) {
			const [ref] = editor.selection.getSelectedElements();
			if (ref) revealInspectorSection("effects", ref);
			toast.success(translate("{name} applied", { name: translate(tool.title) }), { duration: 2000 });
			return true;
		}
		if (editor.selection.getSelectedElements().length) {
			toast.info(translate("Select an unlocked picture clip or effect layer."));
			return false;
		}
		const element = buildEffectElement({ effectType: target.effectType, startTime: editor.playback.getCurrentTime() });
		editor.timeline.insertElement({ placement: { mode: "auto", trackType: "effect", newTrack: true }, element: { ...element, name: tool.title } });
		toast.success(translate("{name} added as an effect layer at the playhead", { name: translate(tool.title) }), { duration: 2000 });
		return true;
	}
	const hit = clipFor(target.sections);
	if (!hit) {
		toast.info(translate("Select a clip first: {name}", { name: translate(tool.title) }));
		return false;
	}
	if (target.neural) {
		const settings = useNeuralSettings.getState();
		settings.pick(target.neural.family as NeuralFamilyId);
		if (target.neural.preset) settings.setValues(target.neural.family as NeuralFamilyId, target.neural.preset);
	}
	return revealInspectorSection(hit.section, hit.ref);
}

export function ToolSearch() {
	const open = useToolSearch((s) => s.open);
	const setOpen = useToolSearch((s) => s.setOpen);
	useEffect(() => {
		// ⌘K anywhere in the editor, also while typing in a field (Slack, Figma, Linear)
		const onKey = (event: KeyboardEvent) => {
			if (!event.metaKey || event.altKey || event.ctrlKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
			event.preventDefault();
			event.stopPropagation();
			setOpen(!useToolSearch.getState().open);
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [setOpen]);
	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogContent layout="custom" className="top-[14vh] max-w-lg translate-y-0 gap-0 overflow-hidden p-0 [&>button:last-child]:hidden" data-tool-search="">
				<DialogTitle className="sr-only">Find a tool</DialogTitle>
				{open && <SearchBody onDone={() => setOpen(false)} />}
			</DialogContent>
		</Dialog>
	);
}

function SearchBody({ onDone }: { onDone: () => void }) {
	const t = useT();
	useKeybindingsStore((state) => state.keybindings);
	const [query, setQuery] = useState("");
	const [active, setActive] = useState(0);
	const listRef = useRef<HTMLDivElement>(null);
	const hasQuery = query.trim().length > 0;
	const results = useMemo(() => (hasQuery ? findTools(query) : quickTools()), [hasQuery, query]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new query starts at the best hit
	useEffect(() => setActive(0), [query]);
	useEffect(() => {
		listRef.current?.querySelector<HTMLElement>(`[data-tool-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
	}, [active]);
	const pick = (tool: Tool | undefined) => {
		if (!tool) return;
		if (runTool(tool)) onDone();
	};
	return (
		<div className="flex w-full min-w-0 flex-col">
			<div className="flex min-w-0 items-center gap-2 border-b px-3">
				<HugeiconsIcon icon={Search01Icon} className="text-muted-foreground size-4 shrink-0" />
				<input
					autoFocus
					data-tool-search-input=""
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "ArrowDown") {
							event.preventDefault();
							setActive((i) => Math.min(Math.max(0, results.length - 1), i + 1));
						} else if (event.key === "ArrowUp") {
							event.preventDefault();
							setActive((i) => Math.max(0, i - 1));
						} else if (event.key === "Enter") {
							event.preventDefault();
							pick(results[active]);
						}
					}}
					placeholder={t("Find a tool: blur, mask, tracking, chroma key…")}
					className="placeholder:text-muted-foreground h-11 min-w-0 flex-1 bg-transparent text-sm outline-none"
				/>
				<kbd className="border-border/80 bg-muted/60 text-muted-foreground shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none" data-no-translate="">Esc</kbd>
			</div>
			<div ref={listRef} className="max-h-[50vh] min-w-0 overflow-y-auto py-1.5" role="listbox" aria-label={t("Tools")} data-tool-results={results.length}>
				{hasQuery && results.length === 0 && <p className="text-muted-foreground px-3 py-3 text-xs">{t("Nothing with that name")}</p>}
				{!hasQuery && (
					<div className="flex min-w-0 items-center justify-between gap-3 px-3 pt-1 pb-1.5">
						<span className="text-muted-foreground shrink-0 whitespace-nowrap text-[11px] font-medium" data-tool-quick-heading="">
							{t("Quick actions")}
						</span>
						<span className="text-muted-foreground/75 hidden min-w-0 truncate text-right text-[11px] sm:inline">
							{t("Every tool, effect and template by name, in Russian or English.")}
						</span>
					</div>
				)}
				{results.map((tool, index) => {
					// a command: its one name, its key, greyed with the reason when it can't run now (actions/preconditions.ts)
					const action = tool.target.kind === "action" ? (tool.target.action as TAction) : null;
					const why = action ? whyNot(action) : null;
					const key = action ? getActionShortcutLabel({ action: action as TActionWithOptionalArgs }) : (tool.shortcut ?? "");
					const icon = iconForTool(tool);
					return (
						<button
							key={tool.id}
							type="button"
							role="option"
							aria-selected={index === active}
							aria-disabled={why ? true : undefined}
							title={why ? t(why) : undefined}
							data-tool-index={index}
							data-tool-result={tool.id}
							data-tool-action={action ?? undefined}
							onMouseMove={() => setActive(index)}
							onClick={() => pick(tool)}
							className={cn(
								"flex w-full min-w-0 items-center justify-between gap-3 px-3 py-1.5 text-left text-sm transition-colors duration-100",
								index === active && "bg-accent",
								why && "text-muted-foreground",
							)}
						>
							<span className="flex min-w-0 items-center gap-2.5">
								<span className={cn("flex size-6 shrink-0 items-center justify-center rounded-md", index === active ? "bg-foreground/10 text-foreground" : "bg-foreground/[0.05] text-muted-foreground")}>
									<HugeiconsIcon icon={icon} className="size-3.5" aria-hidden="true" />
								</span>
								<span className="min-w-0 truncate">{action ? withoutNote(t(tool.title)) : t(tool.title)}</span>
							</span>
							<span className="text-muted-foreground flex shrink-0 items-center gap-2 text-[11px]">
								<span>{t(tool.where)}</span>
								{key && (
									<kbd className="border-border/80 bg-muted/60 text-foreground/85 rounded-md border px-1.5 py-0.5 font-mono text-[11px] leading-none font-medium" data-no-translate="">
										{key}
									</kbd>
								)}
							</span>
						</button>
					);
				})}
			</div>
		</div>
	);
}

/** The header's quick search trigger: immediately communicates ⌘K tool/effect search without cluttering narrow widths. */
export function ToolSearchButton() {
	const t = useT();
	return (
		<button
			type="button"
			data-tool-search-button=""
			title={t("Find a tool (⌘K)")}
			aria-label={t("Find a tool (⌘K)")}
			onClick={() => useToolSearch.getState().setOpen(true)}
			className="border-[var(--gz-input-border)] bg-[var(--gz-well)] text-muted-foreground hover:border-[var(--gz-input-border-hover)] hover:text-foreground hover:bg-[var(--gz-hover)] focus-visible:ring-ring flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-[11px] outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] focus-visible:ring-2"
		>
			<HugeiconsIcon icon={Search01Icon} className="size-3.5 shrink-0" />
			<span className="hidden min-[1140px]:inline">{t("Search")}</span>
			<kbd className="bg-[var(--gz-s2)] text-muted-foreground/85 hidden rounded px-1 py-px font-mono text-[10px] leading-none min-[960px]:inline" data-no-translate="">⌘K</kbd>
		</button>
	);
}
