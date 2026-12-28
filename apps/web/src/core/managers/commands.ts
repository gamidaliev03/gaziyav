import { applyLinkage } from "@/timeline/linkage";
import type { LinkageKind } from "@/timeline/timeline-store";
import type { EditorCore } from "@/core";
import type { Command, CommandCommitStatus, CommandResult } from "@/commands/base-command";
import type { EditorSelectionSnapshot } from "@/selection/editor-selection";
import { applyRippleAdjustments, computeRippleAdjustments } from "@/ripple";
import type { SceneTracks } from "@/timeline/types";
import { withStableIds } from "@/utils/id";
import { lockedTracksChanged } from "@/timeline/track-lock";
import { toast } from "sonner";
import { t as translate } from "@/i18n";
import { packMainTrack, separateMovedOverlaps } from "@/timeline/placement/main-track";
import { dropFit, endedByHand, followFilm, restoreFitted, snapshotFitted, type FitSnapshot } from "@/timeline/placement/fit-film";
import { auditLinkedAudio, auditSame, auditState, snapshotTimeline, timelineAuditOn, type TimelineSnapshot } from "./timeline-audit";
import { rideBookmarks } from "@/ripple/markers";
import { holdLockedTracks } from "@/ripple/locked";
import { updateSceneInArray } from "@/timeline/scenes";
import type { Bookmark } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";

interface CommandHistoryEntry {
	command: Command;
	previousSelection: EditorSelectionSnapshot;
	selectionOverride?: EditorSelectionSnapshot;
	/** Ids minted during the first execute, replayed on redo. */
	ids: string[];
	/** The magnet as it was when the edit was made: redo repeats that edit, whatever the magnet is now. */
	ripple?: RippleMode;
	/** Linkage as it was (same reason). */
	linkage?: LinkageMode;
	/**
	 * The magnet before and after the step (docs/TIMELINE.md O1): ⌘Z gives back the magnet of the state it returns to and
	 * ⇧⌘Z the one after, so a gap a step made with the magnet off never comes back under the magnet on.
	 */
	magnet?: { before: boolean; after: boolean };
	/** Test runs: the timeline before and after the step, which ⌘Z and ⇧⌘Z must give back byte for byte. */
	audit?: { before: TimelineSnapshot; after: TimelineSnapshot };
	/** The timeline the step was made on: ⌘Z / ⇧⌘Z open it again first, or they would rewrite the one open now. */
	sceneId?: string | null;
	/** The markers the step moved with the film (blind3 F4, ripple/markers.ts): ⌘Z gives `before` back, ⇧⌘Z `after`. */
	markers?: { before: Bookmark[]; after: Bookmark[] };
	selectionAfter?: EditorSelectionSnapshot;
	/** Rule D: the songs fitted to the film as they were before the step — ⌘Z gives them back exactly (fit-film.ts). */
	fitBefore?: FitSnapshot;
}

/** CapCut's Linkage: the kinds of items over a main-track clip that move and go with it. */
export interface LinkageMode {
	enabled: boolean;
	kinds: LinkageKind[];
}

interface RippleMode {
	enabled: boolean;
	mainOnly: boolean;
}

export type HistoryFailureListener = (failure: {
	kind: "undo" | "redo";
	error: unknown;
}) => void;

export class CommandManager {
	public isRippleEnabled = false;
	/** Ripple closes gaps on the main track only (CapCut's main-track magnet); overlays and audio keep their gaps. */
	public rippleMainTrackOnly = true;
	/** Set from the timeline's Linkage button and its settings (EditorRuntimeBindings). */
	public linkage: LinkageMode = { enabled: false, kinds: [] };
	private history: CommandHistoryEntry[] = [];
	private redoStack: CommandHistoryEntry[] = [];
	private timelineRevision = 0;
	private lastCommitStatus: CommandCommitStatus = "unchanged";
	private reactors: Array<() => void> = [];
	private failureListeners = new Set<HistoryFailureListener>();
	private historyListeners = new Set<() => void>();
	private magnetListeners = new Set<(on: boolean) => void>();
	private lockedListeners = new Set<(count: number) => void>();

	constructor(private editor: EditorCore) {}

	getLastCommitStatus(): CommandCommitStatus {
		return this.lastCommitStatus;
	}

	executeWithStatus({ command }: { command: Command }): { command: Command; status: CommandCommitStatus } {
		this.execute({ command });
		return { command, status: this.lastCommitStatus };
	}

	execute({ command }: { command: Command }): Command {
		// Stored with the step, so its redo ripples the same way. A command that closes the gap itself (Extract
		// In–Out) gets no ripple on top: the clips after it moved twice.
		const ripple = command.ripplesItself ? { ...this.currentRipple(), enabled: false } : this.currentRipple();
		const linkage: LinkageMode = { enabled: this.linkage.enabled, kinds: [...this.linkage.kinds] };
		// Always kept: captions follow their speech even with Linkage off (applyLinkageIfEnabled).
		const attempt = this.captureReplayState();
		const sceneAtStart = this.editor.scenes.getActiveSceneOrNull();
		const sceneId = sceneAtStart?.id ?? null;
		const tracksAtStart = sceneAtStart?.tracks ?? null;
		const beforeTracks = ripple.enabled ? tracksAtStart : null;
		const previousSelection = attempt.selection;
		const audited = timelineAuditOn() ? snapshotTimeline(this.editor) : null;
		const stepStart = this.getTracksOrNull();
		const magnetBefore = this.isRippleEnabled;
		const bookmarksAtStart = sceneAtStart?.bookmarks;
		const fitBefore = snapshotFitted(stepStart);
		const ids: string[] = [];

		const rollbackWholeAttempt = (invokeCommandUndo: boolean) => {
			if (this.editor.project.getSessionRevision() !== attempt.session) return;
			if (invokeCommandUndo) this.compensate(() => command.undo());
			this.restoreReplayState(attempt);
		};

		let result: CommandResult | undefined;
		try {
			result = withStableIds({ ids, fn: () => command.execute() });
		} catch (error) {
			rollbackWholeAttempt(false);
			this.lastCommitStatus = "rejected";
			throw error;
		}

		if (result?.status === "rejected" || result?.status === "unchanged") {
			rollbackWholeAttempt(false);
			this.lastCommitStatus = result.status;
			return command;
		}

		// A locked track takes no edit, whatever path the step came by (Q / W, paste, a menu, the connector): the step
		// is taken back whole (including any staged child scenes), nothing enters the history, redo is kept, and the user is told why (tlc2, register A1, EDIT-17).
		const made = this.getTracksOrNull();
		if (stepStart && made && made !== stepStart && lockedTracksChanged(stepStart, made).length > 0) {
			rollbackWholeAttempt(true);
			toast.info(translate("The track is locked: unlock it to edit its clips"), { id: "locked-track" });
			this.lastCommitStatus = "rejected";
			return command;
		}
		const afterCommand = audited ? made : null;
		let leftBehind: number;
		let finished: TimelineSnapshot | null;
		let historyEntry: CommandHistoryEntry;
		try {
			const fitEnded = endedByHand(stepStart, made);
			this.applyRippleIfEnabled({ beforeTracks, ripple });
			this.packMainIfMagnet({ beforeTracks, ripple });
			this.applyLinkageIfEnabled({ beforeTracks: tracksAtStart, linkage });
			this.separateIfOverlapping(stepStart);
			leftBehind = this.holdLocked({ before: stepStart, made });
			const markers = this.rideMarkers({ before: stepStart, sceneId, bookmarksAtStart });
			this.musicFollowsFilm(stepStart, fitEnded);
			const selectionOverride = this.applySelectionOverride(result);
			this.runReactors();
			this.keepSelectionPresent();
			finished = audited ? snapshotTimeline(this.editor) : null;
			// A step that left the open timeline as it was (the format, a media import) has no timeline to go back to.
			const touched = this.editor.scenes.getActiveSceneOrNull() !== sceneAtStart;
			historyEntry = {
				command,
				previousSelection,
				selectionOverride,
				ids,
				ripple,
				linkage,
				magnet: { before: magnetBefore, after: this.isRippleEnabled },
				audit: audited && finished ? { before: audited, after: finished } : undefined,
				sceneId: touched ? sceneId : null,
				markers,
				selectionAfter: this.getSelectionSnapshot(),
				fitBefore,
			};
		} catch (error) {
			// The edit is not committed until its shared finishing work succeeds. Undo its
			// command-owned effects, restore the live state, and preserve the prior redo stack.
			rollbackWholeAttempt(true);
			this.lastCommitStatus = "rejected";
			throw error;
		}
		this.history.push(historyEntry);
		if (this.history.length > 500) {
			this.history.splice(0, this.history.length - 500);
		}
		this.redoStack = [];
		this.timelineRevision++;
		this.lastCommitStatus = "committed";
		this.notifyHistory();
		if (leftBehind > 0) for (const listener of this.lockedListeners) listener(leftBehind);
		if (audited) this.audit({ at: `do ${command.constructor.name}`, before: audited, afterCommand, after: finished, linkage });
		return command;
	}

	/** Test runs: the step's state, and the sound linkage kept with its clips. */
	private audit({
		at,
		before,
		afterCommand,
		after,
		linkage,
	}: {
		at: string;
		before: TimelineSnapshot | null;
		afterCommand: SceneTracks | null;
		after: TimelineSnapshot | null;
		linkage: LinkageMode;
	}): void {
		auditState({ editor: this.editor, at });
		if (linkage.enabled && before && afterCommand && after) {
			auditLinkedAudio({ before: before.tracks, afterCommand, after: after.tracks, kinds: linkage.kinds, at });
		}
	}

	push({ command }: { command: Command }): void {
		this.history.push({
			command,
			previousSelection: this.getSelectionSnapshot(),
			ids: [],
			// A pushed step is a finished snapshot (no ripple was run for it): redo must not add one either.
			ripple: { enabled: false, mainOnly: this.rippleMainTrackOnly },
			magnet: { before: this.isRippleEnabled, after: this.isRippleEnabled },
			sceneId: this.activeSceneId(),
		});
		this.redoStack = [];
		this.timelineRevision++;
		this.keepSelectionPresent();
		this.notifyHistory();
		if (timelineAuditOn()) auditState({ editor: this.editor, at: `push ${command.constructor.name}` });
	}

	/**
	 * Undo/redo became possible or impossible (a step done, undone, redone, the history cleared). The steps are
	 * recorded after the stores have notified, so a selector of `canUndo()` would read the old answer.
	 */
	subscribeHistory(listener: () => void): () => void {
		this.historyListeners.add(listener);
		return () => this.historyListeners.delete(listener);
	}

	/**
	 * The magnet set back by ⌘Z / ⇧⌘Z (O1): the timeline's button follows (EditorRuntimeBindings). Never a step of its
	 * own, and never a packing: the state it comes back with is the one that magnet made.
	 */
	onMagnetRestored(listener: (on: boolean) => void): () => void {
		this.magnetListeners.add(listener);
		return () => {
			this.magnetListeners.delete(listener);
		};
	}

	/**
	 * A step left items on locked tracks behind while the clips under them moved (blind3 rule 7): the timeline says so
	 * in one line (EditorRuntimeBindings). Called with how many.
	 */
	onLockedLeftBehind(listener: (count: number) => void): () => void {
		this.lockedListeners.add(listener);
		return () => {
			this.lockedListeners.delete(listener);
		};
	}

	/** Locked tracks as the command made them: the engine's ripple, packing and Linkage never move them (ripple/locked.ts). */
	private holdLocked({ before, made }: { before: SceneTracks | null; made: SceneTracks | null }): number {
		const after = this.getTracksOrNull();
		if (!before || !made || !after || after === before) return 0;
		const { tracks, leftBehind } = holdLockedTracks({ before, made, after });
		if (tracks !== after) this.editor.timeline.updateTracks(tracks);
		return leftBehind;
	}

	/** Markers ride with the film the step moved (ripple/markers.ts); returns what to keep with the step. */
	private rideMarkers({
		before,
		sceneId,
		bookmarksAtStart,
	}: {
		before: SceneTracks | null;
		sceneId: string | null;
		bookmarksAtStart: Bookmark[] | undefined;
	}): { before: Bookmark[]; after: Bookmark[] } | undefined {
		const scene = this.editor.scenes.getActiveSceneOrNull();
		// a step that moved the markers itself (a scene moved with its marks) is left as it made them
		if (!scene || !before || scene.id !== sceneId || !bookmarksAtStart?.length || scene.bookmarks !== bookmarksAtStart) return undefined;
		if (before.main.id !== scene.tracks.main.id) return undefined;
		const fps = this.editor.project.getActiveOrNull?.()?.settings.fps;
		const next = rideBookmarks({
			before: before.main,
			after: scene.tracks.main,
			bookmarks: bookmarksAtStart,
			frameTicks: fps ? (TICKS_PER_SECOND * fps.denominator) / fps.numerator : undefined,
		});
		if (!next) return undefined;
		this.setBookmarks(next);
		return { before: bookmarksAtStart, after: next };
	}

	private setBookmarks(bookmarks: Bookmark[]): void {
		const scene = this.editor.scenes.getActiveSceneOrNull();
		if (!scene || scene.bookmarks === bookmarks) return;
		this.editor.scenes.setScenes({ scenes: updateSceneInArray({ scenes: this.editor.scenes.getScenes(), sceneId: scene.id, updates: { bookmarks } }) });
	}

	private restoreMagnet(on: boolean | undefined): void {
		if (on === undefined || on === this.isRippleEnabled) return;
		this.isRippleEnabled = on;
		for (const listener of this.magnetListeners) listener(on);
	}

	private notifyHistory(): void {
		for (const listener of this.historyListeners) listener();
	}

	/** Called when undo/redo throws; the timeline is rolled back first. */
	onHistoryFailure(listener: HistoryFailureListener): () => void {
		this.failureListeners.add(listener);
		return () => this.failureListeners.delete(listener);
	}

	registerReactor(reactor: () => void): void {
		this.reactors.push(reactor);
	}

	undo(): void {
		if (this.history.length === 0) return;
		const entry = this.history.pop();
		if (entry) {
			const attempt = this.captureReplayState();
			let undone = false;
			let audited: TimelineSnapshot | null;
			try {
				this.openSceneOf(entry);
				audited = timelineAuditOn() ? snapshotTimeline(this.editor) : null;
				const playhead = this.editor.playback.getCurrentTime();
				entry.command.undo();
				undone = true;
				this.restoreFitted(entry.fitBefore);
				this.editor.selection.restoreSnapshot({ snapshot: entry.previousSelection });
				if (entry.markers) this.setBookmarks(entry.markers.before);
				this.restoreMagnet(entry.magnet?.before);
				this.keepSelectionPresent();
				this.keepPlayhead(entry, playhead);
			} catch (error) {
				// If undo itself finished, compensate non-timeline command effects as well.
				if (undone && this.editor.project.getSessionRevision() === attempt.session) {
					this.compensate(() => withStableIds({ ids: entry.ids, fn: () => entry.command.redo() }));
				}
				this.failReplay({ kind: "undo", error, attempt });
				return;
			}
			this.redoStack.push(entry);
			this.timelineRevision++;
			if (audited) {
				const at = `undo ${entry.command.constructor.name}`;
				if (entry.audit) {
					const below = this.history[this.history.length - 1]?.audit?.after;
					auditSame({ expected: below ? [entry.audit.before, below] : [entry.audit.before], actual: snapshotTimeline(this.editor), rule: "undo-exact", at, unlessMoved: { from: entry.audit.after, now: audited } });
				}
				auditState({ editor: this.editor, at });
			}
		}
		this.notifyHistory();
	}

	redo(): void {
		if (this.redoStack.length === 0) return;
		const entry = this.redoStack.pop();
		if (!entry) return;

		const attempt = this.captureReplayState();
		let replayed = false;
		let audited: TimelineSnapshot | null;
		let afterCommand: SceneTracks | null;
		let made: TimelineSnapshot | null;
		let historyEntry: CommandHistoryEntry;
		const linkage = entry.linkage ?? { enabled: false, kinds: [] };
		try {
			this.openSceneOf(entry);
			const tracksBefore = this.getTracksOrNull();
			const fitBefore = snapshotFitted(tracksBefore);
			const playhead = this.editor.playback.getCurrentTime();
			const ripple = entry.ripple ?? this.currentRipple();
			const beforeTracks = ripple.enabled ? tracksBefore : null;
			const previousSelection = this.getSelectionSnapshot();
			audited = timelineAuditOn() ? snapshotTimeline(this.editor) : null;
			const result = withStableIds({ ids: entry.ids, fn: () => entry.command.redo() });
			if (result?.status === "rejected" || result?.status === "unchanged") {
				throw new Error(`Command replay ${result.status}`);
			}
			replayed = true;
			const redone = this.getTracksOrNull();
			if (tracksBefore && redone && lockedTracksChanged(tracksBefore, redone).length > 0) {
				throw new Error("Command replay would edit a locked track");
			}
			afterCommand = audited ? redone : null;
			const fitEnded = endedByHand(tracksBefore, redone);
			this.applyRippleIfEnabled({ beforeTracks, ripple });
			this.packMainIfMagnet({ beforeTracks, ripple });
			this.applyLinkageIfEnabled({ beforeTracks: tracksBefore, linkage });
			this.separateIfOverlapping(tracksBefore);
			this.holdLocked({ before: tracksBefore, made: redone });
			if (entry.markers) this.setBookmarks(entry.markers.after);
			this.musicFollowsFilm(tracksBefore, fitEnded);
			const selectionOverride = this.applySelectionOverride(result);
			// Rule E: ⇧⌘Z gives back the selection the step left (not what was clicked between ⌘Z and ⇧⌘Z).
			if (entry.selectionAfter) this.editor.selection.restoreSnapshot({ snapshot: entry.selectionAfter });
			this.runReactors();
			this.keepSelectionPresent();
			this.keepPlayhead(entry, playhead);
			this.restoreMagnet(entry.magnet?.after);
			made = audited ? snapshotTimeline(this.editor) : null;
			historyEntry = {
				command: entry.command,
				previousSelection,
				selectionOverride,
				ids: entry.ids,
				ripple,
				linkage,
				magnet: entry.magnet,
				audit: audited && made ? { before: audited, after: made } : undefined,
				sceneId: entry.sceneId,
				markers: entry.markers,
				selectionAfter: entry.selectionAfter ?? this.getSelectionSnapshot(),
				fitBefore,
			};
		} catch (error) {
			if (replayed && this.editor.project.getSessionRevision() === attempt.session) {
				this.compensate(() => entry.command.undo());
			}
			this.failReplay({ kind: "redo", error, attempt });
			return;
		}
		this.history.push(historyEntry);
		this.timelineRevision++;
		this.notifyHistory();
		if (audited) {
			const at = `redo ${entry.command.constructor.name}`;
			if (entry.audit) auditSame({ expected: [entry.audit.after], actual: made, rule: "redo-exact", at, unlessMoved: { from: entry.audit.before, now: audited } });
			this.audit({ at, before: audited, afterCommand, after: made, linkage });
		}
	}

	/** Monotonic revision incremented on every committed history mutation (used to detect conflicts during async ops). */
	getRevision(): number {
		return this.timelineRevision;
	}

	/** How many steps ⌘Z can take back (Gaziyav AI undoes exactly its own turn). */
	depth(): number {
		return this.history.length;
	}

	latestCommand(): Command | null {
		return this.history.at(-1)?.command ?? null;
	}

	canUndo(): boolean {
		return this.history.length > 0;
	}

	canRedo(): boolean {
		return this.redoStack.length > 0;
	}

	clear(): void {
		this.history = [];
		this.redoStack = [];
		this.timelineRevision++;
		this.notifyHistory();
	}

	/**
	 * fit-film.ts); those the step moved or trimmed by hand leave the relation. Part of the step: ⌘Z gives them back.
	 */
	private musicFollowsFilm(before: SceneTracks | null, ended: string[]): void {
		const tracks = this.getTracksOrNull();
		if (!tracks || tracks === before) return;
		const next = followFilm(dropFit(tracks, ended));
		if (next !== tracks) this.editor.timeline.updateTracks(next);
	}

	private restoreFitted(snapshot: FitSnapshot | undefined): void {
		const tracks = this.getTracksOrNull();
		if (!tracks || !snapshot || snapshot.size === 0) return;
		const next = restoreFitted(tracks, snapshot);
		if (next !== tracks) this.editor.timeline.updateTracks(next);
	}

	/**
	 * Rule E: ⌘Z / ⇧⌘Z leave the playhead where the hand put it (a step that says it navigates excepted); a command whose
	 * undo seeked (to show what came back) no longer takes the playhead away.
	 */
	private keepPlayhead(entry: CommandHistoryEntry, playhead: ReturnType<EditorCore["playback"]["getCurrentTime"]>): void {
		if ((entry.command as { navigates?: boolean }).navigates) return;
		if (this.editor.playback.getCurrentTime() !== playhead) this.editor.playback.seek({ time: playhead });
	}

	/** A step can take away a selected clip (or move it to another track): the selection follows (SelectionManager.keepPresent). */
	private keepSelectionPresent(): void {
		const tracks = this.getTracksOrNull();
		if (tracks) this.editor.selection.keepPresent({ tracks });
	}

	private activeSceneId(): string | null {
		return this.editor.scenes.getActiveSceneOrNull()?.id ?? null;
	}

	/** CapCut: ⌘Z of a step made on another timeline opens that timeline and takes the step back there. */
	private openSceneOf(entry: CommandHistoryEntry): void {
		if (entry.sceneId) this.editor.scenes.returnTo({ sceneId: entry.sceneId });
	}

	private getTracksOrNull(): SceneTracks | null {
		return this.editor.scenes.getActiveSceneOrNull()?.tracks ?? null;
	}

	private restoreTracks(tracks: SceneTracks | null): void {
		if (!tracks || this.getTracksOrNull() === tracks) {
			return;
		}
		try {
			this.editor.timeline.updateTracks(tracks);
		} catch (restoreError) {
			console.error("[history] rollback failed", restoreError);
		}
	}

	/** A history step may touch many timelines (composition/paste), their selection, the
	 * magnet and current project metadata. Capture them before even navigating to the step. */
	private captureReplayState() {
		return {
			session: this.editor.project.getSessionRevision(),
			project: this.editor.project.getActiveOrNull(),
			scenes: this.editor.scenes.getScenes(),
			sceneId: this.activeSceneId(),
			tracks: this.getTracksOrNull(),
			selection: this.getSelectionSnapshot(),
			magnet: this.isRippleEnabled,
			playhead: this.editor.playback.getCurrentTime(),
		};
	}

	private compensate(fn: () => unknown): void {
		try { fn(); } catch (error) { console.error("[history] command compensation failed", error); }
	}

	private restoreReplayState(attempt: ReturnType<CommandManager["captureReplayState"]>): void {
		const restore = (fn: () => void) => {
			if (this.editor.project.getSessionRevision() !== attempt.session) return;
			try { fn(); } catch (error) { console.error("[history] replay rollback failed", error); }
		};
		restore(() => {
			if (this.editor.scenes.getScenes() !== attempt.scenes || this.activeSceneId() !== attempt.sceneId) {
				this.editor.scenes.setScenes({ scenes: attempt.scenes, activeSceneId: attempt.sceneId ?? undefined });
			}
		});
		restore(() => {
			if (attempt.project && this.editor.project.getActiveOrNull() !== attempt.project) this.editor.project.setActiveProject({ project: attempt.project });
		});
		restore(() => { if (this.activeSceneId() === attempt.sceneId) this.restoreTracks(attempt.tracks); });
		restore(() => this.editor.selection.restoreSnapshot({ snapshot: attempt.selection }));
		restore(() => this.restoreMagnet(attempt.magnet));
		restore(() => {
			if (this.editor.playback.getCurrentTime() !== attempt.playhead) this.editor.playback.seek({ time: attempt.playhead });
		});
	}

	private failReplay({ kind, error, attempt }: {
		kind: "undo" | "redo";
		error: unknown;
		attempt: ReturnType<CommandManager["captureReplayState"]>;
	}): void {
		if (this.editor.project.getSessionRevision() !== attempt.session) {
			this.reportFailure({ kind, error });
			return;
		}
		this.restoreReplayState(attempt);
		this.redoStack = [];
		// After a failed Undo, earlier commands describe a state we never reached.
		// Their old snapshots must not silently overwrite the still-applied edit.
		if (kind === "undo") this.history = [];
		this.timelineRevision++;
		this.reportFailure({ kind, error });
		this.notifyHistory();
	}

	private reportFailure(failure: {
		kind: "undo" | "redo";
		error: unknown;
	}): void {
		console.error(`[history] ${failure.kind} failed`, failure.error);
		for (const listener of this.failureListeners) {
			try {
				listener(failure);
			} catch {}
		}
	}

	private getSelectionSnapshot(): EditorSelectionSnapshot {
		return this.editor.selection.getSnapshot();
	}

	private applySelectionOverride(
		result: CommandResult | undefined,
	): EditorSelectionSnapshot | undefined {
		if (!result?.selection) {
			return undefined;
		}
		return this.editor.selection.applySelectionPatch({
			patch: result.selection,
		});
	}

	private runReactors(): void {
		for (const reactor of this.reactors) {
			reactor();
		}
	}

	private currentRipple(): RippleMode {
		return { enabled: this.isRippleEnabled, mainOnly: this.rippleMainTrackOnly };
	}

	/**
	 * The magnet keeps the main track packed after a step that changed it (packMainTrack): no gap, no two clips at
	 * once. The ripple only closes what a step vacated; a clip that got longer (a slower speed) overlapped the next.
	 */
	private packMainIfMagnet({ beforeTracks, ripple }: { beforeTracks: SceneTracks | null; ripple: RippleMode }): void {
		if (!ripple.enabled || !beforeTracks) return;
		const tracks = this.getTracksOrNull();
		if (!tracks || tracks.main === beforeTracks.main) return;
		const known = new Set(beforeTracks.main.elements.map((element) => element.id));
		const fresh = new Set(tracks.main.elements.filter((element) => !known.has(element.id)).map((element) => element.id));
		const packed = packMainTrack({ tracks, fresh });
		if (packed !== tracks) this.editor.timeline.updateTracks(packed);
	}

	/**
	 * No two items at once on a track (separateOverlaps): an item the step placed or moved over another — a sound
	 * linkage carried along with its clip — goes to a free track of its kind.
	 */
	private separateIfOverlapping(before: SceneTracks | null): void {
		const tracks = this.getTracksOrNull();
		if (!tracks || !before) return;
		const settled = separateMovedOverlaps({ before, tracks });
		if (settled !== tracks) this.editor.timeline.updateTracks(settled);
	}

	/** Items over a main-track clip follow it (moved by the edit or its ripple) or go with it (deleted). */
	private applyLinkageIfEnabled({ beforeTracks, linkage }: { beforeTracks: SceneTracks | null; linkage: LinkageMode }): void {
		if (!beforeTracks) return;
		const afterTracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!afterTracks || afterTracks === beforeTracks) return;
		// Linkage off: only the captions follow (a transcript never leaves its speech); the rest stays as the edit left it.
		const linked = applyLinkage({ before: beforeTracks, after: afterTracks, kinds: new Set(linkage.enabled ? linkage.kinds : []) });
		if (linked !== afterTracks) this.editor.timeline.updateTracks(linked);
	}

	private applyRippleIfEnabled({
		beforeTracks,
		ripple,
	}: {
		beforeTracks: SceneTracks | null;
		ripple: RippleMode;
	}): void {
		if (!ripple.enabled || !beforeTracks) {
			return;
		}

		const afterTracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!afterTracks) {
			return;
		}
		const adjustments = computeRippleAdjustments({
			beforeTracks,
			afterTracks,
		}).filter(
			(adjustment) =>
				!ripple.mainOnly || adjustment.trackId === afterTracks.main.id,
		);
		if (adjustments.length === 0) {
			return;
		}

		// Titles and the rest over the main clips follow through Linkage (applyLinkageIfEnabled), as its settings say.
		const tracksWithRipple = applyRippleAdjustments({
			followText: false,
			tracks: afterTracks,
			adjustments,
		});
		this.editor.timeline.updateTracks(tracksWithRipple);
	}
}
