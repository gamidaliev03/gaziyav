"use client";

// Effects → AI: tiles. Single click / Enter / Inspect selects the effect's settings and reveals its inspector row
// without starting a job; double-click / explicit Apply button / Shift+Enter runs the effect on selected video clips.
import { useState } from "react";
import { toast } from "sonner";
import { HugeiconsIcon } from "@/components/ui/icon";
import {
	AiMagicIcon,
	BlurIcon,
	CenterFocusIcon,
	PaintBucketIcon,
	Resize01Icon,
	UserRemove01Icon,
} from "@hugeicons/core-free-icons";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { revealInspectorSection } from "@/components/editor/panels/properties/reveal";
import { EditorCore } from "@/core";
import { t, useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { applyNeuralEffect } from "../apply";
import type { NeuralEffect } from "../catalog";
import { familyValues, useNeuralSettings, valuesIn } from "../settings-store";

export const AI_CATEGORY = "AI";

const ICONS: Record<string, typeof AiMagicIcon> = {
	"ai.removeBackground": UserRemove01Icon,
	"ai.blurBackground": BlurIcon,
	"ai.colorBackground": PaintBucketIcon,
	"ai.enhance": AiMagicIcon,
	"ai.denoise": CenterFocusIcon,
	"ai.upscale2x": Resize01Icon,
	"ai.upscale4x": Resize01Icon,
};

/** The tile's tool in the inspector's Effects tab (properties/layout-places.ts): each family has its own row. */
const SECTION_OF: Partial<Record<NeuralEffect["family"], string>> = {
	background: "cutout.remove",
	enhance: "fix.enhance",
	denoise: "fix.denoise",
	upscale: "ai.upscale",
};

export type AiTileEligibility =
	| { ok: true; section: string | null }
	| { ok: false; reason: "no-selection" | "unsupported-clip"; message: string };

/**
 * Shared eligibility check used by both Inspect and Apply so unsupported selections
 * (no selection, or a photo lacking the Upscale section) receive one consistent localized explanation.
 */
export function checkAiEffectEligibility(
	effect: NeuralEffect,
	editor: EditorCore = EditorCore.getInstance(),
): AiTileEligibility {
	const selected = editor.selection.getSelectedElements();
	const picked = editor.timeline.getElementsWithTracks({ elements: selected });
	if (picked.length === 0) {
		return {
			ok: false,
			reason: "no-selection",
			message: t("Select a video clip on the timeline first."),
		};
	}
	const assets = editor.media.getAssets();
	const section = SECTION_OF[effect.family] ?? null;
	const hasEligibleVideo = picked.some(({ element }) => {
		if (element.type !== "video") return false;
		const asset = assets.find((a) => a.id === element.mediaId);
		return Boolean(asset?.file);
	});
	if (!hasEligibleVideo) {
		return {
			ok: false,
			reason: "unsupported-clip",
			message: t("{effect} works on video clips.", { effect: t(effect.name) }),
		};
	}
	return { ok: true, section };
}

function selectSettings(effect: NeuralEffect) {
	const settings = useNeuralSettings.getState();
	settings.pick(effect.family);
	if (effect.preset) settings.setValues(effect.family, effect.preset);
}

/**
 * Named Inspect action: selects the tile's preset in settings and reveals its inspector section
 * without ever starting an AI generation job.
 */
export function inspectAiEffect(
	effect: NeuralEffect,
	deps?: {
		editor?: EditorCore;
		reveal?: typeof revealInspectorSection;
		announce?: (message: string) => void;
	},
): boolean {
	const editor = deps?.editor ?? EditorCore.getInstance();
	const announce = deps?.announce ?? ((message: string) => { toast.info(message); });
	const eligibility = checkAiEffectEligibility(effect, editor);
	if (!eligibility.ok) {
		announce(eligibility.message);
		return false;
	}
	selectSettings(effect);
	const section = eligibility.section;
	if (!section) return true;
	const revealed = (deps?.reveal ?? revealInspectorSection)(section);
	if (!revealed) {
		announce(t("Select one video clip to inspect {effect}.", { effect: t(effect.name) }));
		return false;
	}
	return true;
}

/**
 * Deliberate Apply action: verifies eligibility first, selects preset settings, reveals the section,
 * and invokes `applyNeuralEffect` once.
 */
export function applyAiEffectTile(
	effect: NeuralEffect,
	deps?: {
		editor?: EditorCore;
		reveal?: typeof revealInspectorSection;
		apply?: typeof applyNeuralEffect;
		announce?: (message: string) => void;
	},
): number {
	const editor = deps?.editor ?? EditorCore.getInstance();
	const announce = deps?.announce ?? ((message: string) => { toast.error(message); });
	const eligibility = checkAiEffectEligibility(effect, editor);
	if (!eligibility.ok) {
		announce(eligibility.message);
		return 0;
	}
	selectSettings(effect);
	if (eligibility.section) (deps?.reveal ?? revealInspectorSection)(eligibility.section);
	return (deps?.apply ?? applyNeuralEffect)(effect.id, familyValues(effect.family));
}

export function AiEffectTile({ effect }: { effect: NeuralEffect }) {
	const translate = useT();
	const [statusMessage, setStatusMessage] = useState("");
	const picked = useNeuralSettings((s) => {
		if (s.picked !== effect.family) return false;
		const values = valuesIn(effect.family, s.values);
		return Object.entries(effect.preset ?? {}).every(([k, v]) => String(values[k]) === String(v));
	});
	const localizedName = translate(effect.name);
	const inspectLabel = translate("Inspect {name}", { name: localizedName });
	const applyLabel = translate("Apply {name}", { name: localizedName });

	const announce = (message: string, kind: "info" | "error") => {
		setStatusMessage(message);
		if (kind === "error") toast.error(message);
		else toast.info(message);
	};

	const handleInspect = () => {
		inspectAiEffect(effect, { announce: (message) => announce(message, "info") });
	};

	const handleApply = () => {
		applyAiEffectTile(effect, { announce: (message) => announce(message, "error") });
	};

	return (
		<>
			<DraggableItem
				name={effect.name}
				preview={
					<button
						type="button"
						data-ai-effect={effect.id}
						data-tile-inspect=""
						aria-label={inspectLabel}
						title={inspectLabel}
						onClick={(event) => {
							// Runs on pointer single click (detail === 1) and keyboard activation (detail === 0);
							// skips detail >= 2 so double-click applies once without redundant inspect work.
							if (event.detail <= 1) handleInspect();
						}}
						className={cn(
							"relative flex size-full cursor-pointer items-center justify-center rounded-[inherit] bg-gradient-to-br from-amber-500/35 via-teal-500/20 to-sky-500/30 outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset",
							picked && "ring-primary/70 ring-1 ring-inset",
						)}
					>
						<HugeiconsIcon icon={ICONS[effect.id] ?? AiMagicIcon} className="size-8 text-white/90" strokeWidth={1.4} />
						{effect.family === "upscale" && (
							<span className="absolute right-1.5 bottom-1 text-[0.65rem] font-semibold text-white/90">{effect.preset?.scale}×</span>
						)}
						<span className="absolute top-1 left-1.5 text-[0.55rem] font-semibold tracking-wide text-white/80">AI</span>
					</button>
				}
				// Not draggable: an AI effect makes a new file, so it's applied on purpose (double-click, Apply button, or Shift+Enter).
				dragData={{ id: effect.id, name: effect.name, type: "effect", effectType: effect.id, targetElementTypes: ["video"] }}
				onInspect={handleInspect}
				addLabel={applyLabel}
				onAddToTimeline={handleApply}
				isDraggable={false}
				aspectRatio={1}
				isRounded
				variant="card"
				containerClassName="w-full"
			/>
			<span role="status" aria-live="polite" className="sr-only" data-ai-tile-status={effect.id}>
				{statusMessage}
			</span>
		</>
	);
}

