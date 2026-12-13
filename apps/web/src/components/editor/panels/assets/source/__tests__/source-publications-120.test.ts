import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { SourceTransportSnapshot } from "../source-controller";

type StoreModule = typeof import("../source-store");
type ControllerModule = typeof import("../source-controller");
let useSourceStore: StoreModule["useSourceStore"];
let createSourceTransportController: ControllerModule["createSourceTransportController"];
let createSourceRangeDragController: ControllerModule["createSourceRangeDragController"];

beforeAll(async () => {
	await installOpenCutWasm();
	({ useSourceStore } = await import("../source-store"));
	({ createSourceTransportController, createSourceRangeDragController } = await import("../source-controller"));
});

const before = process.env.SOURCE_PUBLICATION_PHASE === "before";

class MediaProbe {
	private position = 0;
	duration = 12;
	paused = true;
	ended = false;
	playbackRate = 1;
	error = null;
	writes: number[] = [];
	pauses = 0;
	loads = 0;
	get currentTime() { return this.position; }
	set currentTime(value: number) { this.position = value; this.writes.push(value); }
	nativeTime(value: number) { this.position = value; }
	play() { this.paused = false; return Promise.resolve(); }
	pause() { this.paused = true; this.pauses += 1; }
	load() { this.loads += 1; }
}

class Clock {
	callbacks = new Map<number, (time: number) => void>();
	next = 1;
	time = 1000;
	raf = (callback: (time: number) => void) => {
		const id = this.next++;
		this.callbacks.set(id, callback);
		return id;
	};
	caf = (id: number) => { this.callbacks.delete(id); };
	tick() {
		this.time += 16;
		const batch = [...this.callbacks.values()];
		this.callbacks.clear();
		for (const callback of batch) callback(this.time);
	}
}

function state() {
	const current = useSourceStore.getState();
	return {
		assetId: current.assetId,
		time: current.time,
		playing: current.playing,
		mode: current.transportMode,
		scope: current.playbackScope,
		rate: current.rate,
		diagnostics: current.diagnostics && { ...current.diagnostics },
	};
}

function semanticSnapshot(snapshot: SourceTransportSnapshot) {
	return { ...snapshot, diagnostics: { ...snapshot.diagnostics } };
}

test("source subscribers skip repeated values while real transport and source-range callbacks retain their timing", async () => {
	const clock = new Clock();
	const media = new MediaProbe();
	const asset = { id: "publication-source-a", name: "synthetic.mp4", type: "video" as const, duration: 12, fps: 25 };
	useSourceStore.getState().open(asset.id);
	const snapshots: SourceTransportSnapshot[] = [];
	const controller = createSourceTransportController({
		asset,
		hasSourceUrl: true,
		getMedia: () => media,
		raf: clock.raf,
		caf: clock.caf,
		now: () => clock.time,
		onUpdate: (snapshot) => snapshots.push(semanticSnapshot(snapshot)),
	});
	const records: Record<string, unknown>[] = [];
	let notifications: ReturnType<typeof state>[] = [];
	const unsubscribe = useSourceStore.subscribe(() => notifications.push(state()));
	const measure = async (name: string, action: () => unknown | Promise<unknown>) => {
		const initial = state();
		notifications = [];
		const snapshotStart = snapshots.length;
		const writeStart = media.writes.length;
		const pauseStart = media.pauses;
		const loadStart = media.loads;
		const result = await action();
		let last = JSON.stringify(initial);
		const changed: ReturnType<typeof state>[] = [];
		for (const entry of notifications) {
			const next = JSON.stringify(entry);
			if (next !== last) changed.push(entry);
			last = next;
		}
		const record = {
			name,
			notifications: notifications.length,
			changed,
			final: state(),
			mediaWrites: media.writes.slice(writeStart),
			pauseCalls: media.pauses - pauseStart,
			loadCalls: media.loads - loadStart,
			snapshots: snapshots.slice(snapshotStart),
			pendingFrames: clock.callbacks.size,
		};
		records.push(record);
		return { ...record, result };
	};

	try {
		const seek = await measure("paused changed seek", () => controller.seek(1.2));
		expect(seek.notifications).toBe(before ? 6 : 1);
		expect(seek.changed.length).toBe(1);
		expect(seek.mediaWrites).toEqual([1.2]);
		expect(seek.pauseCalls).toBe(1);
		expect(seek.snapshots.length).toBe(2);
		expect(seek.final.time).toBe(1.2);

		const equalSeek = await measure("paused equal seek", () => controller.seek(1.2));
		expect(equalSeek.notifications).toBe(before ? 6 : 0);
		expect(equalSeek.changed).toEqual([]);
		expect(equalSeek.mediaWrites).toEqual([1.2]);
		expect(equalSeek.pauseCalls).toBe(1);
		expect(equalSeek.snapshots.length).toBe(2);

		media.nativeTime(1.24);
		const nativeTime = await measure("native timeupdate changed", () => controller.onTimeUpdate());
		expect(nativeTime.notifications).toBe(before ? 3 : 1);
		expect(nativeTime.final.time).toBe(1.24);
		const equalTime = await measure("native timeupdate equal", () => controller.onTimeUpdate());
		expect(equalTime.notifications).toBe(before ? 3 : 0);
		const seeked = await measure("native seeked equal", () => controller.onSeeked());
		expect(seeked.notifications).toBe(before ? 3 : 0);

		const play = await measure("play and native play before promise resolution", () => {
			controller.play();
			controller.onMediaPlay();
		});
		expect(play.final.mode).toBe("forward");
		expect(play.final.playing).toBe(true);
		expect(play.final.rate).toBe(1);
		expect(play.pendingFrames).toBe(1);
		media.nativeTime(1.28);
		const frame = await measure("forward advanced frame", () => clock.tick());
		expect(frame.notifications).toBe(before ? 3 : 1);
		expect(frame.final.time).toBe(1.28);
		expect(frame.mediaWrites).toEqual([]);
		const equalFrame = await measure("forward unchanged media frame", () => clock.tick());
		expect(equalFrame.notifications).toBe(before ? 3 : 0);
		expect(equalFrame.snapshots.length).toBe(1);

		const stop = await measure("stop", () => controller.stop());
		expect(stop.notifications).toBe(before ? 3 : 1);
		expect(stop.final.playing).toBe(false);
		expect(stop.final.mode).toBe("stopped");
		expect(stop.pendingFrames).toBe(0);
		const equalStop = await measure("already stopped", () => controller.stop());
		expect(equalStop.notifications).toBe(before ? 3 : 0);
		expect(equalStop.pauseCalls).toBe(1);

		const failed = await measure("decode error", () => controller.onMediaError(undefined, { code: 3 }));
		expect(failed.final.diagnostics?.status).toBe("failed");
		expect(failed.final.diagnostics?.errorKind).toBe("decode");
		const repeatedError = await measure("same decode error", () => controller.onMediaError(undefined, { code: 3 }));
		expect(repeatedError.notifications).toBe(before ? 3 : 0);
		const retry = await measure("retry", () => controller.retry());
		expect(retry.result).toBe(true);
		expect(retry.loadCalls).toBe(1);
		expect(retry.final.diagnostics?.status).toBe("recovering");
		const repeatedRetry = await measure("retry while recovering", () => controller.retry());
		expect(repeatedRetry.result).toBe(false);
		expect(repeatedRetry.notifications).toBe(0);
		const oldToken = controller.getRequestToken() - 1;
		const staleEvent = await measure("stale media token", () => {
			controller.onTimeUpdate(oldToken, 11);
			controller.onMediaError(oldToken, { code: 4 });
		});
		expect(staleEvent.notifications).toBe(0);
		expect(staleEvent.final.time).toBe(1.28);
		await measure("canplay after retry", () => controller.onCanPlay());

		const scrub = createSourceRangeDragController({
			getAsset: () => asset,
			getDuration: () => asset.duration,
			getTime: () => controller.getSnapshot().time,
			getPersistedMarks: () => undefined,
			commitMarks: () => {},
			onSeek: (seconds) => controller.seek(seconds),
		});
		const barRect = { left: 0, width: 120 };
		const scrubbed = await measure("scrub including duplicate pointer and final release coordinate", () => {
			scrub.pointerDown({ pointerId: 1, clientX: 20, barRect, kind: "scrub" });
			scrub.pointerMove({ pointerId: 1, clientX: 60, barRect });
			scrub.pointerMove({ pointerId: 1, clientX: 60, barRect });
			scrub.pointerUp({ pointerId: 1, clientX: 99, barRect });
		});
		expect(scrubbed.notifications).toBe(before ? 24 : 3);
		expect(scrubbed.mediaWrites).toEqual([2, 6, 6, 9.899999999999999]);
		expect(scrubbed.final.time).toBeCloseTo(9.9, 10);
		expect(scrubbed.snapshots.length).toBe(8);
		expect(scrub.isDragging()).toBe(false);
		const cancelled = await measure("scrub Escape restores exact origin", () => {
			scrub.pointerDown({ pointerId: 2, clientX: 30, barRect, kind: "scrub" });
			scrub.pointerMove({ pointerId: 2, clientX: 80, barRect });
			expect(scrub.escape()).toBe(true);
		});
		expect(cancelled.notifications).toBe(before ? 18 : 3);
		expect(cancelled.final.time).toBe(scrubbed.final.time);
		expect(cancelled.mediaWrites).toEqual([3, 8, scrubbed.final.time]);

		const commits: unknown[] = [];
		const trim = createSourceRangeDragController({
			getAsset: () => asset,
			getDuration: () => 12,
			getTime: () => controller.getSnapshot().time,
			getPersistedMarks: () => ({ in: 1, out: 5 }),
			commitMarks: (id, marks) => commits.push({ id, marks }),
			onSeek: (seconds) => controller.seek(seconds),
		});
		const trimmed = await measure("trim keeps transient preview and commits final pointer coordinate", () => {
			trim.pointerDown({ pointerId: 3, clientX: 10, barRect, kind: "trim-in" });
			trim.pointerMove({ pointerId: 3, clientX: 15, barRect });
			expect(commits).toEqual([]);
			trim.pointerUp({ pointerId: 3, clientX: 20, barRect });
		});
		expect(trimmed.notifications).toBe(0);
		expect(trimmed.mediaWrites).toEqual([]);
		expect(commits).toEqual([{ id: asset.id, marks: { in: 2, out: 5 } }]);

		await measure("play before ended", () => controller.play());
		media.nativeTime(12);
		await measure("final frame", () => clock.tick());
		const ended = await measure("ended", () => controller.onEnded());
		expect(ended.final.time).toBe(12);
		expect(ended.final.playing).toBe(false);
		expect(ended.pendingFrames).toBe(0);

		useSourceStore.getState().open("publication-source-b");
		const switched = await measure("old asset setters and callbacks after switch", () => {
			useSourceStore.getState().setAssetTime(asset.id, 7);
			useSourceStore.getState().setTransport({ assetId: asset.id, mode: "forward" });
			useSourceStore.getState().setDiagnostics({ assetId: asset.id, requestToken: 99, status: "failed" });
			controller.dispose();
			controller.onTimeUpdate(undefined, 11);
		});
		expect(switched.notifications).toBe(0);
		expect(switched.final.assetId).toBe("publication-source-b");
		expect(switched.final.time).toBe(0);
		expect(switched.final.playing).toBe(false);
		expect(switched.pendingFrames).toBe(0);

		const evidence = process.env.SOURCE_PUBLICATION_EVIDENCE;
		if (evidence) {
			await Bun.write(evidence, JSON.stringify({
				phase: before ? "before" : "after",
				testKind: "actual controller and Zustand; controlled media and clock; no browser",
				records,
			}, null, 2) + "\n");
		}
		console.log(JSON.stringify({
			phase: before ? "before" : "after",
			cases: records.map(({ name, notifications }) => ({ name, notifications })),
		}));
	} finally {
		unsubscribe();
		controller.dispose();
		useSourceStore.getState().close();
	}
});

test("pending mode, selection scope, rate and immutable diagnostic revisions still reach source subscribers", () => {
	const assetId = "publication-fields";
	useSourceStore.getState().open(assetId);
	let calls = 0;
	const unsubscribe = useSourceStore.subscribe(() => { calls += 1; });
	const apply = (action: () => void) => { calls = 0; action(); return calls; };
	try {
		const store = useSourceStore.getState();
		expect(apply(() => store.setTransport({ assetId, mode: "pending", scope: "selection", rate: 2 }))).toBe(1);
		expect(state()).toMatchObject({ playing: false, mode: "pending", scope: "selection", rate: 2 });
		expect(apply(() => store.setTransport({ assetId, mode: "pending", scope: "selection", rate: 2 }))).toBe(before ? 1 : 0);
		expect(apply(() => store.setTransport({ assetId, mode: "stopped" }))).toBe(1);
		expect(state()).toMatchObject({ playing: false, mode: "stopped", scope: "selection", rate: 0 });
		expect(apply(() => store.setTransport({ assetId, mode: "stopped", scope: "free" }))).toBe(1);
		expect(state().scope).toBe("free");
		expect(apply(() => store.setTransport({ assetId, mode: "forward" }))).toBe(1);
		expect(state()).toMatchObject({ playing: true, mode: "forward", rate: 1 });
		expect(apply(() => store.setTransport({ assetId, mode: "forward", rate: 4 }))).toBe(1);
		expect(state().rate).toBe(4);
		expect(apply(() => store.setTransport({ assetId, mode: "reverse" }))).toBe(1);
		expect(state()).toMatchObject({ playing: true, mode: "reverse", rate: 4 });

		const diagnostic = { assetId, requestToken: 3, status: "ready" as const };
		expect(apply(() => store.setDiagnostics(diagnostic))).toBe(1);
		expect(apply(() => store.setDiagnostics(diagnostic))).toBe(before ? 1 : 0);
		const loading = { ...diagnostic, requestToken: 4, status: "loading" as const };
		expect(apply(() => store.setDiagnostics(loading))).toBe(1);
		expect(state().diagnostics).toEqual(loading);
		expect(apply(() => store.setDiagnostics({ ...diagnostic, status: "failed" }))).toBe(0);
		expect(state().diagnostics).toEqual(loading);
		const failure = { ...loading, status: "failed" as const, errorKind: "decode" as const, message: "First report" };
		expect(apply(() => store.setDiagnostics(failure))).toBe(1);
		expect(apply(() => store.setDiagnostics({ ...failure, message: "Updated report" }))).toBe(1);
		expect(state().diagnostics?.message).toBe("Updated report");
		expect(apply(() => store.setDiagnostics(null))).toBe(1);
		expect(apply(() => store.setDiagnostics(null))).toBe(0);
	} finally {
		unsubscribe();
		useSourceStore.getState().close();
	}
});

test("a stalled source can retry without an old deadline stopping the next attempt", () => {
	const media = new MediaProbe();
	const asset = { id: "stalled", name: "silent.mov", type: "video" as const, duration: 12, fps: 25 };
	useSourceStore.getState().open(asset.id);
	const ctrl = createSourceTransportController({ asset, hasSourceUrl: true, getMedia: () => media });
	try {
		const stale = ctrl.getRequestToken();
		ctrl.onLoadTimeout(stale);
		expect(ctrl.getSnapshot().diagnostics.status).toBe("failed");
		expect(media.paused).toBe(true);
		expect(ctrl.retry()).toBe(true);
		ctrl.onLoadTimeout(stale);
		expect(ctrl.getSnapshot().diagnostics.status).toBe("recovering");
		ctrl.onCanPlay();
		ctrl.onLoadTimeout(ctrl.getRequestToken());
		expect(ctrl.getSnapshot().diagnostics.status).toBe("ready");
	} finally {
		ctrl.dispose();
		useSourceStore.getState().close();
	}
});
