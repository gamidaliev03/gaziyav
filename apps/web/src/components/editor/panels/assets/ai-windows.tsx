"use client";

// Every AI tool of the AI shelf in its own large floating window too (the owner, 28.11, WISHES 125: «дай возможность
// каждому плагину с нейронкой … открыться в отдельном окне, большом, удобном»). The window is the shared tool window
// (components/ui/tool-window.tsx: drag, resize, a rectangle kept per tool, Esc closes); it draws the SAME component as
// the panel — one form, its values shared (generate/run.ts useDraft, the studio drafts) — and the tool's layout uses
// the room (generate/components/tool-layout.tsx: the form at a reading width on the left, the results growing on the
// right, the button with its price always in view). While a tool is in its window the panel shows one quiet row with
// «Bring back»; the two are never live at once. Opened by the tool header's button or ⌘K «… in a window».
import { bindAction } from "@/actions/registry";
import { ToolWindow } from "@/components/ui/tool-window";
import type { ToolRect } from "@/components/ui/tool-window-store";
import { useT } from "@/i18n";
import { PanelErrorBoundary } from "@/reliability/panel-error-boundary";
import { useAiWindows } from "./ai-windows-store";
import { AI_TOOLS, renderAiTool } from "./capcut-tabs";
import { openAiWindow } from "./ai-windows-store";

bindAction("ai-window-image", () => openAiWindow("ai-image"));
bindAction("ai-window-video", () => openAiWindow("ai-video"));
bindAction("ai-window-voice", () => openAiWindow("voice"));
bindAction("ai-window-lipsync", () => openAiWindow("photo"));
bindAction("ai-window-translator", () => openAiWindow("translator"));


/** The smallest the window gets: the panel's own one-column form fits it whole. */
export const AI_WINDOW_MIN = { w: 360, h: 440 };

/**
 * Where it opens the first time: over the left panel, as tall as the row above the timeline, and wider than the panel
 * up to the player's picture (a vertical frame sits in the middle of the player): the picture and the timeline stay in
 * view. A remembered rectangle wins.
 */
function firstRect(view: { w: number; h: number }): ToolRect {
	const box = (sel: string) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
	const panel = box("[data-assets-panel]");
	const frame = box("[data-preview-frame]");
	const timeline = box("[data-timeline-tool]");
	const x = Math.max(8, Math.round(panel?.left ?? 8));
	const y = Math.max(8, Math.round(panel?.top ?? 48));
	const bottom = panel ? panel.bottom : timeline ? timeline.top - 8 : view.h * 0.55;
	const reach = frame && frame.width > 0 ? frame.left - 8 : x + 560;
	const w = Math.max(AI_WINDOW_MIN.w, Math.round(Math.min(Math.max(panel?.width ?? 0, 640), reach - x)));
	const h = Math.max(AI_WINDOW_MIN.h, Math.round(bottom - y));
	return { x, y, w, h };
}

export function AiToolWindows() {
	const t = useT();
	const open = useAiWindows((s) => s.open);
	return (
		<>
			{open.map((key) => {
				const tool = AI_TOOLS.find((x) => x.key === key);
				if (!tool) return null;
				return (
					<ToolWindow key={key} id={`ai:${key}`} title={t(tool.label)} defaultRect={firstRect} minSize={AI_WINDOW_MIN} onClose={() => useAiWindows.getState().close(key)} className="select-auto">
						<PanelErrorBoundary name={tool.label}>
							<div className="flex min-h-0 flex-1 flex-col" data-ai-window={key} data-materials-section={key}>
								{/* a tool with no results of its own (the Translator) keeps a reading width in the middle, never stretched */}
								{key === "translator" ? <div className="mx-auto flex min-h-0 w-full max-w-[34rem] flex-1 flex-col">{renderAiTool(key)}</div> : renderAiTool(key)}
							</div>
						</PanelErrorBoundary>
					</ToolWindow>
				);
			})}
		</>
	);
}
