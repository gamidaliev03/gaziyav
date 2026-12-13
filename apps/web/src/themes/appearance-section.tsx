"use client";

// Settings → Themes: two looks, «Minimal» (the default) and «Liquid glass» (28.11, WISHES 127). Each thing is on screen
// the moment it is touched and remembered: the look, the variant (dark, light, as the system), the accent colour, and —
// only while Liquid glass is picked — the glass itself (a tint of the surfaces, its transparency, the blur behind menus
// and sheets; Minimal keeps those values for the day glass is picked again). The Claude chat column follows all of it.
import { useTheme } from "next-themes";
import { useEffect, useRef, useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { Slider } from "@/components/ui/slider";
import { useT } from "@/i18n";
import { DEMO } from "@/demo/flag";
import { cn } from "@/utils/ui";
import { familyOf, type Mode, type MotionPreference } from "./engine";
import { ACCENT_SWATCHES, FAMILIES } from "./families";
import { useThemeStore } from "./store";

type ModeChoice = "dark" | "light" | "system";

const studio = () => (window as unknown as { studioApp?: { setTheme?: (t: string) => void } }).studioApp;

const TINTS = ["#0a84ff", "#bf5af2", "#ff375f", "#ff9f0a", "#30d158", "#64d2ff"];

export function AppearanceSection({ onPreview }: { onPreview: () => void }) {
	const t = useT();
	const { theme, resolvedTheme, setTheme } = useTheme();
	const state = useThemeStore((s) => s.state);
	const store = useThemeStore.getState();
	const { refresh } = store;
	const set = (patch: Parameters<typeof store.set>[0]) => {
		onPreview();
		store.set(patch);
	};
	// sliders follow the hand; the look is made again when the hand lets go (a whole-window restyle per frame is not free)
	const [draft, setDraft] = useState<{ clarity?: number; blur?: number; tintAmount?: number }>({});
	useEffect(() => refresh(), [refresh]);

	const look = familyOf(state);
	const glass = look.material === "glass";
	const mode: Mode = resolvedTheme === "light" ? "light" : "dark";
	const modeChoice: ModeChoice = theme === "light" || theme === "dark" ? theme : "system";

	const setMode = (next: ModeChoice) => {
		onPreview();
		setTheme(next);
		studio()?.setTheme?.(next);
	};

	// the Mac's colour picker sends a stream of colours while the hand moves: the last one of each short pause is taken
	const pickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const later = (patch: Parameters<typeof set>[0]) => {
		if (pickTimer.current) clearTimeout(pickTimer.current);
		pickTimer.current = setTimeout(() => set(patch), 90);
	};
	useEffect(() => () => {
		if (pickTimer.current) clearTimeout(pickTimer.current);
	}, []);

	const ownAccent = look[mode].accent;
	const accentNow = state.accent ?? ownAccent;
	const custom = state.accent && !ACCENT_SWATCHES.some((s) => s.hex === state.accent) ? state.accent : null;
	const motionChoice: MotionPreference = state.motion === "reduced" ? "reduced" : "system";

	return (
		<div data-settings-appearance className="flex flex-col gap-6">
			<section data-appearance-group="look" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
				<h3 className="text-[0.95rem] font-medium">{t("Window look")}</h3>
				<Segmented<string>
					aria-label={t("Window look")}
					size="sm"
					value={look.id}
					onValueChange={(family) => {
						setDraft({});
						set({ family });
					}}
					items={FAMILIES.map((f) => ({ value: f.id, label: t(f.name) }))}
					itemProps={(v) => ({ "data-theme-look": v })}
				/>
			</section>

			<section data-appearance-group="variant" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
				<h3 className="text-[0.95rem] font-medium">{t("Light or dark")}</h3>
				<Segmented<ModeChoice>
					aria-label={t("Light or dark")}
					size="sm"
					value={modeChoice}
					onValueChange={setMode}
					items={[
						{ value: "dark", label: t("Dark look") },
						{ value: "light", label: t("Light look") },
						{ value: "system", label: t(DEMO ? "As on this computer" : "As on this Mac") },
					]}
					itemProps={(v) => ({ "data-theme-mode": v })}
				/>
			</section>

			<section data-appearance-group="motion" className="flex flex-col gap-1.5">
				<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
					<h3 className="text-[0.95rem] font-medium">{t("Interface animations")}</h3>
					<Segmented<MotionPreference>
						aria-label={t("Interface animations")}
						size="sm"
						value={motionChoice}
						onValueChange={(motion) => set({ motion })}
						items={[
							{ value: "system", label: t(DEMO ? "As on this computer" : "As on this Mac") },
							{ value: "reduced", label: t("Reduced motion") },
						]}
						itemProps={(v) => ({ "data-theme-motion": v })}
					/>
				</div>
				<p className="text-muted-foreground text-xs leading-relaxed">
					{t("Reduces transitions and hover motion while keeping states, progress, and controls visible.")}
				</p>
			</section>

			<section data-appearance-group="accent" className="flex flex-col gap-2.5">
				<h3 className="text-[0.95rem] font-medium">{t("Accent colour")}</h3>
				<div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label={t("Accent colour")}>
					<Swatch hex={ownAccent} label={t("Default accent")} on={state.accent === null} data={{ "data-accent-swatch": "theme" }} onClick={() => set({ accent: null })} ring />
					<span className="bg-border mx-0.5 h-5 w-px" aria-hidden />
					{ACCENT_SWATCHES.map((s) => (
						<Swatch key={s.hex} hex={s.hex} label={t(s.name)} on={state.accent === s.hex} data={{ "data-accent-swatch": s.hex }} onClick={() => set({ accent: s.hex })} />
					))}
					<label
						className={cn("relative grid size-7 place-items-center rounded-full", custom ? "ring-foreground ring-2 ring-offset-2 ring-offset-[var(--background)]" : "")}
						title={t("Any colour")}
						style={{ background: custom ?? "conic-gradient(#ff453a, #ff9f0a, #ffd60a, #30d158, #64d2ff, #0a84ff, #bf5af2, #ff375f, #ff453a)" }}
					>
						<span className="sr-only">{t("Any colour")}</span>
						<input type="color" data-accent-custom value={accentNow} onChange={(e) => later({ accent: e.target.value })} className="absolute inset-0 size-full cursor-default opacity-0" />
					</label>
				</div>
			</section>

			{glass && (
				<section data-appearance-group="glass" className="flex flex-col gap-3">
					<h3 className="text-[0.95rem] font-medium">{t("Liquid glass")}</h3>
					<div className="grid grid-cols-[minmax(8.5rem,13rem)_1fr] items-center gap-3">
						<span className="text-muted-foreground text-sm">{t("Tint of the surfaces")}</span>
						<div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label={t("Tint of the surfaces")}>
							<Swatch hex="" label={t("No tint")} on={state.tint === null} data={{ "data-tint-swatch": "none" }} onClick={() => set({ tint: null })} />
							{TINTS.map((hex) => (
								<Swatch key={hex} hex={hex} label={hex} on={state.tint === hex} data={{ "data-tint-swatch": hex }} onClick={() => set({ tint: hex })} />
							))}
							<Swatch hex={accentNow} label={t("Like the accent")} on={!!state.tint && state.tint === accentNow && !TINTS.includes(state.tint)} data={{ "data-tint-swatch": "accent" }} onClick={() => set({ tint: accentNow })} />
						</div>
					</div>
					<SliderRow
						id="tint"
						label={t("Strength")}
						value={draft.tintAmount ?? state.tintAmount}
						disabled={!state.tint}
						onDraft={(v) => setDraft((d) => ({ ...d, tintAmount: v }))}
						onCommit={(v) => {
							setDraft((d) => ({ ...d, tintAmount: undefined }));
							set({ tintAmount: v });
						}}
					/>
					<SliderRow
						id="clarity"
						label={t("Glass transparency")}
						value={draft.clarity ?? state.clarity}
						onDraft={(v) => setDraft((d) => ({ ...d, clarity: v }))}
						onCommit={(v) => {
							setDraft((d) => ({ ...d, clarity: undefined }));
							set({ clarity: v });
						}}
					/>
					<SliderRow
						id="blur"
						label={t("Blur behind menus and sheets")}
						value={draft.blur ?? state.blur}
						onDraft={(v) => setDraft((d) => ({ ...d, blur: v }))}
						onCommit={(v) => {
							setDraft((d) => ({ ...d, blur: undefined }));
							set({ blur: v });
						}}
					/>
				</section>
			)}

			<button
				type="button"
				data-theme-reset
				onClick={() => {
					setDraft({});
					onPreview();
					store.reset();
				}}
				className="text-primary w-fit py-1 text-sm hover:underline"
			>
				{t("Back to the default look")}
			</button>
		</div>
	);
}

function Swatch({ hex, label, on, onClick, data, ring }: { hex: string; label: string; on: boolean; onClick: () => void; data: Record<string, string>; ring?: boolean }) {
	return (
		// biome-ignore lint/a11y/useSemanticElements: a colour swatch
		<button
			type="button"
			role="radio"
			aria-checked={on}
			aria-label={label}
			title={label}
			onClick={onClick}
			{...data}
			className={cn(
				"relative grid size-7 shrink-0 place-items-center rounded-full transition-shadow",
				on ? "ring-foreground ring-2 ring-offset-2 ring-offset-[var(--background)]" : "ring-foreground/15 ring-1 ring-inset",
			)}
			style={{ backgroundColor: hex || "transparent" }}
		>
			{!hex && <span className="bg-foreground/60 h-px w-4 rotate-[-45deg]" aria-hidden />}
			{ring && <span className="border-background/70 absolute inset-[5px] rounded-full border-2" aria-hidden />}
		</button>
	);
}

function SliderRow({ id, label, value, disabled, onDraft, onCommit }: { id: string; label: string; value: number; disabled?: boolean; onDraft: (v: number) => void; onCommit: (v: number) => void }) {
	return (
		<div className="grid grid-cols-[minmax(8.5rem,13rem)_1fr_2.5rem] items-center gap-3">
			<span className="text-muted-foreground text-sm">{label}</span>
			<Slider
				data-theme-slider={id}
				aria-label={label}
				min={0}
				max={100}
				step={1}
				disabled={disabled}
				value={[value]}
				onValueChange={(v) => onDraft(v[0] ?? 0)}
				onValueCommit={(v) => onCommit(v[0] ?? 0)}
			/>
			<span className="text-muted-foreground text-right text-xs tabular-nums">{Math.round(value)}</span>
		</div>
	);
}
