// AI generations (pictures, video, sound on fal — src/cloud/client.ts usePoint) in the one job model: each is the job
// `ai:<id>` — queued (it breathes), then its percent, cancel, a failure with retry, durable on disk. The Generate tab's card
// is its placeholder (it reads the same generation); one Claude started (quiet: it lands in Media and on the timeline by
// itself) also has a Media placeholder that the result takes the place of (cloud/client.ts importResult: the same id).
import { importStarted, type PointJob, resultMediaId, resultToMedia, retryImport, usePoint } from "@/cloud/client";
import { type DurableRecord, registerResumer } from "./durable";
import { jobCenter, useJobsStore } from "./store";

/** The Media id a generation's result lands under (its placeholder's). */
export const aiAssetId = (jobId: string): string => resultMediaId(jobId);

const jobId = (j: PointJob) => `ai:${j.id}`;
const active = (j: PointJob) => j.state === "queued" || j.state === "running";

/**
 * A quiet generation (Gaziyav AI places its result itself) whose import never came — the agent's call was stopped
 * before it — must not stay «running» for ever with its Media tile breathing: after a while it comes back as failed,
 * and Retry only brings the result in. An import that was asked for is left alone (it ends the job, or fails it).
 */
const QUIET_IMPORT_GRACE_MS = 90_000;
const watched = new Map<string, ReturnType<typeof setTimeout>>();

export function watchQuietImport({ id, job, graceMs = QUIET_IMPORT_GRACE_MS }: { id: string; job: PointJob; graceMs?: number }) {
	if (watched.has(id)) return;
	const timer = setTimeout(() => {
		watched.delete(id);
		const mine = useJobsStore.getState().jobs.find((j) => j.id === id);
		if (!mine || mine.status !== "running" || importStarted({ jobId: job.id })) return;
		jobCenter.fail(id, "The result is ready but wasn't added to Media. Retry adds it — nothing is charged again.");
		jobCenter.update(id, { retry: () => retryImport({ job }) });
	}, graceMs);
	watched.set(id, timer);
}

function sync(list: PointJob[]) {
	const jobs = useJobsStore.getState().jobs;
	for (const j of list) {
		const id = jobId(j);
		const mine = jobs.find((x) => x.id === id);
		if (active(j)) {
			const type = j.kind === "audio" ? "audio" : j.kind === "video" ? "video" : "image";
			jobCenter.upsert(id, {
				kind: j.kind === "audio" ? "voice" : "other",
				title: j.prompt.trim().slice(0, 60) || "AI",
				tab: j.quiet ? "media" : undefined,
				status: "running",
				queued: j.state === "queued",
				progress: j.state === "queued" ? undefined : Math.max(0, Math.min(1, (j.progress ?? 0) / 100)),
				startedAt: j.at,
				cancel: () => void usePoint.getState().cancel(j.id).catch(() => {}),
				resume: { type: "ai", jobId: j.id, ...(j.input ? { input: j.input } : {}), projectId: j.projectId, sceneId: j.sceneId, take: j.take, cost: j.cost },
				...(j.quiet
				? { place: { media: { assetId: aiAssetId(j.id), projectId: j.projectId, name: `${j.prompt.trim().slice(0, 40) || "AI"}`, type, origin: "result" as const, duration: j.duration } } }
					: {}),
			});
			continue;
		}
		if (!mine || mine.status !== "running") continue;
		if (j.state === "succeeded") {
			// Claude's lands in Media through importResult (which ends the job); the Generate tab's is on its card.
			if (j.quiet) {
				jobCenter.update(id, { queued: false, progress: 0.97, cancel: undefined });
				watchQuietImport({ id, job: j });
			} else jobCenter.finish(id, j.prompt.trim().slice(0, 60));
		} else if (j.error === "Cancelled") jobCenter.cancelled(id);
		else {
			jobCenter.fail(id, j.error || "The generation failed");
			if (j.input && !j.quiet)
				jobCenter.update(id, {
					// The tile stays until the new take has really started (the owner, 28.11: Retry made the tile vanish
					// as if × was pressed — the retry failed silently after the tile was already removed): it shows
					// «starting» meanwhile, and a refused retry comes back on the same tile with its reason.
					retry: () => {
						jobCenter.update(id, { status: "running", progress: 0, retry: undefined, message: undefined } as never);
						void usePoint
							.getState()
							.retry(j.id)
							.then(() => jobCenter.remove(id))
							.catch((err: unknown) => jobCenter.fail(id, err instanceof Error ? err.message : String(err || "The generation failed")));
					},
				});
		}
	}
}

registerResumer("ai", {
	// This run (the page reloaded): the generations list is kept and polled — its mirror carries on by itself.
	resume: () => {},
	// An earlier run: the server no longer knows it; Retry asks for it again (the user's own press, a new charge) —
	// unless the generation itself had finished: its result is still on this Mac, and Retry only brings it into Media.
	retry: (r) => retryAi(r),
});

/**
 * Retry restores the same take. A finished generation only needs its Media result to be recovered.
 */
export function retryAi(r: DurableRecord) {
	const jobId = typeof r.resume.jobId === "string" ? r.resume.jobId : undefined;
	const known = jobId ? usePoint.getState().jobs.find((j) => j.id === jobId) : undefined;
	if (known?.state === "succeeded" && known.files.length) return resultToMedia(known);
	if (known?.input) return usePoint.getState().retry(known.id);
	const saved = r.resume as { input?: Parameters<ReturnType<typeof usePoint.getState>["start"]>[0]; projectId?: string; sceneId?: string; take?: string; cost?: number };
	if (saved.input) return usePoint.getState().start(saved.input, {
		retry: true,
		projectId: known?.projectId ?? saved.projectId,
		sceneId: known?.sceneId ?? saved.sceneId,
		take: known?.take ?? saved.take,
		...(saved.input.backend === "wavespeed" ? { allowed: known?.cost ?? saved.cost } : {}),
	});
}

// A local model's download (ondevice/client.ts requireModel, craft B): a reload re-attaches to the server's running job;
// after a kill it comes back failed with ↻, which resumes from the bytes on disk (HTTP Range) — never by itself.
const wantModel = (r: { resume: Record<string, unknown> }) =>
	void import("@/ondevice/client")
		.then(({ requireModel }) => requireModel(r.resume.model as Parameters<typeof requireModel>[0]))
		.catch(() => {});
registerResumer("ondevice-model", { resume: wantModel, retry: wantModel });

let started = false;

/** Once per page: generations follow the job model (and their placeholders). */
export function startPointJobSource() {
	if (started || typeof window === "undefined") return;
	started = true;
	sync(usePoint.getState().jobs);
	usePoint.subscribe((s, prev) => {
		if (s.jobs !== prev.jobs) sync(s.jobs);
	});
	// The percent keeps moving wherever the user is (the Generate tab polls only while it is open).
	let polling = false;
	window.setInterval(() => {
		if (polling || !usePoint.getState().jobs.some(active)) return;
		polling = true;
		void usePoint
			.getState()
			.poll()
			.finally(() => {
				polling = false;
			});
	}, 2000);
}
