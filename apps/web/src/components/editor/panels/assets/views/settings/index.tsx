"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { FPS_PRESETS } from "@/fps/presets";
import { floatToFrameRate, frameRateToFloat } from "@/fps/utils";
import { useEditor } from "@/editor/use-editor";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { ColorPickerContent } from "@/components/ui/color-picker";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import {
	BACKGROUND_BLUR_INTENSITY_PRESETS,
	DEFAULT_BACKGROUND_BLUR_INTENSITY,
} from "@/background/blur";
import { DEFAULT_BACKGROUND_COLOR, isSameBackground } from "@/background/color";
import { createLiveSetting } from "@/components/editor/panels/properties/hooks/live-setting";
import { patternCraftGradients } from "@/data/colors/pattern-craft";
import { colors } from "@/data/colors/solid";
import { syntaxUIGradients } from "@/data/colors/syntax-ui";
import { effectPreviewService } from "@/services/renderer/effect-preview";
import { DefaultsList } from "@/settings/defaults-list";
import { FrameRateSmoothRow, ResolutionQualityRow } from "@/neural/components/quality-offer";
import { offerEnhanceForSize, offerSmoothForFps } from "./upgrade-prompts";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/number-field";
import { useEditorStore } from "@/editor/editor-store";
import { usePropertyDraft } from "@/components/editor/panels/properties/hooks/use-property-draft";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { dimensionToAspectRatio } from "@/utils/geometry";
import { formatNumberForDisplay } from "@/utils/math";
import { OcSquarePlusIcon } from "@/components/icons";
import type { TBackground, TCanvasSize } from "@/project/types";
import type { FrameRate } from "opencut-wasm";

type SettingsView = "project-info" | "background" | "services";

function isSettingsView(value: string): value is SettingsView {
	return value === "project-info" || value === "background" || value === "services";
}

const PRESET_LABELS: Record<string, string> = {
	"1:1": "1:1",
	"16:9": "16:9",
	"9:16": "9:16",
	"4:3": "4:3",
};

function areCanvasSizesEqual({
	left,
	right,
}: {
	left: TCanvasSize;
	right: TCanvasSize;
}) {
	return left.width === right.width && left.height === right.height;
}

function formatCanvasDimension({ value }: { value: number }) {
	return formatNumberForDisplay({ value, maxFractionDigits: 0 });
}

function parseCanvasDimension({ input }: { input: string }): number | null {
	const trimmed = input.trim();
	if (!trimmed) return null;

	const parsed = Number(trimmed);
	if (!Number.isFinite(parsed)) return null;

	if (parsed <= 0) return null;
	// Even and within what the H.264 encoder takes (an odd 1081 failed only at Export).
	return Math.min(7680, Math.max(16, Math.round(parsed / 2) * 2));
}

function useCanvasDimensionDraft({
	value,
	onCommit,
}: {
	value: number;
	onCommit: (value: number) => void;
}) {
	const [pendingValue, setPendingValue] = useState(value);

	return usePropertyDraft({
		displayValue: formatCanvasDimension({ value }),
		parse: (input) => parseCanvasDimension({ input }),
		onStartEditing: () => {
			setPendingValue(value);
		},
		onPreview: (nextValue) => {
			setPendingValue(nextValue);
		},
		onCommit: () => {
			if (pendingValue !== value) {
				onCommit(pendingValue);
			}
		},
	});
}

/**
 * The Frame rate list and its selected value. An imported clip can raise the project to a rate that isn't a
 * preset (50, 29.97, 59.94…): that rate is listed too, or the select showed nothing (or "30 fps" for 29.97).
 */
export function frameRateOptions(fps: FrameRate): {
	value: string;
	options: Array<{ value: string; label: string }>;
} {
	const current = frameRateToFloat(fps);
	const preset = FPS_PRESETS.find((option) => Math.abs(Number(option.value) - current) < 0.001);
	if (preset) return { value: preset.value, options: [...FPS_PRESETS] };
	const value = formatNumberForDisplay({ value: current, maxFractionDigits: 3 });
	const options = [...FPS_PRESETS, { value, label: `${value} fps` }].sort(
		(a, b) => Number(a.value) - Number(b.value),
	);
	return { value, options };
}

const RESOLUTIONS = [
	{ short: 720, label: "720p" },
	{ short: 1080, label: "1080p" },
	{ short: 1440, label: "2K" },
	{ short: 2160, label: "4K" },
];

export function SettingsView() {
	const t = useT();
	const [view, setView] = useState<SettingsView>("project-info");
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActive());
	const { canvasPresets } = useEditorStore();
	const currentCanvasSize = activeProject.settings.canvasSize;
	const frameRate = frameRateOptions(activeProject.settings.fps);
	const canvasSizeMode = activeProject.settings.canvasSizeMode ?? "preset";
	const lastCustomCanvasSize =
		activeProject.settings.lastCustomCanvasSize ?? null;

	const presetItems = canvasPresets.map((preset, index) => {
		const ratio = dimensionToAspectRatio(preset);
		return {
			id: index.toString(),
			label: PRESET_LABELS[ratio] ?? ratio,
			ratio,
			canvasSize: preset,
		};
	});

	// Aspect and resolution are independent: a preset matches by its shape at any size.
	const shortSide = Math.min(currentCanvasSize.width, currentCanvasSize.height);
	const sameShape = (a: TCanvasSize, b: TCanvasSize) => Math.abs(a.width / a.height - b.width / b.height) < 0.005;
	const atShortSide = (size: TCanvasSize, short: number): TCanvasSize => {
		const f = short / Math.min(size.width, size.height);
		const even = (v: number) => Math.max(2, Math.round((v * f) / 2) * 2);
		return { width: even(size.width), height: even(size.height) };
	};
	// The presets, plus the project's own short side when it is none of them (a 4K clip set 2160; 900 stays listed).
	const resolutionItems = RESOLUTIONS.some((r) => r.short === shortSide)
		? RESOLUTIONS
		: [...RESOLUTIONS, { short: shortSide, label: `${shortSide}p` }].sort((a, b) => a.short - b.short);
	const selectedPresetId = canvasSizeMode === "preset"
		? (presetItems.find((preset) => sameShape(preset.canvasSize, currentCanvasSize))?.id ?? null)
		: null;
	const setResolution = (short: number) => {
		const canvasSize = atShortSide(currentCanvasSize, short);
		if (areCanvasSizesEqual({ left: canvasSize, right: currentCanvasSize })) return;
		editor.project.updateSettings({
			settings: { canvasSize, ...(canvasSizeMode === "custom" ? { lastCustomCanvasSize: canvasSize } : {}) },
		});
		offerEnhanceForSize(canvasSize);
	};

	const updateCustomCanvasSize = ({
		canvasSize,
	}: {
		canvasSize: TCanvasSize;
	}) => {
		const shouldUpdateCanvasSize = !areCanvasSizesEqual({
			left: canvasSize,
			right: currentCanvasSize,
		});
		const shouldUpdateLastCustomCanvasSize =
			lastCustomCanvasSize === null ||
			!areCanvasSizesEqual({
				left: canvasSize,
				right: lastCustomCanvasSize,
			});
		const shouldUpdateCanvasSizeMode = canvasSizeMode !== "custom";

		if (
			!shouldUpdateCanvasSize &&
			!shouldUpdateLastCustomCanvasSize &&
			!shouldUpdateCanvasSizeMode
		) {
			return;
		}

		editor.project.updateSettings({
			settings: {
				...(shouldUpdateCanvasSize ? { canvasSize } : {}),
				...(shouldUpdateCanvasSizeMode
					? { canvasSizeMode: "custom" as const }
					: {}),
				lastCustomCanvasSize: canvasSize,
			},
		});
	};

	const selectPresetCanvasSize = ({
		canvasSize,
	}: {
		canvasSize: TCanvasSize;
	}) => {
		const shouldUpdateCanvasSize = !areCanvasSizesEqual({
			left: canvasSize,
			right: currentCanvasSize,
		});
		const shouldUpdateCanvasSizeMode = canvasSizeMode !== "preset";

		if (!shouldUpdateCanvasSize && !shouldUpdateCanvasSizeMode) return;

		editor.project.updateSettings({
			settings: {
				...(shouldUpdateCanvasSize ? { canvasSize } : {}),
				...(shouldUpdateCanvasSizeMode
					? { canvasSizeMode: "preset" as const }
					: {}),
			},
		});
	};

	const selectCustomCanvasSize = () => {
		updateCustomCanvasSize({
			canvasSize: lastCustomCanvasSize ?? currentCanvasSize,
		});
	};

	const widthDraft = useCanvasDimensionDraft({
		value: currentCanvasSize.width,
		onCommit: (width) =>
			updateCustomCanvasSize({
				canvasSize: { width, height: currentCanvasSize.height },
			}),
	});

	const heightDraft = useCanvasDimensionDraft({
		value: currentCanvasSize.height,
		onCommit: (height) =>
			updateCustomCanvasSize({
				canvasSize: { width: currentCanvasSize.width, height },
			}),
	});

	const isCustomSelected = canvasSizeMode === "custom";

	return (
		<PanelView
			contentClassName="px-0"
			scrollClassName="pt-0"
			headerContent={
				<span className="truncate text-sm font-semibold tracking-[-0.01em]" data-project-settings-title="">
					{t("Project settings")}
				</span>
			}
			actions={
				<Tabs
					data-settings-tabs=""
					value={view}
					onValueChange={(value) => {
						if (isSettingsView(value)) {
							setView(value);
						}
					}}
				>
					<TabsList>
						<TabsTrigger value="project-info">{t("General")}</TabsTrigger>
						<TabsTrigger value="background">{t("Background")}</TabsTrigger>
						{/* this project's own defaults (Settings → Services keeps the app's) */}
						<TabsTrigger value="services" data-project-services-tab>{t("Services")}</TabsTrigger>
					</TabsList>
				</Tabs>
			}
		>
			{view === "project-info" && (
				<div className="flex flex-col">
					<Section showTopBorder={false}>
						<SectionHeader>
							<SectionTitle className="flex-1">{t("Name")}</SectionTitle>
							<span className="ml-3 min-w-0 truncate text-sm" data-no-translate="">
								{activeProject.metadata.name}
							</span>
						</SectionHeader>
					</Section>
					<Section showTopBorder={false}>
						<SectionHeader className="justify-between">
							<SectionTitle className="flex-1">{t("Frame rate")}</SectionTitle>
							<Select
								value={frameRate.value}
								onValueChange={(value) => {
									const fps = floatToFrameRate(parseFloat(value));
									editor.project.updateSettings({ settings: { fps } });
									offerSmoothForFps(parseFloat(value));
								}}
							>
								<SelectTrigger size="sm" className="min-w-28">
									<SelectValue placeholder={t("Frame rate")} />
								</SelectTrigger>
								<SelectContent>
									{frameRate.options.map((option) => (
										<SelectItem key={option.value} value={option.value}>
											{option.label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</SectionHeader>
					</Section>
					<FrameRateSmoothRow />
					<Section showTopBorder={false}>
						<SectionHeader className="justify-between">
							<SectionTitle className="flex-1">{t("Resolution")}</SectionTitle>
							<Select value={String(shortSide)} onValueChange={(value) => setResolution(Number(value))}>
								<SelectTrigger size="sm" className="min-w-28">
									<SelectValue placeholder={`${shortSide}p`} />
								</SelectTrigger>
								<SelectContent>
									{resolutionItems.map((r) => (
										<SelectItem key={r.short} value={String(r.short)}>
											{r.label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</SectionHeader>
					</Section>
					<ResolutionQualityRow />
					<Section
						showTopBorder={false}
						collapsible
						sectionKey="settings:aspect-ratio"
					>
						<SectionHeader>
							<SectionTitle className="flex-1">{t("Aspect ratio")}</SectionTitle>
						</SectionHeader>
						<SectionContent className="px-2 flex flex-col gap-1 pb-2">
							{presetItems.map((preset) => (
								<AspectRatioItem
									key={preset.id}
									label={preset.label}
									previewIcon={<AspectRatioPreview ratio={preset.ratio} />}
									isSelected={selectedPresetId === preset.id}
									onClick={() => {
										selectPresetCanvasSize({
											canvasSize: atShortSide(preset.canvasSize, shortSide),
										});
									}}
								/>
							))}
							<div className="pb-2">
								<AspectRatioItem
									key="custom"
									label={(() => {
										const customRatio = t("Custom ratio");
										return customRatio !== "Custom ratio" ? customRatio : t("Custom");
									})()}
									previewIcon={<OcSquarePlusIcon />}
									isSelected={isCustomSelected}
									onClick={selectCustomCanvasSize}
									uiOptions={
										<div className=" flex items-center gap-2 text-foreground">
											<NumberField
												value={widthDraft.displayValue}
												className="w-full"
												aria-label={t("Width")}
												onFocus={widthDraft.onFocus}
												onChange={widthDraft.onChange}
												onBlur={widthDraft.onBlur}
											/>
											<NumberField
												value={heightDraft.displayValue}
												className="w-full"
												aria-label={t("Height")}
												onFocus={heightDraft.onFocus}
												onChange={heightDraft.onChange}
												onBlur={heightDraft.onBlur}
											/>
										</div>
									}
								/>
							</div>
						</SectionContent>
					</Section>
				</div>
			)}
			{view === "background" && <ProjectBackgroundContent />}
			{view === "services" && <DefaultsList scope="project" />}
		</PanelView>
	);
}

const BLUR_PREVIEW_UNIFORM_DIMENSIONS = { width: 1920, height: 1080 } as const;
const CUSTOM_COLOR_SWATCH_BACKGROUND =
	"conic-gradient(from 180deg at 50% 50%, #ff5e5e 0deg, #ffb35e 55deg, #fff26b 110deg, #6bff8f 165deg, #5ee7ff 220deg, #6f7cff 275deg, #d76bff 330deg, #ff5e9b 360deg)";
const COLOR_SECTIONS = [
	{ id: "colors", title: "Colors", backgrounds: colors, useBackgroundColor: true, showCustomPicker: true },
	{ id: "pattern-craft", title: "Patterns", backgrounds: patternCraftGradients, showCustomPicker: false },
	{ id: "syntax-ui", title: "Gradients", backgrounds: syntaxUIGradients, showCustomPicker: false },
] as const;

const ProjectBlurPreview = memo(
	({
		blur,
		isSelected,
		onSelect,
	}: {
		blur: { label: string; value: number };
		isSelected: boolean;
		onSelect: () => void;
	}) => {
		const t = useT();
		const canvasRef = useRef<HTMLCanvasElement>(null);

		useEffect(() => {
			const renderPreview = () => {
				if (!canvasRef.current) return;
				effectPreviewService.renderPreview({
					effectType: "blur",
					params: { intensity: blur.value },
					targetCanvas: canvasRef.current,
					uniformDimensions: BLUR_PREVIEW_UNIFORM_DIMENSIONS,
				});
			};
			renderPreview();
			return effectPreviewService.onPreviewImageReady({ callback: renderPreview });
		}, [blur.value]);

		// Disambiguate "Light" blur intensity from lighting effects ("Слабое" in RU, exact "Light" in EN; DEF-08/DEF-QA-05).
		const lightBlur = t("Light blur");
		const displayLabel = blur.label === "Light" && lightBlur !== "Light blur" ? lightBlur : t(blur.label);

		return (
			<button
				className={cn(
					"border-foreground/15 hover:border-primary focus-visible:ring-primary relative aspect-square size-20 cursor-pointer overflow-hidden rounded-lg border outline-none focus-visible:ring-2",
					isSelected && "border-primary border-2",
				)}
				onClick={onSelect}
				type="button"
				aria-label={blur.label === "Light" ? t("Light blur") : t(`${blur.label} blur`)}
			>
				<canvas ref={canvasRef} className="absolute inset-0 h-full w-full object-cover" />
				<div className="absolute right-1 bottom-1 left-1 text-center">
					<span className="rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs" data-no-translate="">
						{displayLabel}
					</span>
				</div>
			</button>
		);
	},
);
ProjectBlurPreview.displayName = "ProjectBlurPreview";

export function ProjectBackgroundContent() {
	const t = useT();
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActive());
	const sessionRevision = editor.project.getSessionRevision();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const liveBackground = useMemo(
		() =>
			createLiveSetting<TBackground | null>({
				read: () => editor.project.getActiveOrNull()?.settings.background ?? null,
				write: ({ value, pushHistory }) => {
					if (value) void editor.project.updateSettings({ settings: { background: value }, pushHistory });
				},
				isSame: isSameBackground,
				isOwnerCurrent: () => editor.project.getSessionRevision() === sessionRevision && editor.project.getActiveOrNull()?.metadata.id === projectId,
			}),
		[editor, sessionRevision, projectId],
	);
	const handleBlurSelect = useCallback(
		(blurIntensity: number) => liveBackground.commit({ type: "blur", blurIntensity }),
		[liveBackground],
	);
	const previewBackgroundColor = useCallback(
		(color: string) => liveBackground.preview({ type: "color", color }),
		[liveBackground],
	);
	const commitBackgroundColor = useCallback(
		(color: string) => liveBackground.commit({ type: "color", color }),
		[liveBackground],
	);

	const isBlurBackground = activeProject.settings.background.type === "blur";
	const isColorBackground = activeProject.settings.background.type === "color";
	const currentBlurIntensity = isBlurBackground
		? (activeProject.settings.background as { blurIntensity: number }).blurIntensity
		: DEFAULT_BACKGROUND_BLUR_INTENSITY;
	const currentBackgroundColor = isColorBackground
		? (activeProject.settings.background as { color: string }).color
		: DEFAULT_BACKGROUND_COLOR;
	const hasPresetColorMatch = colors.some((color) => color.toLowerCase() === currentBackgroundColor.toLowerCase());

	return (
		<div className="flex flex-col">
			<Section collapsible defaultOpen={true} sectionKey="background-blur" showTopBorder={false}>
				<SectionHeader>
					<SectionTitle>{t("Blur")}</SectionTitle>
				</SectionHeader>
				<SectionContent>
					<div className="flex flex-wrap gap-2">
						{BACKGROUND_BLUR_INTENSITY_PRESETS.map((blur) => (
							<ProjectBlurPreview
								key={blur.value}
								blur={blur}
								isSelected={isBlurBackground && currentBlurIntensity === blur.value}
								onSelect={() => handleBlurSelect(blur.value)}
							/>
						))}
					</div>
				</SectionContent>
			</Section>
			{COLOR_SECTIONS.map((section) => (
				<Section key={section.id} collapsible defaultOpen={false} sectionKey={`settings:background-${section.id}`}>
					<SectionHeader>
						<SectionTitle>{t(section.title)}</SectionTitle>
					</SectionHeader>
					<SectionContent>
						<div className="flex flex-wrap gap-2">
							{section.showCustomPicker ? (
								<Popover>
									<PopoverTrigger asChild>
										<button
											className={cn(
												"border-foreground/15 hover:border-primary focus-visible:ring-primary relative aspect-square size-20 cursor-pointer overflow-hidden rounded-lg border outline-none focus-visible:ring-2",
												isColorBackground && !hasPresetColorMatch && "border-primary border-2",
											)}
											type="button"
											aria-label={t("Custom background color")}
										>
											<span className="absolute inset-0" style={{ background: CUSTOM_COLOR_SWATCH_BACKGROUND }} />
											<span className="absolute right-1 bottom-1 size-5 rounded-sm border border-white/70 shadow-sm" style={{ backgroundColor: currentBackgroundColor }} />
										</button>
									</PopoverTrigger>
									<ColorPickerContent
										value={currentBackgroundColor.replace(/^#/, "").toUpperCase()}
										onChange={(color) => previewBackgroundColor(`#${color}`)}
										onDragCancel={liveBackground.cancel}
										onChangeEnd={(color) => commitBackgroundColor(`#${color}`)}
									/>
								</Popover>
							) : null}
							{section.backgrounds.map((bg, i) => (
								<button
									key={bg}
									className={cn(
										"border-foreground/15 hover:border-primary focus-visible:ring-primary aspect-square size-20 cursor-pointer rounded-lg border outline-none focus-visible:ring-2",
										isColorBackground && bg.toLowerCase() === currentBackgroundColor.toLowerCase() && "border-primary border-2",
									)}
									style={
										"useBackgroundColor" in section && section.useBackgroundColor
											? { backgroundColor: bg }
											: { background: bg, backgroundSize: "cover", backgroundPosition: "center", backgroundRepeat: "no-repeat" }
									}
									onClick={() => void commitBackgroundColor(bg)}
									type="button"
									aria-label={t("Background {n}", { n: i + 1 })}
								/>
							))}
						</div>
					</SectionContent>
				</Section>
			))}
		</div>
	);
}

function AspectRatioItem({
	label,
	previewIcon,
	isSelected,
	onClick,
	uiOptions,
}: {
	label: string;
	previewIcon: React.ReactNode;
	isSelected: boolean;
	onClick: () => void;
	uiOptions?: React.ReactNode;
}) {
	return (
		<Button
			variant={isSelected ? "secondary" : "ghost"}
			className={cn(
				"px-2 py-0 flex flex-col h-fit w-full",
				!isSelected && "border border-transparent opacity-75!",
			)}
			onClick={onClick}
		>
			<div className="w-full flex justify-between items-center h-8">
				<div className="flex-1 flex items-center gap-2">
					<div className="flex items-center justify-center size-5">
						{previewIcon}
					</div>
					<span className="text-sm truncate">{label}</span>
				</div>
				<div>
					{isSelected && <HugeiconsIcon icon={Tick02Icon} className="size-4" />}
				</div>
			</div>
			{uiOptions && isSelected && (
				<div className="w-full pb-2">{uiOptions}</div>
			)}
		</Button>
	);
}

function AspectRatioPreview({ ratio }: { ratio?: string }) {
	if (!ratio) return null;

	const [w, h] = ratio.split(":").map(Number);
	const maxSize = 16;
	const width = w >= h ? maxSize : (w / h) * maxSize;
	const height = h >= w ? maxSize : (h / w) * maxSize;

	return (
		<div
			style={{ width, height, borderWidth: 1.5 }}
			className="rounded-xs border-current opacity-60"
		/>
	);
}
