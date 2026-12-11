"use client";

import type { ReactNode } from "react";
import { ArrowRight01Icon, CloudIcon, FlashIcon, Image01Icon, RotateLeft01Icon, SparklesIcon, Video01Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n";
import { scrollBehavior } from "@/utils/scroll";
import { cn } from "@/utils/ui";

const PROMPT_CHIPS: Record<"video" | "image", readonly string[]> = {
	video: ["Cinematic lighting", "Slow push-in", "Shallow depth of field", "Handheld camera"],
	image: ["Cinematic lighting", "Studio portrait", "Shallow depth of field", "Editorial film look"],
};

interface StudioRecipe {
	id: string;
	title: string;
	tag: string;
	prompt: string;
}

const STUDIO_RECIPES: Record<"video" | "image", readonly StudioRecipe[]> = {
	video: [
		{
			id: "drone-golden",
			title: "Golden hour drone reveal",
			tag: "Cinematic",
			prompt: "Aerial slow push-in over misty mountain ridges at golden hour, warm volumetric sunbeams, anamorphic lens flare, 24fps film grain",
		},
		{
			id: "neon-rain",
			title: "Neon rain street portrait",
			tag: "Noir",
			prompt: "Close-up tracking shot of a traveler under a clear umbrella in a neon-lit Tokyo alley, reflections on wet asphalt, shallow depth of field",
		},
		{
			id: "macro-espresso",
			title: "Macro espresso pour",
			tag: "Commercial",
			prompt: "Ultra slow-motion macro shot of rich espresso pouring into a clear glass over ice, swirling golden crema, crisp studio rim lighting",
		},
		{
			id: "product-orbit",
			title: "Floating product showcase",
			tag: "Product",
			prompt: "Sleek minimalist headphones slowly rotating in zero gravity against a dark obsidian backdrop, soft saffron key light, smooth orbit camera",
		},
	],
	image: [
		{
			id: "editorial-portrait",
			title: "Editorial studio portrait",
			tag: "Portrait",
			prompt: "High-fashion editorial portrait on a warm charcoal seamless backdrop, sculpted Rembrandt lighting, 85mm medium format lens, rich skin texture",
		},
		{
			id: "dusk-interior",
			title: "Architectural dusk interior",
			tag: "Interior",
			prompt: "Minimalist brutalist concrete living room overlooking a twilight ocean, warm recessed amber lighting, architectural photography, crisp reflections",
		},
		{
			id: "coffee-tabletop",
			title: "Artisan coffee tabletop",
			tag: "Commercial",
			prompt: "Overhead flat-lay of a ceramic pour-over coffee set on dark walnut wood, soft morning window light, gentle steam, warm editorial color palette",
		},
		{
			id: "alpine-concept",
			title: "Futuristic alpine concept",
			tag: "Concept art",
			prompt: "Glass mountain observatory perched above a sea of clouds at sunset, glowing warm interior lights, cinematic matte painting, breathtaking scale",
		},
	],
};

/** Appends a studio helper phrase cleanly without duplicating or overwriting user text. */
export function appendPromptChip(current: string, phrase: string, maxLength = 5000): string {
	const trimmed = current.trim();
	const addition = phrase.trim();
	if (!addition) return current;
	if (!trimmed) return addition.slice(0, maxLength);
	if (trimmed.toLowerCase().includes(addition.toLowerCase())) return current;
	const separator = /[,;:.!?]$/.test(trimmed) ? " " : ", ";
	const combined = `${trimmed}${separator}${addition}`;
	return combined.length <= maxLength ? combined : current;
}

export function EnginePill({ provider, onClick }: { provider: string | undefined; onClick: () => void }) {
	const t = useT();
	const label = provider === "wavespeed" ? "WaveSpeed" : provider === "own" ? t("On this Mac") : "Modal";
	const isWaveSpeed = provider === "wavespeed";
	return (
		<button
			type="button"
			onClick={onClick}
			title={t("Models and API keys")}
			data-ai-engine={provider ?? "modal"}
			data-ai-open-settings
			className={cn(
				"inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 text-[10px] font-medium transition-colors",
				isWaveSpeed
					? "border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] text-constructive hover:brightness-105"
					: "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)] hover:brightness-105",
			)}
		>
			<HugeiconsIcon icon={isWaveSpeed ? FlashIcon : CloudIcon} className="size-2.5 shrink-0" />
			<span>{label}</span>
		</button>
	);
}

export function PromptComposer({
	kind,
	value,
	onChange,
	placeholder,
	maxLength = 2000,
	roomy = false,
	fieldName,
	videoField = false,
	hint,
	attachments,
	hideChips = false,
	onSubmit,
}: {
	kind: "video" | "image";
	value: string;
	onChange: (value: string) => void;
	placeholder: string;
	maxLength?: number;
	roomy?: boolean;
	fieldName?: string;
	videoField?: boolean;
	hint?: string;
	attachments?: ReactNode;
	hideChips?: boolean;
	onSubmit?: () => void;
}) {
	const t = useT();
	const chips = PROMPT_CHIPS[kind];
	const nearLimit = value.length > maxLength * 0.8;
	return (
		<div
			className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] focus-within:border-[var(--gz-ai)] focus-within:ring-[var(--gz-ai-soft)] flex min-w-0 flex-col overflow-hidden rounded-xl border shadow-2xs transition-colors focus-within:ring-2"
			data-prompt-composer={kind}
		>
			{attachments && (
				<div
					data-prompt-attachments=""
					className="border-[var(--gz-divider,var(--border))] border-b px-2.5 py-2"
				>
					{attachments}
				</div>
			)}
			<div className="flex min-w-0 items-center justify-between gap-2 px-3 pt-2 pb-1">
				<span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[11px] font-semibold tracking-wider uppercase">
					<HugeiconsIcon icon={SparklesIcon} className="size-3 shrink-0 text-[var(--gz-ai)]" />
					<span className="truncate">{t("Prompt")}</span>
				</span>
				<div className="flex shrink-0 items-center gap-2">
					{nearLimit && (
						<span className="text-muted-foreground text-[10px] tabular-nums" data-field-foot>
							{`${value.length} / ${maxLength}`}
						</span>
					)}
					{value.trim().length > 0 && (
						<button
							type="button"
							onClick={() => onChange("")}
							className="text-muted-foreground hover:text-foreground cursor-pointer text-[10px] font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
							data-prompt-clear
						>
							{t("Clear")}
						</button>
					)}
				</div>
			</div>
			<Textarea
				value={value}
				onChange={(e) => onChange(e.target.value)}
				onKeyDown={(e) => {
					if (e.nativeEvent.isComposing || e.keyCode === 229) return;
					if (onSubmit && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
						e.preventDefault();
						onSubmit();
					}
				}}
				placeholder={placeholder}
				className={cn(
					"scrollbar-thin field-sizing-content shrink-0 resize-none overflow-y-auto border-0 bg-transparent px-3 py-1.5 text-sm leading-relaxed shadow-none focus-visible:ring-0 dark:bg-transparent",
					roomy ? "min-h-28 max-h-[220px]" : "min-h-[80px] max-h-[220px]",
				)}
				maxLength={maxLength}
				data-point-field="prompt"
				data-video-field={videoField ? "prompt" : undefined}
				data-ws-field={fieldName}
			/>
			{hint && (
				<p className="text-muted-foreground px-3 pb-1.5 text-[11px] leading-snug">{hint}</p>
			)}
			{!hideChips && (
				<div className="border-[var(--gz-divider,var(--border))] bg-card/55 flex flex-wrap items-center gap-1 border-t px-2.5 py-2">
					{chips.map((chip) => {
						const label = t(chip);
						const active = value.toLowerCase().includes(label.toLowerCase());
						return (
							<button
								key={chip}
								type="button"
								data-prompt-chip={chip}
								onClick={() => onChange(appendPromptChip(value, label, maxLength))}
								className={cn(
									"inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
									active
										? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]"
										: "border-border/70 bg-background/75 text-muted-foreground hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)] hover:text-foreground",
								)}
							>
								<span className="truncate">+ {label}</span>
							</button>
						);
					})}
				</div>
			)}
		</div>
	);
}

export function StudioWelcome({
	kind,
	modeLabel,
	modeNote,
	modelTitle,
	provider,
	hasPrompt = true,
	onPickPrompt,
}: {
	kind: "video" | "image";
	modeLabel?: string;
	modeNote?: string;
	modelTitle?: string;
	provider?: string;
	hasPrompt?: boolean;
	onPickPrompt?: (prompt: string) => void;
}) {
	const t = useT();
	const recipes = STUDIO_RECIPES[kind];
	const providerName = provider === "wavespeed" ? "WaveSpeed" : provider === "own" ? t("On this Mac") : "Modal";
	const steps = [
		{
			num: "01",
			title: t(kind === "image" ? "Drop a reference or start fresh" : "Drop media or pick mode"),
			sub: t("Attach from Media, Timeline or Finder"),
		},
		{ num: "02", title: t("Describe your shot"), sub: t("Shape lighting, lens & camera motion") },
		{ num: "03", title: t("Generate & edit"), sub: t("Drag finished takes straight to timeline") },
	];
	const showStarterPrompts = hasPrompt && !!onPickPrompt;
	return (
		<div
			className="@container/welcome relative flex min-h-full w-full min-w-0 shrink-0 flex-col items-center overflow-x-clip p-5 @min-[36rem]/welcome:p-8"
			data-studio-welcome={kind}
			data-gz-empty
		>
			<div
				aria-hidden="true"
				className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,var(--gz-ai-soft),transparent_62%)]"
			/>
			<div className="relative z-10 my-auto flex w-full max-w-2xl min-w-0 flex-col gap-5">
				<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/85 flex min-w-0 flex-col gap-3 rounded-2xl border p-5 shadow-xs backdrop-blur-xs">
					<div className="flex flex-wrap items-center gap-1.5">
						<span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--gz-ai)]">
							<HugeiconsIcon icon={kind === "video" ? Video01Icon : Image01Icon} className="size-3.5 shrink-0" />
							<span>{modeLabel ?? t(kind === "video" ? "AI video" : "AI image")}</span>
						</span>
						{modelTitle && (
							<span className="border-border/80 bg-[var(--gz-well,var(--background))] text-foreground/85 inline-flex max-w-full items-center gap-1.5 truncate rounded-full border px-2.5 py-1 text-[11px] font-medium">
								<span className="truncate">{modelTitle}</span>
								<span className="text-muted-foreground">·</span>
								<span className="text-muted-foreground shrink-0">{providerName}</span>
							</span>
						)}
					</div>
					<div className="flex flex-col gap-1">
						<h3 className="text-foreground text-base font-semibold tracking-tight">
							{t(kind === "video" ? "Ready to direct your shot" : "Ready to create studio visuals")}
						</h3>
						<p className="text-muted-foreground text-xs leading-relaxed">
							{modeNote
								? modeNote
								: t(
									kind === "video"
										? "Pick a mode, drop media or type a prompt, and your generated takes will land here."
										: "Describe a scene or attach a reference picture — every take appears here ready for your timeline.",
								)}
						</p>
					</div>
					<div className="grid min-w-0 grid-cols-1 gap-2 pt-1 @min-[28rem]/welcome:grid-cols-3">
						{steps.map((step) => (
							<div key={step.num} className="border-border/65 bg-[var(--gz-well,var(--background))] flex min-w-0 flex-col gap-1 rounded-xl border p-2.5">
								<span className="w-fit rounded-md border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--gz-ai)] tabular-nums">
									{step.num}
								</span>
								<span className="text-foreground text-xs font-medium">{step.title}</span>
								<span className="text-muted-foreground text-[11px] leading-snug">{step.sub}</span>
							</div>
						))}
					</div>
				</div>

				{showStarterPrompts && (
					<div className="flex min-w-0 flex-col gap-2.5">
						<div className="flex items-center gap-1.5 px-0.5">
							<HugeiconsIcon icon={SparklesIcon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
							<span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">
								{t("Try a starter prompt")}
							</span>
						</div>
						<div className="grid min-w-0 grid-cols-1 gap-2.5 @min-[26rem]/welcome:grid-cols-2">
							{recipes.map((recipe) => {
								const localizedPrompt = t(recipe.prompt);
								return (
									<button
										key={recipe.id}
										type="button"
										data-studio-recipe={recipe.id}
										onClick={() => onPickPrompt(localizedPrompt)}
										className="group border-[var(--gz-panel-edge,var(--border))] bg-card/80 hover:border-[var(--gz-ai-border)] hover:bg-accent/60 focus-visible:ring-ring flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-xl border p-3 text-left shadow-2xs transition-colors hover:shadow-xs focus-visible:ring-2 outline-none"
									>
										<div className="flex min-w-0 items-center justify-between gap-2">
											<span className="text-foreground truncate text-xs font-semibold">{t(recipe.title)}</span>
											<span className="shrink-0 rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-px text-[10px] font-medium text-[var(--gz-ai)]">
												{t(recipe.tag)}
											</span>
										</div>
										<p className="text-muted-foreground line-clamp-2 text-[11px] leading-snug">
											{localizedPrompt}
										</p>
										<span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--gz-ai)] opacity-85 transition-opacity group-hover:opacity-100">
											<span>{t("Use prompt")}</span>
											<HugeiconsIcon icon={ArrowRight01Icon} className="size-3 transition-transform group-hover:translate-x-0.5" />
										</span>
									</button>
								);
							})}
						</div>
					</div>
				)}
			</div>
		</div>
	);
}

export function GenerationActions({
	onReset,
	busy,
	compact,
	disabledReason,
	disabledReasonId,
	children,
}: {
	onReset: () => void;
	busy: boolean;
	compact?: boolean;
	disabledReason?: string | null;
	disabledReasonId?: string;
	children: ReactNode;
}) {
	const t = useT();
	return (
		<div className="flex min-w-0 flex-col gap-1.5">
			<div className="flex flex-wrap items-center gap-2">
				<div className={compact ? "min-w-0 flex-1 basis-28" : "min-w-0 flex-1 basis-32"}>{children}</div>
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={busy}
					onClick={onReset}
					data-point-reset
					className="border-border/80 bg-card/80 hover:bg-accent h-10 shrink-0 gap-1.5 rounded-xl px-2.5 text-xs font-medium"
				>
					<HugeiconsIcon icon={RotateLeft01Icon} className="size-3.5 shrink-0" />
					<span>{t("Reset form")}</span>
				</Button>
			</div>
			{disabledReason && (
				<p
					id={disabledReasonId}
					data-cta-disabled-reason="composer"
					className="text-muted-foreground truncate px-0.5 text-[11px] leading-snug"
					title={disabledReason}
				>
					{disabledReason}
				</p>
			)}
		</div>
	);
}

export function GenerationProblem({ message, missingReference }: { message: string; missingReference?: boolean }) {
	const t = useT();
	if (!missingReference) {
		return (
			<p className="scrollbar-thin border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] text-caution max-h-24 overflow-y-auto rounded-lg border px-2.5 py-1.5 text-[11px] leading-4" data-video-problem>
				{message}
			</p>
		);
	}
	return (
		<button
			type="button"
			className="border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] text-caution hover:brightness-105 min-h-7 w-full cursor-pointer rounded-lg border px-2.5 py-1.5 text-left text-[11px] leading-4 font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2"
			title={message}
			data-video-problem
			data-show-missing-reference
			onClick={(event) => {
				const remove = event.currentTarget.closest("[data-tool-layout]")?.querySelector<HTMLButtonElement>("[data-reference-missing] [data-remove-reference]");
				remove?.focus({ preventScroll: true });
				remove?.scrollIntoView({ block: "center", inline: "nearest" });
			}}
		>
			{t("Show missing reference")}
		</button>
	);
}

export function revealGeneration(id: string) {
	requestAnimationFrame(() => {
		const card = [...document.querySelectorAll<HTMLElement>("[data-point-result]")].find((el) => el.dataset.pointResult === id && el.getClientRects().length);
		card?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
	});
}
