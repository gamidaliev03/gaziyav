"use client";

// The one place to change a second display's mode and its picture: a small button in the editor's header (shown only
// while a second display is connected), the same rows in the second display's own title strip, View → Second Display
// in the Mac's menu bar, and ⌘K (./actions.ts). Pro settings are there but quiet: colour standard, calibration LUT,
// safe areas, false colour, zebras, timecode, scopes.
import { ComputerIcon } from "@hugeicons/core-free-icons";
import { useState } from "react";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { WsIconButton, WsTextButton } from "@/components/ui/workspace-window";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { projectEncoding, resolveStandard } from "./colour";
import { MODES, modeInfo, STANDARD_LABELS } from "./modes";
import { displayOf, resumeDisplay, setDisplayMode, setDisplaySettings, shellBridge, useDisplays } from "./store";
import { type DisplayMode, type GuideKind, type Placement, VIEWING_STANDARDS, type ViewingStandard } from "./types";

const NO_PLACEMENTS: Placement[] = [];

/** The rows for one second display: its modes, then its picture's settings. */
export function DisplayMenuRows({ placement }: { placement: Placement }) {
	const t = useT();
	const state = useDisplays((s) => s.state);
	const display = displayOf(state, placement.key);
	const encoding = useEditor((e) => projectEncoding(e.project.getActiveOrNull()?.settings ?? null), ["project"]);
	const s = placement.settings;
	const set = (patch: Partial<Placement["settings"]>) => void setDisplaySettings(placement.key, patch);
	const picture = placement.mode === "monitor" || placement.mode === "color";
	const auto = resolveStandard("auto", display, { hdr: encoding }, placement.autoStandard);
	const hdrOk = (display?.hdr.potential ?? 1) > 1.01;
	return (
		<>
			<DropdownMenuLabel className="text-muted-foreground flex items-baseline gap-2 text-[12px] font-normal" data-no-translate>
				<span className="truncate">{display?.name ?? placement.name}</span>
				{hdrOk && <span className="text-[11px]">{`${t("HDR screen")} ×${display?.hdr.potential}`}</span>}
			</DropdownMenuLabel>
			<DropdownMenuRadioGroup value={placement.paused ? "" : placement.mode} onValueChange={(v) => void setDisplayMode(placement.key, v as DisplayMode)}>
				{MODES.map((m) => (
					<DropdownMenuRadioItem key={m.id} value={m.id} data-display-mode-item={m.id} className="items-start py-1.5">
						<span className="flex min-w-0 flex-col">
							<span>{t(m.label)}</span>
							<span className="text-muted-foreground text-[11px] leading-snug">{t(m.line)}</span>
						</span>
					</DropdownMenuRadioItem>
				))}
			</DropdownMenuRadioGroup>
			{placement.paused && (
				<DropdownMenuItem data-display-resume onSelect={() => void resumeDisplay(placement.key)}>
					{t("Show on this screen again")}
				</DropdownMenuItem>
			)}
			<DropdownMenuSeparator />
			<DropdownMenuSub>
				<DropdownMenuSubTrigger data-display-standard-menu>
					<span className="flex min-w-0 flex-col">
						<span>{t("Colors on this screen")}</span>
						<span className="text-muted-foreground text-[11px]">{s.standard === "auto" ? `${t("Auto")}: ${t(STANDARD_LABELS[auto])}` : t(STANDARD_LABELS[s.standard])}</span>
					</span>
				</DropdownMenuSubTrigger>
				<DropdownMenuSubContent className="min-w-60">
					<DropdownMenuRadioGroup value={s.standard} onValueChange={(v) => set({ standard: v as ViewingStandard })}>
						{VIEWING_STANDARDS.map((id) => (
							<DropdownMenuRadioItem key={id} value={id} data-display-standard={id} disabled={(id === "pq1000" || id === "hlg") && !hdrOk}>
								{id === "auto" ? `${t("Auto")} (${t(STANDARD_LABELS[auto])})` : t(STANDARD_LABELS[id])}
							</DropdownMenuRadioItem>
						))}
					</DropdownMenuRadioGroup>
					<DropdownMenuSeparator />
					<DropdownMenuItem data-display-lut onSelect={() => void shellBridge()?.invoke("gz:displays-lut", { key: placement.key, op: "choose" })}>
						{s.lut ? t("Another calibration LUT…") : t("Calibration LUT…")}
					</DropdownMenuItem>
					{s.lut && (
						<DropdownMenuItem data-display-lut-clear onSelect={() => void shellBridge()?.invoke("gz:displays-lut", { key: placement.key, op: "clear" })}>
							<span className="truncate">
								{t("Remove the LUT")} <span data-no-translate>({s.lut.name})</span>
							</span>
						</DropdownMenuItem>
					)}
				</DropdownMenuSubContent>
			</DropdownMenuSub>
			{picture && (
				<DropdownMenuSub>
					<DropdownMenuSubTrigger data-display-overlays-menu>{t("Over the picture")}</DropdownMenuSubTrigger>
					<DropdownMenuSubContent className="min-w-56">
						<DropdownMenuRadioGroup value={s.guides} onValueChange={(v) => set({ guides: v as GuideKind })}>
							<DropdownMenuLabel className="text-muted-foreground text-[11px] font-normal">{t("Safe areas")}</DropdownMenuLabel>
							<DropdownMenuRadioItem value="off">{t("None")}</DropdownMenuRadioItem>
							<DropdownMenuRadioItem value="broadcast">{t("TV safe areas")}</DropdownMenuRadioItem>
							<DropdownMenuRadioItem value="social">{t("Reels, TikTok, Shorts")}</DropdownMenuRadioItem>
						</DropdownMenuRadioGroup>
						<DropdownMenuSeparator />
						<DropdownMenuCheckboxItem checked={s.falseColor} onCheckedChange={(v) => set({ falseColor: v === true })} data-display-false-color>
							{t("False color")}
						</DropdownMenuCheckboxItem>
						<DropdownMenuSub>
							<DropdownMenuSubTrigger>{s.zebra ? `${t("Zebras")}: ${s.zebra}%` : t("Zebras")}</DropdownMenuSubTrigger>
							<DropdownMenuSubContent>
								<DropdownMenuRadioGroup value={String(s.zebra)} onValueChange={(v) => set({ zebra: Number(v) })}>
									<DropdownMenuRadioItem value="0">{t("Off")}</DropdownMenuRadioItem>
									<DropdownMenuRadioItem value="90">90%</DropdownMenuRadioItem>
									<DropdownMenuRadioItem value="95">95%</DropdownMenuRadioItem>
									<DropdownMenuRadioItem value="100">100%</DropdownMenuRadioItem>
								</DropdownMenuRadioGroup>
							</DropdownMenuSubContent>
						</DropdownMenuSub>
						<DropdownMenuCheckboxItem checked={s.timecode} onCheckedChange={(v) => set({ timecode: v === true })} data-display-timecode-toggle>
							{t("Timecode")}
						</DropdownMenuCheckboxItem>
						{placement.mode === "monitor" && (
							<DropdownMenuCheckboxItem checked={s.scopes} onCheckedChange={(v) => set({ scopes: v === true })} data-display-scopes-toggle>
								{t("Scopes beside the picture")}
							</DropdownMenuCheckboxItem>
						)}
					</DropdownMenuSubContent>
				</DropdownMenuSub>
			)}
		</>
	);
}

/** The header's button: only while a second display is connected. */
export function DisplaysButton() {
	const t = useT();
	// a stable empty list: a fresh `[]` on every read makes the store's selector loop (React #185)
	const placements = useDisplays((s) => s.state?.placements ?? NO_PLACEMENTS);
	const menuFor = useDisplays((s) => s.menuFor);
	const [open, setOpen] = useState(false);
	const shown = open || menuFor !== null;
	if (!placements.length) return null;
	const first = placements[0];
	const label = placements.length === 1 ? `${t("Second screen")}: ${t(modeInfo(first.mode).label)}` : t("Second screens");
	return (
		<DropdownMenu
			open={shown}
			onOpenChange={(v) => {
				setOpen(v);
				if (!v) useDisplays.getState().openMenu(null);
			}}
		>
			<DropdownMenuTrigger asChild>
				<WsIconButton icon={ComputerIcon} label={label} active={shown || first.mode !== "normal"} data-displays-button={first.mode} />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-80" data-displays-menu="">
				{placements.map((p, i) => (
					<div key={p.key}>
						{i > 0 && <DropdownMenuSeparator />}
						<DisplayMenuRows placement={p} />
					</div>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** The second display window's own strip: its mode as a button that opens the same rows. */
export function DisplayModeButton({ placement }: { placement: Placement }) {
	const t = useT();
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<WsTextButton data-display-bar-mode={placement.mode}>{t(modeInfo(placement.mode).label)}</WsTextButton>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-80">
				<DisplayMenuRows placement={placement} />
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
