// AI generations (pictures, video, sound on fal — src/cloud/client.ts usePoint) in the one job model: each is the job
// `ai:<id>` — queued (it breathes), then its percent, cancel, a failure with retry, durable on disk. The Generate tab's card
// is its placeholder (it reads the same generation); one Claude started (quiet: it lands in Media and on the timeline by
// itself) also has a Media placeholder that the result takes the place of (cloud/client.ts importResult: the same id).
import { importStarted, newPointVariant, type PointInput, type PointJob, readPointJob, resultMediaId, resultToMedia, retryImport, usePoint } from "@/cloud/client";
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

export function retryPointJobInCenter(job: PointJob) {
	const id = jobId(job);
	const fail = (message: string) => {
		jobCenter.fail(id, message);
		jobCenter.update(id, { retry: () => void retryPointJobInCenter(job) });
	};
	jobCenter.update(id, { status: "running", queued: true, retry: undefined, message: undefined });
	return (job.terminal ? newPointVariant(job) : usePoint.getState().retry(job.id)).then((next) => {
		if (!next) fail(job.error || "The generation failed");
		else if (next.id !== job.id) jobCenter.remove(id);
	}, (error: unknown) => {
		fail(error instanceof Error && error.name !== "AbortError" ? error.message : job.error || "The generation failed");
	});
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
				retry: undefined,
				message: undefined,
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
			if (j.input) jobCenter.update(id, { retry: () => void retryPointJobInCenter(j) });
		}
	}
}

registerResumer("ai", {
	resume: (record) => {
		const restored = pointJobFromRecord(record);
		if (!restored || usePoint.getState().jobs.some((job) => job.id === restored.id)) return;
		usePoint.setState(({ jobs }) => ({ jobs: [restored, ...jobs] }));
		void usePoint.getState().poll(restored.id);
	},
	retry: (r) => retryAi(r),
});

type SavedPointJob = { input?: PointInput; projectId?: string; sceneId?: string; take?: string; cost?: number };

function pointJobFromRecord(record: DurableRecord): PointJob | undefined {
	const id = record.resume.jobId;
	if (typeof id !== "string" || !id) return;
	const saved = record.resume as SavedPointJob;
	const media = record.place?.media;
	return {
		id, input: saved.input, backend: saved.input?.backend,
		kind: saved.input?.kind ?? media?.type ?? "image", model: saved.input?.model ?? "", prompt: saved.input?.prompt ?? record.title,
		projectId: saved.projectId ?? record.target.projectId, sceneId: saved.sceneId, take: saved.take, cost: saved.cost ?? 0,
		state: record.state === "queued" ? "queued" : "running", progress: (record.progress ?? 0) * 100, at: record.startedAt,
		files: [], error: null, quiet: !!media, duration: media?.duration,
	};
}

/**
 * Retry restores the same take. A finished generation only needs its Media result to be recovered.
 */
export async function retryAi(r: DurableRecord) {
	const restored = pointJobFromRecord(r);
	let known = usePoint.getState().jobs.find((j) => j.id === restored?.id);
	if (!known && restored) {
		const status = await readPointJob(restored.id, AbortSignal.timeout(12_000));
		known = { ...restored, ...status, id: restored.id };
		usePoint.setState(({ jobs }) => ({ jobs: [known!, ...jobs.filter((job) => job.id !== restored.id)] }));
	}
	if (known?.state === "succeeded" && known.files.length) return resultToMedia(known);
	if (known && active(known)) return known;
	if (known?.terminal && known.input) {
		const replacement = await newPointVariant(known);
		if (!replacement) throw new DOMException("Generation was not started.", "AbortError");
		return replacement;
	}
	if (known?.input) return usePoint.getState().retry(known.id);
	const saved = r.resume as SavedPointJob;
	if (saved.input) return usePoint.getState().start(saved.input, {
		retry: true,
		projectId: known?.projectId ?? saved.projectId,
		sceneId: known?.sceneId ?? saved.sceneId,
		take: known?.take ?? saved.take,
		...(saved.input.backend === "wavespeed" ? { allowed: known?.cost ?? saved.cost } : { confirmModal: true }),
	});
	throw new Error("This generation can't be repeated: start it again from the form.");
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
	// One editor-wide schedule. A slow read is shared for its own ID while other generations keep advancing.
	const refresh = () => {
		const state = usePoint.getState();
		if (state.jobs.some(active)) void state.poll();
	};
	refresh();
	window.setInterval(refresh, 2000);
}
