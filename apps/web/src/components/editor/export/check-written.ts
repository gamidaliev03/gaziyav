// The written export is looked at before «Done» (app/api/export/verify): distinguishes verified, invalid, and
// inconclusive deliveries so a failed/unavailable check never gets promoted into verified.
import { t } from "@/i18n";

export type VerificationState = "written-unchecked" | "verifying" | "verified" | "invalid" | "inconclusive";

export type DeliveryVerificationStatus = "verified" | "invalid" | "inconclusive";

export interface WrittenExportDiscrepancy {
	field: string;
	expected: unknown;
	actual: unknown;
	message: string;
}

export type StreamContract = boolean | "require" | "forbid" | "unspecified";

export type WrittenExportExpectation = {
	seconds?: number;
	fps?: number | null;
	fpsNum?: number | null;
	fpsDen?: number | null;
	cfr?: boolean;
	audio?: StreamContract;
	video?: StreamContract;
	format?: string;
	codec?: string;
	width?: number | null;
	height?: number | null;
	alpha?: boolean;
	kind?: "video" | "audio" | "gif" | "still";
	animated?: boolean;
	expectedFrames?: number | null;
	sampleRate?: number | null;
	channels?: number | null;
	artifactId?: string;
};

export interface WrittenExportResult {
	status: DeliveryVerificationStatus;
	problem: string | null;
	verified: boolean;
	reason?: string;
	discrepancies?: WrittenExportDiscrepancy[];
	proofId?: string;
}

const AUDIO = /^(mp3|wav|m4a|aac|ogg|flac|opus)$/i;
const SERVER_DEADLINE_MS = 90_000;
const CLIENT_TIMEOUT_MS = 100_000;

export async function checkWrittenExport(file: string, expect: WrittenExportExpectation | undefined): Promise<string | null> {
	return (await lookAtWrittenExport(file, expect)).problem;
}

function buildVerifyPayload(file: string, expect: WrittenExportExpectation | undefined) {
	const audioRequired = expect?.audio === true || expect?.audio === "require";
	const isAudioOnly = expect?.kind === "audio" || expect?.video === false || expect?.video === "forbid" || Boolean(expect && (AUDIO.test(expect.format ?? "") || (expect.width == null && expect.fps == null && audioRequired && expect.kind !== "gif" && expect.kind !== "still")));
	const isGif = expect?.kind === "gif" || expect?.format?.toLowerCase() === "gif" || /\.gif$/i.test(file);
	const audioContract = expect?.audio !== undefined ? expect.audio : (isGif ? false : undefined);
	const videoContract = expect?.video !== undefined ? expect.video : !isAudioOnly;
	return {
		file,
		...(expect?.artifactId ? { artifactId: expect.artifactId } : {}),
		expect: {
			seconds: expect?.seconds ?? 0,
			fps: expect?.fps ?? null,
			...(expect?.fpsNum && expect?.fpsDen ? { fpsNum: expect.fpsNum, fpsDen: expect.fpsDen } : {}),
			...(typeof expect?.cfr === "boolean" ? { cfr: expect.cfr } : {}),
			...(audioContract !== undefined ? { audio: audioContract } : {}),
			video: videoContract,
			...(expect?.alpha ? { alpha: true } : {}),
			...(expect?.kind ? { kind: expect.kind } : isGif ? { kind: "gif" as const } : isAudioOnly ? { kind: "audio" as const } : {}),
			...(expect?.format ? { format: expect.format } : {}),
			...(expect?.codec ? { codec: expect.codec } : {}),
			...(expect?.width ? { width: expect.width } : {}),
			...(expect?.height ? { height: expect.height } : {}),
			...(expect?.animated !== undefined ? { animated: expect.animated } : isGif ? { animated: true } : {}),
			...(expect?.expectedFrames ? { expectedFrames: expect.expectedFrames } : {}),
			...(expect?.sampleRate ? { sampleRate: expect.sampleRate } : {}),
			...(expect?.channels ? { channels: expect.channels } : {}),
			deadlineMs: SERVER_DEADLINE_MS,
		},
	};
}

/**
 * Looks at a written export and returns a typed tri-state outcome:
 * - `verified`: server probed & decoded the file and every contract check passed.
 * - `invalid`: server probed/decoded the file and found a concrete defect or mismatch.
 * - `inconclusive`: verification could not complete (5xx, timeout, invalid JSON, missing ffprobe/ffmpeg).
 *   Never promoted to `verified`; alpha deliveries surface an explicit alpha verification problem.
 */
export async function lookAtWrittenExport(
	file: string,
	expect: WrittenExportExpectation | undefined,
	options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<WrittenExportResult> {
	const fetchFn = options.fetchImpl ?? fetch;
	const timeoutMs = options.timeoutMs ?? CLIENT_TIMEOUT_MS;
	const inconclusive = (reason: string): WrittenExportResult => ({
		status: "inconclusive",
		problem: expect?.alpha ? t("the alpha channel couldn't be verified") : null,
		verified: false,
		reason,
	});
	try {
		const res = await fetchFn("/api/export/verify", {
			method: "POST",
			headers: { "Content-Type": "application/json", "x-studio": "1" },
			body: JSON.stringify(buildVerifyPayload(file, expect)),
			signal: AbortSignal.timeout(timeoutMs),
		});
		if (!res.ok) return inconclusive(`verification endpoint returned HTTP ${res.status}`);
		let r: {
			ok?: boolean;
			status?: DeliveryVerificationStatus;
			reason?: string;
			proofId?: string;
			streams?: { alpha?: boolean };
			problems?: { text: string; vars?: Record<string, string | number> }[];
			discrepancies?: WrittenExportDiscrepancy[];
		};
		try {
			r = (await res.json()) as typeof r;
		} catch {
			return inconclusive("verification endpoint returned invalid JSON");
		}
		if (!r || typeof r !== "object") return inconclusive("verification response was empty");

		if (r.status === "inconclusive") {
			return inconclusive(r.reason ?? "verification could not complete");
		}
		if (r.status === "verified" || (r.status === undefined && r.ok === true)) {
			if (expect?.alpha && r.streams?.alpha !== true) {
				return inconclusive("alpha stream confirmation was absent");
			}
			return {
				status: "verified",
				problem: null,
				verified: true,
				proofId: r.proofId,
			};
		}
		if (r.status === "invalid" || r.ok === false) {
			return {
				status: "invalid",
				problem: (r.problems ?? []).map((p) => t(p.text, p.vars)).join("; ") || t("the file can't be read as a video or sound file"),
				verified: false,
				reason: r.reason,
				discrepancies: r.discrepancies,
			};
		}
		return inconclusive("verification response did not establish file integrity");
	} catch (error) {
		const reason = error instanceof Error ? error.message : "verification request failed";
		return inconclusive(reason);
	}
}
