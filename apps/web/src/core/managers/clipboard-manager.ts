import { canElementGoOnTrack } from "@/timeline/placement/compatibility";
import { generateUUID } from "@/utils/id";
import type { TimelineElement } from "@/timeline";
import type { EditorCore } from "@/core";
import { toast } from "sonner";
import { t as translate } from "@/i18n";
import {
	buildEffectEntry,
	buildPasteClipboardCommand,
	copyClipboardEntry,
	type ClipboardEntry,
	type CopyContext,
	type PasteContext,
} from "@/clipboard";
import { prepareElementsCut, propagateCopiedElementsExtras } from "@/clipboard/handlers/elements";
import type { ElementRef, SceneTracks } from "@/timeline/types";
import type { CommandCommitStatus } from "@/commands/base-command";
import { BatchCommand } from "@/commands/batch-command";
import {
	computePasteDestructiveRanges,
	overwriteAnchorSource,
	getActivePasteOverwriteMeta,
	getActivePasteOverwritePreview,
	type PasteMode,
	preflightElementsPaste,
	setActivePasteOverwritePreview,
} from "@/commands/timeline/clipboard/paste";
import {
	AddScenesCommand,
	filterReachableCompositionScenes,
	isComposition,
	prepareCompositionPaste,
	rememberCompositionScenes,
} from "@/montage/compositions";
import type { MediaTime } from "@/wasm";
import { mediaIdsIn } from "@/media/references";

export const INTERNAL_CLIPBOARD_MIME = "application/x-gaziyav-clipboard";
export const INTERNAL_CLIPBOARD_MARKER_PREFIX = "gaziyav:clipboard:v1:";
const RECENT_COPY_WINDOW_MS = 1_000;

export class ClipboardManager {
	private entry: ClipboardEntry | null = null;
	private revision = 0;
	private marker: string | null = null;
	private copiedAt = 0;
	private copiedMedia: { projectId: string; ids: Set<string> } | null = null;
	private listeners = new Set<() => void>();

	constructor(private editor: EditorCore) {}

	getEntry(): ClipboardEntry | null {
		return this.entry;
	}

	hasEntry(): boolean {
		return this.entry !== null;
	}

	getRevision(): number {
		return this.revision;
	}

	getMarker(): string | null {
		return this.marker;
	}

	getCopiedAt(): number {
		return this.copiedAt;
	}

	matchesMarker(candidate: string | null | undefined): boolean {
		return Boolean(candidate && this.marker && candidate === this.marker);
	}

	isRecentCopy(now = Date.now()): boolean {
		return this.marker !== null && now - this.copiedAt >= 0 && now - this.copiedAt <= RECENT_COPY_WINDOW_MS;
	}

	/**
	 * Stamps the current internal clipboard marker onto a native `copy` / `cut` event's DataTransfer
	 * and clears stale external plain text so a subsequent native `Cmd+V` knows whether the OS
	 * clipboard still belongs to this internal copy or was replaced externally (EDIT-19).
	 */
	writeMarkerToDataTransfer(clipboardData: DataTransfer | null): boolean {
		if (!clipboardData || !this.marker) {
			return false;
		}
		try {
			clipboardData.setData(INTERNAL_CLIPBOARD_MIME, this.marker);
			clipboardData.setData("text/plain", "");
			return true;
		} catch {
			return false;
		}
	}

	copy(): boolean {
		return this.prepareCopy()?.() ?? false;
	}

	/** Read the current selection into a staged entry without replacing the clipboard yet.
	 * A destructive Cut publishes the snapshot only after its edit commits. */
	prepareCopy(): (() => boolean) | null {
		// A freeform mask point has no clipboard format. Do not fall through to copying its owner clip.
		if (this.editor.selection.getActiveSelectionKind() === "mask-points") return null;
		const entry = copyClipboardEntry({ context: this.getCopyContext() });
		return entry ? () => this.recordCopiedEntry(entry) : null;
	}

	/** Staging is read-only: the existing clipboard survives a rejected cut. */
	prepareCut(tracks: SceneTracks, selectedElements: readonly ElementRef[]): ((after: SceneTracks) => boolean) | null {
		const finish = prepareElementsCut(tracks, selectedElements);
		return finish ? (after) => {
			const entry = finish(after);
			return entry ? this.recordCopiedEntry(entry) : false;
		} : null;
	}

	private recordCopiedEntry(entry: ClipboardEntry): boolean {
		// Media IDs are project-local. Remember only the actual assets backing this copy,
		// not the entire source pool or references that were already offline.
		this.copiedMedia = this.readCopiedMedia(entry);
		this.entry = entry;
		this.bumpRevision();
		setActivePasteOverwritePreview(null);
		// AI compositions travel with their inner timelines, so a paste (here or in another project) is independent.
		rememberCompositionScenes(entry, this.editor);
		this.notify();
		return true;
	}

	private readCopiedMedia(entry: ClipboardEntry): typeof this.copiedMedia {
		if (entry.type !== "elements") return null;
		const projectId = this.editor.project.getActiveOrNull()?.metadata.id;
		if (!projectId) return null;
		const nestedSceneIds = entry.items.flatMap(({ element }) =>
			isComposition(element as TimelineElement) ? [String(element.params?.sceneId ?? "")] : []);
		const nested = filterReachableCompositionScenes(this.editor.scenes.getScenes(), nestedSceneIds);
		const referenced = mediaIdsIn([entry.items, nested]);
		const ids = new Set(this.editor.media.getAssets().filter(asset => referenced.has(asset.id)).map(asset => asset.id));
		return ids.size > 0 ? { projectId, ids } : null;
	}

	private hasMissingCopiedMedia(): boolean {
		const copied = this.copiedMedia;
		if (this.entry?.type !== "elements" || !copied
			|| this.editor.project.getActiveOrNull()?.metadata.id === copied.projectId) return false;
		const available = new Set(this.editor.media.getAssets().map(asset => asset.id));
		return [...copied.ids].some(id => !available.has(id));
	}

	private notifyMissingCopiedMedia(): void {
		toast.info(translate("Media is missing in this project. Open the source project."), {
			id: "clipboard-media-missing",
		});
	}

	private notifyMaskPaste(): void {
		toast.info(translate("Paste is unavailable for mask points."), { id: "clipboard-mask-paste" });
	}

	/** The ⧉ button of an effect in the Adjust tab: ⌘V then adds it (with its keys) to the selected clips. */
	copyEffect({ element, effectId }: { element: TimelineElement; effectId: string }): boolean {
		const entry = buildEffectEntry({ element, effectId });
		if (!entry) return false;
		this.copiedMedia = null;
		this.entry = entry;
		this.bumpRevision();
		setActivePasteOverwritePreview(null);
		this.notify();
		return true;
	}

	private bumpRevision(): void {
		this.revision += 1;
		this.copiedAt = Date.now();
		// Counters restart in every window: a marker must identify this exact copy, not just its local revision.
		this.marker = `${INTERNAL_CLIPBOARD_MARKER_PREFIX}${this.revision}:${generateUUID()}`;
		this.writeSystemClipboardMarker(this.marker);
	}

	/**
	 * Best-effort write of our internal clipboard marker during an explicit copy gesture (never reads
	 * unrelated clipboard content). Used when copy is triggered from a menu or button without a native
	 * `copy` ClipboardEvent (EDIT-19).
	 */
	private writeSystemClipboardMarker(marker: string): void {
		if (typeof navigator === "undefined" || !navigator.clipboard) return;
		const webMime = `web ${INTERNAL_CLIPBOARD_MIME}`;
		if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard.write === "function") {
			try {
				const item = new ClipboardItem({
					[webMime]: new Blob([marker], { type: webMime }),
					"text/plain": new Blob([""], { type: "text/plain" }),
				});
				void navigator.clipboard.write([item]).catch(() => {
					if (typeof navigator.clipboard.writeText === "function") {
						void navigator.clipboard.writeText("").catch(() => {});
					}
				});
				return;
			} catch {
				// Fall through to plain-text clear if custom web MIME is rejected synchronously.
			}
		}
		if (typeof navigator.clipboard.writeText === "function") {
			void navigator.clipboard.writeText("").catch(() => {});
		}
	}

	/** An explicit menu target must accommodate the anchored copied lane. Never silently overwrite its source elsewhere. */
	canPreviewOverwriteOn(targetTrackId: string): boolean {
		const entry = this.entry;
		const target = this.editor.timeline.getTrackById({ trackId: targetTrackId });
		if (!target || entry?.type !== "elements" || !entry.items.length) return false;
		const source = overwriteAnchorSource(entry.items, targetTrackId);
		return entry.items.every((item) => item.trackId !== source || canElementGoOnTrack({ elementType: item.element.type, trackType: target.type }));
	}

	/** A gap has no clip to receive copied effects/keys. Only an element paste may target it. */
	canPasteIntoTrackGap(targetTrackId: string, time: MediaTime): boolean {
		const entry = this.entry, scene = this.editor.scenes.getActiveSceneOrNull();
		if (!scene || entry?.type !== "elements" || this.hasMissingCopiedMedia()) return false;
		return preflightElementsPaste({ tracks: scene.tracks, clipboardItems: entry.items, targetTrackId,
			mode: "insert", magnet: this.editor.command.isRippleEnabled, explicitInsert: true, time }).allowed;
	}

	/**
	 * Previews the hatched destructive intervals before committing an overwrite ("over") or
	 * explicit whole-range replacement ("replace-range") paste (EDIT-20, DATA-REVIEW-09).
	 */
	previewOverwrite({
		time,
		targetTrackId: explicitTarget,
		replaceRange = false,
		notifyLocked = false,
	}: {
		time?: MediaTime;
		targetTrackId?: string;
		replaceRange?: boolean;
		notifyLocked?: boolean;
	} = {}): ReturnType<typeof computePasteDestructiveRanges> {
		if (!this.entry || this.entry.type !== "elements" || this.entry.items.length === 0) {
			setActivePasteOverwritePreview(null);
			return [];
		}
		// Mask points have no clipboard format. An implicit timeline overwrite
		// must not target their owning clip using an unrelated earlier copy.
		if (explicitTarget === undefined && this.editor.selection.getActiveSelectionKind() === "mask-points") {
			setActivePasteOverwritePreview(null);
			if (notifyLocked) this.notifyMaskPaste();
			return [];
		}
		// Do not advertise a destructive range if the copied source cannot be resolved in this project.
		if (this.hasMissingCopiedMedia()) {
			setActivePasteOverwritePreview(null);
			if (notifyLocked) this.notifyMissingCopiedMedia();
			return [];
		}
		const activeScene = this.editor.scenes.getActiveSceneOrNull();
		if (!activeScene || (explicitTarget !== undefined && !this.canPreviewOverwriteOn(explicitTarget))) {
			setActivePasteOverwritePreview(null);
			return [];
		}
		const context = this.getPasteContext({ time });
		const targetTrackId = explicitTarget ?? context.selectedElements[0]?.trackId ?? this.entry.items[0].trackId;
		const preflight = preflightElementsPaste({
			tracks: activeScene.tracks,
			clipboardItems: this.entry.items,
			targetTrackId,
			mode: replaceRange ? "replace-range" : "over",
			magnet: false,
		});
		if (!preflight.allowed) {
			setActivePasteOverwritePreview(null);
			if (notifyLocked && preflight.reason === "locked-track") {
				toast.info(translate("The track is locked: unlock it to edit its clips"), {
					id: "locked-track",
				});
			}
			return [];
		}
		const ranges = computePasteDestructiveRanges({
			tracks: activeScene.tracks,
			clipboardItems: this.entry.items,
			time: context.time,
			targetTrackId,
			replaceRange,
		});
		setActivePasteOverwritePreview(ranges, {
			time: context.time,
			mode: replaceRange ? "replace-range" : "over",
			sceneId: activeScene.id,
			clipboardRevision: this.revision,
			owner: { explicitTarget, session: this.editor.project.getSessionRevision(), tracks: activeScene.tracks, selectedTrackId: context.selectedElements[0]?.trackId ?? null },
		});
		return ranges;
	}

	/** Clears any active pre-commit Paste Over hatched preview (DATA-REVIEW-09). */
	clearOverwritePreview(): void {
		setActivePasteOverwritePreview(null);
	}

	/** Commits the currently previewed Paste Over / Replace Range edit with exact plan parity (DATA-REVIEW-09). */
	commitActiveOverwritePreview(): CommandCommitStatus {
		const ranges = getActivePasteOverwritePreview();
		const meta = getActivePasteOverwriteMeta();
		if (!ranges || ranges.length === 0 || !meta) {
			setActivePasteOverwritePreview(null);
			return "unchanged";
		}
		const activeScene = this.editor.scenes.getActiveSceneOrNull();
		if (meta.sceneId && activeScene?.id !== meta.sceneId) {
			setActivePasteOverwritePreview(null);
			return "unchanged";
		}
		if (meta.clipboardRevision !== null && meta.clipboardRevision !== this.revision) {
			setActivePasteOverwritePreview(null);
			return "unchanged";
		}
		// Toolbar subscriptions clear stale hatching after render. Native/menu actions can arrive
		// before those effects have run: never re-plan a confirmed destructive edit elsewhere.
		const owner = meta.owner;
		if (!owner || owner.session !== this.editor.project.getSessionRevision()
			|| activeScene?.tracks !== owner.tracks
			|| (this.editor.selection.getSelectedElements()[0]?.trackId ?? null) !== owner.selectedTrackId) {
			setActivePasteOverwritePreview(null);
			return "unchanged";
		}
		const status = this.pasteWithStatus({
			time: meta.time,
			targetTrackId: owner.explicitTarget,
			mode: meta.mode,
			replaceRange: meta.mode === "replace-range",
		});
		if (status !== "committed") {
			setActivePasteOverwritePreview(null);
		}
		return status;
	}

	pasteWithStatus({
		time,
		targetTrackId: explicitTarget,
		mode,
		replaceRange = false,
	}: {
		time?: MediaTime;
		targetTrackId?: string;
		mode?: PasteMode;
		replaceRange?: boolean;
	} = {}): CommandCommitStatus {
		setActivePasteOverwritePreview(null);
		if (!this.entry) {
			return "unchanged";
		}

		// Keyboard/global timeline Paste must respect the active mask-point scope
		// just like Copy/Cut. Keep intentional explicit context-lane operations,
		// and the Inspector's dedicated effect Paste button (which has no mode).
		if (explicitTarget === undefined &&
			(mode !== undefined || this.entry.type !== "effect") &&
			this.editor.selection.getActiveSelectionKind() === "mask-points") {
			this.notifyMaskPaste();
			return "rejected";
		}

		const activeScene = this.editor.scenes.getActiveSceneOrNull();
		if (!activeScene) {
			return "unchanged";
		}

		if (this.hasMissingCopiedMedia()) {
			this.notifyMissingCopiedMedia();
			return "rejected";
		}
		const baseContext = this.getPasteContext({ time });
		const effectiveReplaceRange = replaceRange || mode === "replace-range";
		const contextMode = effectiveReplaceRange ? "replace-range" : mode;
		const explicitInsert = contextMode === "insert" && explicitTarget !== undefined;
		if (explicitInsert && this.entry.type !== "elements") return "unchanged";

		// 1. Preflight destination and locks BEFORE cloning persistent composition scenes (EDIT-17).
		if (this.entry.type === "elements") {
			const targetTrackId = contextMode
				? (explicitTarget ?? baseContext.selectedElements[0]?.trackId ?? this.entry.items[0]?.trackId)
				: undefined;
			const preflight = preflightElementsPaste({
				tracks: activeScene.tracks,
				clipboardItems: this.entry.items,
				targetTrackId,
				mode: effectiveReplaceRange ? "replace-range" : contextMode,
				magnet: this.editor.command.isRippleEnabled,
				explicitInsert,
				time: baseContext.time,
			});
			if (!preflight.allowed) {
				if (preflight.reason === "locked-track") {
					toast.info(translate("The track is locked: unlock it to edit its clips"), {
						id: "locked-track",
					});
					return "rejected";
				}
				return "unchanged";
			}
		}

		// 2. Clone inner composition scenes and filter down to reachable descendants only.
		const prepared = prepareCompositionPaste(this.entry);
		if (prepared.entry !== this.entry) {
			propagateCopiedElementsExtras(this.entry, prepared.entry);
		}

		const command = buildPasteClipboardCommand({
			entry: prepared.entry,
			context: { ...baseContext, targetTrackId: explicitTarget, mode: contextMode },
		});
		if (!command) {
			if (this.entry.type === "keyframes" && this.entry.items.length > 0) {
				toast.info(translate("Select one clip"), { id: "keyframe-paste-target" });
			}
			return "unchanged";
		}

		let reachableScenes = prepared.scenes;
		if (reachableScenes.length > 0 && prepared.entry.type === "elements") {
			const rootSceneIds = prepared.entry.items.flatMap((it) =>
				isComposition(it.element as unknown as TimelineElement)
					? [String(it.element.params?.sceneId ?? "")]
					: [],
			);
			reachableScenes = filterReachableCompositionScenes(reachableScenes, rootSceneIds);
		}

		const stagedCommand =
			reachableScenes.length > 0
				? new BatchCommand([new AddScenesCommand(reachableScenes), command])
				: command;

		try {
			const { status } = this.editor.command.executeWithStatus({ command: stagedCommand });
			return status;
		} catch (error) {
			console.error("[ClipboardManager] paste failed:", error);
			return "rejected";
		}
	}

	paste({
		time,
		mode,
		replaceRange = false,
	}: {
		time?: MediaTime;
		mode?: PasteMode;
		replaceRange?: boolean;
	} = {}): boolean {
		return this.pasteWithStatus({ time, mode, replaceRange }) === "committed";
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private getCopyContext(): CopyContext {
		return {
			editor: this.editor,
			selectedElements: this.editor.selection.getSelectedElements(),
			selectedKeyframes: this.editor.selection.getSelectedKeyframes(),
		};
	}

	private getPasteContext({ time }: { time?: MediaTime }): PasteContext {
		return {
			editor: this.editor,
			selectedElements: this.editor.selection.getSelectedElements(),
			selectedKeyframes: this.editor.selection.getSelectedKeyframes(),
			time: time ?? this.editor.playback.getCurrentTime(),
		};
	}

	private notify(): void {
		this.listeners.forEach((listener) => {
			listener();
		});
	}
}
