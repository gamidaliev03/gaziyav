"use client";

// The right-click menu of a timeline clip (WISHES 115): one order of groups for every kind of clip, separators between
// them, only what applies to that kind, shortcuts on the right, nothing twice.
//   edit     Cut · Copy · Paste · Copy / Paste attributes · Duplicate · Delete · Ripple delete
//   clip     Split · Trim start / end to the playhead · Track · Speed (Freeze frame, Reverse…) · Make vertical ·
//            Detach / Mute sound · Sync by waveform · keyframes
//   arrange  Compound clip · Group / Ungroup · Save as preset · Flatten · Remove transition · Enable / Disable · Export
//   AI       Extend clip · Lipsync · Picture quality · Remove background · Auto color · Split scenes ·
//            Split into parts · Beat markers · Remove pauses — one group, or one «AI» submenu above four
//   info     Reveal media
// The timeline mounts ONE menu for all clips and renders this only while it is open (timeline/components/index.tsx).
import { KeyframeClipMenu } from "@/timeline/keyframes/clip-menu";
import { handOptions, handOver } from "@/generate/handover";
import { getSourceTimeAtClipTime } from "@/retime/resolve";
import { toast } from "sonner";
import { openClipTool, subtitlesFromSpeech } from "./clip-tools";
import { canvasChoicesFor, openCanvasWith } from "@/nodes/components/open-canvas";
import { canvasPickFor } from "./canvas-pick";
import {
	AiMagicIcon,
	AlignLeftIcon,
	AlignRightIcon,
	ClipboardIcon,
	Copy01Icon,
	CropIcon,
	Delete02Icon,
	Download04Icon,
	FilmRoll01Icon,
	GroupItemsIcon,
	Layers01Icon,
	MusicNote01Icon,
	ScissorIcon,
	ScissorRectangleIcon,
	Search01Icon,
	SilenceIcon,
	SparklesIcon,
	Unlink02Icon,
	ViewIcon,
	ViewOffSlashIcon,
	VolumeHighIcon,
	VolumeOffIcon,
} from "@hugeicons/core-free-icons";
import type { ComponentProps, ReactNode } from "react";
import {
	invokeAction,
	isActionWithOptionalArgs,
	type TAction,
	type TActionWithOptionalArgs,
} from "@/actions";
import { useAttributesClipboard } from "@/actions/attributes-clipboard";
import { getActionShortcutLabel } from "@/actions/keybindings-store";
import { actionName } from "@/actions/names";
import { autoColor } from "@/assist/auto-color";
import { markBeats } from "@/assist/beat-markers";
import { splitScenes } from "@/assist/scenes";
import {
	isPictureClip,
	isSoundClip,
	isVideoClip,
	resolveClip,
} from "@/assist/target";
import { revealInspectorSection } from "@/components/editor/panels/properties/reveal";
import {
	getInspectorSection,
	sectionAppliesTo,
} from "@/components/editor/panels/properties/slots";
import { worksInABrowser } from "@/components/editor/panels/properties/layout-places";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { openExportClips } from "@/components/editor/export-button";
import {
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { HugeiconsIcon } from "@/components/ui/icon";
import { EditorCore } from "@/core";
import { DEMO } from "@/demo/flag";
import { useEditor } from "@/editor/use-editor";
import { canSplit, partOf } from "@/hear/parts";
import { PartsMenuItems } from "@/hear/components/parts-menu";
import { useT } from "@/i18n";
import { mediaSupportsAudio } from "@/media/media-utils";
import { CompositionElementMenuItem } from "@/montage/components/timeline-menu";
import { MotionMenuItems } from "@/motion/components/menu-items";
// «Crop…» (the crop window with its handles) and a text's «Translate…» (WISHES 150: complete/)
import { useCropDialog } from "@/timeline/components/crop-dialog";
import { openTextTranslate } from "@/complete/translate-text";
import { SavePresetMenuItem } from "@/presets/components/save-preset-menu-item";
import { removePausesInClip } from "@/silence/clip";
import { SyncMenuItems } from "@/sound/sync/menu";
import { LipsyncMenuItem } from "@/studio/components/lipsync-menu-item";
import {
	canElementBeHidden,
	canElementHaveAudio,
	hasMediaId,
	type TimelineElement,
} from "@/timeline";
import {
	canToggleSourceAudio,
	getSourceAudioActionLabel,
} from "@/timeline/audio-separation";
import { isElementMuted } from "@/timeline/audio-state";
import { useElementSelection } from "@/timeline/hooks/element/use-element-selection";
import { LayerTransitionMenuItem } from "@/transitions/components/layer-transition-section";
import { roundFrameTicks, TICKS_PER_SECOND } from "@/wasm";
import { canExtend, openExtend } from "./run";

/** The AI tools of the inspector a clip can be sent to from its menu (each opens its own row there). */
const AI_SECTIONS: ReadonlyArray<{
	id: string;
	label: string;
	icon: typeof SparklesIcon;
}> = [
	{ id: "quality.picture", label: "Picture quality…", icon: SparklesIcon },
	{ id: "cutout.remove", label: "Remove background…", icon: AiMagicIcon },
	// a sound's AI tools (an audio clip: «@basic»; a video's own sound: «@audio») — the inspector's own sections
	{ id: "audio.enhanceVoice@basic", label: "Clean up the sound…", icon: SparklesIcon },
	{ id: "audio.enhanceVoice@audio", label: "Clean up the sound…", icon: SparklesIcon },
	{ id: "audio.separate@basic", label: "Split voice and music…", icon: SparklesIcon },
	{ id: "audio.separate@audio", label: "Split voice and music…", icon: SparklesIcon },
	{ id: "audio.voiceChanger@basic", label: "Change the voice…", icon: SparklesIcon },
	{ id: "audio.voiceChanger@audio", label: "Change the voice…", icon: SparklesIcon },
];

const sectionFits = (id: string, element: TimelineElement) => {
	if (DEMO && !worksInABrowser(id)) return false;
	const section = getInspectorSection(id);
	return !!section && sectionAppliesTo(section, element);
};

const shortcutOf = (action: TAction) =>
	isActionWithOptionalArgs(action) ? getActionShortcutLabel({ action }) : "";

export function ClipContextMenuContent({
	trackId,
	elementId,
}: {
	trackId: string;
	elementId: string;
}) {
	const t = useT();
	const attributesCopied = useAttributesClipboard((s) => !!s.source);
	const editor = useEditor();
	const element = useEditor(
		(e) =>
			e.timeline
				.getTrackById({ trackId })
				?.elements.find((candidate) => candidate.id === elementId) ?? null,
		["timeline", "scenes"],
	);
	const mediaAsset = useEditor(
		(e) =>
			element && hasMediaId(element)
				? (e.media.getAssets().find((asset) => asset.id === element.mediaId) ??
					null)
				: null,
		["media"],
	);
	const { selectedElements } = useElementSelection();
	const requestRevealMedia = useAssetsPanelStore((s) => s.requestRevealMedia);
	if (!element) return null;

	const stop = (event: React.MouseEvent) => event.stopPropagation();
	const ref = { trackId, elementId: element.id };
	const hasAudio = mediaSupportsAudio({ media: mediaAsset });
	const isCurrentElementSelected = selectedElements.some(
		(selected) =>
			selected.elementId === element.id && selected.trackId === trackId,
	);
	const one = selectedElements.length <= 1 || !isCurrentElementSelected;
	const isMuted = canElementHaveAudio(element) && isElementMuted({ element });
	const canToggleCurrentSourceAudio =
		selectedElements.length === 1 &&
		isCurrentElementSelected &&
		canToggleSourceAudio(element, mediaAsset);
	const sourceAudioLabel =
		element.type === "video"
			? getSourceAudioActionLabel({ element })
			: "Extract audio";
	const sound = canElementHaveAudio(element) && hasAudio;

	// what the AI group holds for this clip (counted first: above four it is one submenu)
	const clip = resolveClip(editor, ref);
	const scenes = !!clip && isVideoClip(clip) && !DEMO;
	const picture = !!clip && isPictureClip(clip);
	const music = !!clip && element.type === "audio" && isSoundClip(clip);
	const parts = DEMO
		? 0
		: partOf(element)?.part
			? 2
			: canSplit(element)
				? 1
				: 0;
	const extend = canExtend(element) && one;
	const lipsync = element.type === "video";
	const sections = one
		? AI_SECTIONS.filter((s) => sectionFits(s.id, element))
		: [];
	const pauses = sound && one;
	// hand the clip's picture / clip on to AI video (generate/handover.ts); «Continue» is «Extend clip…» here already
	// by the ELEMENT's kind on the timeline, not its file's: a sound detached from a video is a sound (the owner, 28.11)
	const handAsset = one && (element.type === "video" || element.type === "image") && "mediaId" in element ? editor.media.getAssets().find((a) => a.id === (element as { mediaId?: string }).mediaId && a.type === element.type) : undefined;
	// The clip's own piece of its file (its trim and its speed): a node made of it takes that piece, not the whole
	// file. Without it a trimmed or sped-up clip was handed over whole (the node ran on the whole source).
	const canvasPick = handAsset ? canvasPickFor(element, trackId, handAsset) : undefined;
	const hands = handAsset ? handOptions([handAsset]).filter((o) => o.action !== "extend") : [];
	// the clip's own small windows: a picture or video talks; a sound makes a voice
	const talk = !!handAsset;
	const cloneVoice = one && sound;
	// a SOUND element: its translation in place and its subtitles (a video's own sound has the video's Translate…)
	const soundOnly = one && !DEMO && element.type === "audio";
	// a TEXT: its words translated in place by Gaziyav AI (WaveSpeed LLM in browser, connected assistant on Mac)
	const textTranslate = one && element.type === "text";
	// The rows that really sit in the AI group (the submenu appears only above four of them): a video's sound tools are
	// ONE «Sound ▸» row, not a row each; on a sound element they are rows of their own. «Lipsync…» comes with its
	// «Translate…» (a clip with takes adds one more); counting lipsync three times pushed a plain video into the submenu.
	const aiSections = sections.filter((s) => !(element.type === "video" && s.id.startsWith("audio.")));
	const soundCount = Number(!!cloneVoice) + Number(soundOnly || lipsync) + sections.filter((s) => s.id.startsWith("audio.")).length;
	const aiCount =
		hands.length +
		Number(textTranslate) +
		Number(!!talk) +
		(element.type === "video" ? 0 : Number(!!cloneVoice)) +
		(soundOnly ? 2 : 0) +
		Number(lipsync) * 2 +
		Number(extend) +
		aiSections.length +
		(element.type === "video" && soundCount > 0 ? 1 : 0) +
		Number(picture) +
		Number(scenes) +
		parts +
		Number(music) +
		Number(pauses);


	// the sound's own AI tools: flat on a sound element; under «Sound ▸» on a video (the owner, 28.11)
	const soundItems = (
		<>
			{cloneVoice && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={SparklesIcon} />}
					data-clip-menu="clone-voice"
					onClick={(event: React.MouseEvent) => {
						stop(event);
						selectMenuClip();
						openClipTool("clone", trackId, element.id);
					}}
				>
					{t("Clone voice…")}
				</ContextMenuItem>
			)}
			{(soundOnly || lipsync) && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={SparklesIcon} />}
					data-clip-menu="subtitles"
					onClick={(event: React.MouseEvent) => {
						stop(event);
						void subtitlesFromSpeech(trackId, element.id);
					}}
				>
					{t("Subtitles from speech")}
				</ContextMenuItem>
			)}
			{sections.filter((s) => s.id.startsWith("audio.")).map((s) => (
				<ContextMenuItem
					key={s.id}
					icon={<HugeiconsIcon icon={s.icon} />}
					data-clip-menu={`ai-${s.id}`}
					onClick={(event: React.MouseEvent) => {
						stop(event);
						revealInspectorSection(s.id, ref);
					}}
				>
					{t(s.label)}
				</ContextMenuItem>
			))}
		</>
	);
	const aiItems = (
		<>
			{extend && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={SparklesIcon} />}
					data-clip-menu="extend-clip"
					textRight={shortcutOf("extend-clip")}
					onClick={(event: React.MouseEvent) => {
						stop(event);
						selectMenuClip();
						openExtend(ref);
					}}
				>
					{t("Extend clip…")}
				</ContextMenuItem>
			)}
			{lipsync && <LipsyncMenuItem trackId={trackId} element={element} />}
			{talk && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={SparklesIcon} />}
					data-clip-menu="talk"
					onClick={(event: React.MouseEvent) => {
						stop(event);
						openClipTool("talk", trackId, element.id);
					}}
				>
					{t("Make it talk…")}
				</ContextMenuItem>
			)}
			{textTranslate && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={SparklesIcon} />}
					data-clip-menu="translate-text"
					onClick={(event: React.MouseEvent) => {
						stop(event);
						openTextTranslate(trackId, element.id);
					}}
				>
					{t("Translate…")}
				</ContextMenuItem>
			)}
			{soundOnly && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={SparklesIcon} />}
					data-clip-menu="translate-sound"
					onClick={(event: React.MouseEvent) => {
						stop(event);
						openClipTool("translate-sound", trackId, element.id);
					}}
				>
					{t("Translate…")}
				</ContextMenuItem>
			)}


			{handAsset &&
				canvasChoicesFor([canvasPick!]).map((c) => (
					<ContextMenuItem
						key={c.id}
						icon={<HugeiconsIcon icon={SparklesIcon} />}
						data-clip-menu={`canvas-${c.id}`}
						onClick={(event: React.MouseEvent) => {
							stop(event);
							openCanvasWith([canvasPick!], c.id);
						}}
					>
						{t("In the canvas")}: {t(c.title)}
					</ContextMenuItem>
				))}
			{handAsset &&
				hands.map((o) => (
					<ContextMenuItem
						key={o.action}
						icon={<HugeiconsIcon icon={SparklesIcon} />}
						data-clip-menu={`hand-${o.action}`}
						onClick={(event: React.MouseEvent) => {
							stop(event);
							const trim = canvasPick?.clip?.trim;
							const fps = editor.project.getActiveOrNull()?.settings.fps;
							const frame = fps ? TICKS_PER_SECOND * fps.denominator / fps.numerator : TICKS_PER_SECOND / 30;
							const duration = element.duration;
							const lastFrameOffset = getSourceTimeAtClipTime({ clipTime: Math.max(0, duration - frame), duration, retime: "retime" in element ? element.retime : undefined });
							const ranges = trim ? { [handAsset.id]: { from: trim.from, to: trim.from + trim.length, lastFrameAt: trim.from + lastFrameOffset / TICKS_PER_SECOND } } : undefined;
							void handOver(o.action, [handAsset], [], ranges).catch((e) => toast.error((e as Error).message));
						}}
					>
						{t(o.label)}
					</ContextMenuItem>
				))}
			{aiSections.map((s) => (
				<ContextMenuItem
					key={s.id}
					icon={<HugeiconsIcon icon={s.icon} />}
					data-clip-menu={`ai-${s.id}`}
					onClick={(event: React.MouseEvent) => {
						stop(event);
						revealInspectorSection(s.id, ref);
					}}
				>
					{t(s.label)}
				</ContextMenuItem>
			))}
			{soundCount > 0 &&
				(element.type === "video" ? (
					<ContextMenuSub>
						<ContextMenuSubTrigger icon={<HugeiconsIcon icon={SparklesIcon} />} data-clip-menu="sound">
							{t("Sound")}
						</ContextMenuSubTrigger>
						<ContextMenuSubContent className="w-56">{soundItems}</ContextMenuSubContent>
					</ContextMenuSub>
				) : (
					soundItems
				))}
			{picture && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={AiMagicIcon} />}
					onClick={(e: React.MouseEvent) => {
						stop(e);
						void autoColor(ref);
					}}
					data-assist="auto-color"
				>
					{t("AI color correction")}
				</ContextMenuItem>
			)}
			{scenes && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={FilmRoll01Icon} />}
					onClick={(e: React.MouseEvent) => {
						stop(e);
						void splitScenes(ref);
					}}
					data-assist="split-scenes"
				>
					{t("Split scenes")}
				</ContextMenuItem>
			)}
			{parts > 0 && <PartsMenuItems trackId={trackId} element={element} />}
			{music && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={MusicNote01Icon} />}
					onClick={(e: React.MouseEvent) => {
						stop(e);
						void markBeats(ref);
					}}
					data-assist="beat-markers"
				>
					{t("Beat markers")}
				</ContextMenuItem>
			)}
			{pauses && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={SilenceIcon} />}
					data-clip-menu="remove-pauses"
					onClick={(event: React.MouseEvent) => {
						stop(event);
						void removePausesInClip({ trackId, elementId: element.id });
					}}
				>
					{t("Remove pauses")}
				</ContextMenuItem>
			)}
		</>
	);

	const hidden = canElementBeHidden(element) && element.hidden;

	return (
		<>
			{/* edit */}
			<ActionMenuItem
				action="cut-selected"
				icon={<HugeiconsIcon icon={ScissorRectangleIcon} />}
			/>
			<ActionMenuItem
				action="copy-selected"
				icon={<HugeiconsIcon icon={Copy01Icon} />}
			>
				{t("Copy")}
			</ActionMenuItem>
			{editor.clipboard.hasEntry() && (
				<ActionMenuItem
					action="paste-copied"
					icon={<HugeiconsIcon icon={ClipboardIcon} />}
					data-clip-menu="paste"
				>
					{t("Paste")}
				</ActionMenuItem>
			)}
			{editor.clipboard.getEntry()?.type === "elements" && (
				<>
					<ContextMenuItem
						icon={<HugeiconsIcon icon={ClipboardIcon} />}
						textRight={getActionShortcutLabel({ action: "paste-over" })}
						data-clip-menu="paste-over"
						disabled={!editor.clipboard.canPreviewOverwriteOn(trackId)}
						onClick={(event) => {
							event.stopPropagation();
							editor.clipboard.previewOverwrite({ targetTrackId: trackId, replaceRange: false, notifyLocked: true });
						}}
					>
						{t("Paste Over…")}
					</ContextMenuItem>
					<ContextMenuItem
						icon={<HugeiconsIcon icon={ClipboardIcon} />}
						data-clip-menu="paste-replace-range"
						disabled={!editor.clipboard.canPreviewOverwriteOn(trackId)}
						onClick={(event) => {
							event.stopPropagation();
							editor.clipboard.previewOverwrite({ targetTrackId: trackId, replaceRange: true, notifyLocked: true });
						}}
					>
						{t("Replace Range…")}
					</ContextMenuItem>
				</>
			)}
			<ActionMenuItem
				action="copy-attributes"
				icon={<HugeiconsIcon icon={Copy01Icon} />}
			/>
			{/* Nothing to paste before something was copied (it was clickable and did nothing — targeted test 05.11). */}
			{attributesCopied && (
				<ActionMenuItem
					action="paste-attributes"
					icon={<HugeiconsIcon icon={ClipboardIcon} />}
				/>
			)}
			{selectedElements.length === 1 && (
				<ActionMenuItem
					action="duplicate-selected"
					icon={<HugeiconsIcon icon={Copy01Icon} />}
				/>
			)}
			<ActionMenuItem
				action="delete-selected"
				variant="destructive"
				icon={<HugeiconsIcon icon={Delete02Icon} />}
			/>
			<ActionMenuItem
				action="ripple-delete"
				icon={<HugeiconsIcon icon={Delete02Icon} />}
				data-clip-menu="ripple-delete"
			/>

			{/* clip */}
			<ContextMenuSeparator data-clip-menu-group="clip" />
			<ContextMenuItem
				icon={<HugeiconsIcon icon={ScissorIcon} />}
				textRight={shortcutOf("split")}
				data-clip-menu="split"
				onClick={(event: React.MouseEvent) => {
					stop(event);
					// The clip under the pointer is the one to cut: it is selected first (the action cuts the
					// selected clips the playhead is in — another clip selected would be cut instead).
					selectMenuClip();
					seekIntoClipIfOutside(element);
					invokeAction("split");
				}}
			>
				{actionName("split")}
			</ContextMenuItem>
			{/* Delete left / right (Q / W): like Split, they cut where the clip was right-clicked when the playhead is not over it. */}
			<ContextMenuItem
				icon={<HugeiconsIcon icon={AlignLeftIcon} />}
				textRight={shortcutOf("split-left")}
				data-clip-menu="delete-left"
				onClick={(event: React.MouseEvent) => {
					stop(event);
					selectMenuClip();
					seekIntoClipIfOutside(element);
					invokeAction("split-left");
				}}
			>
				{actionName("split-left")}
			</ContextMenuItem>
			<ContextMenuItem
				icon={<HugeiconsIcon icon={AlignRightIcon} />}
				textRight={shortcutOf("split-right")}
				data-clip-menu="delete-right"
				onClick={(event: React.MouseEvent) => {
					stop(event);
					selectMenuClip();
					seekIntoClipIfOutside(element);
					invokeAction("split-right");
				}}
			>
				{actionName("split-right")}
			</ContextMenuItem>
			<MotionMenuItems trackId={trackId} element={element} />
			{one && (element.type === "video" || element.type === "image") && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={CropIcon} />}
					data-clip-menu="crop"
					onClick={(event: React.MouseEvent) => {
						stop(event);
						selectMenuClip();
						useCropDialog.getState().open(ref);
					}}
				>
					{t("Crop…")}
				</ContextMenuItem>
			)}
			{canToggleCurrentSourceAudio && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={Unlink02Icon} />}
					textRight={shortcutOf("toggle-source-audio")}
					onClick={(event: React.MouseEvent) => {
						stop(event);
						invokeAction("toggle-source-audio");
					}}
				>
					{t(sourceAudioLabel)}
				</ContextMenuItem>
			)}
			{sound && (
				<ActionMenuItem
					action="toggle-elements-muted-selected"
					icon={
						<HugeiconsIcon
							icon={
								(selectedElements.length > 1 && isCurrentElementSelected) ||
								isMuted
									? VolumeOffIcon
									: VolumeHighIcon
							}
						/>
					}
				>
					{t(isMuted ? "Unmute" : "Mute")}
				</ActionMenuItem>
			)}
			<SyncMenuItems trackId={trackId} element={element} />
			{/* Keyframes ▸ show / hide the lanes, «Show lane» for any parameter (timeline/keyframes/clip-menu.tsx) */}
			<KeyframeClipMenu trackId={trackId} element={element} />

			{/* arrange */}
			<ContextMenuSeparator data-clip-menu-group="arrange" />
			<ActionMenuItem
				action="create-compound"
				icon={<HugeiconsIcon icon={Layers01Icon} />}
			/>
			{element.type === "graphic" && element.params.compound === true && (
				<ActionMenuItem
					action="dismiss-compound"
					icon={<HugeiconsIcon icon={Layers01Icon} />}
				/>
			)}
			{selectedElements.length > 1 && (
				<ActionMenuItem
					action="group-selected"
					icon={<HugeiconsIcon icon={GroupItemsIcon} />}
				/>
			)}
			{element.groupId && (
				<ActionMenuItem
					action="ungroup-selected"
					icon={<HugeiconsIcon icon={GroupItemsIcon} />}
				/>
			)}
			<CompositionElementMenuItem trackId={trackId} element={element} />
			<SavePresetMenuItem trackId={trackId} element={element} />
			{/* a layer that carries a transition: «Remove transition» (its inspector has no Transition section any more) */}
			<LayerTransitionMenuItem trackId={trackId} element={element} />
			{canElementBeHidden(element) && (
				<ActionMenuItem
					action="toggle-elements-visibility-selected"
					icon={
						<HugeiconsIcon
							icon={
								(selectedElements.length > 1 && isCurrentElementSelected) ||
								!hidden
									? ViewOffSlashIcon
									: ViewIcon
							}
						/>
					}
				>
					{t(hidden ? "Activate clip" : "Deactivate clip")}
				</ActionMenuItem>
			)}
			{/* the browser edition exports the whole film from its own Export menu (no clips window) */}
			{!DEMO && (
				<ContextMenuItem
					icon={<HugeiconsIcon icon={Download04Icon} />}
					onClick={(event: React.MouseEvent) => {
						stop(event);
						if (!isCurrentElementSelected)
							EditorCore.getInstance().selection.setSelectedElements({
								elements: [ref],
							});
						openExportClips();
					}}
				>
					{t("Export selected clips")}
				</ContextMenuItem>
			)}

			{/* AI: one group, or one submenu when it holds more than four */}
			{aiCount > 0 && <ContextMenuSeparator data-clip-menu-group="ai" />}
			{aiCount > 4 ? (
				<ContextMenuSub>
					<ContextMenuSubTrigger
						icon={<HugeiconsIcon icon={SparklesIcon} />}
						data-clip-menu="ai"
					>
						{t("AI")}
					</ContextMenuSubTrigger>
					<ContextMenuSubContent className="w-56">
						{aiItems}
					</ContextMenuSubContent>
				</ContextMenuSub>
			) : (
				aiCount > 0 && aiItems
			)}

			{/* info */}
			{selectedElements.length <= 1 && hasMediaId(element) && (
				<>
					<ContextMenuSeparator data-clip-menu-group="info" />
					<ContextMenuItem
						icon={<HugeiconsIcon icon={Search01Icon} />}
						textRight={shortcutOf("match-frame")}
						data-clip-menu="reveal-media"
						onClick={(event: React.MouseEvent) => {
							stop(event);
							requestRevealMedia(element.mediaId);
						}}
					>
						{actionName("match-frame")}
					</ContextMenuItem>
				</>
			)}
		</>
	);
}

// Where the clip was right-clicked: Split cuts there when the playhead isn't over the clip (never a silent no-op).
let lastContextClientX = 0;
/** The clip right-clicked last: its menu's commands act on it, so it is selected first unless it already is. */
let menuClip: { trackId: string; elementId: string } | null = null;
if (typeof window !== "undefined") {
	window.addEventListener(
		"contextmenu",
		(event) => {
			lastContextClientX = event.clientX;
			const node = (event.target as HTMLElement | null)?.closest?.<HTMLElement>(
				"[data-timeline-element-id]",
			);
			menuClip =
				node?.dataset.timelineElementId && node.dataset.timelineTrackId
					? {
							trackId: node.dataset.timelineTrackId,
							elementId: node.dataset.timelineElementId,
						}
					: null;
		},
		true,
	);
}

function selectMenuClip() {
	if (!menuClip) return;
	const selection = EditorCore.getInstance().selection;
	const clip = menuClip;
	if (
		!selection
			.getSelectedElements()
			.some((ref) => ref.elementId === clip.elementId)
	)
		selection.setSelectedElements({ elements: [clip] });
}

/** The playhead inside the right-clicked clip, at the click, when it was somewhere else (Split, Delete left / right). */
function seekIntoClipIfOutside(element: TimelineElement) {
	const editor = EditorCore.getInstance();
	const now = editor.playback.getCurrentTime() as number;
	const start = element.startTime as number;
	const end = start + (element.duration as number);
	if (now > start && now < end) return;
	const rect = document
		.querySelector(`[data-timeline-element-id="${element.id}"]`)
		?.getBoundingClientRect();
	if (!rect || rect.width <= 0) return;
	const at =
		start +
		((lastContextClientX - rect.left) / rect.width) *
			(element.duration as number);
	// On a frame, like every other cut: a cut between frames left both halves' edges off the frame grid.
	const fps = editor.project.getActive()?.settings.fps;
	const onFrame = fps
		? roundFrameTicks({ ticks: Math.round(at), fps })
		: Math.round(at);
	const frame = fps ? (TICKS_PER_SECOND * fps.denominator) / fps.numerator : 1;
	const inside =
		onFrame > start && onFrame < end
			? onFrame
			: Math.round(
					Math.min(
						end - 1,
						Math.max(start + 1, onFrame + (onFrame <= start ? frame : -frame)),
					),
				);
	editor.playback.seek({ time: inside as never });
}

function ActionMenuItem({
	action,
	children,
	...props
}: Omit<ComponentProps<typeof ContextMenuItem>, "onClick" | "textRight"> & {
	action: TActionWithOptionalArgs;
	/** The row's text; by default the action's one name (actions/names.ts). */
	children?: ReactNode;
}) {
	useT();
	return (
		<ContextMenuItem
			onClick={(event: React.MouseEvent) => {
				event.stopPropagation();
				selectMenuClip();
				invokeAction(action);
			}}
			textRight={shortcutOf(action)}
			{...props}
		>
			{children ?? actionName(action)}
		</ContextMenuItem>
	);
}
