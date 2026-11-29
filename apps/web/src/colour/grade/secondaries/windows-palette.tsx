"use client";

// A node's windows: Circle, Rectangle, Gradient, Pen (up to four, their union is where the node works, and with a
// qualifier on, the qualifier inside them). A row per window: on / off, its name, Invert, Feather, delete; the selected
// one has its handles on the player while this palette shows. A new Pen is drawn on the player point by point and
// closes on its first point.
import { CircleIcon, Delete02Icon, PenTool01Icon, SquareIcon, ViewIcon, ViewOffIcon } from "@hugeicons/core-free-icons";
import { useEffect } from "react";
import { HugeiconsIcon } from "@/components/ui/icon";
import { type ColorEdit, ColorSlider } from "@/effects/components/color-controls";
import { useT } from "@/i18n";
import { buildDefaultMaskInstance } from "@/masks";
import { MAX_FEATHER } from "@/masks/feather";
import type { MaskType } from "@/masks/types";
import type { ParamValues } from "@/params";
import { cn } from "@/utils/ui";
import { MAX_WINDOWS, WINDOWS_KEY } from "./params";
import { formatWindows, type GradeWindow, parseWindows, WINDOW_KINDS } from "./windows";
import { useSecondaries } from "./view";

const ICONS: Partial<Record<MaskType, typeof CircleIcon>> = { ellipse: CircleIcon, rectangle: SquareIcon, freeform: PenTool01Icon };

/** The same edit contract on one window's own params (its feather): the change goes into the node's windows list. */
export function windowEdit(edit: ColorEdit, list: readonly GradeWindow[], id: string): ColorEdit {
	const patched = (patch: ParamValues) => ({
		[WINDOWS_KEY]: formatWindows(list.map((w) => (w.id === id ? ({ ...w, params: { ...w.params, ...patch } } as GradeWindow) : w))),
	});
	return { start: edit.start, end: edit.end, preview: (patch) => edit.preview(patched(patch)), apply: (patch) => edit.apply(patched(patch)) };
}

export function WindowsPalette({ params, edit }: { params: ParamValues; edit: ColorEdit }) {
	const t = useT();
	const list = parseWindows(params);
	const selected = useSecondaries((s) => s.windowId);
	const select = useSecondaries((s) => s.setWindowId);
	useEffect(() => {
		useSecondaries.getState().setWindowsShown(true);
		return () => useSecondaries.getState().setWindowsShown(false);
	}, []);
	const save = (next: GradeWindow[]) => edit.apply({ [WINDOWS_KEY]: formatWindows(next) });
	const nameOf = (w: GradeWindow) => {
		const kind = WINDOW_KINDS.find((k) => k.type === w.type);
		const same = list.filter((x) => x.type === w.type);
		return `${t(kind?.label ?? "Window")}${same.length > 1 ? ` ${same.indexOf(w) + 1}` : ""}`;
	};
	return (
		<div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto py-2" data-grade-windows>
			<div className="flex h-7 items-center gap-1 px-3">
				{WINDOW_KINDS.map((kind) => (
					<button
						key={kind.type}
						type="button"
						data-grade-window-add={kind.type}
						disabled={list.length >= MAX_WINDOWS}
						className="text-muted-foreground hover:bg-accent hover:text-foreground flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-[4px] px-1.5 text-[11px] disabled:pointer-events-none disabled:opacity-40"
						onClick={() => {
							const mask = buildDefaultMaskInstance({ maskType: kind.type }) as GradeWindow;
							save([...list, mask]);
							select(mask.id);
						}}
					>
						{ICONS[kind.type] ? <HugeiconsIcon icon={ICONS[kind.type] as typeof CircleIcon} className="size-3.5" /> : <span className="size-3.5 rounded-[2px] bg-linear-to-r from-current to-transparent" />}
						{t(kind.label)}
					</button>
				))}
			</div>
			{list.map((w) => {
				const active = w.id === selected;
				return (
					<div
						key={w.id}
						data-grade-window={w.id}
						data-grade-window-type={w.type}
						data-grade-window-selected={active ? "on" : "off"}
						className={cn("mx-2 flex flex-col rounded-md", active ? "bg-accent/70" : "hover:bg-accent/40")}
					>
						<div className="flex h-7 items-center gap-1 px-1">
							<button
								type="button"
								data-grade-window-toggle={w.id}
								aria-pressed={!w.off}
								aria-label={w.off ? t("Show") : t("Hide")}
								title={w.off ? t("Show") : t("Hide")}
								className="text-muted-foreground hover:text-foreground grid size-6 shrink-0 cursor-pointer place-items-center rounded-[4px]"
								onClick={(event) => {
									event.stopPropagation();
									save(list.map((x) => (x.id === w.id ? { ...x, off: !x.off } : x)));
								}}
							>
								<HugeiconsIcon icon={w.off ? ViewOffIcon : ViewIcon} className="size-3.5" />
							</button>
							<button type="button" data-grade-window-select={w.id} className={cn("min-w-0 flex-1 truncate text-left text-xs", w.off && "opacity-50")} onClick={() => select(w.id)}>
								{nameOf(w)}
							</button>
							<button
								type="button"
								data-grade-window-invert={w.id}
								aria-pressed={w.params.inverted}
								className={cn("h-6 shrink-0 cursor-pointer rounded-[4px] px-1.5 text-[11px]", w.params.inverted ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}
								onClick={(event) => {
									event.stopPropagation();
									windowEdit(edit, list, w.id).apply({ inverted: !w.params.inverted });
								}}
							>
								{t("Invert")}
							</button>
							<button
								type="button"
								data-grade-window-delete={w.id}
								aria-label={t("Delete")}
								title={t("Delete")}
								className="text-muted-foreground hover:text-foreground grid size-6 shrink-0 cursor-pointer place-items-center rounded-[4px]"
								onClick={(event) => {
									event.stopPropagation();
									save(list.filter((x) => x.id !== w.id));
									if (active) select(null);
								}}
							>
								<HugeiconsIcon icon={Delete02Icon} className="size-3.5" />
							</button>
						</div>
						{active && (
							<div className="-mx-3 pb-1">
								<ColorSlider label={t("Feather")} paramKey="feather" params={w.params as unknown as ParamValues} edit={windowEdit(edit, list, w.id)} min={0} max={Math.min(MAX_FEATHER, 400)} step={1} neutral={0} />
							</div>
						)}
					</div>
				);
			})}
		</div>
	);
}
